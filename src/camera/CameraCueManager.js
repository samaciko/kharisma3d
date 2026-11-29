import { clampNumber } from './CameraStorage.js';

function createId() {
  const random = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `camera-cue-${random}`;
}

function normalize(input = {}, index = 0) {
  return {
    id: typeof input.id === 'string' && input.id ? input.id : createId(),
    name: String(input.name || `Cue ${index + 1}`).trim().slice(0, 80) || `Cue ${index + 1}`,
    time: clampNumber(input.time, index * 900, 0, 86399),
    cameraId: String(input.cameraId || ''),
    transition: input.transition === 'smooth' ? 'smooth' : 'cut',
    transitionDuration: clampNumber(input.transitionDuration, 1.2, 0, 10)
  };
}

export class CameraCueManager {
  constructor(cameraManager, director, { onChange } = {}) {
    this.cameraManager = cameraManager;
    this.director = director;
    this.onChange = onChange;
    this.items = [];
    this.lastSignature = null;
  }

  get timeline() {
    return this.cameraManager.sceneManager.crowdSimulation?.timeline || null;
  }

  create(options = {}) {
    const item = normalize(options, this.items.length);
    this.items.push(item);
    this.lastSignature = null;
    this.onChange?.('camera-cue-create');
    return item;
  }

  update(id, updates = {}) {
    const item = this.items.find((entry) => entry.id === id);
    if (!item) return false;
    Object.assign(item, normalize({ ...item, ...updates, id: item.id }, this.items.indexOf(item)));
    this.lastSignature = null;
    this.onChange?.('camera-cue-update');
    return true;
  }

  remove(id) {
    const index = this.items.findIndex((entry) => entry.id === id);
    if (index < 0) return false;
    this.items.splice(index, 1);
    this.lastSignature = null;
    this.onChange?.('camera-cue-remove');
    return true;
  }

  move(id, direction) {
    const index = this.items.findIndex((entry) => entry.id === id);
    const next = index + Number(direction);
    if (index < 0 || next < 0 || next >= this.items.length) return false;
    const [item] = this.items.splice(index, 1);
    this.items.splice(next, 0, item);
    this.onChange?.('camera-cue-move');
    return true;
  }

  removeByCamera(cameraId) {
    const remaining = this.items.filter((item) => item.cameraId !== cameraId);
    if (remaining.length === this.items.length) return false;
    this.items = remaining;
    this.lastSignature = null;
    this.onChange?.('camera-cue-camera-remove');
    return true;
  }

  latestAt(absoluteTime) {
    let latest = null;
    for (const item of this.items) {
      if (item.time <= absoluteTime + 0.0001 && (!latest || item.time >= latest.time)) latest = item;
    }
    return latest;
  }

  evaluate() {
    const timeline = this.timeline;
    if (!timeline || !this.cameraManager.director.timelineSync || timeline.replaying) return;
    const absoluteTime = ((timeline.startClock + timeline.time) % 86400 + 86400) % 86400;
    const active = this.latestAt(absoluteTime);
    const signature = active
      ? `${active.id}:${active.cameraId}:${active.transition}:${active.transitionDuration}:${active.time}`
      : 'none';
    if (signature === this.lastSignature) return;
    const previous = this.lastSignature;
    this.lastSignature = signature;
    if (!active) {
      if (previous && previous !== 'none') this.director.stop();
      return;
    }
    if (!this.cameraManager.records.has(active.cameraId)) return;
    const sinceCue = (absoluteTime - active.time + 86400) % 86400;
    const smooth = active.transition === 'smooth'
      && timeline.playing
      && active.transitionDuration > 0
      && sinceCue < active.transitionDuration;
    const timelineStart = timeline.time - sinceCue;
    this.director.playing = false;
    this.director.paused = false;
    this.director.start(active.cameraId, smooth, {
      timeSource: 'timeline',
      startTime: timelineStart,
      duration: active.transitionDuration
    });
  }

  serialize() {
    return this.items.map((item) => ({ ...item }));
  }

  load(items = []) {
    this.items = (Array.isArray(items) ? items : [])
      .slice(0, 100)
      .map((item, index) => normalize(item, index));
    this.lastSignature = null;
    this.onChange?.('camera-cue-load');
  }
}
