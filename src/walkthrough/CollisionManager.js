import * as THREE from 'three';

const MAX_TRIMESH_TRIANGLES = 50000;
const GROUP_PATTERN = /(dinding|wall|lantai|floor|panggung|stage|tangga|stair|step|ramp|slope|meja|table|kursi|chair|podium|mikbar|konsumsi|consum|proyektor|projector|kamera|camera|backdrop|layar|screen|pintu|door|desk|biro|sofa|lemari|cabinet|rak|shelf|bangku|bench)/i;
const ARCHITECTURE_PATTERN = /(dinding|wall|lantai|floor|tangga|stair|step|ramp|slope)/i;
const GROUND_PATTERN = /(lantai|floor|tangga|stair|step|ramp|slope|panggung|stage|karpet|carpet|platform)/i;
const GROUP_SKIP_PATTERN = /(panggung|stage|gedung|building|ruang|room|scene|aux)/i;

function isDescendant(parent, object) {
  let current = object;
  while (current) {
    if (current === parent) return true;
    current = current.parent;
  }
  return false;
}

function isVisible(object) {
  let current = object;
  while (current) {
    if (!current.visible) return false;
    current = current.parent;
  }
  return true;
}

export class CollisionManager {
  constructor(sceneManager, RAPIER) {
    this.sceneManager = sceneManager;
    this.RAPIER = RAPIER;
    this.world = null;
    this.studioCollider = null;
    this.unitScale = 1;
    this.colliders = new Map();
    this.groundColliderHandles = new Set();
    this.dirty = true;
  }

  ensureWorld() {
    if (this.world) return this.world;

    this.world = new this.RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / 60;
    this.world.lengthUnit = 1;
    this.world.numSolverIterations = 6;
    this.createStudioFloor();
    return this.world;
  }

  createStudioFloor() {
    const unit = this.unitScale;
    this.studioCollider = this.world.createCollider(
      this.RAPIER.ColliderDesc.cuboid(160 * unit, 0.1 * unit, 160 * unit)
        .setTranslation(0, -0.135 * unit, 0)
        .setFriction(0.9)
    );
    this.groundColliderHandles.add(this.studioCollider.handle);
  }

  setUnitScale(unit) {
    if (![1, 100, 1000].includes(unit) || unit === this.unitScale) return;
    this.unitScale = unit;
    if (this.world && this.studioCollider) {
      this.world.removeCollider(this.studioCollider, false);
      this.groundColliderHandles.delete(this.studioCollider.handle);
      this.studioCollider = null;
      this.createStudioFloor();
    }
    this.dirty = true;
  }

  rebuild() {
    const world = this.ensureWorld();
    for (const collider of this.colliders.values()) {
      world.removeCollider(collider, false);
    }
    this.colliders.clear();
    this.groundColliderHandles.clear();

    const groupCandidates = new Set();
    for (const root of this.sceneManager.modelRoots) {
      root.traverse((object) => {
        if (this.isGroupColliderCandidate(object)) groupCandidates.add(object);
      });
    }

    for (const object of groupCandidates) {
      this.createBoxCollider(object);
    }

    for (const root of this.sceneManager.modelRoots) {
      root.traverse((object) => {
        if (!object.isMesh || !object.geometry) return;
        if ([...groupCandidates].some((group) => isDescendant(group, object))) return;
        if (!this.isCollisionEnabled(object)) return;

        const triangles = this.getTriangleCount(object.geometry);
        if (this.shouldUseTriMesh(object, triangles)) {
          this.createTriMeshCollider(object);
        } else {
          this.createBoxCollider(object);
        }
      });
    }

    world.propagateModifiedBodyPositionsToColliders();
    world.step();
    this.dirty = false;
    return this.colliders.size;
  }

  isGroupColliderCandidate(object) {
    if (object.isMesh || !object.name || !GROUP_PATTERN.test(object.name)) return false;
    if (GROUP_SKIP_PATTERN.test(object.name) || !this.isCollisionEnabled(object) || !isVisible(object)) return false;

    let hasMesh = false;
    let hasDisabledMesh = false;
    object.traverse((child) => {
      if (child.isMesh && child.geometry) {
        hasMesh = true;
        if (this.getCollisionPreference(child) === false) hasDisabledMesh = true;
      }
    });
    if (!hasMesh || hasDisabledMesh) return false;

    const bounds = new THREE.Box3().setFromObject(object);
    const size = bounds.getSize(new THREE.Vector3());
    return Math.max(size.x, size.y, size.z) > 0.05 && size.x * size.y * size.z > 0.000001;
  }

  shouldUseTriMesh(object, triangles) {
    if (!isVisible(object) || triangles <= 0 || triangles > MAX_TRIMESH_TRIANGLES) return false;
    if (ARCHITECTURE_PATTERN.test(object.name)) return true;

    const bounds = new THREE.Box3().setFromObject(object);
    const size = bounds.getSize(new THREE.Vector3());
    return triangles > 5000 && Math.max(size.x, size.y, size.z) > 5;
  }

