import * as THREE from 'three';

export class CrowdAgent {
  constructor(record, sceneManager, { onArrive, onBlocked, onStateChange, onReplan, onPathChange } = {}) {
    this.record = record;
    this.sceneManager = sceneManager;
    this.onArrive = onArrive;
    this.onBlocked = onBlocked;
    this.onStateChange = onStateChange;
    this.onReplan = onReplan;
    this.onPathChange = onPathChange;
    this.destination = record.destination?.isVector3
      ? record.destination.clone()
      : new THREE.Vector3().fromArray(record.destination || record.position);
    this.state = 'idle';
    this.blocked = false;
    this.blockedElapsed = 0;
    this.path = [];
    this.pathIndex = 0;
    this.pathVersion = -1;
    this.pathState = 'idle';
    this.direction = new THREE.Vector3();
    this.separation = new THREE.Vector3();
    this.movement = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.predicted = new THREE.Vector3();
    this.probeOffset = new THREE.Vector3();
    this.probeDirection = new THREE.Vector3();
    this.probeOrigin = new THREE.Vector3();
    this.raycaster = new THREE.Raycaster();
  }

  get bodyRadius() {
    return Math.max(0.24, Math.min(0.34, this.record.height * 0.18));
  }

  get separationDistance() {
    return this.bodyRadius * 2;
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.onStateChange?.(this.record, state);
  }

  setDestination(position, behavior = 'go-to-destination', options = {}) {
    if (Array.isArray(position)) {
      if (position.length < 3 || !position.slice(0, 3).every((value) => Number.isFinite(Number(value)))) return false;
      this.destination.fromArray(position);
    } else if (position?.isVector3 && [position.x, position.y, position.z].every(Number.isFinite)) {
      this.destination.copy(position);
    } else return false;
    if (this.record.destination?.isVector3) this.record.destination.copy(this.destination);
    else this.record.destination = this.destination.clone();
    this.record.behavior = behavior;
    if (behavior !== 'idle') delete this.record.seatingRecovery;
    this.record.targetWaypointId = behavior === 'idle' ? '' : String(options.waypointId || '');
    this.record.routeWaypointIds = behavior === 'idle'
      ? []
      : (Array.isArray(options.routeWaypointIds) ? [...options.routeWaypointIds] : []);
    this.setState(behavior === 'idle' ? 'idle' : 'walking');
    this.blocked = false;
    this.blockedElapsed = 0;
    this.velocity.set(0, 0, 0);
    this.clearPath('pending');
    if (behavior === 'idle') this.record.animator.play('idle');
    else this.onReplan?.(this.record);
    return true;
  }

  fail(reason = '') {
    this.blocked = true;
    this.blockedElapsed = 0;
    this.velocity.set(0, 0, 0);
    this.setState('blocked');
    this.record.animator.play('idle');
    if (reason) this.record.navigation = { ...this.record.navigation, reason };
    this.onBlocked?.(this.record);
  }

  invalidateRoute(reason = 'Rute atau waypoint tidak tersedia.') {
    this.blocked = false;
    this.blockedElapsed = 0;
    this.velocity.set(0, 0, 0);
    this.record.behavior = 'idle';
    if ([this.record.root.position.x, this.record.root.position.y, this.record.root.position.z].every(Number.isFinite)) {
      this.destination.copy(this.record.root.position);
      if (this.record.destination?.isVector3) this.record.destination.copy(this.record.root.position);
      else this.record.destination = this.record.root.position.clone();
    }
    this.record.targetWaypointId = '';
    this.record.routeWaypointIds = [];
    this.clearPath('invalid');
    this.record.navigation = {
      status: 'route_invalid',
      reason,
      version: this.record.navigation?.version || 0,
      points: 0
    };
    this.setState('route_invalid');
    this.record.animator.play('idle');
    this.sceneManager.crowdSimulation?.navigation?.updatePathVisual(this.record.id, []);
  }

  setBehavior(behavior) {
    this.record.behavior = behavior;
    if (behavior !== 'idle') delete this.record.seatingRecovery;
    else {
      this.record.targetWaypointId = '';
      this.record.routeWaypointIds = [];
    }
    this.setState(behavior === 'idle' ? 'idle' : 'walking');
    this.blocked = false;
    this.blockedElapsed = 0;
    this.velocity.set(0, 0, 0);
    this.clearPath('pending');
    if (behavior === 'idle') this.record.animator.play('idle');
    else this.onReplan?.(this.record);
  }

