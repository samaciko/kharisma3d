import * as THREE from 'three';
import { CharacterAnimator } from './CharacterAnimator.js';
import { CrowdAgent } from './CrowdAgent.js';

export const CHARACTER_ROLES = [
  { id: 'jamaah', name: 'Jamaah', color: 0x45d6b0 },
  { id: 'penerima-tamu', name: 'Penerima tamu', color: 0x4ea1ff },
  { id: 'keamanan', name: 'Petugas keamanan', color: 0x7c8cff },
  { id: 'konsumsi', name: 'Petugas konsumsi', color: 0xf1bd64 },
  { id: 'pengatur-kursi', name: 'Petugas pengatur tempat duduk', color: 0xc084fc },
  { id: 'pimpinan', name: 'Pimpinan', color: 0xf28cb8 },
  { id: 'tamu-undangan', name: 'Tamu undangan', color: 0xff9f66 }
];

const PLACEHOLDER_GEOMETRY = {
  head: new THREE.SphereGeometry(0.145, 12, 10),
  torso: new THREE.CapsuleGeometry(0.19, 0.48, 4, 10),
  limb: new THREE.CapsuleGeometry(0.055, 0.43, 4, 8),
  skirt: new THREE.CylinderGeometry(0.18, 0.34, 0.82, 12)
};

function createId(index = 0) {
  const random = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `crowd-${random}-${index}`;
}

