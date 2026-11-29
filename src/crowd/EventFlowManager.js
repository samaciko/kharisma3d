import * as THREE from 'three';
import { CHARACTER_ROLES } from './CharacterManager.js';

export const EVENT_FLOW_TEMPLATES = [
  {
    id: 'arrival',
    name: 'Kedatangan jamaah',
    description: 'Pintu masuk → penerima tamu → area tunggu → tempat duduk',
    defaults: { role: 'jamaah', count: 10, destinationType: 'seating', preferredArea: 'chairs' }
  },
  {
    id: 'vip',
    name: 'Tamu undangan',
    description: 'Pintu masuk → penerima tamu khusus → area pimpinan',
    defaults: { role: 'tamu-undangan', count: 5, destinationType: 'seating', preferredArea: 'leader' }
  },
  {
    id: 'staff',
    name: 'Alur petugas',
    description: 'Area persiapan → penerima tamu → konsumsi → area tugas',
    defaults: { role: 'penerima-tamu', count: 5, destinationType: 'waypoint' }
  },
  {
    id: 'departure',
    name: 'Kepulangan',
    description: 'Area tempat duduk → jalur keluar → pintu keluar',
    defaults: { role: 'jamaah', count: 10, destinationType: 'waypoint' }
  }
];

function finite(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function vectorFrom(value) {
  if (!Array.isArray(value) || value.length < 3) return null;
  if (!value.slice(0, 3).every((entry) => Number.isFinite(Number(entry)))) return null;
  return new THREE.Vector3().fromArray(value);
}

function createId() {
  const random = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `flow-${random}`;
}

export class EventFlowManager {
  constructor(sceneManager, { onChange, onNotice } = {}) {
    this.sceneManager = sceneManager;
    this.onChange = onChange;
    this.onNotice = onNotice;
    this.flows = [];
    this.selectedId = null;
    this.runningFlowId = null;
  }

  get crowd() {
    return this.sceneManager.crowdSimulation;
  }

  get selectedFlow() {
    return this.flows.find((flow) => flow.id === this.selectedId) || null;
  }

  get activeFlow() {
    return this.flows.find((flow) => flow.id === this.runningFlowId) || null;
  }

  get status() {
    return this.activeFlow?.status || 'idle';
  }

  createFromTemplate(templateId) {
    const template = EVENT_FLOW_TEMPLATES.find((entry) => entry.id === templateId);
    if (!template) return null;
    const areas = this.crowd?.seating?.areas || [];
    let destinationId = '';
    if (template.defaults.destinationType === 'seating') {
      destinationId = areas.find((area) => template.defaults.preferredArea === 'leader' && /pimpinan|leader|vip/i.test(area.name))?.id
        || areas.find((area) => area.type === 'chairs')?.id
        || areas.find((area) => area.type === 'carpet')?.id
        || '';
    }
    return this.create({
      name: template.name,
      description: template.description,
      ...template.defaults,
      destinationId
    });
  }

  create(options = {}) {
    const flow = {
      id: typeof options.id === 'string' && options.id ? options.id : createId(),
      name: String(options.name || 'Alur acara').trim().slice(0, 80) || 'Alur acara',
      description: String(options.description || '').slice(0, 240),
      role: CHARACTER_ROLES.some((role) => role.id === options.role) ? options.role : 'jamaah',
      count: Math.floor(finite(options.count, 10, 1, 100)),
      interval: finite(options.interval, 1.2, 0.2, 60),
      speed: finite(options.speed, 1.35, 0.1, 8),
      priority: Math.floor(finite(options.priority, 3, 1, 5)),
      startTime: finite(options.startTime, 0, 0, 3600),
      endTime: finite(options.endTime, 0, 0, 3600),
      startWaypointId: String(options.startWaypointId || ''),
      startPosition: vectorFrom(options.startPosition),
      routeWaypointIds: Array.isArray(options.routeWaypointIds)
        ? [...new Set(options.routeWaypointIds.filter((id) => typeof id === 'string' && id))]
        : [],
      destinationType: options.destinationType === 'waypoint' ? 'waypoint' : 'seating',
      destinationId: String(options.destinationId || ''),
      status: 'idle',
      elapsed: 0,
      spawned: 0,
      completed: 0,
      failed: 0,
      characterIds: [],
      spawnBlocked: false
    };
    this.flows.push(flow);
    this.selectedId = flow.id;
    this.onChange?.('create');
    return flow;
  }

  updateConfig(id, updates = {}) {
    const flow = this.flows.find((entry) => entry.id === id);
    if (!flow) return false;
    if (typeof updates.name === 'string' && updates.name.trim()) flow.name = updates.name.trim().slice(0, 80);
    if (CHARACTER_ROLES.some((role) => role.id === updates.role)) flow.role = updates.role;
    if ('count' in updates) flow.count = Math.floor(finite(updates.count, flow.count, 1, 100));
    if ('interval' in updates) flow.interval = finite(updates.interval, flow.interval, 0.2, 60);
    if ('speed' in updates) flow.speed = finite(updates.speed, flow.speed, 0.1, 8);
    if ('priority' in updates) flow.priority = Math.floor(finite(updates.priority, flow.priority, 1, 5));
    if ('startTime' in updates) flow.startTime = finite(updates.startTime, flow.startTime, 0, 3600);
    if ('endTime' in updates) flow.endTime = finite(updates.endTime, flow.endTime, 0, 3600);
    if ('startWaypointId' in updates) flow.startWaypointId = String(updates.startWaypointId || '');
    if (Array.isArray(updates.startPosition)) flow.startPosition = vectorFrom(updates.startPosition);
    if (Array.isArray(updates.routeWaypointIds)) {
      flow.routeWaypointIds = [...new Set(updates.routeWaypointIds.filter((id) => typeof id === 'string' && id))];
    }
    if (updates.destinationType === 'waypoint' || updates.destinationType === 'seating') flow.destinationType = updates.destinationType;
    if ('destinationId' in updates) flow.destinationId = String(updates.destinationId || '');
    this.onChange?.('update');
    return true;
  }

  remove(id) {
    const flow = this.flows.find((entry) => entry.id === id);
    if (!flow) return false;
    if (this.runningFlowId === id) this.reset(id);
    this.flows = this.flows.filter((entry) => entry.id !== id);
    if (this.selectedId === id) this.selectedId = this.flows[0]?.id || null;
    this.onChange?.('remove');
    return true;
  }

  select(id) {
    if (!this.flows.some((flow) => flow.id === id)) return false;
    this.selectedId = id;
    this.onChange?.('select');
    return true;
  }

  play(id = this.selectedId) {
    const flow = this.flows.find((entry) => entry.id === id);
    if (!flow) return false;
    if (this.runningFlowId && this.runningFlowId !== id) this.reset(this.runningFlowId);
    const validation = this.validate(flow);
    if (!validation.ok) {
      this.onNotice?.('Alur belum siap', validation.reason, 'warning');
      return false;
    }
    if (flow.characterIds.length) this.reset(id);
    flow.status = 'running';
    flow.elapsed = 0;
    flow.spawned = 0;
    flow.completed = 0;
    flow.failed = 0;
    flow.spawnBlocked = false;
    this.runningFlowId = flow.id;
    this.crowd.setPaused(false);
    this.onChange?.('play');
    this.crowd.toolbar?.setStatus(`${flow.name} berjalan · ${flow.count} karakter`, 'ready');
    return true;
  }

  pause() {
    const flow = this.activeFlow;
    if (!flow || flow.status !== 'running') return false;
    flow.status = 'paused';
    this.crowd.setPaused(true);
    this.onChange?.('pause');
    this.crowd.toolbar?.setStatus(`${flow.name} dijeda`, 'busy');
    return true;
  }

  resume() {
    const flow = this.activeFlow;
    if (!flow || flow.status !== 'paused') return false;
    flow.status = 'running';
    this.crowd.setPaused(false);
    this.onChange?.('resume');
    this.crowd.toolbar?.setStatus(`${flow.name} dilanjutkan`, 'ready');
    return true;
  }

  stop(id = this.runningFlowId) {
    const flow = this.flows.find((entry) => entry.id === id);
    if (!flow) return false;
    flow.status = 'stopped';
    for (const characterId of flow.characterIds) {
      const record = this.crowd?.characters?.records.get(characterId);
      if (!record?.eventFlow || record.eventFlow.status !== 'active') continue;
      record.eventFlow.status = 'stopped';
      if (record.seating?.status !== 'seated') {
        this.crowd.seating.release(record, { silent: true });
        record.agent.setBehavior('idle');
      }
    }
    if (this.runningFlowId === id) this.runningFlowId = null;
    this.crowd.setPaused(false);
    this.onChange?.('stop');
    this.crowd.toolbar?.setStatus(`${flow.name} dihentikan`, 'busy');
    return true;
  }

  reset(id = this.runningFlowId || this.selectedId) {
    const flow = this.flows.find((entry) => entry.id === id);
    if (!flow) return false;
    for (const characterId of flow.characterIds) {
      const record = this.crowd?.characters?.records.get(characterId);
      if (record) this.crowd.characters.remove(characterId);
    }
    flow.status = 'idle';
    flow.elapsed = 0;
    flow.spawned = 0;
    flow.completed = 0;
    flow.failed = 0;
    flow.characterIds = [];
    flow.spawnBlocked = false;
    if (this.runningFlowId === id) this.runningFlowId = null;
    this.crowd.setPaused(false);
    this.onChange?.('reset');
    return true;
  }

  validate(flow) {
    const waypoints = this.crowd?.navigation?.waypoints?.records || new Map();
    const start = flow.startWaypointId ? waypoints.get(flow.startWaypointId) : null;
    if (!start && !flow.startPosition) return { ok: false, reason: 'Pilih waypoint titik awal terlebih dahulu.' };
    const missingRoute = flow.routeWaypointIds.find((id) => !waypoints.has(id));
    if (missingRoute) return { ok: false, reason: 'Salah satu waypoint pada rute sudah dihapus.' };
    if (flow.destinationType === 'seating') {
      const area = this.crowd?.seating?.areas.find((entry) => entry.id === flow.destinationId);
      const points = this.crowd?.seating?.points.filter((point) => point.areaId === flow.destinationId) || [];
      if (!area || !points.length) return { ok: false, reason: 'Pilih area tempat duduk yang memiliki titik duduk.' };
      if (flow.count > points.length) return { ok: false, reason: `Jumlah karakter melebihi kapasitas area (${points.length}).` };
    } else if (!waypoints.has(flow.destinationId)) {
      return { ok: false, reason: 'Pilih waypoint tujuan akhir.' };
    }
    if (flow.endTime > 0 && flow.endTime < flow.startTime) return { ok: false, reason: 'Waktu selesai harus setelah waktu mulai.' };
    return { ok: true };
  }

  update(delta) {
    const flow = this.activeFlow;
    if (!flow || flow.status !== 'running' || delta <= 0) return;
    flow.elapsed = Math.round((flow.elapsed + delta) * 1e6) / 1e6;
    while (flow.spawned < flow.count) {
      const due = flow.startTime + flow.spawned * flow.interval;
      if (flow.elapsed + 0.0001 < due) break;
      if (flow.endTime > 0 && flow.elapsed > flow.endTime) break;
      if (!this.spawn(flow)) break;
    }
    if (flow.spawned >= flow.count && this.activeCharacterCount(flow) === 0) {
      flow.status = 'completed';
      this.runningFlowId = null;
      this.crowd.setPaused(false);
      this.onChange?.('complete');
      this.crowd.toolbar?.setStatus(`${flow.name} selesai · ${flow.completed} karakter tiba`, 'ready');
      this.onNotice?.('Alur acara selesai', `${flow.completed} karakter tiba, ${flow.failed} gagal.`, flow.failed ? 'warning' : 'success');
    } else if (flow.endTime > 0 && flow.elapsed > flow.endTime && flow.spawned < flow.count) {
      flow.status = 'completed';
      this.runningFlowId = null;
      this.crowd.setPaused(false);
      this.onChange?.('complete');
      this.onNotice?.('Alur acara berakhir', `${flow.spawned} dari ${flow.count} karakter diluncurkan sebelum waktu selesai.`, 'warning');
    }
  }

  spawn(flow) {
    const characters = this.crowd?.characters;
    if (!characters) return false;
    if (characters.list.length >= characters.maxCharacters) {
      if (!flow.spawnBlocked) {
        flow.spawnBlocked = true;
        this.onNotice?.('Kapasitas karakter penuh', `Alur ${flow.name} menunggu slot karakter.`, 'warning');
        this.onChange?.('blocked');
      }
      return false;
    }
    const waypoints = this.crowd.navigation.waypoints.records;
    const startWaypoint = flow.startWaypointId ? waypoints.get(flow.startWaypointId) : null;
    const basePosition = startWaypoint?.position.clone() || flow.startPosition?.clone();
    if (!basePosition) {
      this.invalidateFlow(flow, 'Titik awal alur sudah dihapus atau tidak tersedia.');
      return false;
    }
    const position = basePosition.clone();
    const lane = (flow.spawned % 4) * 0.32;
    position.x += lane;
    const pathfinder = this.crowd.navigation?.pathfinder;
    if (pathfinder && !pathfinder.isWalkableIndex(pathfinder.worldToCell(position))) {
      position.copy(basePosition);
    }
    let record;
    try {
      const deterministicCharId = `flow-${flow.id}-${flow.spawned + 1}`;
      const id = characters.records.has(deterministicCharId) ? undefined : deterministicCharId;
      const asset = this.crowd.characterLoader.assets.find((entry) => entry.status === 'ready');
      record = asset
        ? characters.addAsset(asset, {
          id,
          name: `${flow.name} ${flow.spawned + 1}`,
          role: flow.role,
          position: position.toArray(),
          walkingSpeed: flow.speed,
          navigationMode: 'astar',
          runtime: true
        })
        : characters.createPlaceholder(flow.role, {
          id,
          name: `${flow.name} ${flow.spawned + 1}`,
          position: position.toArray(),
          walkingSpeed: flow.speed,
          navigationMode: 'astar',
          runtime: true
        });
    } catch (error) {
      flow.spawnBlocked = true;
      this.onNotice?.('Karakter gagal diluncurkan', error.message, 'error');
      return false;
    }
    record.eventFlow = {
      flowId: flow.id,
      stageIndex: 0,
      status: 'active',
      priority: flow.priority,
      spawnedAt: flow.elapsed
    };
    flow.characterIds.push(record.id);
    flow.spawned += 1;
    this.sendToStage(record, flow);
    this.onChange?.('spawn');
    return true;
  }

  getStages(flow) {
    const stages = flow.routeWaypointIds.map((id) => ({ type: 'waypoint', id }));
    stages.push({ type: flow.destinationType, id: flow.destinationId });
    return stages;
  }

  sendToStage(record, flow = this.flows.find((entry) => entry.id === record.eventFlow?.flowId)) {
    if (!record?.eventFlow || !flow) return false;
    const stages = this.getStages(flow);
    const stage = stages[record.eventFlow.stageIndex];
    if (!stage) {
      this.completeRecord(record, flow);
      return false;
    }
    if (stage.type === 'seating') {
      const point = this.crowd.seating.assign(record, { areaId: stage.id });
      if (!point) {
        this.failRecord(record, flow, 'Tidak ada tempat duduk yang dapat dijangkau.');
        return false;
      }
      return true;
    }
    const waypoint = this.crowd.navigation.waypoints.records.get(stage.id);
    if (!waypoint) {
      this.failRecord(record, flow, 'Waypoint tujuan tidak ditemukan.');
      return false;
    }
    record.walkingSpeed = flow.speed;
    record.navigationMode = 'astar';
    record.agent.setDestination(waypoint.position, 'follow-flow', { waypointId: waypoint.id });
    return true;
  }

  handleArrival(record) {
    const state = record?.eventFlow;
    if (!state || state.status !== 'active') return false;
    const flow = this.flows.find((entry) => entry.id === state.flowId);
    if (!flow) {
      state.status = 'failed';
      record.agent.setBehavior('idle');
      return false;
    }
    state.stageIndex += 1;
    const stages = this.getStages(flow);
    if (state.stageIndex >= stages.length) this.completeRecord(record, flow);
    else this.sendToStage(record, flow);
    return true;
  }

  handleBlocked(record) {
    const state = record?.eventFlow;
    if (!state || state.status !== 'active' || record.navigation?.status !== 'failed') return false;
    const flow = this.flows.find((entry) => entry.id === state.flowId);
    if (flow) this.failRecord(record, flow, record.navigation.reason || 'Rute alur gagal.');
    return true;
  }

  completeRecord(record, flow) {
    if (!record?.eventFlow || record.eventFlow.status !== 'active') return;
    record.eventFlow.status = 'completed';
    flow.completed += 1;
    this.onChange?.('arrive');
  }

  failRecord(record, flow, reason) {
    if (!record?.eventFlow || record.eventFlow.status !== 'active') return;
    record.eventFlow.status = 'failed';
    record.eventFlow.reason = reason;
    flow.failed += 1;
    this.crowd?.seating?.release(record, { silent: true });
    record.agent.setBehavior('idle');
    this.onNotice?.('Karakter gagal mengikuti alur', `${record.name}: ${reason}`, 'warning');
    this.onChange?.('failed');
  }

  activeCharacterCount(flow) {
    return flow.characterIds.reduce((count, id) => {
      const record = this.crowd?.characters?.records.get(id);
      return count + (record?.eventFlow?.status === 'active' ? 1 : 0);
    }, 0);
  }

  forget(characterId) {
    for (const flow of this.flows) flow.characterIds = flow.characterIds.filter((id) => id !== characterId);
  }

  handleWaypointRemoved(id) {
    for (const flow of this.flows) {
      const referenced = flow.startWaypointId === id
        || flow.routeWaypointIds.includes(id)
        || (flow.destinationType === 'waypoint' && flow.destinationId === id);
      if (referenced && ['running', 'paused'].includes(flow.status)) {
        this.invalidateFlow(flow, 'Waypoint yang digunakan alur sudah dihapus.');
      }
      if (flow.startWaypointId === id) flow.startWaypointId = '';
      flow.routeWaypointIds = flow.routeWaypointIds.filter((entry) => entry !== id);
      if (flow.destinationType === 'waypoint' && flow.destinationId === id) flow.destinationId = '';
    }
  }

  handleWaypointUpdated(id) {
    for (const flow of this.flows) {
      if (!['running', 'paused'].includes(flow.status)) continue;
      for (const characterId of flow.characterIds) {
        const record = this.crowd?.characters?.records.get(characterId);
        const stage = record?.eventFlow ? this.getStages(flow)[record.eventFlow.stageIndex] : null;
        if (stage?.type === 'waypoint' && stage.id === id) this.sendToStage(record, flow);
      }
    }
  }

  handleSeatingRemoved(areaId) {
    for (const flow of this.flows) {
      if (flow.destinationType === 'seating' && flow.destinationId === areaId) {
        if (['running', 'paused'].includes(flow.status)) {
          this.invalidateFlow(flow, 'Area tempat duduk tujuan alur sudah dihapus atau dinonaktifkan.');
        }
        flow.destinationId = '';
      }
    }
  }

  invalidateFlow(flow, reason) {
    flow.status = 'stopped';
    flow.spawnBlocked = true;
    for (const characterId of flow.characterIds) {
      const record = this.crowd?.characters?.records.get(characterId);
      if (record?.eventFlow?.status !== 'active') continue;
      this.failRecord(record, flow, reason);
    }
    if (this.runningFlowId === flow.id) this.runningFlowId = null;
    this.crowd?.setPaused?.(false);
    this.onNotice?.('Alur acara dihentikan', `${flow.name}: ${reason}`, 'warning');
    this.onChange?.('failed');
  }

  serialize() {
    return this.flows.map((flow) => ({
      id: flow.id,
      name: flow.name,
      description: flow.description,
      role: flow.role,
      count: flow.count,
      interval: flow.interval,
      speed: flow.speed,
      priority: flow.priority,
      startTime: flow.startTime,
      endTime: flow.endTime,
      startWaypointId: flow.startWaypointId,
      startPosition: flow.startPosition?.toArray() || null,
      routeWaypointIds: [...flow.routeWaypointIds],
      destinationType: flow.destinationType,
      destinationId: flow.destinationId
    }));
  }

  load(items = [], selectedId = '') {
    for (const flow of this.flows) this.reset(flow.id);
    this.flows = [];
    this.selectedId = null;
    this.runningFlowId = null;
    const seen = new Set();
    for (const item of Array.isArray(items) ? items.slice(0, 64) : []) {
      if (!item || typeof item !== 'object' || !item.id || seen.has(String(item.id))) continue;
      seen.add(String(item.id));
      this.create({ ...item, id: String(item.id) });
    }
    this.selectedId = this.flows.some((flow) => flow.id === selectedId)
      ? selectedId
      : this.flows[0]?.id || null;
  }

  dispose() {
    for (const flow of [...this.flows]) this.reset(flow.id);
    this.flows = [];
    this.selectedId = null;
    this.runningFlowId = null;
  }
}