  setPath(points, version = -1) {
    this.path = (Array.isArray(points) ? points : [])
      .filter((point) => point?.isVector3)
      .map((point) => point.clone());
    this.pathVersion = version;
    this.pathIndex = this.path.length > 1 && this.path[0].distanceTo(this.record.root.position) <= 0.12 ? 1 : 0;
    this.pathState = this.path.length ? 'following' : 'failed';
    if (this.path.length) {
      this.blocked = false;
      this.blockedElapsed = 0;
      if (this.record.behavior !== 'idle' && ['blocked', 'route_invalid'].includes(this.state)) {
        this.setState(this.record.behavior === 'run-to-destination' ? 'running' : 'walking');
      }
      if (this.pathIndex >= this.path.length) this.pathIndex = this.path.length - 1;
    }
    this.onPathChange?.(this.record, this.pathState);
  }

  clearPath(state = 'idle') {
    this.path = [];
    this.pathIndex = 0;
    this.pathState = state;
  }

  syncPosition() {
    if (this.record.destination?.isVector3) this.destination.copy(this.record.destination);
    else this.destination.fromArray(this.record.destination || this.record.position);
    this.clearPath('pending');
    if (this.record.behavior !== 'idle') this.onReplan?.(this.record);
  }

  update(delta, neighbors) {
    const rootPosition = this.record.root.position;
    if (![rootPosition.x, rootPosition.y, rootPosition.z].every(Number.isFinite)) {
      this.velocity.set(0, 0, 0);
      this.setState('blocked');
      return;
    }
    if (!this.record.visible) {
      this.velocity.set(0, 0, 0);
      return;
    }
    if (this.record.behavior === 'idle') {
      this.velocity.set(0, 0, 0);
      if (this.state !== 'idle' && this.state !== 'arrived' && this.state !== 'seated' && this.state !== 'route_invalid') {
        this.setState('idle');
        this.record.animator.play('idle');
      }
      return;
    }

    if (!this.path.length && this.record.navigationMode !== 'direct' && this.pathState !== 'failed') {
      this.clearPath('pending');
      this.onReplan?.(this.record);
    }
    if (this.pathState === 'failed') {
      this.velocity.set(0, 0, 0);
      this.setState('blocked');
      this.record.animator.play('idle');
      return;
    }

    const position = this.record.root.position;
    const target = this.path[this.pathIndex] || this.destination;
    this.direction.subVectors(target, position);
    this.direction.y = 0;
    const distance = this.direction.length();
    const arrivalThreshold = this.record.behavior === 'go-to-seat' ? 0.16 : 0.08;
    if (distance <= arrivalThreshold) {
      position.y = target.y;
      this.record.position.copy(position);
      if (this.path.length && this.pathIndex < this.path.length - 1) {
        this.pathIndex += 1;
        return;
      }
      position.y = this.destination.y;
      this.record.position.copy(position);
      this.velocity.set(0, 0, 0);
      this.record.behavior = 'idle';
      const arrivalVersion = this.pathVersion;
      this.clearPath('arrived');
      this.record.targetWaypointId = '';
      this.record.routeWaypointIds = [];
      this.record.navigation = { status: 'arrived', reason: '', version: arrivalVersion, points: 0 };
      this.setState('arrived');
      this.record.animator.play('idle');
      this.onArrive?.(this.record);
      return;
    }

    this.direction.normalize();
    const speed = this.record.behavior === 'run-to-destination'
      ? this.record.walkingSpeed * 1.6
      : this.record.walkingSpeed;
    const step = Math.min(distance, speed * Math.min(delta, 0.05));
    this.updateSeparation(neighbors);

    this.movement.copy(this.direction).multiplyScalar(step);
    this.movement.addScaledVector(this.separation, step * 0.7);
    if (this.movement.length() > step * 1.25) this.movement.setLength(step * 1.25);

    const blocked = this.checkObstacle(position, this.movement);
    if (blocked !== this.blocked) {
      this.blocked = blocked;
      this.blockedElapsed = blocked ? delta : 0;
      this.onStateChange?.(this.record, blocked ? 'blocked' : 'walking');
      if (blocked) this.onBlocked?.(this.record);
    }
    if (blocked) {
      this.velocity.set(0, 0, 0);
      this.setState('blocked');
      this.record.animator.play('idle');
      this.blockedElapsed += delta;
      if (this.blockedElapsed >= 0.8 && this.record.navigationMode !== 'direct') {
        this.blockedElapsed = 0;
        this.clearPath('replanning');
        this.onReplan?.(this.record);
      }
      return;
    }

    position.add(this.movement);
    const verticalProgress = Math.min(1, step / Math.max(distance, 0.001));
    position.y = THREE.MathUtils.lerp(position.y, target.y, verticalProgress);
    this.record.position.copy(position);
    this.velocity.copy(this.movement).divideScalar(Math.max(delta, 0.001));

    if (this.movement.lengthSq() > 0.000001) {
      const targetAngle = Math.atan2(this.movement.x, this.movement.z);
      const currentAngle = THREE.MathUtils.degToRad(this.record.rotationY);
      const angleDelta = Math.atan2(Math.sin(targetAngle - currentAngle), Math.cos(targetAngle - currentAngle));
      this.record.rotationY = THREE.MathUtils.radToDeg(currentAngle + angleDelta * (1 - Math.exp(-12 * delta)));
      this.record.root.rotation.y = THREE.MathUtils.degToRad(this.record.rotationY);
    }

    this.setState(speed > 2 ? 'running' : 'walking');
    this.record.animator.playMovement(this.state);
  }

