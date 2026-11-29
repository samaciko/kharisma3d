import * as THREE from 'three';

export class CameraDirector {
  constructor(cameraManager, callbacks = {}) {
    this.cameraManager = cameraManager;
    this.sceneManager = cameraManager.sceneManager;
    this.callbacks = callbacks;
    this.viewCamera = new THREE.PerspectiveCamera(45, 1, 0.05, 500);
    this.viewCamera.layers.set(0);
    this.active = false;
    this.playing = false;
    this.paused = false;
    this.currentId = null;
    this.transition = null;
    this.shotIndex = -1;
    this.shotElapsed = 0;
    this.holdDuration = 1.5;
    this.editorState = null;
  }

  get renderCamera() {
    return this.active ? this.viewCamera : this.sceneManager.camera;
  }

  start(id = this.cameraManager.activeCameraId, smooth = false, options = {}) {
    const record = this.cameraManager.records.get(id);
    if (!record) return false;
    const timeline = this.sceneManager.crowdSimulation?.timeline;
    const timeSource = options.timeSource || (this.cameraManager.director.timelineSync && timeline ? 'timeline' : 'real');
    if (!this.active) {
      this.editorState = {
        controlsEnabled: this.sceneManager.controls.enabled,
        selectionEnabled: this.sceneManager.selectionManager?.enabled ?? true,
        transformEnabled: this.sceneManager.transformManager?.enabled ?? true
      };
      this.sceneManager.controls.enabled = false;
      this.sceneManager.selectionManager?.setEnabled(false);
      this.sceneManager.transformManager?.setEnabled(false);
      this.active = true;
      this.copyCamera(record.camera, this.viewCamera);
      this.viewCamera.aspect = this.sceneManager.camera.aspect;
      this.viewCamera.updateProjectionMatrix();
    }
    this.currentId = id;
    this.cameraManager.setActive(id);
    if (smooth) {
      const duration = options.duration ?? this.cameraManager.director.transitionDuration;
      if (duration > 0) {
        this.beginTransition(record.camera, duration, {
          timeSource,
          startTime: options.startTime ?? timeline?.time ?? 0
        });
      } else {
        this.transition = null;
        this.copyCamera(record.camera, this.viewCamera);
      }
    } else {
      this.transition = null;
      this.copyCamera(record.camera, this.viewCamera);
    }
    this.notify();
    return true;
  }

  beginTransition(destination, duration, { timeSource = 'real', startTime = 0 } = {}) {
    this.transition = {
      elapsed: 0,
      duration,
      timeSource,
      startTime,
      fromPosition: this.viewCamera.position.clone(),
      fromQuaternion: this.viewCamera.quaternion.clone(),
      fromFov: this.viewCamera.fov,
      fromNear: this.viewCamera.near,
      fromFar: this.viewCamera.far,
      toPosition: destination.position.clone(),
      toQuaternion: destination.quaternion.clone(),
      toFov: destination.fov,
      toNear: destination.near,
      toFar: destination.far
    };
  }

  cut(id) {
    return this.start(id, false);
  }

  smoothTo(id) {
    return this.start(id, true);
  }

