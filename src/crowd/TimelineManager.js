import * as THREE from 'three';
import { formatSimulationClock } from './EventScheduleManager.js';

const SPEEDS = [1, 2, 5, 10, 30];
const STEP = 0.05;
const REPLAY_STEP = STEP;

function finite(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

export class TimelineManager {
  constructor(sceneManager, { onChange, onProgress } = {}) {
    this.sceneManager = sceneManager;
    this.onChange = onChange;
    this.onProgress = onProgress;
    this.duration = 16200;
    this.speed = 1;
    this.startClock = 7 * 3600;
    this.time = 0;
    this.status = 'idle';
    this.accumulator = 0;
    this.saveElapsed = 0;
    this.replaying = false;
    this.needsReplay = false;
    this.baseline = null;
    this.baselineSelectedId = null;
    this.replayToken = 0;
  }

  get crowd() {
    return this.sceneManager.crowdSimulation;
  }

  get playing() {
    return this.status === 'running';
  }

  get clockText() {
    return formatSimulationClock(this.startClock + this.time);
  }

  captureBaseline() {
    this.baselineSelectedId = this.crowd.characters.selectedId;
    this.baseline = this.crowd.characters.list.map((record) => ({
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
      targetWaypointId: record.targetWaypointId || '',
      routeWaypointIds: Array.isArray(record.routeWaypointIds) ? [...record.routeWaypointIds] : [],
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

  restoreBaseline() {
    const characters = this.crowd.characters;
    characters.clear();
    const waypoints = this.crowd.navigation?.waypoints?.records || new Map();
    for (const snapshot of this.baseline || []) {
      const asset = snapshot.assetId ? this.crowd.characterLoader.get(snapshot.assetId) : null;
      const options = {
        id: snapshot.id,
        name: snapshot.name,
        role: snapshot.role,
        assetId: String(snapshot.assetId || ''),
        assetName: String(snapshot.assetName || ''),
        sourceHeight: snapshot.sourceHeight,
        position: snapshot.position,
        destination: snapshot.destination,
        height: snapshot.height,
        scale: snapshot.scale,
        rotationY: snapshot.rotationY,
        visible: snapshot.visible,
        animationSpeed: snapshot.animationSpeed,
        walkingSpeed: snapshot.walkingSpeed,
        navigationMode: snapshot.navigationMode,
        behavior: snapshot.behavior,
        animation: snapshot.animation
      };
      const record = asset?.status === 'ready'
        ? characters.addAsset(asset, options)
        : characters.createPlaceholder(snapshot.role, {
          ...options,
          placeholder: true,
          missingAsset: Boolean(snapshot.assetId)
        });
      const validTargetWp = snapshot.targetWaypointId && waypoints.has(snapshot.targetWaypointId)
        ? snapshot.targetWaypointId
        : '';
      const validRouteWps = Array.isArray(snapshot.routeWaypointIds)
        ? snapshot.routeWaypointIds.filter((id) => waypoints.has(id))
        : [];
      if (snapshot.behavior && snapshot.behavior !== 'idle') {
        record.agent.setDestination(snapshot.destination, snapshot.behavior, {
          waypointId: validTargetWp,
          routeWaypointIds: validRouteWps
        });
      } else {
        record.agent.setBehavior('idle');
      }
      if (snapshot.seating) this.restoreSeating(record, snapshot.seating);
      characters.applyTransform(record);
    }
    if (this.baselineSelectedId && characters.records.has(this.baselineSelectedId)) {
      characters.select(this.baselineSelectedId);
    } else if (this.baseline?.length && characters.records.has(this.baseline[0].id)) {
      characters.select(this.baseline[0].id);
    }
  }

  restoreSeating(record, seating) {
    const point = this.crowd.seating.points.find((entry) => entry.id === seating.pointId);
    const area = this.crowd.seating.areas.find((entry) => entry.id === seating.areaId);
    if (!point || !area?.enabled || (point.occupiedBy && point.occupiedBy !== record.id)) {
      record.seating = {
        pointId: String(seating.pointId || ''),
        areaId: String(seating.areaId || ''),
        approach: Array.isArray(seating.approach) ? [...seating.approach] : null,
        status: seating.status === 'seated' ? 'seated' : 'approaching'
      };
      this.crowd.seating.invalidateSeat(record, 'Kursi baseline tidak tersedia saat replay.');
      return;
    }
    delete record.seatingRecovery;
    point.occupiedBy = record.id;
    this.crowd.seating.assignments.set(record.id, point.id);
    record.seating = { ...seating, approach: seating.approach ? [...seating.approach] : null };
    if (seating.status === 'seated') {
      record.position.copy(point.position);
      record.destination.copy(point.position);
      record.root.position.copy(point.position);
      record.rotationY = THREE.MathUtils.radToDeg(Math.atan2(point.facing.x, point.facing.z));
      record.behavior = 'idle';
      record.agent.destination.copy(point.position);
      record.agent.velocity.set(0, 0, 0);
      record.agent.clearPath('idle');
      record.agent.setState('seated');
      record.animator.playSitting();
      record.navigation = { status: 'seated', reason: '', version: 0, points: 0 };
    } else if (seating.approach) {
      record.agent.setDestination(seating.approach, 'go-to-seat');
    }
  }

  async play() {
    if (this.status === 'seeking') return false;
    if (this.status === 'paused' || this.status === 'stopped') {
      if (this.needsReplay) return this.seek(this.time, { resume: true });
      return this.resume();
    }
    if (this.status === 'running') return true;
    if (this.status === 'completed') {
      const restarted = await this.seek(0);
      if (!restarted) return false;
    }
    if (!this.baseline) this.captureBaseline();
    this.status = 'running';
    this.accumulator = 0;
    this.crowd.setPaused(false);
    this.onChange?.('timeline-play');
    return true;
  }

  pause() {
    if (!this.playing) return false;
    this.status = 'paused';
    this.accumulator = 0;
    this.crowd.setPaused(true);
    this.onChange?.('timeline-pause');
    return true;
  }

  resume() {
    if (!['paused', 'stopped'].includes(this.status)) return false;
    this.status = 'running';
    this.accumulator = 0;
    this.crowd.setPaused(false);
    this.onChange?.('timeline-resume');
    return true;
  }

  stop() {
    this.replayToken += 1;
    this.replaying = false;
    this.needsReplay = true;
    this.status = 'stopped';
    this.accumulator = 0;
    this.crowd.eventFlow.stop();
    this.crowd.setPaused(true);
    this.onProgress?.({ active: false, progress: this.duration ? this.time / this.duration : 0, target: this.time });
    this.onChange?.('timeline-stop');
    return true;
  }

  async reset() {
    const reset = await this.seek(0);
    if (!reset) return false;
    this.status = 'idle';
    this.baseline = null;
    this.baselineSelectedId = null;
    this.crowd.setPaused(false);
    this.crowd.cameraStudio?.cues?.evaluate?.();
    this.onChange?.('timeline-reset');
    return true;
  }

  async seek(target, { resume = false } = {}) {
    if (this.replaying) return false;
    const destination = finite(Number(target), this.time, 0, this.duration);
    const token = ++this.replayToken;
    if (!this.baseline) this.captureBaseline();
    this.replaying = true;
    this.status = 'seeking';
    this.accumulator = 0;
    this.crowd.setPaused(true);
    this.crowd.characters.clear();
    for (const flow of this.crowd.eventFlow.flows) this.crowd.eventFlow.reset(flow.id);
    this.crowd.schedule.resetExecution();
    this.restoreBaseline();
    this.time = 0;
    this.saveElapsed = 0;
    this.onChange?.('timeline-seek-start');
    this.onProgress?.({ active: true, progress: 0, target: destination });

    let sliceStart = performance.now();
    while (this.time < destination - 0.0001) {
      if (token !== this.replayToken) {
        this.replaying = false;
        this.needsReplay = true;
        this.onProgress?.({ active: false, progress: this.duration ? this.time / this.duration : 0, target: this.time });
        return false;
      }
      const delta = Math.min(REPLAY_STEP, destination - this.time);
      this.step(delta, { fast: false });
      if (performance.now() - sliceStart >= 16) {
        this.onProgress?.({ active: true, progress: this.time / Math.max(destination, 0.001), target: destination });
        await new Promise((resolve) => window.setTimeout(resolve, 0));
        sliceStart = performance.now();
      }
    }
    this.replaying = false;
    this.needsReplay = false;
    this.time = Math.round(destination * 1e6) / 1e6;
    this.status = resume ? 'running' : 'paused';
    this.crowd.setPaused(!resume);
    this.crowd.density.refresh();
    this.crowd.cameraStudio?.cues?.evaluate?.();
    this.onProgress?.({ active: false, progress: 1, target: destination });
    this.onChange?.(resume ? 'timeline-seek-resume' : 'timeline-seek');
    return true;
  }

  step(delta, { fast = false } = {}) {
    this.time = Math.min(this.duration, Math.round((this.time + delta) * 1e6) / 1e6);
    this.crowd.schedule.updateExecution(this.time);
    this.crowd.eventFlow.update(delta);
    this.crowd.characters.update(delta, { fast });
    this.saveElapsed += delta;
    if (this.saveElapsed >= 5) {
      this.saveElapsed = 0;
      this.onChange?.('timeline-checkpoint');
    }
  }

  update(realDelta) {
    if (!this.playing || this.replaying) return;
    this.accumulator += Math.min(Math.max(realDelta, 0), 0.1) * this.speed;
    let steps = 0;
    while (this.accumulator + 0.000001 >= STEP && steps < 120) {
      this.step(STEP);
      this.accumulator -= STEP;
      steps += 1;
    }
    if (this.time >= this.duration && this.playing) {
      this.status = 'completed';
      this.accumulator = 0;
      this.crowd.setPaused(true);
      this.onChange?.('timeline-complete');
    }
  }

  setDuration(value) {
    if (this.replaying) return this.duration;
    this.duration = finite(value, this.duration, 60, 86400);
    this.time = Math.min(this.time, this.duration);
    this.onChange?.('timeline-config');
    return this.duration;
  }

  setSpeed(value) {
    const speed = Number(value);
    this.speed = SPEEDS.includes(speed) ? speed : 1;
    this.onChange?.('timeline-config');
    return this.speed;
  }

  setStartClock(value) {
    this.startClock = finite(value, this.startClock, 0, 86399);
    this.onChange?.('timeline-config');
    return this.startClock;
  }

  serialize() {
    return { duration: this.duration, speed: this.speed, startClock: this.startClock, time: this.time };
  }

  load(data = {}) {
    this.replayToken += 1;
    this.replaying = false;
    this.duration = finite(data.duration, this.duration, 60, 86400);
    this.speed = SPEEDS.includes(Number(data.speed)) ? Number(data.speed) : 1;
    this.startClock = finite(data.startClock, this.startClock, 0, 86399);
    this.time = finite(data.time, 0, 0, this.duration);
    this.status = this.time > 0 ? 'paused' : 'idle';
    this.needsReplay = this.time > 0;
    this.accumulator = 0;
    this.baseline = null;
    this.crowd.setPaused(this.time > 0);
  }
}