  updateSeparation(neighbors) {
    this.separation.set(0, 0, 0);
    const position = this.record.root.position;
    const minimum = this.separationDistance;
    for (const other of neighbors) {
      if (other === this.record || !other.visible) continue;
      const offsetX = position.x - other.root.position.x;
      const offsetZ = position.z - other.root.position.z;
      const distanceSquared = offsetX * offsetX + offsetZ * offsetZ;
      if (distanceSquared >= 1.44 || distanceSquared < 0.000001) continue;
      const currentDistance = Math.sqrt(distanceSquared);
      const otherVelocity = other.agent?.velocity || other.agent?.direction;
      if (otherVelocity) {
        this.predicted.set(
          offsetX - (this.velocity.x - otherVelocity.x) * 0.35,
          0,
          offsetZ - (this.velocity.z - otherVelocity.z) * 0.35
        );
      } else {
        this.predicted.set(offsetX, 0, offsetZ);
      }
      const predictedDistance = this.predicted.length();
      if (predictedDistance < minimum * 1.35 || currentDistance < minimum) {
        if (predictedDistance > 0.001) this.predicted.divideScalar(predictedDistance);
        else this.predicted.set(offsetX / currentDistance, 0, offsetZ / currentDistance);
        const strength = Math.max(0, 1 - Math.min(predictedDistance, currentDistance) / (minimum * 1.35));
        this.separation.addScaledVector(this.predicted, strength);
      }
      if (currentDistance < 1.2 && other.agent?.direction?.dot(this.direction) < -0.25) {
        const laneStrength = 1 - currentDistance / 1.2;
        this.separation.x += -this.direction.z * laneStrength;
        this.separation.z += this.direction.x * laneStrength;
      }
    }
    if (this.separation.lengthSq() > 0.001) this.separation.normalize();
  }

  checkObstacle(position, displacement) {
    const models = this.sceneManager.modelRoots || [];
    const length = displacement.length();
    if (!models.length || length <= 0.00001) return false;
    const direction = this.probeDirection.copy(displacement).normalize();
    const radius = this.bodyRadius;
    this.probeOffset.set(-direction.z, 0, direction.x).multiplyScalar(radius * 0.8);
    for (let level = 0; level < 2; level += 1) {
      const height = level === 0
        ? Math.min(0.28, this.record.height * 0.2)
        : Math.min(0.9, this.record.height * 0.55);
      for (const side of [-1, 0, 1]) {
        this.probeOrigin.copy(position);
        this.probeOrigin.x += this.probeOffset.x * side;
        this.probeOrigin.y += height;
        this.probeOrigin.z += this.probeOffset.z * side;
        this.raycaster.set(this.probeOrigin, direction);
        this.raycaster.near = 0.02;
        this.raycaster.far = length + radius;
        const intersections = this.raycaster.intersectObjects(models, true);
        for (const intersection of intersections) {
          let object = intersection.object;
          let visible = true;
          let collisionEnabled = true;
          while (object) {
            if (object.visible === false) visible = false;
            if (object.userData?.walkthroughCollision === false) collisionEnabled = false;
            object = object.parent;
          }
          if (!visible || !collisionEnabled) continue;
          if (intersection.object.isMesh) return true;
        }
      }
    }
    return false;
  }
}
