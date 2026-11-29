import * as THREE from 'three';
import { DensityHeatmap } from './DensityHeatmap.js';

function createId() {
  const random = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `density-${random}`;
}

function finite(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function contains(area, position) {
  return position.x >= area.minX && position.x <= area.maxX && position.z >= area.minZ && position.z <= area.maxZ;
}

export class CrowdDensityManager {
  constructor(sceneManager, { onChange } = {}) {
    this.sceneManager = sceneManager;
    this.onChange = onChange;
    this.areas = [];
    this.warningThreshold = 70;
    this.criticalThreshold = 90;
    this.usingDefaults = true;
    this.analysis = null;
    this.heatmap = new DensityHeatmap(sceneManager);
    this.rebuildDefaults();
  }

  get crowd() {
    return this.sceneManager.crowdSimulation;
  }

  rebuildDefaults() {
    if (!this.usingDefaults) return;
    const bounds = this.sceneManager.getModelBounds();
    if (bounds.isEmpty()) bounds.set(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 4, 10));
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const baseY = this.crowd?.navigation?.pathfinder?.baseY ?? bounds.min.y;
    const waypoints = this.crowd?.navigation?.waypoints?.list || [];
    const findWaypoint = (pattern) => waypoints.find((waypoint) => pattern.test(waypoint.name));
    const entry = findWaypoint(/(gerbang|masuk|entrance|arrival|registrasi)/i);
    const exit = findWaypoint(/(keluar|exit|departure)/i);
    const leadership = (this.crowd?.seating?.areas || []).find((area) => /pimpinan|leader|vip/i.test(area.name));
    const areaSpecs = [
      {
        id: 'density-entry',
        name: 'Area masuk',
        kind: 'entry',
        center: entry?.position.clone() || new THREE.Vector3(center.x, baseY, bounds.max.z + 1),
        width: 4,
        depth: 4,
        capacity: 40
      },
      {
        id: 'density-main',
        name: 'Area utama',
        kind: 'main',
        center: new THREE.Vector3(center.x, baseY, center.z),
        width: Math.max(4, size.x * 0.72),
        depth: Math.max(4, size.z * 0.72),
        capacity: Math.max(20, Math.round(size.x * size.z * 0.72 * 0.72 / 0.8))
      },
      {
        id: 'density-vip',
        name: 'Area VIP',
        kind: 'vip',
        center: leadership?.center.clone() || new THREE.Vector3(center.x + size.x * 0.25, baseY, center.z),
        width: leadership ? Math.max(4, leadership.width || 4) : Math.max(4, size.x * 0.3),
        depth: leadership ? Math.max(4, leadership.depth || 4) : Math.max(4, size.z * 0.4),
        capacity: 20
      },
      {
        id: 'density-exit',
        name: 'Area keluar',
        kind: 'exit',
        center: exit?.position.clone() || new THREE.Vector3(bounds.max.x + 1, baseY, center.z),
        width: 4,
        depth: 4,
        capacity: 40
      }
    ];
    this.areas = areaSpecs.map((area) => this.normalize(area));
  }

  normalize(input = {}) {
    if (!input || typeof input !== 'object') input = {};
    const centerValues = Array.isArray(input.center) ? input.center : [];
    const center = input.center?.isVector3
      ? input.center.clone()
      : new THREE.Vector3(
        Number.isFinite(Number(centerValues[0])) ? Number(centerValues[0]) : 0,
        Number.isFinite(Number(centerValues[1])) ? Number(centerValues[1]) : 0,
        Number.isFinite(Number(centerValues[2])) ? Number(centerValues[2]) : 0
      );
    const width = finite(input.width, 6, 0.5, 200);
    const depth = finite(input.depth, 6, 0.5, 200);
    return {
      id: typeof input.id === 'string' && input.id ? input.id : createId(),
      name: String(input.name || 'Area analisis').slice(0, 80),
      kind: ['entry', 'main', 'vip', 'exit', 'custom'].includes(input.kind) ? input.kind : 'custom',
      center,
      width,
      depth,
      minX: center.x - width * 0.5,
      maxX: center.x + width * 0.5,
      minZ: center.z - depth * 0.5,
      maxZ: center.z + depth * 0.5,
      capacity: Math.floor(finite(input.capacity, 50, 0, 10000)),
      enabled: input.enabled !== false
    };
  }

  addArea(options = {}) {
    const area = this.normalize(options);
    this.areas.push(area);
    this.usingDefaults = false;
    this.refresh();
    this.onChange?.('density-area-add');
    return area;
  }

  updateArea(id, updates = {}) {
    const area = this.areas.find((entry) => entry.id === id);
    if (!area) return false;
    const next = this.normalize({
      ...area,
      ...updates,
      id: area.id,
      name: typeof updates.name === 'string' && updates.name.trim() ? updates.name : area.name,
      center: updates.center ? updates.center : area.center
    });
    Object.assign(area, next);
    this.usingDefaults = false;
    this.refresh();
    this.onChange?.('density-area-update');
    return true;
  }

  removeArea(id) {
    const index = this.areas.findIndex((entry) => entry.id === id);
    if (index < 0) return false;
    this.areas.splice(index, 1);
    this.usingDefaults = false;
    this.refresh();
    this.onChange?.('density-area-remove');
    return true;
  }

  areaFor(position) {
    return this.areas.find((area) => area.enabled && contains(area, position)) || null;
  }

  statusFor(count, capacity) {
    if (!capacity) return 'normal';
    const percentage = count / capacity * 100;
    if (percentage >= this.criticalThreshold) return 'critical';
    if (percentage >= this.warningThreshold) return 'warning';
    return 'normal';
  }

  compute() {
    const records = (this.crowd?.characters?.list || []).filter((record) => record.visible);
    let walking = 0;
    let seated = 0;
    let waiting = 0;
    for (const record of records) {
      if (record.seating?.status === 'seated') seated += 1;
      else if (record.behavior !== 'idle' && ['walking', 'running'].includes(record.agent.state)) walking += 1;
      else waiting += 1;
    }

    const areaCounts = {};
    const warnings = [];
    let densest = null;
    for (const area of this.areas) {
      if (!area.enabled) continue;
      const count = records.reduce((total, record) => total + (contains(area, record.position) ? 1 : 0), 0);
      areaCounts[area.id] = count;
      const percentage = area.capacity > 0 ? count / area.capacity * 100 : 0;
      const density = count / Math.max(0.01, area.width * area.depth);
      if (!densest || density > densest.density) {
        densest = { id: area.id, name: area.name, count, density, percentage };
      }
      const status = this.statusFor(count, area.capacity);
      if (status !== 'normal') warnings.push({ id: area.id, name: area.name, count, capacity: area.capacity, percentage, status, source: 'area' });
    }

    const points = this.crowd?.seating?.points || [];
    const chairsOccupied = points.filter((point) => point.type === 'chair' && point.occupiedBy).length;
    const carpetOccupied = points.filter((point) => point.type === 'carpet' && point.occupiedBy).length;
    for (const area of this.crowd?.seating?.areas || []) {
      if (!area.enabled) continue;
      const areaPoints = points.filter((point) => point.areaId === area.id);
      const occupied = areaPoints.filter((point) => point.occupiedBy).length;
      const percentage = areaPoints.length ? occupied / areaPoints.length * 100 : 0;
      const status = this.statusFor(occupied, areaPoints.length);
      if (status !== 'normal') warnings.push({ id: area.id, name: area.name, count: occupied, capacity: areaPoints.length, percentage, status, source: 'seating' });
    }

    const heatmap = this.computeHeatmap(records);
    return {
      total: records.length,
      walking,
      seated,
      waiting,
      moving: walking,
      stationary: records.length - walking,
      areaCounts,
      seatingCapacity: points.length,
      chairsOccupied,
      carpetOccupied,
      occupied: chairsOccupied + carpetOccupied,
      fillPercent: points.length ? (chairsOccupied + carpetOccupied) / points.length * 100 : 0,
      densest,
      warnings,
      warningCount: warnings.length,
      heatmap
    };
  }

  computeHeatmap(records) {
    const bounds = this.sceneManager.getModelBounds();
    if (bounds.isEmpty()) bounds.set(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 0, 10));
    else bounds.min.y = this.crowd?.navigation?.pathfinder?.baseY ?? bounds.min.y;
    for (const area of this.areas) {
      if (!area.enabled) continue;
      bounds.expandByPoint(new THREE.Vector3(area.minX, bounds.min.y, area.minZ));
      bounds.expandByPoint(new THREE.Vector3(area.maxX, bounds.min.y, area.maxZ));
    }
    for (const record of records) bounds.expandByPoint(record.position);
    const size = bounds.getSize(new THREE.Vector3());
    const cellSize = Math.max(this.heatmap.gridSize, size.x / 64, size.z / 64, 0.25);
    const cols = Math.max(1, Math.ceil(size.x / cellSize));
    const rows = Math.max(1, Math.ceil(size.z / cellSize));
    const counts = new Array(cols * rows).fill(0);
    for (const record of records) {
      const col = THREE.MathUtils.clamp(Math.floor((record.position.x - bounds.min.x) / cellSize), 0, cols - 1);
      const row = THREE.MathUtils.clamp(Math.floor((record.position.z - bounds.min.z) / cellSize), 0, rows - 1);
      counts[row * cols + col] += 1;
    }
    return { bounds: bounds.clone(), counts, cols, rows, cellSize };
  }

  refresh() {
    this.analysis = this.compute();
    this.heatmap.update(this.analysis);
    return this.analysis;
  }

  serialize() {
    return {
      warningThreshold: this.warningThreshold,
      criticalThreshold: this.criticalThreshold,
      areas: this.areas.map((area) => ({ ...area, center: area.center.toArray() }))
    };
  }

  load(data = {}) {
    this.warningThreshold = finite(data.warningThreshold, this.warningThreshold, 10, 100);
    this.criticalThreshold = Math.max(this.warningThreshold, finite(data.criticalThreshold, this.criticalThreshold, 10, 100));
    if (Array.isArray(data.areas)) {
      this.areas = data.areas.filter((area) => area && typeof area === 'object').slice(0, 32).map((area) => this.normalize(area));
      this.usingDefaults = false;
    } else {
      this.rebuildDefaults();
    }
    this.refresh();
  }

  dispose() {
    this.heatmap.dispose();
  }
}