function clamp(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function vectorFrom(value, fallback = [0, 0, 2]) {
  const source = Array.isArray(value) ? value : [];
  return [
    Number.isFinite(Number(source[0])) ? Number(source[0]) : fallback[0],
    Number.isFinite(Number(source[1])) ? Number(source[1]) : fallback[1],
    Number.isFinite(Number(source[2])) ? Number(source[2]) : fallback[2]
  ];
}

function setLayer(root, layer = 0) {
  root.layers.set(layer);
  root.traverse((object) => object.layers.set(layer));
}

export class CharacterManager {
  constructor(sceneManager, loader, callbacks = {}, options = {}) {
    this.sceneManager = sceneManager;
    this.loader = loader;
    this.callbacks = callbacks;
    this.maxCharacters = Math.max(1, Math.floor(Number(options.maxCharacters) || 100));
    this.batchDepth = 0;
    this.pendingNotification = null;
    this.records = new Map();
    this.selectedId = null;
    this.placeholderSources = new Map();
    this.placeholderMaterials = new Map();
    this.visualQuality = 'high';
    this.animationElapsed = 0;
    this.correction = new THREE.Vector3();
  }

  get list() {
    return [...this.records.values()];
  }

  get selectedRecord() {
    return this.records.get(this.selectedId) || null;
  }

  async import(file, options = {}) {
    const asset = await this.loader.loadFile(file, {
      name: options.name || '',
      onProgress: options.onProgress
    });
    return this.addAsset(asset, options);
  }

  addAsset(asset, options = {}) {
    this.assertCapacity();
    const instance = this.loader.instantiate(asset);
    return this.addRecord(instance.model, instance.animations, {
      assetId: asset.id,
      assetName: asset.name,
      sourceHeight: asset.sourceHeight,
      placeholder: false,
      ...options
    });
  }

  createPlaceholder(role = 'jamaah', options = {}) {
    this.assertCapacity();
    const source = this.getPlaceholderSource(role);
    return this.addRecord(source.clone(true), [], {
      assetId: '',
      assetName: `Placeholder ${this.roleName(role)}`,
      sourceHeight: 1.75,
      placeholder: true,
      role,
      ...options
    });
  }

  addRecord(model, animations, options = {}) {
    this.assertCapacity();
    const id = options.id || createId(this.list.length);
    const root = new THREE.Group();
    root.name = `CROWD_${options.name || `Karakter ${this.list.length + 1}`}`;
    root.userData.isCrowdRoot = true;
    root.userData.crowdCharacterId = id;
    root.add(model);
    setLayer(root, 0);

    const height = clamp(options.height, 1.75, 0.5, 3);
    const sourceHeight = Math.max(Number.isFinite(Number(options.sourceHeight)) ? Number(options.sourceHeight) : height, 0.01);
    const role = CHARACTER_ROLES.some((entry) => entry.id === options.role) ? options.role : 'jamaah';
    const record = {
      id,
      name: String(options.name || `Karakter ${this.list.length + 1}`).slice(0, 80),
      role,
      root,
      model,
      assetId: options.assetId || '',
      assetName: options.assetName || '',
      placeholder: Boolean(options.placeholder),
      missingAsset: options.missingAsset === true,
      runtime: options.runtime === true,
      sourceHeight,
      height,
      scale: height / sourceHeight,
      rotationY: clamp(options.rotationY, 0, -360, 360),
      position: new THREE.Vector3().fromArray(vectorFrom(options.position)),
      visible: options.visible !== false,
      animationSpeed: clamp(options.animationSpeed, 1, 0, 4),
      walkingSpeed: clamp(options.walkingSpeed, 1.35, 0.1, 8),
      navigationMode: ['direct', 'astar', 'manual'].includes(options.navigationMode) ? options.navigationMode : 'astar',
      behavior: String(options.behavior || 'idle'),
      destination: new THREE.Vector3().fromArray(vectorFrom(options.destination, vectorFrom(options.position))),
      lastSafePosition: new THREE.Vector3().fromArray(vectorFrom(options.position)),
      targetWaypointId: String(options.targetWaypointId || ''),
      routeWaypointIds: Array.isArray(options.routeWaypointIds) ? [...options.routeWaypointIds] : [],
      navigation: { status: 'idle', reason: '', version: -1, points: 0 },
      animator: new CharacterAnimator(model, animations)
    };
    record.agent = new CrowdAgent(record, this.sceneManager, {
      onArrive: (arrived) => {
        this.sceneManager.crowdSimulation?.seating?.handleArrival(arrived);
        this.sceneManager.crowdSimulation?.eventFlow?.handleArrival(arrived);
        this.callbacks.onArrive?.(arrived);
        this.notify('arrive');
      },
      onBlocked: (blocked) => {
        this.sceneManager.crowdSimulation?.seating?.handleBlocked(blocked);
        this.sceneManager.crowdSimulation?.eventFlow?.handleBlocked(blocked);
        this.callbacks.onBlocked?.(blocked);
      },
      onStateChange: (record, state) => {
        this.callbacks.onStateChange?.(record, state);
        this.notify('state');
      },
      onReplan: (target) => this.sceneManager.crowdSimulation?.navigation?.planForRecord(target),
      onPathChange: (record) => this.callbacks.onPathChange?.(record)
    });
    record.animator.setSpeed(record.animationSpeed);
    const initialAnimation = options.animation || 'idle';
    if (!record.animator.play(initialAnimation)) record.animator.play(record.animator.clips[0]?.name);
    this.records.set(id, record);
    this.sceneManager.scene.add(root);
    this.applyTransform(record);
    this.applyVisualQuality(record);
    if (!this.selectedId) this.selectedId = id;
    this.notify('create');
    return record;
  }

  duplicate(id = this.selectedId, options = {}) {
    const source = this.records.get(id);
    if (!source) return null;
    this.assertCapacity();
    const asset = source.placeholder || source.missingAsset ? null : this.loader.get(source.assetId);
    if (!source.placeholder && !source.missingAsset && !asset) return null;
    const model = asset ? this.loader.instantiate(asset).model : source.model.clone(true);
    return this.addRecord(model, asset?.animations || [], {
      name: `${source.name} Copy`,
      role: source.role,
      assetId: source.assetId,
      assetName: source.assetName,
      sourceHeight: source.sourceHeight,
      placeholder: source.placeholder,
      missingAsset: source.missingAsset,
      runtime: source.runtime,
      height: source.height,
      rotationY: source.rotationY,
      position: source.position.clone().add(new THREE.Vector3(0.75, 0, 0.75)).toArray(),
      visible: source.visible,
      animationSpeed: source.animationSpeed,
      walkingSpeed: source.walkingSpeed,
      navigationMode: source.navigationMode,
      behavior: source.behavior,
      destination: source.destination.toArray(),
      animation: source.animator.currentClip || 'idle',
      ...options
    });
  }

  remove(id = this.selectedId) {
    const record = this.records.get(id);
    if (!record) return false;
    this.sceneManager.crowdSimulation?.seating?.release(record, { silent: true });
    record.animator.dispose();
    record.root.clear();
    record.root.removeFromParent();
    this.sceneManager.crowdSimulation?.navigation?.updatePathVisual(record.id, []);
    this.loader.release(this.loader.get(record.assetId));
    this.records.delete(id);
    this.sceneManager.crowdSimulation?.eventFlow?.forget(id);
    this.sceneManager.cameraStudio?.cameraManager?.handleCrowdTargetRemoved?.(id);
    this.sceneManager.walkthroughManager?.interactionManager?.handleCrowdTargetRemoved?.(id);
    if (this.selectedId === id) this.selectedId = this.list[0]?.id || null;
    this.notify('remove');
    return true;
  }

  clear() {
    for (const id of [...this.records.keys()]) this.remove(id);
    this.selectedId = null;
  }

  select(id) {
    if (!this.records.has(id)) return false;
    this.selectedId = id;
    this.callbacks.onSelect?.(id, this.records.get(id));
    this.notify('select');
    return true;
  }

  updateSettings(id, updates = {}) {
    const record = this.records.get(id);
    if (!record) return false;
    if (typeof updates.name === 'string' && updates.name.trim()) {
      record.name = updates.name.trim().slice(0, 80);
      record.root.name = `CROWD_${record.name}`;
    }
    if (CHARACTER_ROLES.some((role) => role.id === updates.role)) {
      record.role = updates.role;
      if (record.placeholder) this.applyPlaceholderRole(record);
    }
    if ('height' in updates) {
      record.height = clamp(updates.height, record.height, 0.5, 3);
      record.scale = record.height / record.sourceHeight;
    }
    if ('scale' in updates) {
      record.scale = clamp(updates.scale, record.scale, 0.05, 10);
      record.height = record.sourceHeight * record.scale;
    }
    if ('rotationY' in updates) record.rotationY = clamp(updates.rotationY, record.rotationY, -360, 360);
    if (Array.isArray(updates.position)) {
      record.position.fromArray(vectorFrom(updates.position, record.position.toArray()));
      record.lastSafePosition.copy(record.position);
      if (record.behavior === 'idle') record.destination.copy(record.position);
      record.agent.syncPosition();
      this.applyTransform(record);
    }
    if (Array.isArray(updates.destination)) {
      record.agent.setDestination(vectorFrom(updates.destination, record.destination.toArray()), updates.behavior || record.behavior);
    }
    if ('visible' in updates) {
      record.visible = updates.visible !== false;
      if (!record.visible) {
        this.sceneManager.cameraStudio?.cameraManager?.handleCrowdTargetHidden?.(id);
      }
    }
    if ('walkingSpeed' in updates) record.walkingSpeed = clamp(updates.walkingSpeed, record.walkingSpeed, 0.1, 8);
    if (['direct', 'astar', 'manual'].includes(updates.navigationMode)) {
      record.navigationMode = updates.navigationMode;
      record.agent.clearPath('pending');
      if (record.behavior !== 'idle') this.sceneManager.crowdSimulation?.navigation?.planForRecord(record);
    }
    if ('behavior' in updates) record.agent.setBehavior(String(updates.behavior));
    if ('animationSpeed' in updates) {
      record.animationSpeed = clamp(updates.animationSpeed, record.animationSpeed, 0, 4);
      record.animator.setSpeed(record.animationSpeed);
    }
    if ('animation' in updates) {
      const requested = String(updates.animation);
      if (requested === 'sitting') record.animator.playSitting();
      else record.animator.play(requested);
    }
    this.applyTransform(record);
    this.notify('update');
    return true;
  }

  replaceModel(id, assetId) {
    const record = this.records.get(id);
    const asset = this.loader.get(assetId);
    if (!record || !asset || asset.status !== 'ready') return false;
    return this.attachAsset(record, asset);
  }

  relinkAsset(assetId, asset) {
    if (!asset || asset.status !== 'ready') return 0;
    let restored = 0;
    for (const record of this.records.values()) {
      if (record.assetId !== assetId) continue;
      this.attachAsset(record, asset);
      restored += 1;
    }
    return restored;
  }

  attachAsset(record, asset) {
    const instance = this.loader.instantiate(asset);
    record.animator.dispose();
    if (record.assetId !== asset.id) this.loader.release(this.loader.get(record.assetId));
    record.root.remove(record.model);
    record.model = instance.model;
    record.root.add(record.model);
    setLayer(record.root, 0);
    record.assetId = asset.id;
    record.assetName = asset.name;
    record.placeholder = false;
    record.missingAsset = false;
    record.sourceHeight = asset.sourceHeight;
    record.scale = record.height / record.sourceHeight;
    record.animator = new CharacterAnimator(record.model, asset.animations);
    record.animator.setSpeed(record.animationSpeed);
    record.animator.play('idle');
    this.applyTransform(record);
    this.applyVisualQuality(record);
    this.notify('replace');
    return true;
  }

  applyTransform(record) {
    record.root.position.copy(record.position);
    record.root.rotation.set(0, THREE.MathUtils.degToRad(record.rotationY), 0);
    record.root.scale.setScalar(record.scale);
    record.root.visible = record.visible;
  }

  update(delta, { fast = false } = {}) {
    const records = [...this.records.values()];
    const visibleRecords = records
      .filter((record) => record.visible)
      .sort((first, second) => (first.eventFlow?.priority || 5) - (second.eventFlow?.priority || 5));
    const simulationDelta = Math.min(delta, fast ? 0.25 : 0.1);
    const maximumSubstep = fast ? 0.05 : 0.015;
    const substeps = Math.max(1, Math.ceil(simulationDelta / maximumSubstep));
    for (let step = 0; step < substeps; step += 1) {
      for (const record of visibleRecords) record.agent.update(simulationDelta / substeps, visibleRecords);
      this.resolveCrowdCollisions(visibleRecords);
    }
    for (const record of visibleRecords) {
      const distance = record.root.position.distanceTo(this.sceneManager.camera.position);
      const maximumDistance = this.visualQuality === 'high' ? 65 : this.visualQuality === 'medium' ? 45 : 25;
      if (records.length <= 25 || distance <= maximumDistance || record.id === this.selectedId) record.animator.update(delta);
    }
    this.recoverPositions(records);
  }

  recoverPositions(records) {
    const pathfinder = this.sceneManager.crowdSimulation?.navigation?.pathfinder;
    for (const record of records) {
      const position = record.root.position;
      if (![position.x, position.y, position.z].every(Number.isFinite)) {
        position.copy(record.lastSafePosition);
        record.position.copy(position);
        if (![record.destination.x, record.destination.y, record.destination.z].every(Number.isFinite)) {
          record.destination.copy(position);
        }
        record.agent.syncPosition();
        this.applyTransform(record);
      }
      if (record.seating?.status !== 'seated' && pathfinder?.blocked.length) {
        const index = pathfinder.worldToCell(position);
        if (!pathfinder.isWalkableIndex(index)) {
          const safe = pathfinder.nearestWalkable(position);
          if (safe) {
            position.copy(safe);
            record.position.copy(position);
            record.agent.syncPosition();
            this.applyTransform(record);
          }
        }
      }
      record.lastSafePosition.copy(position);
    }
  }

  setVisualQuality(quality) {
    this.visualQuality = ['high', 'medium', 'low'].includes(quality) ? quality : 'high';
    this.animationElapsed = 0;
    for (const record of this.records.values()) this.applyVisualQuality(record);
    return this.visualQuality;
  }

  applyVisualQuality(record) {
    record.root.traverse((object) => {
      if (!object.isMesh) return;
      object.castShadow = this.visualQuality === 'high';
      object.receiveShadow = this.visualQuality === 'high';
    });
  }

  resolveCrowdCollisions(records) {
    for (let iteration = 0; iteration < 2; iteration += 1) {
      for (let firstIndex = 0; firstIndex < records.length; firstIndex += 1) {
        const first = records[firstIndex];
        for (let secondIndex = firstIndex + 1; secondIndex < records.length; secondIndex += 1) {
          const second = records[secondIndex];
          const offsetX = first.root.position.x - second.root.position.x;
          const offsetZ = first.root.position.z - second.root.position.z;
          const minimum = Math.max(first.agent.separationDistance, second.agent.separationDistance);
          const distanceSquared = offsetX * offsetX + offsetZ * offsetZ;
          if (distanceSquared >= minimum * minimum) continue;
          const firstSeated = first.seating?.status === 'seated';
          const secondSeated = second.seating?.status === 'seated';
          if (firstSeated && secondSeated) continue;
          const distance = Math.sqrt(distanceSquared);
          const normalX = distance > 0.0001 ? offsetX / distance : (first.id < second.id ? -1 : 1);
          const normalZ = distance > 0.0001 ? offsetZ / distance : 0;
          const overlap = minimum - distance;
          if (firstSeated) this.applySeparationCorrection(second, -normalX * overlap, -normalZ * overlap);
          else if (secondSeated) this.applySeparationCorrection(first, normalX * overlap, normalZ * overlap);
          else {
            this.applySeparationCorrection(first, normalX * overlap * 0.5, normalZ * overlap * 0.5);
            this.applySeparationCorrection(second, -normalX * overlap * 0.5, -normalZ * overlap * 0.5);
          }
        }
      }
    }
  }

  applySeparationCorrection(record, x, z) {
    if (record.seating?.status === 'seated') return;
    this.correction.set(x, 0, z);
    if (this.correction.lengthSq() < 0.000001 || record.agent.checkObstacle(record.root.position, this.correction)) return;
    record.root.position.add(this.correction);
    record.position.copy(record.root.position);
  }

  serialize() {
    return this.list.filter((record) => !record.runtime).map((record) => ({
      id: record.id,
      name: record.name,
      role: record.role,
      assetId: record.assetId,
      assetName: record.assetName,
      placeholder: record.placeholder,
      missingAsset: record.missingAsset,
      sourceHeight: record.sourceHeight,
      height: record.height,
      scale: record.scale,
      rotationY: record.rotationY,
      position: record.position.toArray(),
      destination: record.destination.toArray(),
      visible: record.visible,
      animationSpeed: record.animationSpeed,
      walkingSpeed: record.walkingSpeed,
      navigationMode: record.navigationMode,
      behavior: record.behavior,
      animation: record.animator.currentClip || 'idle',
      seating: record.seating ? {
        pointId: record.seating.pointId,
        areaId: record.seating.areaId,
        approach: Array.isArray(record.seating.approach) ? [...record.seating.approach] : null,
        status: record.seating.status,
        fallback: record.seating.fallback || ''
      } : null
    }));
  }

  restore(items = []) {
    this.clear();
    const seen = new Set();
    for (const snapshot of Array.isArray(items) ? items.slice(0, this.maxCharacters) : []) {
      if (!snapshot || typeof snapshot !== 'object' || !snapshot.id || seen.has(snapshot.id)) continue;
      seen.add(snapshot.id);
      const asset = snapshot.assetId ? this.loader.get(snapshot.assetId) : null;
      const position = vectorFrom(snapshot.position);
      const options = {
        id: String(snapshot.id),
        name: snapshot.name,
        role: snapshot.role,
        assetId: String(snapshot.assetId || ''),
        assetName: String(snapshot.assetName || ''),
        sourceHeight: snapshot.sourceHeight,
        height: snapshot.height,
        rotationY: snapshot.rotationY,
        position,
        destination: vectorFrom(snapshot.destination, position),
        visible: snapshot.visible,
        animationSpeed: snapshot.animationSpeed,
        walkingSpeed: snapshot.walkingSpeed,
        navigationMode: snapshot.navigationMode,
        behavior: snapshot.behavior,
        animation: snapshot.animation,
        runtime: false
      };
      const record = asset?.status === 'ready'
        ? this.addAsset(asset, options)
        : this.createPlaceholder(snapshot.role, {
          ...options,
          placeholder: true,
          missingAsset: Boolean(snapshot.assetId)
        });
      record.agent.setBehavior(snapshot.behavior || 'idle');
      if (snapshot.seating) this.sceneManager.crowdSimulation?.seating?.restoreAssignment(record, snapshot.seating);
    }
    return this.list.length;
  }

  getRecord(object) {
    let current = object;
    while (current) {
      if (current.userData?.crowdCharacterId) return this.records.get(current.userData.crowdCharacterId) || null;
      current = current.parent;
    }
    return null;
  }

  roleName(id) {
    return CHARACTER_ROLES.find((role) => role.id === id)?.name || 'Jamaah';
  }

  dispose() {
    this.clear();
    for (const material of this.placeholderMaterials.values()) material.dispose();
    this.placeholderMaterials.clear();
    this.placeholderSources.clear();
    for (const geometry of Object.values(PLACEHOLDER_GEOMETRY)) geometry.dispose();
  }

  assertCapacity() {
    if (this.records.size < this.maxCharacters) return;
    throw new Error(`Batas perangkat ${this.maxCharacters} karakter tercapai. Kurangi jumlah sebelum menambah karakter.`);
  }

  batch(callback) {
    this.batchDepth += 1;
    try {
      return callback();
    } finally {
      this.batchDepth -= 1;
      if (this.batchDepth === 0 && this.pendingNotification) {
        const reason = this.pendingNotification;
        this.pendingNotification = null;
        this.notify(reason);
      }
    }
  }

  notify(reason) {
    if (this.batchDepth > 0) {
      this.pendingNotification = reason;
      return;
    }
    this.callbacks.onChange?.(reason, this);
  }

  getPlaceholderSource(role) {
    if (this.placeholderSources.has(role)) return this.placeholderSources.get(role);
    const definition = CHARACTER_ROLES.find((entry) => entry.id === role) || CHARACTER_ROLES[0];
    const material = new THREE.MeshStandardMaterial({ color: definition.color, roughness: 0.82, metalness: 0.02 });
    this.placeholderMaterials.set(role, material);
    const group = new THREE.Group();
    group.name = `PLACEHOLDER_${definition.id}`;
    group.userData.isPlaceholder = true;

    const addMesh = (geometry, position, rotationZ = 0) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...position);
      mesh.rotation.z = rotationZ;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };

    if (role === 'jamaah' || role === 'pimpinan' || role === 'tamu-undangan') {
      addMesh(PLACEHOLDER_GEOMETRY.skirt, [0, 0.67, 0]);
      addMesh(PLACEHOLDER_GEOMETRY.torso, [0, 1.08, 0]);
    } else {
      addMesh(PLACEHOLDER_GEOMETRY.torso, [0, 1.03, 0]);
      addMesh(PLACEHOLDER_GEOMETRY.limb, [-0.105, 0.36, 0]);
      addMesh(PLACEHOLDER_GEOMETRY.limb, [0.105, 0.36, 0]);
    }
    addMesh(PLACEHOLDER_GEOMETRY.head, [0, 1.58, 0]);
    addMesh(PLACEHOLDER_GEOMETRY.limb, [-0.27, 1.02, 0], -0.12);
    addMesh(PLACEHOLDER_GEOMETRY.limb, [0.27, 1.02, 0], 0.12);
    this.placeholderSources.set(role, group);
    return group;
  }

  applyPlaceholderRole(record) {
    const replacement = this.getPlaceholderSource(record.role);
    this.placeholderSources.set(record.role, replacement);
    record.model.clear();
    for (const child of replacement.children) record.model.add(child.clone());
  }
}
