export const SCHEDULE_ACTIONS = [
  { id: 'none', name: 'Tidak ada aksi' },
  { id: 'play-flow', name: 'Jalankan Event Flow' },
  { id: 'seat-all', name: 'Arahkan ke tempat duduk' },
  { id: 'wait-all', name: 'Tunggu di posisi' },
  { id: 'go-waypoint', name: 'Menuju waypoint' }
];

const DEFAULT_SCHEDULE = [
  { time: 0, name: 'Gerbang dibuka', action: 'none', targetId: '' },
  { time: 900, name: 'Peserta mulai berdatangan', action: 'play-flow', targetId: '' },
  { time: 1800, name: 'Registrasi peserta', action: 'none', targetId: '' },
  { time: 3600, name: 'Peserta memasuki area tempat duduk', action: 'seat-all', targetId: '' },
  { time: 5400, name: 'Acara dimulai', action: 'none', targetId: '' },
  { time: 7200, name: 'Kedatangan tamu VIP', action: 'play-flow', targetId: '' },
  { time: 9000, name: 'Acara inti', action: 'none', targetId: '' },
  { time: 14400, name: 'Penutupan', action: 'none', targetId: '' },
  { time: 15300, name: 'Peserta meninggalkan lokasi', action: 'play-flow', targetId: '' }
];

function createId() {
  const random = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `schedule-${random}`;
}

