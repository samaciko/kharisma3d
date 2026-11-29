import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { isEffectivelyLocked } from './EditorCommands.js';

const MODE_LABELS = {
  translate: 'Move',
  rotate: 'Rotate',
  scale: 'Scale'
};

export class TransformManager {
  constructor(sceneManager, selectionManager, historyManager) {
    this.sceneManager = sceneManager;
    this.selectionManager = selectionManager;
    this.historyManager = historyManager;
    this.mode = 'translate';
    this.snapEnabled = false;
    this.translationSnap = 0.25;
    this.candidates = [];
    this.enabled = true;
    this.activeBefore = null;
    this.cameraTransformActive = false;
    this.dragItems = [];

    this.controls = new TransformControls(sceneManager.camera, sceneManager.renderer.domElement);
    this.controls.setMode(this.mode);
    this.controls.setSpace('local');
    this.controls.setSize(0.82);
    this.controls.getHelper().visible = false;
    this.controls.getHelper().traverse((object) => object.layers.set(1));
    this.controls.getRaycaster().layers.enable(1);
    sceneManager.scene.add(this.controls.getHelper());

    this.proxy = new THREE.Group();
    this.proxy.name = 'MULTI_TRANSFORM_PROXY';
    this.proxy.visible = false;
    this.proxy.layers.set(1);
    sceneManager.scene.add(this.proxy);

    this.controls.addEventListener('dragging-changed', (event) => {
      sceneManager.controls.enabled = !event.value;
      if (!event.value) this.finishTransform();
    });

    this.controls.addEventListener('mouseDown', () => this.beginTransform());
    this.controls.addEventListener('mouseUp', () => this.finishTransform());
    this.controls.addEventListener('objectChange', () => this.applyMultiTransform());
  }

  setMode(mode) {
    if (!MODE_LABELS[mode]) return;
    this.mode = mode;
    this.controls.setMode(mode);
  }

  setSnapEnabled(enabled) {
    this.snapEnabled = enabled;
    this.controls.setTranslationSnap(enabled ? this.translationSnap : null);
    this.controls.setRotationSnap(enabled ? THREE.MathUtils.degToRad(15) : null);
    this.controls.setScaleSnap(enabled ? 0.1 : null);
  }

  setTranslationSnap(step) {
    if (!Number.isFinite(step) || step <= 0) return;
    this.translationSnap = step;
    this.setSnapEnabled(this.snapEnabled);
  }

  syncSelection() {
    if (this.activeBefore || this.cameraTransformActive) this.finishTransform();
    if (!this.enabled) return;

    this.controls.detach();
    this.proxy.visible = false;
    const isInScene = (object) => {
      let current = object;
      while (current) {
        if (current === this.sceneManager.scene) return true;
        current = current.parent;
      }
      return false;
    };
    const selected = this.selectionManager.selectedObjects.filter(isInScene);
    const cameraSelection = selected.filter((object) => (
      this.sceneManager.cameraStudio?.cameraManager.isCameraObject(object)
    ));
    this.candidates = (cameraSelection.length ? cameraSelection : selected)
      .filter((object) => !isEffectivelyLocked(object));

    if (this.candidates.length === 1) {
      this.controls.attach(this.candidates[0]);
    } else if (this.candidates.length > 1) {
      const bounds = new THREE.Box3();
      for (const object of this.candidates) bounds.expandByObject(object);
      if (!bounds.isEmpty()) {
        this.proxy.position.copy(bounds.getCenter(new THREE.Vector3()));
        this.proxy.quaternion.identity();
        this.proxy.scale.set(1, 1, 1);
        this.proxy.updateMatrixWorld(true);
        this.proxy.visible = true;
        this.controls.attach(this.proxy);
      }
    }

    this.controls.getHelper().visible = this.candidates.length > 0;
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    this.controls.enabled = enabled;
    if (!enabled) {
      if (this.activeBefore || this.cameraTransformActive) this.finishTransform();
      this.controls.getHelper().visible = false;
      this.proxy.visible = false;
    } else {
      this.syncSelection();
    }
  }

  beginTransform() {
    if (!this.enabled || !this.candidates.length || this.activeBefore || this.cameraTransformActive) return;
    this.sceneManager.scene.updateMatrixWorld(true);
    const cameraRecord = this.sceneManager.cameraStudio?.cameraManager.getRecord(this.candidates[0]);
    if (cameraRecord && this.candidates.length === 1) {
      this.cameraTransformActive = true;
      this.sceneManager.cameraStudio.cameraManager.beginTransform(this.candidates[0]);
      return;
    }
    this.activeBefore = this.historyManager.captureState();
    this.dragItems = this.candidates.map((object) => ({
      object,
      worldMatrix: object.matrixWorld.clone()
    }));
    this.proxyStartMatrix = this.proxy.matrixWorld.clone();
  }

  applyMultiTransform() {
    const cameraRecord = this.sceneManager.cameraStudio?.cameraManager.getRecord(this.candidates[0]);
    if (this.cameraTransformActive && cameraRecord) {
      this.sceneManager.cameraStudio.cameraManager.liveTransform(this.candidates[0]);
      this.onLiveChange?.();
      return;
    }
    if (!this.activeBefore || this.candidates.length < 2) {
      this.onLiveChange?.();
      return;
    }

    const deltaMatrix = new THREE.Matrix4().multiplyMatrices(
      this.proxy.matrixWorld,
      this.proxyStartMatrix.clone().invert()
    );
    const worldMatrix = new THREE.Matrix4();
    const localMatrix = new THREE.Matrix4();
    const parentInverse = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    for (const item of this.dragItems) {
      const object = item.object;
      if (!object.parent) continue;

      worldMatrix.multiplyMatrices(deltaMatrix, item.worldMatrix);
      parentInverse.copy(object.parent.matrixWorld).invert();
      localMatrix.multiplyMatrices(parentInverse, worldMatrix);
      localMatrix.decompose(position, quaternion, scale);
      object.position.copy(position);
      object.quaternion.copy(quaternion);
      object.scale.copy(scale);
    }

    this.sceneManager.scene.updateMatrixWorld(true);
    this.onLiveChange?.();
  }

  finishTransform() {
    if (this.cameraTransformActive) {
      this.cameraTransformActive = false;
      this.sceneManager.cameraStudio?.cameraManager.finishTransform();
      return;
    }
    if (!this.activeBefore) return;
    const before = this.activeBefore;
    this.activeBefore = null;
    this.dragItems = [];
    this.historyManager.commitTransform(`${MODE_LABELS[this.mode]} objek`, before);
  }

  isInteracting() {
    return this.enabled && (this.controls.dragging || this.controls.axis !== null);
  }

  detach() {
    if (this.activeBefore || this.cameraTransformActive) this.finishTransform();
    this.controls.detach();
    this.controls.getHelper().visible = false;
    this.proxy.visible = false;
    this.candidates = [];
  }

  dispose() {
    this.controls.detach();
    this.controls.dispose();
    this.controls.getHelper().removeFromParent();
    this.proxy.removeFromParent();
  }
}
