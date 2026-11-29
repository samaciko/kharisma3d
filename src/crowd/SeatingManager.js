import * as THREE from 'three';

const MAX_VISUAL_POINTS = 512;
const CHAIR_NAME = /(kursi|chair|bench|bangku)/i;
const CHAIR_SEAT_NAME = /(dudukan|seat|cushion|jok)/i;
const CHAIR_BACK_NAME = /(pegangan|backrest|sandaran|back)/i;
const CARPET_NAME = /(karpet|carpet|rug)/i;
const STAGE_NAME = /(panggung|stage)/i;

function createId(prefix) {
  const suffix = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${suffix}`;
}

function finite(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function vectorFrom(value, fallback = [0, 0, 0]) {
  return [0, 1, 2].map((index) => (
    Number.isFinite(Number(value?.[index])) ? Number(value[index]) : fallback[index]
  ));
}

function deterministicId(prefix, label, position, seenIds) {
  const slug = String(label || prefix)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28) || prefix;
  const x = Math.round((Number(position?.x) || 0) * 100);
  const y = Math.round((Number(position?.y) || 0) * 100);
  const z = Math.round((Number(position?.z) || 0) * 100);
  const base = `${prefix}-${slug}-${x}_${y}_${z}`;
  let candidate = base;
  let suffix = 2;
  while (seenIds.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  seenIds.add(candidate);
  return candidate;
}

export class SeatingManager {
  constructor(sceneManager, { onChange, onNotice } = {}) {
    this.sceneManager = sceneManager;
    this.onChange = onChange;
    this.onNotice = onNotice;
    this.areas = [];
    this.chairs = [];
    this.points = [];
    this.assignments = new Map();
    this.showPoints = true;
    this.fallbackNotified = false;
    this.group = new THREE.Group();
    this.group.name = 'CROWD_SEATING';
    this.group.visible = false;
    this.sceneManager.scene.add(this.group);

    const ring = new THREE.RingGeometry(0.1, 0.16, 16);
    ring.rotateX(-Math.PI / 2);
    this.ringGeometry = ring;
    this.pointMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    this.pointMesh = new THREE.InstancedMesh(this.ringGeometry, this.pointMaterial, MAX_VISUAL_POINTS);
    this.pointMesh.count = 0;
    this.pointMesh.frustumCulled = false;
    this.pointMesh.renderOrder = 18;
    this.group.add(this.pointMesh);

    this.arrowGeometry = new THREE.ConeGeometry(0.045, 0.13, 6);
    this.arrowMesh = new THREE.InstancedMesh(this.arrowGeometry, this.pointMaterial, MAX_VISUAL_POINTS);
    this.arrowMesh.count = 0;
    this.arrowMesh.frustumCulled = false;
    this.arrowMesh.renderOrder = 18;
    this.group.add(this.arrowMesh);
    this.dummy = new THREE.Object3D();
    this.color = new THREE.Color();
    this.up = new THREE.Vector3(0, 1, 0);
  }

  get selectedAreaId() {
    return this.areas[0]?.id || null;
  }

  rebuild() {
    this.areas = this.areas.filter((area) => area.source === 'manual');
    this.chairs = [];
    this.detectChairs();
    this.detectCarpets();
    this.generatePoints();
    this.onChange?.('seating');
    return this.stats;
  }

  detectChairs() {
    const found = new Map();
    for (const root of this.sceneManager.modelRoots) {
      root.traverse((object) => {
        if (!object.isMesh || !object.geometry) return;
        const name = `${object.name} ${object.parent?.name || ''}`;
        if (!CHAIR_NAME.test(name) || CHAIR_BACK_NAME.test(object.name) || /(kaki|leg)/i.test(object.name)) return;
        if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
        const box = object.geometry.boundingBox.clone().applyMatrix4(object.matrixWorld);
        const size = box.getSize(new THREE.Vector3());
        const isNamedSeat = CHAIR_SEAT_NAME.test(object.name);
        const plausibleSeat = size.x >= 0.3 && size.x <= 1.8 && size.z >= 0.25 && size.z <= 1.4 && size.y <= 0.4;
        if (!isNamedSeat && !plausibleSeat) return;
        const group = object.parent;
        const key = group?.uuid || object.uuid;
        const existing = found.get(key);
        if (existing && (!isNamedSeat || existing.explicit)) return;
        const center = box.getCenter(new THREE.Vector3());
        found.set(key, {
          key,
          object,
          group,
          box,
          size,
          center,
          explicit: isNamedSeat,
          sourceName: group?.name || object.name
        });
      });
    }

    const areaMap = new Map();
    const seenChairIds = new Set();
    for (const chair of found.values()) {
      const leader = /(pimpinan|leader|vip)/i.test(chair.sourceName);
      const areaId = leader ? 'seating-leader' : 'seating-chairs';
      if (!areaMap.has(areaId)) {
        areaMap.set(areaId, {
          id: areaId,
          name: leader ? 'Area kursi pimpinan' : 'Kursi individual',
          type: 'chairs',
          source: 'model',
          enabled: true,
          center: new THREE.Vector3(),
          width: 0,
          depth: 0,
          rows: 0,
          cols: 0,
          spacing: 0.8,
          capacity: 0,
          facing: 0
        });
      }
      const direction = new THREE.Vector3(0, 0, 1);
      if (chair.group) {
        let backCenter = null;
        chair.group.traverse((child) => {
          if (child === chair.object || !child.isMesh || backCenter || !CHAIR_BACK_NAME.test(child.name)) return;
          if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
          backCenter = child.geometry.boundingBox.clone().applyMatrix4(child.matrixWorld).getCenter(new THREE.Vector3());
        });
        if (backCenter) {
          direction.subVectors(chair.center, backCenter);
          direction.y = 0;
        }
      }
      if (direction.lengthSq() < 0.001) direction.set(0, 0, 1);
      direction.normalize();
      const floorY = this.sceneManager.crowdSimulation?.navigation?.pathfinder.baseY
        ?? Math.max(0, chair.box.min.y + 0.02);
      const position = new THREE.Vector3(chair.center.x, floorY, chair.center.z);
      const approachDistance = Math.max(0.5, Math.min(0.9, chair.size.z * 0.85 + 0.15));
      const sideDistance = Math.max(0.5, chair.size.x * 0.5 + 0.4);
      const approaches = [
        position.clone().addScaledVector(direction, approachDistance),
        position.clone().addScaledVector(direction, -approachDistance),
        position.clone().add(new THREE.Vector3(sideDistance, 0, 0)),
        position.clone().add(new THREE.Vector3(-sideDistance, 0, 0))
      ];
      const host = chair.group || chair.object;
      const existingId = host?.userData?.crowdChairId;
      const chairId = existingId && !seenChairIds.has(existingId)
        ? (seenChairIds.add(existingId), existingId)
        : deterministicId('chair', chair.sourceName, position, seenChairIds);
      if (host) host.userData.crowdChairId = chairId;
      this.chairs.push({
        id: chairId,
        areaId,
        type: 'chair',
        name: chair.sourceName,
        position,
        surfaceY: chair.box.max.y,
        approach: approaches[0],
        approaches,
        facing: direction,
        occupiedBy: null,
        enabled: true
      });
    }

    for (const [id, area] of areaMap) {
      const chairs = this.chairs.filter((chair) => chair.areaId === id);
      const bounds = new THREE.Box3();
      for (const chair of chairs) bounds.expandByPoint(chair.position);
      if (!bounds.isEmpty()) {
        area.center.copy(bounds.getCenter(new THREE.Vector3()));
        const size = bounds.getSize(new THREE.Vector3());
        area.width = size.x;
        area.depth = size.z;
      }
      this.areas.push(area);
    }
  }

  detectCarpets() {
    const seenCarpetIds = new Set(this.areas.map((area) => area.id));
    for (const root of this.sceneManager.modelRoots) {
      root.traverse((object) => {
        if (!object.isMesh || !object.geometry || !CARPET_NAME.test(object.name)) return;
        const context = `${object.name} ${object.parent?.name || ''}`;
        if (STAGE_NAME.test(context)) return;
        if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
        const box = object.geometry.boundingBox.clone().applyMatrix4(object.matrixWorld);
        const size = box.getSize(new THREE.Vector3());
        if (size.x < 0.5 || size.z < 0.5) return;
        const center = box.getCenter(new THREE.Vector3());
        const existingId = object.userData?.crowdCarpetId;
        const carpetId = existingId && !seenCarpetIds.has(existingId)
          ? (seenCarpetIds.add(existingId), existingId)
          : deterministicId('area-model', object.name, center, seenCarpetIds);
        object.userData.crowdCarpetId = carpetId;
        this.areas.push({
          id: carpetId,
          name: object.name,
          type: 'carpet',
          source: 'model',
          enabled: true,
          center: new THREE.Vector3(center.x, box.max.y, center.z),
          width: size.x,
          depth: size.z,
          surfaceY: box.max.y,
          rows: 0,
          cols: 0,
          spacing: 0.8,
          capacity: 0,
          facing: 0,
          minX: box.min.x,
          maxX: box.max.x,
          minZ: box.min.z,
          maxZ: box.max.z
        });
      });
    }
  }

  addArea(options = {}) {
    const bounds = this.sceneManager.getModelBounds();
    const fallback = bounds.isEmpty() ? new THREE.Vector3(0, 0, 3.8) : new THREE.Vector3(
      (bounds.min.x + bounds.max.x) * 0.5,
      this.sceneManager.crowdSimulation?.navigation?.pathfinder.baseY || 0,
      bounds.max.z - 1.1
    );
    const area = {
      id: createId('area'),
      name: String(options.name || `Area karpet ${this.areas.filter((item) => item.type === 'carpet').length + 1}`).slice(0, 80),
      type: 'carpet',
      source: 'manual',
      enabled: true,
      center: options.center?.isVector3
        ? new THREE.Vector3().fromArray(vectorFrom(options.center.toArray(), fallback.toArray()))
        : new THREE.Vector3().fromArray(vectorFrom(options.center, fallback.toArray())),
      width: finite(options.width, Math.min(4, Math.max(1.5, bounds.isEmpty() ? 4 : bounds.max.x - bounds.min.x - 2)), 0.5, 60),
      depth: finite(options.depth, 1.4, 0.5, 60),
      surfaceY: finite(options.surfaceY, fallback.y + 0.02, -100, 100),
      rows: Math.floor(finite(options.rows, 0, 0, 100)),
      cols: Math.floor(finite(options.cols, 0, 0, 100)),
      spacing: finite(options.spacing, 0.8, 0.35, 5),
      capacity: Math.floor(finite(options.capacity, 0, 0, MAX_VISUAL_POINTS)),
      facing: finite(options.facing, 0, -360, 360)
    };
    this.updateAreaBounds(area);
    this.areas.push(area);
    this.generatePoints();
    this.onChange?.('seating');
    return area;
  }

  updateArea(id, updates = {}) {
    const area = this.areas.find((item) => item.id === id);
    if (!area) return false;
    if ('enabled' in updates && updates.enabled !== area.enabled && updates.enabled === false) {
      this.sceneManager.crowdSimulation?.eventFlow?.handleSeatingRemoved(id);
    }
    if (typeof updates.name === 'string' && updates.name.trim()) area.name = updates.name.trim().slice(0, 80);
    if (typeof updates.enabled === 'boolean') area.enabled = updates.enabled;
    if (updates.center?.isVector3 && [updates.center.x, updates.center.y, updates.center.z].every(Number.isFinite)) area.center.copy(updates.center);
    else if (Array.isArray(updates.center)) area.center.fromArray(vectorFrom(updates.center, area.center.toArray()));
    if ('width' in updates) area.width = finite(updates.width, area.width, 0.5, 60);
    if ('depth' in updates) area.depth = finite(updates.depth, area.depth, 0.5, 60);
    if ('surfaceY' in updates) area.surfaceY = finite(updates.surfaceY, area.surfaceY, -100, 100);
    if ('spacing' in updates) area.spacing = finite(updates.spacing, area.spacing, 0.35, 5);
    if ('facing' in updates) area.facing = finite(updates.facing, area.facing, -360, 360);
    if ('rows' in updates) area.rows = Math.floor(finite(updates.rows, area.rows, 0, 100));
    if ('cols' in updates) area.cols = Math.floor(finite(updates.cols, area.cols, 0, 100));
    if ('capacity' in updates) area.capacity = Math.floor(finite(updates.capacity, area.capacity, 0, MAX_VISUAL_POINTS));
    this.updateAreaBounds(area);
    this.generatePoints();
    this.onChange?.('seating');
    return true;
  }

  updateAreaBounds(area) {
    area.minX = area.center.x - area.width * 0.5;
    area.maxX = area.center.x + area.width * 0.5;
    area.minZ = area.center.z - area.depth * 0.5;
    area.maxZ = area.center.z + area.depth * 0.5;
  }

  removeArea(id) {
    const area = this.areas.find((item) => item.id === id);
    if (!area || area.type === 'chairs') return false;
    this.sceneManager.crowdSimulation?.eventFlow?.handleSeatingRemoved(id);
    this.sceneManager.crowdSimulation?.schedule?.handleSeatingRemoved?.(id);
    this.areas = this.areas.filter((item) => item.id !== id);
    this.generatePoints();
    this.onChange?.('seating');
    return true;
  }

  generatePoints() {
    this.points = this.chairs.filter((chair) => chair.enabled).map((chair) => ({ ...chair, occupiedBy: null }));
    const pathfinder = this.sceneManager.crowdSimulation?.navigation?.pathfinder;
    for (const area of this.areas) {
      if (!area.enabled || area.type !== 'carpet') continue;
      this.updateAreaBounds(area);
      const margin = Math.min(0.35, area.width * 0.2, area.depth * 0.2);
      const usableWidth = Math.max(0, area.width - margin * 2);
      const usableDepth = Math.max(0, area.depth - margin * 2);
      const cols = area.cols > 0 ? area.cols : Math.max(1, Math.floor(usableWidth / area.spacing) + 1);
      const rows = area.rows > 0 ? area.rows : Math.max(1, Math.floor(usableDepth / area.spacing) + 1);
      const limit = area.capacity > 0 ? Math.min(area.capacity, MAX_VISUAL_POINTS) : MAX_VISUAL_POINTS;
      const yaw = THREE.MathUtils.degToRad(area.facing);
      const facing = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      let created = 0;
      for (let row = 0; row < rows && created < limit; row += 1) {
        for (let col = 0; col < cols && created < limit; col += 1) {
          const x = area.minX + margin + (cols === 1 ? usableWidth * 0.5 : usableWidth * col / (cols - 1));
          const z = area.minZ + margin + (rows === 1 ? usableDepth * 0.5 : usableDepth * row / (rows - 1));
          if (pathfinder?.blocked.length && pathfinder.isBlockedPoint(x, z)) continue;
          const position = new THREE.Vector3(x, area.surfaceY, z);
          this.points.push({
            id: `${area.id}:${row}:${col}`,
            areaId: area.id,
            type: 'carpet',
            name: `${area.name} ${row + 1}-${col + 1}`,
            position,
            surfaceY: area.surfaceY,
            approach: position.clone(),
            facing: facing.clone(),
            occupiedBy: null,
            enabled: true
          });
          created += 1;
        }
      }
    }
    this.reconcileAssignments();
    this.refreshVisuals();
  }

  reconcileAssignments() {
    const records = this.sceneManager.crowdSimulation?.characters?.list || [];
    this.assignments.clear();
    for (const record of records) {
      const seating = record.seating;
      if (!seating?.pointId) {
        if (seating) this.invalidateSeat(record, 'Referensi tempat duduk tidak tersedia.');
        continue;
      }
      const point = this.points.find((item) => item.id === seating.pointId);
      const area = this.areas.find((item) => item.id === seating.areaId);
      if (!point || !area?.enabled || point.occupiedBy) {
        this.invalidateSeat(record, 'Kursi atau area tempat duduk sudah dihapus, dinonaktifkan, atau dipakai karakter lain.');
        continue;
      }
      point.occupiedBy = record.id;
      this.assignments.set(record.id, point.id);
      seating.areaId = point.areaId;
      if (seating.status === 'seated') {
        this.seatRecord(record, point);
      } else if (seating.status === 'approaching') {
        const pathfinder = this.sceneManager.crowdSimulation?.navigation?.pathfinder;
        const approaches = point.approaches || [point.approach];
        const saved = Array.isArray(seating.approach) && seating.approach.length >= 3
          && seating.approach.every((value) => Number.isFinite(Number(value)))
          ? new THREE.Vector3().fromArray(seating.approach)
          : null;
        const approach = saved && saved.distanceToSquared(point.position) <= 4
          && pathfinder?.isWalkableIndex(pathfinder.worldToCell(saved))
          ? saved
          : approaches.find((candidate) => pathfinder?.isWalkableIndex(pathfinder.worldToCell(candidate)));
        if (!approach) {
          this.invalidateSeat(record, 'Tidak ada titik pendekatan tempat duduk yang dapat dilalui.');
          continue;
        }
        seating.approach = approach.toArray();
        record.agent.setDestination(approach, 'go-to-seat');
      } else {
        this.invalidateSeat(record, 'Status tempat duduk tidak dapat dipulihkan.');
      }
    }
    for (const point of this.points) {
      if (point.occupiedBy && !records.some((record) => record.id === point.occupiedBy && record.seating?.pointId === point.id)) {
        point.occupiedBy = null;
      }
    }
  }

  seatRecord(record, point) {
    delete record.seatingRecovery;
    record.root.position.copy(point.position);
    record.position.copy(point.position);
    record.destination.copy(point.position);
    record.rotationY = THREE.MathUtils.radToDeg(Math.atan2(point.facing.x, point.facing.z));
    record.behavior = 'idle';
    record.agent.destination.copy(point.position);
    record.agent.velocity.set(0, 0, 0);
    record.agent.clearPath('idle');
    record.agent.setState('seated');
    record.animator.playSitting();
    record.seating.status = 'seated';
    record.seating.fallback = record.animator.fallback || (!record.animator.hasSitting
      ? 'Animasi Sitting tidak tersedia; karakter tetap berdiri sebagai fallback.'
      : '');
    record.navigation = { status: 'seated', reason: '', version: record.navigation?.version || 0, points: 0 };
    this.sceneManager.crowdSimulation?.characters?.applyTransform(record);
  }

  invalidateSeat(record, reason) {
    const seating = record.seating;
    if (!seating) return;
    for (const point of this.points) {
      if (point.occupiedBy === record.id) point.occupiedBy = null;
    }
    this.assignments.delete(record.id);
    const wasSeated = seating.status === 'seated';
    const pathfinder = this.sceneManager.crowdSimulation?.navigation?.pathfinder;
    const savedApproach = Array.isArray(seating.approach)
      && seating.approach.length >= 3
      && seating.approach.every((value) => Number.isFinite(Number(value)))
      ? new THREE.Vector3().fromArray(seating.approach)
      : null;
    delete record.seating;
    record.targetWaypointId = '';
    record.routeWaypointIds = [];
    record.seatingRecovery = { status: 'seat_lost', reason };

    if (wasSeated) {
      record.animator.play('idle');
      const walkableApproach = savedApproach && pathfinder?.blocked.length
        ? (pathfinder.isWalkableIndex(pathfinder.worldToCell(savedApproach)) ? savedApproach : null)
        : savedApproach;
      const fallbackPos = walkableApproach
        || (pathfinder?.blocked.length ? pathfinder.nearestWalkable(record.root.position) : null)
        || ([record.lastSafePosition?.x, record.lastSafePosition?.y, record.lastSafePosition?.z].every(Number.isFinite)
          ? record.lastSafePosition
          : null);
      if (fallbackPos && [fallbackPos.x, fallbackPos.y, fallbackPos.z].every(Number.isFinite)) {
        record.root.position.copy(fallbackPos);
        record.position.copy(fallbackPos);
        record.destination.copy(fallbackPos);
        record.lastSafePosition?.copy(fallbackPos);
        record.agent.destination.copy(fallbackPos);
      }
      this.sceneManager.crowdSimulation?.characters?.applyTransform(record);
    } else if ([record.root.position.x, record.root.position.y, record.root.position.z].every(Number.isFinite)) {
      record.destination.copy(record.root.position);
      record.agent.destination.copy(record.root.position);
    }

    record.agent.setBehavior('idle');
    record.navigation = { status: 'seat_invalid', reason, version: record.navigation?.version || 0, points: 0 };
    this.sceneManager.crowdSimulation?.navigation?.updatePathVisual(record.id, []);
    const state = record.eventFlow;
    const flow = this.sceneManager.crowdSimulation?.eventFlow?.flows.find((entry) => entry.id === state?.flowId);
    if (state?.status === 'active' && flow) this.sceneManager.crowdSimulation.eventFlow.failRecord(record, flow, reason);
  }

  restoreAssignment(record, snapshot) {
    if (!record || !snapshot || typeof snapshot !== 'object') return false;
    const point = this.points.find((item) => item.id === snapshot.pointId);
    const area = this.areas.find((item) => item.id === snapshot.areaId);
    if (!point || !area?.enabled || (point.occupiedBy && point.occupiedBy !== record.id)) {
      record.seating = {
        pointId: String(snapshot.pointId || ''),
        areaId: String(snapshot.areaId || ''),
        approach: Array.isArray(snapshot.approach) ? [...snapshot.approach] : null,
        status: snapshot.status === 'seated' ? 'seated' : 'approaching'
      };
      this.invalidateSeat(record, 'Tempat duduk tersimpan tidak tersedia setelah proyek dibuka.');
      return false;
    }
    delete record.seatingRecovery;
    point.occupiedBy = record.id;
    this.assignments.set(record.id, point.id);
    record.seating = {
      pointId: point.id,
      areaId: point.areaId,
      approach: Array.isArray(snapshot.approach) ? [...snapshot.approach] : point.approach?.toArray(),
      status: snapshot.status === 'seated' ? 'seated' : 'approaching',
      fallback: String(snapshot.fallback || '')
    };
    if (record.seating.status === 'seated') this.seatRecord(record, point);
    else {
      const pathfinder = this.sceneManager.crowdSimulation?.navigation?.pathfinder;
      const saved = record.seating.approach?.every((value) => Number.isFinite(Number(value)))
        ? new THREE.Vector3().fromArray(record.seating.approach)
        : null;
      const approaches = point.approaches || [point.approach];
      const approach = saved && pathfinder?.isWalkableIndex(pathfinder.worldToCell(saved))
        ? saved
        : approaches.find((candidate) => pathfinder?.isWalkableIndex(pathfinder.worldToCell(candidate)));
      if (!approach) {
        this.invalidateSeat(record, 'Titik pendekatan tempat duduk tersimpan berada di area terhalang.');
        return false;
      }
      record.seating.approach = approach.toArray();
      record.agent.setDestination(approach, 'go-to-seat');
    }
    this.refreshVisuals();
    return true;
  }

  assign(record, { areaId = '', near = null } = {}) {
    if (!record?.agent) return null;
    if (record.seating?.pointId) this.release(record, { silent: true });
    const navigation = this.sceneManager.crowdSimulation?.navigation;
    if (!navigation) return null;
    if (!navigation.pathfinder.blocked.length) navigation.initialize();
    const reference = near?.isVector3 ? near : record.root.position;
    const candidates = this.points
      .filter((point) => !point.occupiedBy && (!areaId || point.areaId === areaId))
      .sort((first, second) => {
        const firstDistance = Math.min(...(first.approaches || [first.approach]).map((point) => point.distanceToSquared(reference)));
        const secondDistance = Math.min(...(second.approaches || [second.approach]).map((point) => point.distanceToSquared(reference)));
        return firstDistance - secondDistance;
      });
    let selected = null;
    let selectedApproach = null;
    for (const point of candidates) {
      for (const approach of point.approaches || [point.approach]) {
        if (!navigation.pathfinder.isWalkableIndex(navigation.pathfinder.worldToCell(approach))) continue;
        const route = navigation.plan(record.root.position, approach, { mode: 'astar', speed: record.walkingSpeed });
        if (route.ok) {
          selected = point;
          selectedApproach = approach;
          break;
        }
      }
      if (selected) break;
    }
    if (!selected || !selectedApproach) {
      this.onNotice?.('Tempat duduk tidak tersedia', 'Tidak ada titik duduk kosong yang dapat dijangkau dari posisi karakter.', 'warning');
      return null;
    }
    delete record.seatingRecovery;
    selected.occupiedBy = record.id;
    this.assignments.set(record.id, selected.id);
    record.seating = {
      pointId: selected.id,
      areaId: selected.areaId,
      approach: selectedApproach.toArray(),
      status: 'approaching',
      fallback: ''
    };
    record.navigationMode = 'astar';
    record.agent.setDestination(selectedApproach, 'go-to-seat');
    this.refreshVisuals();
    this.onChange?.('seating');
    return selected;
  }

  assignAll({ areaId = '', roles = [] } = {}) {
    const records = (this.sceneManager.crowdSimulation?.characters?.list || [])
      .filter((record) => !roles.length || roles.includes(record.role));
    let assigned = 0;
    for (const record of records) {
      if (this.assign(record, { areaId })) assigned += 1;
    }
    return { assigned, requested: records.length };
  }

  handleArrival(record) {
    const seating = record?.seating;
    if (!seating?.pointId || seating.status !== 'approaching') return false;
    const point = this.points.find((item) => item.id === seating.pointId);
    if (!point || point.occupiedBy !== record.id) return false;
    record.root.position.copy(point.position);
    record.position.copy(point.position);
    record.destination.copy(point.position);
    record.rotationY = THREE.MathUtils.radToDeg(Math.atan2(point.facing.x, point.facing.z));
    record.behavior = 'idle';
    record.agent.velocity.set(0, 0, 0);
    record.agent.setState('seated');
    record.animator.playSitting();
    seating.status = 'seated';
    seating.fallback = record.animator.fallback || (!record.animator.hasSitting
      ? 'Animasi Sitting tidak tersedia; karakter tetap berdiri sebagai fallback.'
      : '');
    record.navigation = { status: 'seated', reason: '', version: record.navigation?.version || 0, points: 0 };
    this.sceneManager.crowdSimulation?.characters?.applyTransform(record);
    this.sceneManager.crowdSimulation?.navigation?.updatePathVisual(record.id, []);
    if (seating.fallback && !this.fallbackNotified) {
      this.fallbackNotified = true;
      this.onNotice?.('Fallback posisi duduk', seating.fallback, 'warning', 5000);
    }
    this.refreshVisuals();
    this.onChange?.('seating');
    return true;
  }

  handleBlocked(record) {
    const seating = record?.seating;
    if (!seating || seating.status !== 'approaching' || record.navigation?.status !== 'failed') return false;
    const point = this.points.find((item) => item.id === seating.pointId);
    if (point?.occupiedBy === record.id) point.occupiedBy = null;
    this.assignments.delete(record.id);
    seating.pointId = null;
    seating.status = 'failed';
    seating.fallback = record.navigation.reason || 'Rute menuju tempat duduk gagal.';
    this.refreshVisuals();
    this.onChange?.('seating');
    return true;
  }

  release(record, { silent = true } = {}) {
    if (!record) return false;
    const seating = record.seating;
    if (!seating) return false;
    const point = this.points.find((item) => item.id === seating.pointId);
    if (point?.occupiedBy === record.id) point.occupiedBy = null;
    this.assignments.delete(record.id);
    if (seating.status === 'seated') {
      record.animator.play('idle');
      const approach = Array.isArray(seating.approach) ? new THREE.Vector3().fromArray(seating.approach) : point?.approaches?.find((candidate) => (
        this.sceneManager.crowdSimulation?.navigation?.pathfinder?.isWalkableIndex(
          this.sceneManager.crowdSimulation.navigation.pathfinder.worldToCell(candidate)
        )
      ));
      if (approach) {
        record.root.position.copy(approach);
        record.position.copy(approach);
        record.destination.copy(approach);
        record.agent.destination.copy(approach);
        record.agent.velocity.set(0, 0, 0);
        record.agent.clearPath('idle');
        this.sceneManager.crowdSimulation?.characters?.applyTransform(record);
      }
    }
    delete record.seating;
    delete record.seatingRecovery;
    this.refreshVisuals();
    if (!silent) this.onChange?.('seating');
    return true;
  }

  releaseAll({ silent = true } = {}) {
    for (const record of this.sceneManager.crowdSimulation?.characters?.list || []) this.release(record, { silent: true });
    this.assignments.clear();
    for (const point of this.points) point.occupiedBy = null;
    this.fallbackNotified = false;
    this.refreshVisuals();
    if (!silent) this.onChange?.('seating');
  }

  get stats() {
    const occupied = this.points.filter((point) => point.occupiedBy).length;
    return {
      areas: this.areas.length,
      points: this.points.length,
      capacity: this.points.length,
      occupied,
      free: this.points.length - occupied
    };
  }

  setVisible(visible) {
    this.group.visible = Boolean(visible) && this.showPoints && this.sceneManager.crowdSimulation?.active !== false;
  }

  setPointsVisible(visible) {
    this.showPoints = Boolean(visible);
    this.setVisible(this.showPoints);
    this.onChange?.('seating');
    return this.showPoints;
  }

  refreshVisuals() {
    const count = Math.min(this.points.length, MAX_VISUAL_POINTS);
    this.pointMesh.count = count;
    this.arrowMesh.count = count;
    for (let index = 0; index < count; index += 1) {
      const point = this.points[index];
      this.dummy.position.copy(point.position);
      this.dummy.position.y = point.surfaceY + 0.035;
      this.dummy.quaternion.identity();
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.pointMesh.setMatrixAt(index, this.dummy.matrix);
      this.color.set(point.occupiedBy ? 0xf1bd64 : point.enabled ? 0x45d6b0 : 0x64748b);
      this.pointMesh.setColorAt(index, this.color);

      this.dummy.position.y = point.surfaceY + 0.09;
      this.dummy.quaternion.setFromUnitVectors(this.up, point.facing);
      this.dummy.scale.setScalar(0.8);
      this.dummy.updateMatrix();
      this.arrowMesh.setMatrixAt(index, this.dummy.matrix);
      this.arrowMesh.setColorAt(index, this.color);
    }
    this.pointMesh.instanceMatrix.needsUpdate = true;
    this.arrowMesh.instanceMatrix.needsUpdate = true;
    if (this.pointMesh.instanceColor) this.pointMesh.instanceColor.needsUpdate = true;
    if (this.arrowMesh.instanceColor) this.arrowMesh.instanceColor.needsUpdate = true;
    this.setVisible(this.showPoints);
  }

  serialize() {
    return this.areas.filter((area) => area.source === 'manual').map((area) => ({
      id: area.id,
      name: area.name,
      center: area.center.toArray(),
      width: area.width,
      depth: area.depth,
      surfaceY: area.surfaceY,
      rows: area.rows,
      cols: area.cols,
      spacing: area.spacing,
      capacity: area.capacity,
      facing: area.facing,
      enabled: area.enabled
    }));
  }

  load(items = []) {
    this.releaseAll({ silent: true });
    this.areas = this.areas.filter((area) => area.source !== 'manual');
    if (!this.chairs.length && this.sceneManager.modelRoots.length) {
      this.detectChairs();
      this.detectCarpets();
    }
    const seenIds = new Set(this.areas.map((area) => area.id));
    for (const input of Array.isArray(items) ? items.slice(0, 64) : []) {
      if (!input || typeof input !== 'object' || !input.id) continue;
      const id = String(input.id);
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      const center = new THREE.Vector3().fromArray(vectorFrom(input.center));
      const area = {
        id,
        name: String(input.name || 'Area karpet').slice(0, 80),
        type: 'carpet',
        source: 'manual',
        enabled: input.enabled !== false,
        center,
        width: finite(input.width, 4, 0.5, 60),
        depth: finite(input.depth, 1.4, 0.5, 60),
        surfaceY: finite(input.surfaceY, center.y + 0.02, -100, 100),
        rows: Math.floor(finite(input.rows, 0, 0, 100)),
        cols: Math.floor(finite(input.cols, 0, 0, 100)),
        spacing: finite(input.spacing, 0.8, 0.35, 5),
        capacity: Math.floor(finite(input.capacity, 0, 0, MAX_VISUAL_POINTS)),
        facing: finite(input.facing, 0, -360, 360)
      };
      this.updateAreaBounds(area);
      this.areas.push(area);
    }
    this.generatePoints();
  }

  dispose() {
    this.group.removeFromParent();
    this.ringGeometry.dispose();
    this.arrowGeometry.dispose();
    this.pointMaterial.dispose();
  }
}