function finite(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

export function formatSimulationClock(seconds) {
  const normalized = ((Math.floor(Number(seconds) || 0) % 86400) + 86400) % 86400;
  const hours = Math.floor(normalized / 3600);
  const minutes = Math.floor((normalized % 3600) / 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function parseSimulationClock(value) {
  const match = String(value || '').trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 3600 + minutes * 60;
}

export class EventScheduleManager {
  constructor(sceneManager, { onChange, onNotice } = {}) {
    this.sceneManager = sceneManager;
    this.onChange = onChange;
    this.onNotice = onNotice;
    this.items = DEFAULT_SCHEDULE.map((item, index) => this.normalize({ ...item, id: `schedule-default-${index + 1}` }, index));
  }

  get crowd() {
    return this.sceneManager.crowdSimulation;
  }

  normalize(input = {}, index = 0) {
    return {
      id: typeof input.id === 'string' && input.id ? input.id : createId(),
      name: String(input.name || `Kegiatan ${index + 1}`).trim().slice(0, 80) || `Kegiatan ${index + 1}`,
      time: finite(input.time, index * 900, 0, 86400),
      action: SCHEDULE_ACTIONS.some((action) => action.id === input.action) ? input.action : 'none',
      targetId: String(input.targetId || ''),
      status: 'pending',
      lastResult: ''
    };
  }

  create(options = {}) {
    const item = this.normalize(options, this.items.length);
    this.items.push(item);
    this.onChange?.('schedule-create');
    return item;
  }

  update(id, updates = {}) {
    const item = this.items.find((entry) => entry.id === id);
    if (!item) return false;
    if (typeof updates.name === 'string' && updates.name.trim()) item.name = updates.name.trim().slice(0, 80);
    if ('time' in updates) item.time = finite(updates.time, item.time, 0, 86400);
    if (SCHEDULE_ACTIONS.some((action) => action.id === updates.action)) item.action = updates.action;
    if ('targetId' in updates) item.targetId = String(updates.targetId || '');
    item.status = 'pending';
    item.lastResult = '';
    this.onChange?.('schedule-update');
    return true;
  }

  remove(id) {
    const index = this.items.findIndex((entry) => entry.id === id);
    if (index < 0) return false;
    this.items.splice(index, 1);
    this.onChange?.('schedule-remove');
    return true;
  }

  move(id, direction) {
    const index = this.items.findIndex((entry) => entry.id === id);
    const next = index + Number(direction);
    if (index < 0 || next < 0 || next >= this.items.length) return false;
    const [item] = this.items.splice(index, 1);
    this.items.splice(next, 0, item);
    this.onChange?.('schedule-move');
    return true;
  }

  resetExecution() {
    for (const item of this.items) {
      item.status = 'pending';
      item.lastResult = '';
    }
  }

  updateExecution(time) {
    for (const item of this.items) {
      if (item.status !== 'pending' || time + 0.0001 < item.time) continue;
      item.status = 'running';
      const result = this.execute(item);
      item.status = result.ok ? 'done' : 'skipped';
      item.lastResult = result.reason || (result.ok ? 'Dijalankan' : 'Dilewati');
      this.onChange?.(result.ok ? 'schedule-run' : 'schedule-skip');
    }
  }

  execute(item) {
    const crowd = this.crowd;
    if (!crowd) return { ok: false, reason: 'Crowd belum siap.' };
    if (item.action === 'none') return { ok: true, reason: 'Penanda waktu' };
    if (item.action === 'play-flow') {
      const flow = crowd.eventFlow.flows.find((entry) => entry.id === item.targetId);
      if (!flow) return { ok: false, reason: 'Pilih Event Flow tujuan.' };
      return crowd.eventFlow.play(flow.id)
        ? { ok: true, reason: flow.name }
        : { ok: false, reason: 'Event Flow tidak siap dijalankan.' };
    }
    if (item.action === 'seat-all') {
      const result = crowd.assignAllSeats(item.targetId);
      return result.assigned > 0
        ? { ok: true, reason: `${result.assigned} karakter diarahkan` }
        : { ok: false, reason: 'Tidak ada karakter yang mendapat tempat duduk.' };
    }
    if (item.action === 'wait-all') {
      let count = 0;
      for (const record of crowd.characters.list) {
        if (!record.visible || record.seating?.status === 'seated') continue;
        record.agent.setBehavior('idle');
        count += 1;
      }
      return { ok: true, reason: `${count} karakter menunggu` };
    }
    if (item.action === 'go-waypoint') {
      const waypoint = crowd.navigation.waypoints.records.get(item.targetId);
      if (!waypoint) return { ok: false, reason: 'Pilih waypoint tujuan.' };
      let count = 0;
      for (const record of crowd.characters.list) {
        if (!record.visible || record.seating?.status === 'seated') continue;
        record.navigationMode = 'astar';
        record.agent.setDestination(waypoint.position, 'follow-flow', { waypointId: waypoint.id });
        count += 1;
      }
      return { ok: true, reason: `${count} karakter menuju ${waypoint.name}` };
    }
    return { ok: false, reason: 'Aksi jadwal tidak dikenal.' };
  }

  handleWaypointRemoved(id) {
    let changed = false;
    for (const item of this.items) {
      if (item.action === 'go-waypoint' && item.targetId === id) {
        item.targetId = '';
        if (item.status === 'pending') item.lastResult = 'Waypoint tujuan telah dihapus.';
        changed = true;
      }
    }
    if (changed) this.onChange?.('schedule-waypoint-removed');
  }

  handleSeatingRemoved(areaId) {
    let changed = false;
    for (const item of this.items) {
      if (item.action === 'seat-all' && item.targetId === areaId) {
        item.targetId = '';
        if (item.status === 'pending') item.lastResult = 'Area tempat duduk tujuan telah dihapus.';
        changed = true;
      }
    }
    if (changed) this.onChange?.('schedule-seating-removed');
  }

  serialize() {
    return this.items.map((item) => ({
      id: item.id,
      name: item.name,
      time: item.time,
      action: item.action,
      targetId: item.targetId
    }));
  }

  load(items) {
    this.items = (Array.isArray(items) ? items : DEFAULT_SCHEDULE)
      .filter((item) => item && typeof item === 'object')
      .slice(0, 100)
      .map((item, index) => this.normalize(item, index));
    this.onChange?.('schedule-load');
  }
}
