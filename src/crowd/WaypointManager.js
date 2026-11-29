import * as THREE from 'three';

function vectorFrom(value, fallback = [0, 0, 0]) {
  return [0, 1, 2].map((index) => (
    Number.isFinite(Number(value?.[index])) ? Number(value[index]) : fallback[index]
  ));
}

function createId(index = 0) {
  const random = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `waypoint-${random}-${index}`;
}

export class WaypointManager {
  constructor(sceneManager, { onChange } = {}) {
    this.sceneManager = sceneManager;
    this.onChange = onChange;
    this.records = new Map();
    this.selectedId = null;
    this.group = new THREE.Group();
    this.group.name = 'CROWD_WAYPOINTS';
    this.group.visible = false;
    this.sceneManager.scene.add(this.group);
    this.sphereGeometry = new THREE.SphereGeometry(0.13, 10, 8);
    this.coneGeometry = new THREE.ConeGeometry(0.065, 0.18, 6);
    this.nodeMaterial = new THREE.MeshBasicMaterial({ color: 0x4ea1ff });
    this.selectedMaterial = new THREE.MeshBasicMaterial({ color: 0xf1bd64 });
    this.lineMaterial = new THREE.LineBasicMaterial({ color: 0x4ea1ff, transparent: true, opacity: 0.8 });
    this.arrowMaterial = new THREE.MeshBasicMaterial({ color: 0x4ea1ff });
    this.lineGeometries = [];
    this.nodeMeshes = [];
  }

  get list() {
    return [...this.records.values()];
  }

  add(position, name = '') {
    const id = createId(this.records.size);
    const record = {
      id,
      name: String(name || `Waypoint ${this.records.size + 1}`).slice(0, 80),
      position: position.clone(),
      connections: new Map()
    };
    this.records.set(id, record);
    this.selectedId = id;
    this.refresh();
    this.onChange?.('add');
    return record;
  }

  remove(id) {
    if (!this.records.has(id)) return false;
    this.records.delete(id);
    for (const record of this.records.values()) record.connections.delete(id);
    if (this.selectedId === id) this.selectedId = this.list[0]?.id || null;
    this.refresh();
    this.onChange?.('remove');
    return true;
  }

  update(id, updates = {}) {
    const record = this.records.get(id);
    if (!record) return false;
    if (typeof updates.name === 'string' && updates.name.trim()) record.name = updates.name.trim().slice(0, 80);
    if (updates.position?.isVector3 && [updates.position.x, updates.position.y, updates.position.z].every(Number.isFinite)) {
      record.position.copy(updates.position);
    } else if (Array.isArray(updates.position)) {
      record.position.fromArray(vectorFrom(updates.position, record.position.toArray()));
    }
    this.refresh();
    this.onChange?.('update');
    return true;
  }

  connect(fromId, toId, { speed = 1.35, bidirectional = false } = {}) {
    if (!this.records.has(fromId) || !this.records.has(toId) || fromId === toId) return false;
    const limitedSpeed = Math.min(8, Math.max(0.1, Number(speed) || 1.35));
    this.records.get(fromId).connections.set(toId, limitedSpeed);
    if (bidirectional) this.records.get(toId).connections.set(fromId, limitedSpeed);
    this.refresh();
    this.onChange?.('connect');
    return true;
  }

  disconnect(fromId, toId) {
    const record = this.records.get(fromId);
    if (!record || !record.connections.has(toId)) return false;
    record.connections.delete(toId);
    this.refresh();
    this.onChange?.('disconnect');
    return true;
  }

  select(id) {
    if (id !== null && !this.records.has(id)) return false;
    this.selectedId = id;
    this.refresh();
    this.onChange?.('select');
    return true;
  }