  update(delta, { simulationDelta = delta, timelineTime = null } = {}) {
    if (!this.active || this.paused) return;
    this.holdDuration = this.cameraManager.director.holdDuration;
    if (this.transition) {
      if (this.transition.timeSource === 'timeline') {
        const timeline = this.sceneManager.crowdSimulation?.timeline;
        const currentTime = timelineTime ?? timeline?.time ?? this.transition.startTime;
        this.transition.elapsed = Math.max(0, currentTime - this.transition.startTime);
      } else {
        this.transition.elapsed += delta;
      }
      const raw = THREE.MathUtils.clamp(this.transition.elapsed / Math.max(0.001, this.transition.duration), 0, 1);
      const t = raw * raw * (3 - 2 * raw);
      this.viewCamera.position.lerpVectors(this.transition.fromPosition, this.transition.toPosition, t);
      this.viewCamera.quaternion.slerpQuaternions(this.transition.fromQuaternion, this.transition.toQuaternion, t);
      this.viewCamera.fov = THREE.MathUtils.lerp(this.transition.fromFov, this.transition.toFov, t);
      this.viewCamera.near = THREE.MathUtils.lerp(this.transition.fromNear, this.transition.toNear, t);
      this.viewCamera.far = THREE.MathUtils.lerp(this.transition.fromFar, this.transition.toFar, t);
      this.viewCamera.updateProjectionMatrix();
      if (raw >= 1) {
        this.transition = null;
        this.shotElapsed = 0;
        return;
      }
    } else {
      const record = this.cameraManager.records.get(this.currentId);
      if (record) this.copyCamera(record.camera, this.viewCamera);
    }
    this.viewCamera.aspect = this.sceneManager.camera.aspect;
    this.viewCamera.updateProjectionMatrix();

    if (!this.playing) return;
    this.shotElapsed += this.cameraManager.director.timelineSync ? Math.max(0, simulationDelta) : delta;
    const sequence = this.cameraManager.director.sequence;
    if (!sequence.length) {
      this.pause();
      return;
    }
    if (!this.transition && this.shotElapsed >= this.holdDuration) {
      this.nextShot();
    }
  }

  playSequence() {
    const sequence = this.cameraManager.director.sequence;
    if (!sequence.length) return false;
    if (!this.active) this.start(sequence[0], false);
    this.playing = true;
    this.paused = false;
    this.shotIndex = 0;
    this.shotElapsed = 0;
    this.start(sequence[0], false);
    this.notify();
    return true;
  }

  pause() {
    if (!this.playing) return;
    this.paused = true;
    this.notify();
  }

  resume() {
    if (!this.active || !this.playing) return this.playSequence();
    this.paused = false;
    this.notify();
  }

  togglePlayback() {
    if (!this.playing || this.paused) return this.resume();
    return this.pause();
  }

  nextShot() {
    const sequence = this.cameraManager.director.sequence;
    if (!sequence.length) return false;
    this.shotIndex = (this.shotIndex + 1) % sequence.length;
    this.shotElapsed = 0;
    const result = this.start(sequence[this.shotIndex], true);
    this.playing = true;
    this.paused = false;
    this.notify();
    return result;
  }

  previousShot() {
    const sequence = this.cameraManager.director.sequence;
    if (!sequence.length) return false;
    this.shotIndex = (this.shotIndex - 1 + sequence.length) % sequence.length;
    this.shotElapsed = 0;
    const result = this.start(sequence[this.shotIndex], true);
    this.playing = true;
    this.paused = false;
    this.notify();
    return result;
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.playing = false;
    this.paused = false;
    this.transition = null;
    this.currentId = null;
    const state = this.editorState;
    this.editorState = null;
    if (state) {
      this.sceneManager.controls.enabled = state.controlsEnabled;
      this.sceneManager.selectionManager?.setEnabled(state.selectionEnabled);
      this.sceneManager.transformManager?.setEnabled(state.transformEnabled);
    }
    this.callbacks.onStateChange?.(this);
    this.sceneManager.camera.updateProjectionMatrix();
  }

  shortcut(key) {
    const priorities = ['main-stage', 'front-audience', 'left-side', 'right-side', 'vip'];
    const preset = priorities[Number(key) - 1];
    if (!preset) return false;
    const record = this.cameraManager.list.find((item) => item.config.preset === preset)
      || this.cameraManager.list[Number(key) - 1];
    return record ? this.smoothTo(record.id) : false;
  }

  copyCamera(source, destination) {
    destination.position.copy(source.position);
    destination.quaternion.copy(source.quaternion);
    destination.fov = source.fov;
    destination.near = source.near;
    destination.far = source.far;
    destination.up.copy(source.up);
    destination.updateProjectionMatrix();
    destination.updateMatrixWorld(true);
  }

  notify() {
    this.callbacks.onStateChange?.(this);
  }

  dispose() {
    this.stop();
  }
}
