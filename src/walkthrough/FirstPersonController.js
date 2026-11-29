import * as THREE from 'three';

const PITCH_LIMIT = THREE.MathUtils.degToRad(85);

export class FirstPersonController {
  constructor(camera, domElement, physics, callbacks = {}) {
    this.camera = camera;
    this.domElement = domElement;
    this.physics = physics;
    this.callbacks = callbacks;
    this.active = false;
    this.suspended = false;
    this.keys = new Set();
    this.yaw = 0;
    this.pitch = 0;
    this.mobileInput = { x: 0, y: 0, sprint: false };
    this.transition = null;
    this.fallbackPointer = null;
    this.originalRotationOrder = camera.rotation.order;

    this.onKeyDown = (event) => this.handleKeyDown(event);
    this.onKeyUp = (event) => this.keys.delete(event.code);
    this.onMouseMove = (event) => this.handleMouseMove(event);
    this.onPointerDown = (event) => this.handlePointerDown(event);
    this.onPointerMove = (event) => this.handlePointerMove(event);
    this.onPointerUp = () => { this.fallbackPointer = null; };
    this.onPointerLockChange = () => {
      const locked = document.pointerLockElement === this.domElement;
      if (locked) this.fallbackPointer = null;
      this.callbacks.onPointerLockChange?.(locked);
    };
    this.onBlur = () => this.keys.clear();

    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    window.addEventListener('blur', this.onBlur);
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.domElement.addEventListener('pointermove', this.onPointerMove);
    this.domElement.addEventListener('pointerup', this.onPointerUp);
    this.domElement.addEventListener('pointercancel', this.onPointerUp);
  }

  activate(spawn) {
    this.active = true;
    this.suspended = false;
    this.keys.clear();
    this.yaw = Number.isFinite(spawn.yaw) ? spawn.yaw : 0;
    this.pitch = Number.isFinite(spawn.pitch) ? spawn.pitch : 0;
    this.camera.rotation.order = 'YXZ';
    this.physics.reset(spawn.position);
    this.syncCamera();
  }

  deactivate() {
    this.active = false;
    this.suspended = false;
    this.keys.clear();
    this.mobileInput.x = 0;
    this.mobileInput.y = 0;
    this.mobileInput.sprint = false;
    this.transition = null;
    this.fallbackPointer = null;
    this.camera.rotation.order = this.originalRotationOrder;
    if (document.pointerLockElement === this.domElement) document.exitPointerLock();
  }

  requestPointerLock() {
    if (!this.active || this.suspended || document.pointerLockElement === this.domElement) return;
    try {
      const result = this.domElement.requestPointerLock();
      if (result?.catch) result.catch(() => {});
    } catch {
      this.callbacks.onPointerLockChange?.(false);
    }
  }

  handleKeyDown(event) {
    if (!this.active || this.callbacks.isTyping?.()) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space'].includes(event.code)) {
      event.preventDefault();
      this.keys.add(event.code);
      if (event.code === 'Space' && !event.repeat) this.physics.queueJump();
    } else if (event.code === 'KeyE' && !event.repeat) {
      event.preventDefault();
      this.callbacks.onInteract?.();
    } else if (event.code === 'Escape' && document.pointerLockElement === this.domElement) {
      document.exitPointerLock();
    }
  }

  handlePointerDown(event) {
    if (!this.active || this.suspended || event.button !== 0 || event.pointerType === 'touch') return;
    this.domElement.focus({ preventScroll: true });
    if (document.pointerLockElement !== this.domElement) {
      this.fallbackPointer = { x: event.clientX, y: event.clientY };
      this.requestPointerLock();
    }
  }

  handlePointerMove(event) {
    if (!this.active || this.suspended) return;
    if (this.fallbackPointer) {
      this.look(event.clientX - this.fallbackPointer.x, event.clientY - this.fallbackPointer.y);
      this.fallbackPointer = { x: event.clientX, y: event.clientY };
    }
  }

  handleMouseMove(event) {
    if (!this.active || this.suspended || document.pointerLockElement !== this.domElement) return;
    if (this.callbacks.isTyping?.()) return;
    this.look(event.movementX, event.movementY);
  }

  look(deltaX, deltaY, multiplier = 1) {
    if (!this.active || this.suspended) return;
    const sensitivity = this.physics.settings.sensitivity * multiplier;
    this.yaw -= deltaX * sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch - deltaY * sensitivity, -PITCH_LIMIT, PITCH_LIMIT);
  }

  setMoveInput(x, y) {
    const length = Math.hypot(x, y);
    const scale = length > 1 ? 1 / length : 1;
    this.mobileInput.x = x * scale;
    this.mobileInput.y = y * scale;
  }

  setSprint(enabled) {
    this.mobileInput.sprint = Boolean(enabled);
  }

  setSuspended(suspended) {
    this.suspended = suspended;
    if (suspended) {
      this.keys.clear();
      this.setMoveInput(0, 0);
    }
  }

  update(delta) {
    if (!this.active) return;

    if (this.transition) {
      this.updateTransition(delta);
      return;
    }
    if (this.suspended) {
      this.syncCamera();
      return;
    }

    const forward = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0) + this.mobileInput.y;
    const right = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0) + this.mobileInput.x;
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.mobileInput.sprint;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const movement = {
      x: right * cos - forward * sin,
      y: right * -sin - forward * cos,
      sprint
    };

    this.physics.update(delta, movement);
    this.syncCamera();
  }

  syncCamera() {
    const position = this.physics.position;
    this.camera.position.set(position.x, position.y + this.physics.eyeOffsetWorld, position.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.updateMatrixWorld();
  }

  beginTeleport(bodyPosition, yaw = this.yaw, pitch = this.pitch) {
    const start = this.physics.position;
    this.transition = {
      start: new THREE.Vector3(start.x, start.y, start.z),
      end: new THREE.Vector3(bodyPosition.x, bodyPosition.y, bodyPosition.z),
      startYaw: this.yaw,
      endYaw: yaw,
      startPitch: this.pitch,
      endPitch: pitch,
      elapsed: 0,
      duration: 0.65
    };
    this.physics.horizontalVelocity.x = 0;
    this.physics.horizontalVelocity.z = 0;
  }

  updateTransition(delta) {
    const transition = this.transition;
    transition.elapsed += delta;
    const progress = Math.min(transition.elapsed / transition.duration, 1);
    const eased = progress * progress * (3 - 2 * progress);
    const position = new THREE.Vector3().lerpVectors(transition.start, transition.end, eased);
    this.physics.teleportBody(position, false);
    const yawDelta = Math.atan2(
      Math.sin(transition.endYaw - transition.startYaw),
      Math.cos(transition.endYaw - transition.startYaw)
    );
    this.yaw = transition.startYaw + yawDelta * eased;
    this.pitch = THREE.MathUtils.lerp(transition.startPitch, transition.endPitch, eased);
    this.syncCamera();

    if (progress >= 1) {
      this.yaw = transition.endYaw;
      this.pitch = transition.endPitch;
      this.physics.teleportBody(transition.end, true);
      this.transition = null;
      this.syncCamera();
    }
  }

  get bodyPosition() {
    return this.physics.position;
  }

  get footPosition() {
    const position = this.physics.position;
    return {
      x: position.x,
      y: position.y - this.physics.colliderHeightWorld * 0.5,
      z: position.z
    };
  }

  dispose() {
    this.deactivate();
    document.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('blur', this.onBlur);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.domElement.removeEventListener('pointercancel', this.onPointerUp);
  }
}
