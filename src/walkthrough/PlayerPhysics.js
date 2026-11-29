import * as THREE from 'three';

const FIXED_STEP = 1 / 60;

export class PlayerPhysics {
  constructor(collisionManager, settings) {
    this.collisionManager = collisionManager;
    this.settings = { ...settings };
    this.body = null;
    this.collider = null;
    this.controller = null;
    this.horizontalVelocity = { x: 0, z: 0 };
    this.verticalVelocity = 0;
    this.grounded = false;
    this.jumpQueued = false;
    this.accumulator = 0;
    this.fell = false;
  }

  get unitScale() {
    return this.settings.unitsPerMeter;
  }

  get radiusWorld() {
    return this.settings.radius * this.unitScale;
  }

  get colliderHeightWorld() {
    return this.settings.colliderHeight * this.unitScale;
  }

  get capsuleHalfHeightWorld() {
    return Math.max(0.01, (this.colliderHeightWorld - this.radiusWorld * 2) * 0.5);
  }

  get eyeOffsetWorld() {
    return this.settings.eyeHeight * this.unitScale - this.colliderHeightWorld * 0.5;
  }

  get speedMps() {
    return Math.hypot(this.horizontalVelocity.x, this.horizontalVelocity.z) / this.unitScale;
  }

  get position() {
    if (!this.body) return { x: 0, y: 0, z: 0 };
    const translation = this.body.translation();
    return { x: translation.x, y: translation.y, z: translation.z };
  }

  configure(settings) {
    this.settings = { ...this.settings, ...settings };
    if (!this.body) return;

    const world = this.collisionManager.ensureWorld();
    world.gravity.y = -this.settings.gravity * this.unitScale;
    if (this.controller) world.removeCharacterController(this.controller);
    this.controller = this.createController();
    if (this.collider) world.removeCollider(this.collider, false);
    this.createCollider(world);
    world.propagateModifiedBodyPositionsToColliders();
    const bounds = this.collisionManager.sceneManager.getModelBounds();
    this.fallThreshold = bounds.isEmpty() ? -20 * this.unitScale : bounds.min.y - 20 * this.unitScale;
  }

  reset(bodyPosition) {
    const world = this.collisionManager.ensureWorld();
    if (!this.body) {
      this.body = world.createRigidBody(
        this.collisionManager.RAPIER.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(bodyPosition.x, bodyPosition.y, bodyPosition.z)
          .setCanSleep(false)
      );
      this.createCollider(world);
      this.controller = this.createController();
    } else {
      this.body.setTranslation(bodyPosition, true);
    }

    this.horizontalVelocity.x = 0;
    this.horizontalVelocity.z = 0;
    this.verticalVelocity = 0;
    this.grounded = false;
    this.jumpQueued = false;
    this.accumulator = 0;
    this.fell = false;
    const bounds = this.collisionManager.sceneManager.getModelBounds();
    this.fallThreshold = bounds.isEmpty() ? -20 * this.unitScale : bounds.min.y - 20 * this.unitScale;
    world.gravity.y = -this.settings.gravity * this.unitScale;
    world.step();
  }

  createCollider(world) {
    const RAPIER = this.collisionManager.RAPIER;
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.capsule(this.capsuleHalfHeightWorld, this.radiusWorld)
        .setFriction(0)
        .setRestitution(0)
        .setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.KINEMATIC_FIXED),
      this.body
    );
  }

  createController() {
    const world = this.collisionManager.ensureWorld();
    const RAPIER = this.collisionManager.RAPIER;
    const controller = world.createCharacterController(0.02 * this.unitScale);
    controller.setUp({ x: 0, y: 1, z: 0 });
    controller.setSlideEnabled(true);
    controller.enableAutostep(
      this.settings.stepHeight * this.unitScale,
      Math.max(0.2 * this.unitScale, this.radiusWorld * 1.2),
      true
    );
    controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(50));
    controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(55));
    controller.enableSnapToGround(0.3 * this.unitScale);
    return controller;
  }

  queueJump() {
    this.jumpQueued = true;
  }

  update(delta, movement) {
    if (!this.body || !this.controller) return;

    this.accumulator += Math.min(Math.max(delta, 0), 0.1);
    while (this.accumulator >= FIXED_STEP) {
      this.step(FIXED_STEP, movement);
      this.accumulator -= FIXED_STEP;
    }

    if (this.position.y < this.fallThreshold) this.fell = true;
  }

  step(delta, movement) {
    const inputLength = Math.hypot(movement.x, movement.y);
    const inputX = inputLength > 1 ? movement.x / inputLength : movement.x;
    const inputY = inputLength > 1 ? movement.y / inputLength : movement.y;
    const moving = Math.hypot(inputX, inputY) > 0.01;
    const targetSpeed = (movement.sprint ? this.settings.runSpeed : this.settings.walkSpeed) * this.unitScale;
    const acceleration = moving ? (this.grounded ? 12 : 4) : (this.grounded ? 16 : 2.5);
    const blend = 1 - Math.exp(-acceleration * delta);

    this.horizontalVelocity.x += (inputX * targetSpeed - this.horizontalVelocity.x) * blend;
    this.horizontalVelocity.z += (inputY * targetSpeed - this.horizontalVelocity.z) * blend;

    if (!moving && Math.hypot(this.horizontalVelocity.x, this.horizontalVelocity.z) < 0.005 * this.unitScale) {
      this.horizontalVelocity.x = 0;
      this.horizontalVelocity.z = 0;
    }

    if (this.jumpQueued) {
      if (this.grounded) {
        this.verticalVelocity = Math.sqrt(2 * this.settings.gravity * this.settings.jumpHeight) * this.unitScale;
        this.grounded = false;
      }
      this.jumpQueued = false;
    }

    this.verticalVelocity -= this.settings.gravity * this.unitScale * delta;
    this.verticalVelocity = Math.max(this.verticalVelocity, -40 * this.unitScale);

    const desiredTranslation = {
      x: this.horizontalVelocity.x * delta,
      y: this.verticalVelocity * delta,
      z: this.horizontalVelocity.z * delta
    };

    this.controller.computeColliderMovement(
      this.collider,
      desiredTranslation,
      undefined,
      undefined,
      (collider) => collider.handle !== this.collider.handle
    );

    const movementResult = this.controller.computedMovement();
    const current = this.body.translation();
    this.body.setNextKinematicTranslation({
      x: current.x + movementResult.x,
      y: current.y + movementResult.y,
      z: current.z + movementResult.z
    });
    this.collisionManager.ensureWorld().step();
    this.grounded = this.controller.computedGrounded();

    if (this.grounded && this.verticalVelocity < 0) this.verticalVelocity = 0;
  }

  teleportBody(bodyPosition, simulate = true) {
    if (!this.body) return;
    this.body.setTranslation(bodyPosition, true);
    this.horizontalVelocity.x = 0;
    this.horizontalVelocity.z = 0;
    this.verticalVelocity = 0;
    this.accumulator = 0;
    if (simulate) this.collisionManager.ensureWorld().step();
  }

  dispose() {
    if (!this.body || !this.collisionManager.world) return;
    const world = this.collisionManager.world;
    if (this.controller) world.removeCharacterController(this.controller);
    world.removeRigidBody(this.body);
    this.body = null;
    this.collider = null;
    this.controller = null;
  }
}
