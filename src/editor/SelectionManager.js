import * as THREE from 'three';

export class SelectionManager {
  constructor(sceneManager) {
    this.sceneManager = sceneManager;
    this.raycaster = new THREE.Raycaster();
    this.raycaster.layers.enable(1);
    this.pointer = new THREE.Vector2();
    this.selectedObjects = [];
    this.helpers = new Map();
    this.enabled = true;
    this.helperGroup = new THREE.Group();
    this.helperGroup.name = 'SELECTION_HELPERS';
    this.helperGroup.layers.set(1);
    sceneManager.scene.add(this.helperGroup);

    this.onPointerDown = (event) => {
      if (!this.enabled || event.button !== 0 || this.transformManager?.isInteracting()) return;
      this.pointerStart = { x: event.clientX, y: event.clientY };
    };

    this.onPointerUp = (event) => {
      if (!this.enabled || event.button !== 0 || !this.pointerStart) return;
      const distance = Math.hypot(
        event.clientX - this.pointerStart.x,
        event.clientY - this.pointerStart.y
      );
      this.pointerStart = null;
      if (distance > 4 || this.transformManager?.isInteracting()) return;

      const hit = this.pick(event);
      if (!hit) {
        if (!event.shiftKey && !event.ctrlKey && !event.metaKey) this.clear();
        return;
      }

      this.select(hit, event.shiftKey || event.ctrlKey || event.metaKey);
    };

    sceneManager.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    sceneManager.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
  }

  pick(event) {
    const rect = this.sceneManager.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this.pointer, this.sceneManager.camera);

    const cameraTargets = this.sceneManager.cameraStudio?.active
      ? this.sceneManager.cameraStudio.cameraManager.getPickTargets()
      : [];
    const intersections = this.raycaster.intersectObjects([
      ...this.sceneManager.modelRoots,
      ...cameraTargets
    ], true);
    const hit = intersections.find((intersection) => this.isVisible(intersection.object));
    if (!hit) return null;
    return this.sceneManager.cameraStudio?.cameraManager.getRecord(hit.object)?.camera || hit.object;
  }

  select(object, additive = false) {
    if (!object || !this.isEditable(object)) return;

    if (!additive) {
      this.selectedObjects = [object];
    } else if (this.selectedObjects.includes(object)) {
      this.selectedObjects = this.selectedObjects.filter((selected) => selected !== object);
    } else {
      this.selectedObjects.push(object);
    }

    this.notifyChange();
  }

  selectObjects(objects) {
    this.selectedObjects = objects.filter((object) => object && this.isEditable(object));
    this.notifyChange();
  }

  restoreSelection(uuids) {
    const objects = [];
    for (const root of this.sceneManager.modelRoots) {
      root.traverse((object) => {
        if (uuids.includes(object.uuid)) objects.push(object);
      });
    }
    for (const record of this.sceneManager.cameraStudio?.cameraManager.list || []) {
      if (uuids.includes(record.camera.uuid)) objects.push(record.camera);
    }
    this.selectedObjects = objects;
    this.notifyChange();
  }

  clear() {
    if (!this.selectedObjects.length) return;
    this.selectedObjects = [];
    this.notifyChange();
  }

  notifyChange() {
    this.onChange?.(this.selectedObjects);
  }

  isEditable(object) {
    return this.sceneManager.modelRoots.some((root) => root === object || this.isDescendant(root, object))
      || Boolean(this.sceneManager.cameraStudio?.cameraManager.isCameraObject(object));
  }

  isDescendant(parent, object) {
    let current = object;
    while (current) {
      if (current === parent) return true;
      current = current.parent;
    }
    return false;
  }

  isVisible(object) {
    let current = object;
    while (current) {
      if (!current.visible) return false;
      current = current.parent;
    }
    return true;
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    this.helperGroup.visible = enabled;
    if (!enabled) this.pointerStart = null;
  }

  updateHelpers() {
    if (!this.enabled) return;
    for (const [object, helper] of this.helpers) {
      if (!this.selectedObjects.includes(object) || !this.isVisible(object)) {
        this.helperGroup.remove(helper);
        helper.geometry.dispose();
        helper.material.dispose();
        this.helpers.delete(object);
      }
    }

    for (const object of this.selectedObjects) {
      if (this.sceneManager.cameraStudio?.cameraManager.isCameraObject(object)) continue;
      let helper = this.helpers.get(object);
      if (!helper) {
        helper = new THREE.BoxHelper(object, 0x45d6b0);
        helper.layers.set(1);
        helper.material.depthTest = false;
        helper.material.transparent = true;
        helper.material.opacity = 0.9;
        helper.renderOrder = 20;
        this.helpers.set(object, helper);
        this.helperGroup.add(helper);
      }
      helper.setFromObject(object);
    }
  }

  dispose() {
    const canvas = this.sceneManager.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    for (const helper of this.helpers.values()) {
      helper.geometry.dispose();
      helper.material.dispose();
    }
    this.helpers.clear();
    this.sceneManager.scene.remove(this.helperGroup);
  }
}