  createBoxCollider(object) {
    if (!isVisible(object)) return;
    const bounds = new THREE.Box3().setFromObject(object);
    if (bounds.isEmpty()) return;

    const size = bounds.getSize(new THREE.Vector3());
    if (Math.max(size.x, size.y, size.z) < 0.02) return;
    const center = bounds.getCenter(new THREE.Vector3());
    const halfExtents = size.multiplyScalar(0.5);
    halfExtents.x = Math.max(halfExtents.x, 0.01);
    halfExtents.y = Math.max(halfExtents.y, 0.01);
    halfExtents.z = Math.max(halfExtents.z, 0.01);

    const collider = this.world.createCollider(
      this.RAPIER.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
        .setTranslation(center.x, center.y, center.z)
        .setFriction(0.85)
    );
    this.colliders.set(object, collider);
    if (GROUND_PATTERN.test(object.name || '')) this.groundColliderHandles.add(collider.handle);
  }

  createTriMeshCollider(object) {
    const geometry = object.geometry;
    const position = geometry.attributes.position;
    if (!position) return;

    const vertexCount = position.count;
    const vertices = new Float32Array(vertexCount * 3);
    const point = new THREE.Vector3();
    for (let index = 0; index < vertexCount; index += 1) {
      point.fromBufferAttribute(position, index).applyMatrix4(object.matrixWorld);
      vertices[index * 3] = point.x;
      vertices[index * 3 + 1] = point.y;
      vertices[index * 3 + 2] = point.z;
    }

    let indices;
    if (geometry.index) {
      indices = new Uint32Array(geometry.index.array);
    } else {
      indices = new Uint32Array(vertexCount);
      for (let index = 0; index < vertexCount; index += 1) indices[index] = index;
    }

    const collider = this.world.createCollider(
      this.RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(0.9)
    );
    this.colliders.set(object, collider);
    if (GROUND_PATTERN.test(object.name || '')) this.groundColliderHandles.add(collider.handle);
  }

  getTriangleCount(geometry) {
    return geometry.index
      ? Math.floor(geometry.index.count / 3)
      : Math.floor((geometry.attributes.position?.count || 0) / 3);
  }

  getCollisionPreference(object) {
    let current = object;
    while (current) {
      if (typeof current.userData.walkthroughCollision === 'boolean') {
        return current.userData.walkthroughCollision;
      }
      current = current.parent;
    }
    return undefined;
  }

  isCollisionEnabled(object) {
    return this.getCollisionPreference(object) !== false;
  }

  setObjectCollision(objects, enabled) {
    for (const object of objects) object.userData.walkthroughCollision = enabled;
    this.dirty = true;
  }

  findGroundHeight(footPosition, playerBody = null, searchHeight = 4) {
    if (!this.world) return null;
    const origin = {
      x: footPosition.x,
      y: footPosition.y + searchHeight,
      z: footPosition.z
    };
    const hit = this.world.castRay(
      new this.RAPIER.Ray(origin, { x: 0, y: -1, z: 0 }),
      searchHeight + 8 * this.unitScale,
      true,
      undefined,
      undefined,
      undefined,
      playerBody,
      (collider) => collider.handle === this.studioCollider?.handle
        || this.groundColliderHandles.has(collider.handle)
    );
    return hit ? origin.y - hit.timeOfImpact : null;
  }

  findSafeSpawn(footPosition, physics, playerBody = null) {
    if (!this.world) return null;
    const unit = physics.unitScale;
    const offsets = [{ x: 0, z: 0 }];
    for (const radius of [0.5, 1, 1.5, 2, 3]) {
      for (let index = 0; index < 16; index += 1) {
        const angle = (index / 16) * Math.PI * 2;
        offsets.push({ x: Math.cos(angle) * radius * unit, z: Math.sin(angle) * radius * unit });
      }
    }

    for (const offset of offsets) {
      const candidate = {
        x: footPosition.x + offset.x,
        y: footPosition.y,
        z: footPosition.z + offset.z
      };
      const ground = this.findGroundHeight(candidate, playerBody, Math.max(2 * unit, physics.colliderHeightWorld));
      if (ground === null) continue;

      const bodyPosition = new THREE.Vector3(
        candidate.x,
        ground + physics.colliderHeightWorld * 0.5 + 0.03,
        candidate.z
      );
      if (!this.intersectsPlayer(bodyPosition, physics, playerBody)) return bodyPosition;
    }
    return null;
  }

  intersectsPlayer(bodyPosition, physics, playerBody = null) {
    if (!this.world) return false;
    const shape = new this.RAPIER.Capsule(physics.capsuleHalfHeightWorld, physics.radiusWorld);
    const intersection = this.world.intersectionWithShape(
      { x: bodyPosition.x, y: bodyPosition.y, z: bodyPosition.z },
      { x: 0, y: 0, z: 0, w: 1 },
      shape,
      undefined,
      undefined,
      playerBody
    );
    return Boolean(intersection);
  }

  get colliderCount() {
    return this.colliders.size;
  }

  dispose() {
    if (this.world) this.world.free();
    this.world = null;
    this.studioCollider = null;
    this.colliders.clear();
    this.groundColliderHandles.clear();
    this.dirty = true;
  }
}