  findPath(start, goal, speed, pathfinder) {
    if (!start || !goal || ![start.x, start.y, start.z, goal.x, goal.y, goal.z].every(Number.isFinite)) {
      return { ok: false, reason: 'Koordinat asal atau tujuan tidak valid.', points: [], waypointIds: [] };
    }
    if (!this.records.size) return { ok: false, reason: 'Belum ada waypoint.', points: [], waypointIds: [] };
    const nodes = new Map();
    const startId = '__start__';
    const goalId = '__goal__';
    nodes.set(startId, { id: startId, position: start.clone(), edges: [] });
    nodes.set(goalId, { id: goalId, position: goal.clone(), edges: [] });
    for (const record of this.records.values()) {
      nodes.set(record.id, {
        id: record.id,
        position: record.position,
        edges: [...record.connections.entries()].map(([to, edgeSpeed]) => ({ to, speed: edgeSpeed }))
      });
    }
    const connectRadius = 3.5;
    for (const record of this.records.values()) {
      const fromStart = record.position.distanceTo(start);
      const toGoal = record.position.distanceTo(goal);
      if (fromStart <= connectRadius && (!pathfinder || pathfinder.hasLineOfSight(start, record.position))) {
        nodes.get(startId).edges.push({ to: record.id, speed });
      }
      if (toGoal <= connectRadius && (!pathfinder || pathfinder.hasLineOfSight(record.position, goal))) {
        nodes.get(record.id).edges.push({ to: goalId, speed });
      }
    }

    const costs = new Map([[startId, 0]]);
    const parents = new Map();
    const open = new Set([startId]);
    const closed = new Set();
    const safeSpeed = Math.max(0.1, Number(speed) || 1.35);
    const heuristic = (id) => nodes.get(id).position.distanceTo(goal) / safeSpeed;
    let expanded = 0;
    while (open.size && expanded < nodes.size * 4) {
      let current = null;
      let best = Infinity;
      for (const id of open) {
        const score = (costs.get(id) ?? Infinity) + heuristic(id);
        if (score < best) {
          best = score;
          current = id;
        }
      }
      open.delete(current);
      closed.add(current);
      expanded += 1;
      if (current === goalId) {
        const ids = [goalId];
        let parent = parents.get(goalId);
        while (parent) {
          ids.push(parent);
          parent = parents.get(parent);
        }
        ids.reverse();
        const waypointIds = ids.filter((id) => id !== startId && id !== goalId);
        const points = [];
        for (const id of ids) {
          const point = nodes.get(id).position.clone();
          if (!points.length || point.distanceTo(points[points.length - 1]) > 0.001) points.push(point);
        }
        points[0].copy(start);
        points[points.length - 1].copy(goal);
        return { ok: true, points, waypointIds, expanded };
      }
      for (const edge of nodes.get(current).edges) {
        if (closed.has(edge.to) || !nodes.has(edge.to)) continue;
        const edgeCost = nodes.get(current).position.distanceTo(nodes.get(edge.to).position) / Math.min(safeSpeed, edge.speed);
        const nextCost = costs.get(current) + edgeCost;
        if (nextCost >= (costs.get(edge.to) ?? Infinity)) continue;
        costs.set(edge.to, nextCost);
        parents.set(edge.to, current);
        open.add(edge.to);
      }
    }
    return { ok: false, reason: 'Waypoint tidak membentuk jalur terarah menuju tujuan.', points: [], waypointIds: [], expanded };
  }

  refresh() {
    for (const geometry of this.lineGeometries) geometry.dispose();
    this.lineGeometries = [];
    this.nodeMeshes = [];
    this.group.clear();
    for (const record of this.records.values()) {
      const mesh = new THREE.Mesh(this.sphereGeometry, record.id === this.selectedId ? this.selectedMaterial : this.nodeMaterial);
      mesh.position.copy(record.position);
      mesh.position.y += 0.14;
      mesh.scale.setScalar(record.id === this.selectedId ? 1.35 : 1);
      mesh.userData.waypointId = record.id;
      mesh.layers.set(0);
      this.group.add(mesh);
      this.nodeMeshes.push(mesh);
      for (const [targetId, speed] of record.connections) {
        const target = this.records.get(targetId);
        if (!target) continue;
        const from = record.position.clone().add(new THREE.Vector3(0, 0.1, 0));
        const to = target.position.clone().add(new THREE.Vector3(0, 0.1, 0));
        const geometry = new THREE.BufferGeometry().setFromPoints([from, to]);
        this.lineGeometries.push(geometry);
        const line = new THREE.Line(geometry, this.lineMaterial);
        line.layers.set(0);
        this.group.add(line);
        this.addArrow(from, to, 0.68, speed);
        if (target.connections.get(record.id) != null) this.addArrow(from, to, 0.32, -1);
      }
    }
  }

  addArrow(from, to, t, speed) {
    const direction = to.clone().sub(from).normalize();
    if (speed < 0) direction.negate();
    const arrow = new THREE.Mesh(this.coneGeometry, this.arrowMaterial);
    arrow.position.lerpVectors(from, to, t);
    arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    arrow.layers.set(0);
    this.group.add(arrow);
  }

  serialize() {
    return this.list.map((record) => ({
      id: record.id,
      name: record.name,
      position: record.position.toArray(),
      connections: [...record.connections.entries()].map(([to, speed]) => ({ to, speed }))
    }));
  }

  load(items) {
    this.records.clear();
    this.selectedId = null;
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || typeof item !== 'object' || !item.id || this.records.has(String(item.id))) continue;
      const id = String(item.id);
      this.records.set(id, {
        id,
        name: String(item.name || 'Waypoint').slice(0, 80),
        position: new THREE.Vector3().fromArray(vectorFrom(item.position)),
        connections: new Map()
      });
    }
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || typeof item !== 'object') continue;
      const record = this.records.get(String(item.id));
      if (!record) continue;
      for (const connection of Array.isArray(item.connections) ? item.connections : []) {
        if (!connection || typeof connection !== 'object') continue;
        const target = String(connection.to || '');
        if (target && this.records.has(target)) record.connections.set(target, Math.min(8, Math.max(0.1, Number(connection.speed) || 1.35)));
      }
    }
    this.refresh();
  }

  dispose() {
    this.refresh();
    this.group.removeFromParent();
    this.sphereGeometry.dispose();
    this.coneGeometry.dispose();
    this.nodeMaterial.dispose();
    this.selectedMaterial.dispose();
    this.lineMaterial.dispose();
    this.arrowMaterial.dispose();
  }
}
