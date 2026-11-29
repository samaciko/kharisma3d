import * as THREE from 'three';

export class CameraPlacement {
  constructor(sceneManager, callbacks = {}) {
    this.sceneManager = sceneManager;
    this.callbacks = callbacks;
    this.active = false;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.onPointerDown = (event) => {
      if (!this.active || event.button !== 0) return;
      this.pointerStart = { x: event.clientX, y: event.clientY };
    };
    this.onPointerUp = (event) => {
      if (!this.active || event.button !== 0 || !this.pointerStart) return;
      const distance = Math.hypot(event.clientX - this.pointerStart.x, event.clientY - this.pointerStart.y);
      this.pointerStart = null;
      if (distance > 5) return;
      const hit = this.pick(event);
      if (hit) this.place(hit);
    };
    this.onKeyDown = (event) => {
      if (this.active && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.cancel();
      }
    };
  }

  begin() {
    if (this.active || this.sceneManager.walkthroughManager?.active) return false;
    this.active = true;
    const canvas = this.sceneManager.renderer.domElement;
    canvas.addEventListener('pointerdown', this.onPointerDown, true);
    canvas.addEventListener('pointerup', this.onPointerUp, true);
    document.addEventListener('keydown', this.onKeyDown, true);
    this.sceneManager.controls.enabled = false;
    this.sceneManager.selectionManager?.setEnabled(false);
    canvas.style.cursor = 'crosshair';
    this.callbacks.onStateChange?.(true);
    return true;
  }

  pick(event) {
    const canvas = this.sceneManager.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this.pointer, this.sceneManager.camera);
    return this.raycaster.intersectObjects(this.sceneManager.modelRoots, true)
      .find((intersection) => {
        let current = intersection.object;
        while (current) {
          if (!current.visible) return false;
          current = current.parent;
        }
        return true;
      }) || null;
  }

  place(hit) {
    const normal = hit.face?.normal.clone() || new THREE.Vector3(0, 1, 0);
    normal.transformDirection(hit.object.matrixWorld);
    const position = hit.point.clone().addScaledVector(normal, 0.25);
    const bounds = this.sceneManager.getModelBounds();
    const target = bounds.isEmpty()
      ? hit.point.clone()
      : bounds.getCenter(new THREE.Vector3());
    const camera = new THREE.PerspectiveCamera();
    camera.position.copy(position);
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
    this.cancel();
    this.callbacks.onPlace?.({
      position: position.toArray(),
      quaternion: camera.quaternion.toArray(),
      target: target.toArray(),
      targetMode: 'none'
    });
  }

  cancel() {
    if (!this.active) return;
    this.active = false;
    this.pointerStart = null;
    const canvas = this.sceneManager.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown, true);
    canvas.removeEventListener('pointerup', this.onPointerUp, true);
    document.removeEventListener('keydown', this.onKeyDown, true);
    this.sceneManager.controls.enabled = !this.sceneManager.walkthroughManager?.active;
    this.sceneManager.selectionManager?.setEnabled(true);
    canvas.style.cursor = '';
    this.callbacks.onStateChange?.(false);
  }

  dispose() {
    this.cancel();
  }
}
