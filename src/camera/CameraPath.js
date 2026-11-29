import * as THREE from 'three';
import { clampNumber } from './CameraStorage.js';

export class CameraPath {
  constructor(cameraManager, director, callbacks = {}) {
    this.cameraManager = cameraManager;
    this.director = director;
    this.callbacks = callbacks;
    this.playing = false;
    this.paused = false;
    this.elapsed = 0;
    this.recordId = null;
    this.startedDirector = false;
    this.positionCurve = null;
    this.targetCurve = null;
  }

  get record() {
    return this.cameraManager.records.get(this.recordId || this.cameraManager.selectedId) || null;
  }

  addWaypoint() {
    const record = this.record;
    if (!record || record.config.locked) return false;
    const waypoint = {
      position: record.camera.position.toArray(),
      quaternion: record.camera.quaternion.toArray(),
      target: record.config.target.slice()
    };
    const waypoints = [...record.config.waypoints, waypoint];
    return this.cameraManager.updateConfig(record.id, { waypoints }, 'Waypoint kamera ditambahkan');
  }

  deleteWaypoint(index) {
    const record = this.record;
    if (!record || record.config.locked || !Number.isInteger(index)) return false;
    const waypoints = record.config.waypoints.filter((_, waypointIndex) => waypointIndex !== index);
    return this.cameraManager.updateConfig(record.id, { waypoints }, 'Waypoint kamera dihapus');
  }

  clearWaypoints() {
    const record = this.record;
    if (!record || record.config.locked) return false;
    return this.cameraManager.updateConfig(record.id, { waypoints: [] }, 'Waypoint kamera dikosongkan');
  }

  play() {
    const record = this.record;
    if (!record || record.config.waypoints.length < 2) return false;
    this.recordId = record.id;
    const settings = record.config.path;
    const positionPoints = record.config.waypoints.map((waypoint) => new THREE.Vector3().fromArray(waypoint.position));
    const targetPoints = record.config.waypoints.map((waypoint) => new THREE.Vector3().fromArray(waypoint.target));
    this.positionCurve = this.createCurve(positionPoints, settings.loop, settings.smooth);
    this.targetCurve = this.createCurve(targetPoints, settings.loop, settings.smooth);
    this.startedDirector = !this.director.active;
    if (this.startedDirector) this.director.start(record.id, false);
    else this.director.currentId = record.id;
    this.director.playing = false;
    this.elapsed = 0;
    this.playing = true;
    this.paused = false;
    this.notify();
    return true;
  }

  pause() {
    if (!this.playing) return;
    this.paused = true;
    this.notify();
  }

  resume() {
    if (!this.playing) return this.play();
    this.paused = false;
    this.notify();
  }

  stop() {
    if (!this.playing && !this.paused) return;
    this.playing = false;
    this.paused = false;
    this.elapsed = 0;
    const record = this.cameraManager.records.get(this.recordId);
    if (record) this.director.copyCamera(record.camera, this.director.viewCamera);
    if (this.startedDirector) this.director.stop();
    this.startedDirector = false;
    this.notify();
  }

  update(delta) {
    if (!this.playing || this.paused) return;
    const record = this.cameraManager.records.get(this.recordId);
    if (!record || !this.positionCurve) {
      this.stop();
      return;
    }
    const settings = record.config.path;
    this.elapsed += delta * settings.speed;
    const duration = Math.max(0.5, settings.duration);
    let progress = this.elapsed / duration;
    if (progress >= 1) {
      if (settings.loop) progress %= 1;
      else {
        progress = 1;
        this.paused = true;
        this.playing = false;
        this.notify();
      }
    }
    const position = this.positionCurve.getPointAt(progress);
    const target = this.targetCurve.getPointAt(progress);
    this.director.viewCamera.position.copy(position);
    this.director.viewCamera.lookAt(target);
    this.director.viewCamera.aspect = this.director.sceneManager.camera.aspect;
    this.director.viewCamera.fov = record.camera.fov;
    this.director.viewCamera.near = record.camera.near;
    this.director.viewCamera.far = record.camera.far;
    this.director.viewCamera.updateProjectionMatrix();
    this.director.viewCamera.updateMatrixWorld(true);
  }

  createCurve(points, loop, smooth) {
    if (smooth) return new THREE.CatmullRomCurve3(points, loop, 'centripetal');
    const curve = new THREE.CurvePath();
    const segmentCount = loop ? points.length : points.length - 1;
    for (let index = 0; index < segmentCount; index += 1) {
      curve.add(new THREE.LineCurve3(points[index], points[(index + 1) % points.length]));
    }
    return curve;
  }

  updateSettings(updates) {
    const record = this.record;
    if (!record) return false;
    const current = record.config.path;
    const next = {
      duration: clampNumber(updates.duration, current.duration, 1, 120),
      speed: clampNumber(updates.speed, current.speed, 0.1, 4),
      loop: updates.loop ?? current.loop,
      smooth: updates.smooth ?? current.smooth
    };
    return this.cameraManager.updateConfig(record.id, { path: next }, 'Pengaturan path kamera diperbarui');
  }

  notify() {
    this.callbacks.onStateChange?.(this);
  }

  dispose() {
    this.stop();
  }
}
