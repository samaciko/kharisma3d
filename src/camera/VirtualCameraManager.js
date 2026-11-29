import * as THREE from 'three';
import {
  DEFAULT_CAMERA,
  RESOLUTION_PRESETS,
  CAMERA_CONFIG_VERSION,
  CameraStorage,
  clampNumber,
  createCameraId,
  fovFromFocalLength,
  focalLengthFromFov,
  normalizeCamera,
  normalizeProject
} from './CameraStorage.js';
import { CameraHelperManager } from './CameraHelperManager.js';

export const CAMERA_PRESETS = [
  { id: 'main-stage', name: 'Main Stage' },
  { id: 'front-audience', name: 'Front Audience' },
  { id: 'rear-audience', name: 'Rear Audience' },
  { id: 'left-side', name: 'Left Side' },
  { id: 'right-side', name: 'Right Side' },
  { id: 'vip', name: 'VIP' },
  { id: 'entrance', name: 'Entrance' },
  { id: 'mobile', name: 'Mobile' }
];

const HISTORY_LIMIT = 40;

export class VirtualCameraManager {
  constructor(sceneManager, callbacks = {}) {
    this.sceneManager = sceneManager;
    this.callbacks = callbacks;
    this.records = new Map();
    this.selectedId = null;
    this.activeCameraId = null;
    this.projectName = '';
    this.projectSignature = 'default';
    this.projectLoaded = false;
    this.undoStack = [];
    this.redoStack = [];
    this.saveTimer = null;
    this.director = { sequence: [], transitionDuration: 1.2, timelineSync: false, holdDuration: 1.5 };
    this.monitor = { layout: 4, cameraIds: [] };
    this.cues = null;
    this.walkthrough = { simulationMode: 'continue' };
    this.followTargetPosition = new THREE.Vector3();
    this.followFocus = new THREE.Vector3();
    this.followOffset = new THREE.Vector3();
    this.followDesired = new THREE.Vector3();
    this.trackingTarget = new THREE.Vector3();
    this.trackingBounds = new THREE.Box3();
    this.helpers = new CameraHelperManager(sceneManager);
  }

  get list() {
    return [...this.records.values()];
  }

  get selectedRecord() {
    return this.records.get(this.selectedId) || null;
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  setProject(name, signature, restore = true) {
    this.projectName = name || '';
    this.projectSignature = signature || 'default';
    this.projectLoaded = false;
    if (!restore) return;
    const saved = CameraStorage.readAutosave(this.projectSignature);
    if (saved) this.restoreProject(saved);
    this.projectLoaded = true;
  }

  restoreProject(project, { notify = true, restoreCrowd = true } = {}) {
    const normalized = normalizeProject(project);
    this.clearRecords();
    normalized.cameras.forEach((config) => this.createRecord(config, false));
    this.director = normalized.director;
    this.monitor = normalized.monitor;
    this.walkthrough = normalized.walkthrough || { simulationMode: 'continue' };
    const validIds = new Set(this.records.keys());
    this.director.sequence = this.director.sequence.filter((id) => validIds.has(id));
    this.monitor.cameraIds = this.monitor.cameraIds.filter((id) => validIds.has(id));
    this.cues?.load(normalized.cameraCues);
    if (!this.monitor.cameraIds.length) {
      this.monitor.cameraIds = this.list.slice(0, Number(this.monitor.layout)).map((record) => record.id);
    }
    this.selectedId = this.records.has(normalized.activeCameraId)
      ? normalized.activeCameraId
      : this.list[0]?.id || null;
    this.activeCameraId = this.records.has(normalized.activeCameraId)
      ? normalized.activeCameraId
      : this.list[0]?.id || null;
    this.projectLoaded = true;
    this.undoStack = [];
    this.redoStack = [];
    this.refreshHelpers();
    if (restoreCrowd) this.sceneManager.crowdSimulation?.restore(normalized.crowd);
    this.reconcileFollowTargets({ reason: 'Target crowd tersimpan tidak tersedia saat proyek dibuka.', notify: false });
    if (notify) this.notify('restore');
  }

  createRecord(config, notify = true) {
    const normalized = normalizeCamera(config);
    const camera = new THREE.PerspectiveCamera(
      normalized.fov,
      normalized.aspect,
      normalized.near,
      normalized.far
    );
    camera.name = `VCAM_${normalized.name}`;
    camera.position.fromArray(normalized.position);
    camera.quaternion.fromArray(normalized.quaternion);
    camera.layers.set(0);
    camera.userData.virtualCameraId = normalized.id;
    camera.userData.locked = normalized.locked;
    this.sceneManager.scene.add(camera);

    const record = { id: normalized.id, camera, config: normalized, followState: null, followStatus: null };
    this.records.set(record.id, record);
    this.helpers.create(record);
    if (!this.selectedId) this.selectedId = record.id;
    if (!this.activeCameraId) this.activeCameraId = record.id;
    if (notify) {
      this.queueSave();
      this.refreshHelpers();
      this.notify('create');
    }
    return record;
  }

  create(name = '', options = {}) {
    const before = this.serialize();
    const count = this.list.length + 1;
    const record = this.createRecord({
      ...DEFAULT_CAMERA,
      name: name || `Camera ${String(count).padStart(2, '0')}`,
      ...options
    }, false);
    this.selectedId = record.id;
    if (!this.activeCameraId) this.activeCameraId = record.id;
    this.ensureMonitorSelection();
    this.commitChange('Kamera dibuat', before);
    return record;
  }

  createFromEditor(name = '') {
    const editor = this.sceneManager.camera;
    const aspect = editor.aspect || 16 / 9;
    const resolution = aspect > 1
      ? RESOLUTION_PRESETS['1920x1080']
      : RESOLUTION_PRESETS['1080x1920'];
    return this.create(name || 'Editor Camera', {
      position: editor.position.toArray(),
      quaternion: editor.quaternion.toArray(),
      target: this.sceneManager.controls.target.toArray(),
      targetMode: 'none',
      fov: editor.fov,
      sensorHeight: 24,
      focalLength: focalLengthFromFov(editor.fov, 24),
      aspect,
      resolutionPreset: aspect > 1 ? '1920x1080' : '1080x1920',
      resolutionWidth: resolution.width,
      resolutionHeight: resolution.height,
      near: editor.near,
      far: editor.far
    });
  }

  createPreset(presetId) {
    const preset = CAMERA_PRESETS.find((item) => item.id === presetId);
    if (!preset) return null;
    const bounds = this.sceneManager.getModelBounds();
    const fallback = new THREE.Box3(new THREE.Vector3(-8, 0, -8), new THREE.Vector3(8, 5, 8));
    if (bounds.isEmpty()) bounds.copy(fallback);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const target = new THREE.Vector3(center.x, Math.max(center.y, Math.min(2, bounds.max.y)), center.z);
    const distance = Math.max(size.x, size.z, 6);
    const height = Math.max(1.7, size.y * 0.35);
    const exteriorHeight = bounds.max.y + Math.max(1.2, size.y * 0.35);
    const positions = {
      'main-stage': new THREE.Vector3(center.x, target.y + height, center.z + distance * 0.55),
      'front-audience': new THREE.Vector3(center.x, Math.max(1.7, size.y * 0.3), center.z + distance * 0.78),
      'rear-audience': new THREE.Vector3(center.x, exteriorHeight, center.z - distance * 0.78),
      'left-side': new THREE.Vector3(center.x - distance * 0.78, exteriorHeight, center.z),
      'right-side': new THREE.Vector3(center.x + distance * 0.78, exteriorHeight, center.z),
      vip: new THREE.Vector3(center.x + distance * 0.3, target.y + Math.max(1.8, height), center.z + distance * 0.36),
      entrance: new THREE.Vector3(center.x, 1.65, bounds.max.z + Math.max(2, distance * 0.2)),
      mobile: new THREE.Vector3(center.x + distance * 0.55, target.y + height * 0.7, center.z + distance * 0.72)
    };
    const position = positions[preset.id];
    const vertical = preset.id === 'mobile';
    const presetFov = vertical ? 50 : 45;
    const camera = new THREE.PerspectiveCamera(presetFov, 16 / 9, 0.05, Math.max(500, distance * 20));
    camera.position.copy(position);
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
    const resolution = vertical ? RESOLUTION_PRESETS['1080x1920'] : RESOLUTION_PRESETS['1920x1080'];
    return this.create(preset.name, {
      preset: preset.id,
      position: position.toArray(),
      quaternion: camera.quaternion.toArray(),
      target: target.toArray(),
      targetMode: 'stage',
      fov: presetFov,
      focalLength: focalLengthFromFov(presetFov, 24),
      aspect: resolution.width / resolution.height,
      resolutionPreset: vertical ? '1080x1920' : '1920x1080',
      resolutionWidth: resolution.width,
      resolutionHeight: resolution.height,
      far: camera.far
    });
  }

  createAllPresets() {
    const existing = new Set(this.list.map((record) => record.config.preset));
    const created = [];
    for (const preset of CAMERA_PRESETS) {
      if (existing.has(preset.id)) continue;
      const record = this.createPreset(preset.id);
      if (record) created.push(record);
    }
    return created;
  }

  duplicate(id = this.selectedId) {
    const source = this.records.get(id);
    if (!source || source.config.locked) return null;
    const before = this.serialize();
    const config = structuredClone(source.config);
    config.id = createCameraId(this.list.length);
    config.name = this.uniqueName(`${source.config.name} Copy`);
    config.locked = false;
    config.position[0] += 0.75;
    config.position[2] += 0.75;
    config.target[0] += 0.75;
    config.target[2] += 0.75;
    const record = this.createRecord(config, false);
    this.selectedId = record.id;
    this.ensureMonitorSelection();
    this.commitChange('Kamera diduplikasi', before);
    return record;
  }

  remove(id = this.selectedId) {
    const record = this.records.get(id);
    if (!record || record.config.locked) return false;
    const before = this.serialize();
    this.deleteRecord(id);
    if (this.activeCameraId === id) this.activeCameraId = this.list[0]?.id || null;
    if (this.selectedId === id) this.selectedId = this.list[0]?.id || null;
    this.director.sequence = this.director.sequence.filter((cameraId) => cameraId !== id);
    this.monitor.cameraIds = this.monitor.cameraIds.filter((cameraId) => cameraId !== id);
    this.cues?.removeByCamera(id);
    this.ensureMonitorSelection();
    this.commitChange('Kamera dihapus', before);
    return true;
  }

  select(id) {
    if (!this.records.has(id)) return false;
    this.selectedId = id;
    this.refreshHelpers();
    this.notify('select');
    return true;
  }

  setActive(id) {
    if (!this.records.has(id)) return false;
    this.activeCameraId = id;
    this.notify('active');
    return true;
  }

  updateConfig(id, updates, label = 'Kamera diperbarui') {
    const record = this.records.get(id);
    if (!record || !updates) return false;
    if (record.config.locked && ('position' in updates || 'quaternion' in updates || 'rotation' in updates)) return false;
    const before = this.serialize();
    const merged = { ...record.config, ...updates };
    if ('fov' in updates && !('focalLength' in updates)) {
      merged.focalLength = focalLengthFromFov(merged.fov, merged.sensorHeight);
    } else if ('focalLength' in updates && !('fov' in updates)) {
      merged.fov = fovFromFocalLength(merged.focalLength, merged.sensorHeight);
    } else if (('sensorWidth' in updates || 'sensorHeight' in updates) && !('fov' in updates) && !('focalLength' in updates)) {
      merged.focalLength = focalLengthFromFov(merged.fov, merged.sensorHeight);
    }
    if ('resolutionPreset' in updates) {
      const preset = RESOLUTION_PRESETS[updates.resolutionPreset];
      if (preset && updates.resolutionPreset !== 'custom') {
        merged.resolutionWidth = preset.width;
        merged.resolutionHeight = preset.height;
      }
    }
    merged.aspect = merged.resolutionWidth / merged.resolutionHeight;
    if ('rotation' in updates) {
      const euler = updates.rotation;
      const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(euler.x, euler.y, euler.z));
      merged.quaternion = quaternion.toArray();
      merged.targetMode = 'none';
    }
    record.config = normalizeCamera({ ...merged, id: record.id });
    if ('followTarget' in updates || 'followCharacterKey' in updates || 'followCharacterId' in updates) {
      record.followState = null;
      if (updates.followTarget && (updates.followCharacterId || updates.followCharacterKey)) {
        record.followStatus = null;
      }
    }
    this.applyCameraConfig(record);
    this.refreshHelpers();
    this.commitChange(label, before);
    return true;
  }

  applyCameraConfig(record) {
    const config = record.config;
    record.camera.position.fromArray(config.position);
    record.camera.quaternion.fromArray(config.quaternion);
    record.camera.fov = config.fov;
    record.camera.aspect = config.aspect;
    record.camera.near = config.near;
    record.camera.far = config.far;
    record.camera.scale.set(1, 1, 1);
    record.camera.userData.locked = config.locked;
    record.camera.updateProjectionMatrix();
    record.camera.updateMatrixWorld(true);
  }

  update(delta) {
    for (const record of this.records.values()) {
      const followed = record.config.followTarget && this.updateFollow(record, delta);
      if (!followed) {
        this.updateTracking(record);
        this.applyCameraConfig(record);
      }
      this.helpers.update(record, record.id === this.selectedId);
    }
  }

  getCrowdTargetKey(record) {
    if (!record) return '';
    if (record.eventFlow?.flowId) {
      const flow = this.sceneManager.crowdSimulation?.eventFlow?.flows.find((entry) => entry.id === record.eventFlow.flowId);
      const index = flow?.characterIds?.indexOf(record.id) ?? -1;
      return `flow:${record.eventFlow.flowId}:${index}`;
    }
    return `id:${record.id}`;
  }

  getCrowdTargets() {
    return (this.sceneManager.crowdSimulation?.characters?.list || [])
      .filter((record) => record.visible)
      .map((record) => ({
        id: record.id,
        key: this.getCrowdTargetKey(record),
        name: record.name,
        role: this.sceneManager.crowdSimulation?.characters?.roleName(record.role) || record.role,
        state: record.agent.state
      }));
  }

  resolveCrowdTarget(config) {
    const characters = this.sceneManager.crowdSimulation?.characters;
    if (!characters) return null;
    if (config.followCharacterKey) {
      const byKey = characters.list.find((record) => record.visible && this.getCrowdTargetKey(record) === config.followCharacterKey);
      if (byKey) return byKey;
    }
    if (config.followCharacterId) {
      const byId = characters.records.get(config.followCharacterId);
      if (byId?.visible) return byId;
    }
    return null;
  }

  recoverFollowTarget(record, reason = 'Target crowd tidak tersedia.', { notify = true } = {}) {
    if (!record) return false;
    const hadFollow = Boolean(record.config.followTarget || record.config.followCharacterId || record.config.followCharacterKey);
    if (!hadFollow) return false;
    const pos = record.camera.position;
    const quat = record.camera.quaternion;
    if ([pos.x, pos.y, pos.z].every(Number.isFinite)) {
      record.config.position = pos.toArray();
    }
    if ([quat.x, quat.y, quat.z, quat.w].every(Number.isFinite)) {
      record.config.quaternion = quat.toArray();
    }
    record.followState = null;
    record.config.followTarget = false;
    record.config.followCharacterId = '';
    record.config.followCharacterKey = '';
    record.config.targetMode = 'none';
    record.followStatus = { available: false, reason };
    this.applyCameraConfig(record);
    this.refreshHelpers();
    if (notify) this.notify('follow-target-unavailable');
    return true;
  }

  handleCrowdTargetRemoved(characterId) {
    let changed = false;
    for (const record of this.records.values()) {
      const matchesId = record.config.followCharacterId === characterId;
      const keyLost = (record.config.followTarget || record.config.followCharacterKey) && !this.resolveCrowdTarget(record.config);
      if (matchesId || keyLost) {
        if (this.recoverFollowTarget(record, 'Target tidak tersedia karena karakter target telah dihapus.', { notify: false })) {
          changed = true;
        }
      }
    }
    if (changed) {
      this.queueSave();
      this.notify('follow-target-removed');
    }
    return changed;
  }

  handleCrowdTargetHidden(characterId) {
    let changed = false;
    for (const record of this.records.values()) {
      const matchesId = record.config.followCharacterId === characterId;
      const keyHidden = (record.config.followTarget || record.config.followCharacterKey) && !this.resolveCrowdTarget(record.config);
      if (matchesId || keyHidden) {
        if (this.recoverFollowTarget(record, 'Target tidak tersedia karena karakter target disembunyikan.', { notify: false })) {
          changed = true;
        }
      }
    }
    if (changed) {
      this.queueSave();
      this.notify('follow-target-hidden');
    }
    return changed;
  }

  reconcileFollowTargets({ reason = 'Target tidak tersedia.', notify = true } = {}) {
    let changed = false;
    for (const record of this.records.values()) {
      if (record.config.followTarget || record.config.followCharacterId || record.config.followCharacterKey) {
        const target = this.resolveCrowdTarget(record.config);
        if (!target) {
          if (this.recoverFollowTarget(record, reason, { notify: false })) changed = true;
        } else {
          record.followStatus = null;
        }
      }
    }
    if (changed && notify) this.notify('follow-target-reconcile');
    return changed;
  }

  updateFollow(record, delta) {
    const target = this.resolveCrowdTarget(record.config);
    if (!target) {
      this.recoverFollowTarget(record, 'Target tidak tersedia.', { notify: true });
      return false;
    }
    record.followStatus = null;
    target.root.updateWorldMatrix(true, false);
    const targetPosition = target.root.getWorldPosition(this.followTargetPosition);
    const focus = this.followFocus.copy(targetPosition);
    focus.y += record.config.followHeight;
    const key = this.getCrowdTargetKey(target);
    if (!record.followState || record.followState.key !== key) {
      const offset = this.followOffset.copy(record.camera.position).sub(targetPosition);
      offset.y = 0;
      if (offset.lengthSq() < 0.0001) offset.set(0, 0, 1);
      offset.normalize().multiplyScalar(record.config.followDistance);
      record.followState = { key, offset: offset.clone() };
    }
    record.followState.offset.setLength(record.config.followDistance);
    const desired = this.followDesired.copy(targetPosition).add(record.followState.offset);
    desired.y = focus.y;
    const alpha = 1 - Math.exp(-record.config.followSmoothing * Math.min(Math.max(delta, 0), 0.1));
    record.camera.position.lerp(desired, alpha);
    record.camera.lookAt(focus);
    record.camera.scale.set(1, 1, 1);
    record.camera.updateMatrixWorld(true);
    return true;
  }

  updateTracking(record) {
    const config = record.config;
    if (config.targetMode === 'none') return;
    const target = this.resolveTarget(config);
    if (!target) return;
    config.target = target.toArray();
    record.camera.position.fromArray(config.position);
    record.camera.lookAt(target);
    config.quaternion = record.camera.quaternion.toArray();
    record.camera.updateMatrixWorld(true);
  }

  resolveTarget(config) {
    if (config.targetMode === 'object') {
      let object = null;
      for (const root of this.sceneManager.modelRoots) {
        root.traverse((child) => {
          if (!object && child.uuid === config.targetObjectUuid) object = child;
        });
      }
      if (!object && config.targetObjectName) {
        for (const root of this.sceneManager.modelRoots) {
          root.traverse((child) => {
            if (!object && child.name === config.targetObjectName) object = child;
          });
        }
      }
      if (object) return object.getWorldPosition(this.trackingTarget);
      return null;
    }
    const patterns = {
      stage: /(panggung|stage|pentas)/i,
      podium: /(podium|mimbar|lectern)/i,
      leadership: /(leadership|pimpinan|vip|tamu\/vip)/i
    };
    const pattern = patterns[config.targetMode];
    if (!pattern) return this.trackingTarget.fromArray(config.target);
    let match = null;
    for (const root of this.sceneManager.modelRoots) {
      root.traverse((child) => {
        if (!match && pattern.test(child.name || '')) match = child;
      });
    }
    if (match) {
      this.trackingBounds.setFromObject(match);
      return this.trackingBounds.isEmpty()
        ? match.getWorldPosition(this.trackingTarget)
        : this.trackingBounds.getCenter(this.trackingTarget);
    }
    return this.trackingTarget.fromArray(config.target);
  }

  beginTransform(camera) {
    const record = this.getRecord(camera);
    if (!record) return;
    this.transformBefore = this.serialize();
    this.transformRecordId = record.id;
    if (record.config.followTarget) {
      record.config.followTarget = false;
      record.followState = null;
    }
  }

  liveTransform(camera) {
    const record = this.getRecord(camera);
    if (!record || !this.transformBefore) return;
    record.config.position = camera.position.toArray();
    record.config.quaternion = camera.quaternion.toArray();
    camera.scale.set(1, 1, 1);
    if (this.sceneManager.transformManager?.mode === 'rotate') record.config.targetMode = 'none';
    this.applyCameraConfig(record);
    this.refreshHelpers();
    this.notify('live');
  }

  finishTransform() {
    if (!this.transformBefore) return;
    const before = this.transformBefore;
    this.transformBefore = null;
    this.transformRecordId = null;
    this.commitChange('Transform kamera', before);
  }

  getRecord(object) {
    if (!object) return null;
    if (object.userData?.virtualCameraId) return this.records.get(object.userData.virtualCameraId) || null;
    if (object.isCamera) return this.list.find((record) => record.camera === object) || null;
    let current = object;
    while (current) {
      if (current.userData?.virtualCameraId) return this.records.get(current.userData.virtualCameraId) || null;
      if (current.userData?.cameraId) return this.records.get(current.userData.cameraId) || null;
      current = current.parent;
    }
    return null;
  }

  isCameraObject(object) {
    return Boolean(this.getRecord(object));
  }

  getPickTargets() {
    return this.helpers.getPickTargets();
  }

  getMonitorRecords() {
    const ids = this.monitor.cameraIds.filter((id) => this.records.has(id));
    if (!ids.length) return this.list.slice(0, this.monitor.layout);
    return ids.slice(0, this.monitor.layout).map((id) => this.records.get(id));
  }

  setMonitor(layout, cameraIds) {
    this.monitor.layout = [1, 2, 4, 6].includes(Number(layout)) ? Number(layout) : 4;
    if (Array.isArray(cameraIds)) {
      this.monitor.cameraIds = cameraIds.filter((id) => this.records.has(id)).slice(0, 6);
    }
    this.ensureMonitorSelection();
    this.queueSave();
    this.notify('monitor');
  }

  setDirector(sequence, transitionDuration = this.director.transitionDuration, options = {}) {
    this.director = {
      sequence: (sequence || []).filter((id) => this.records.has(id)).slice(0, 64),
      transitionDuration: clampNumber(transitionDuration, 1.2, 0, 10),
      timelineSync: options.timelineSync ?? this.director.timelineSync,
      holdDuration: clampNumber(options.holdDuration, this.director.holdDuration, 0.1, 60)
    };
    this.queueSave();
    this.notify('director');
  }

  setWalkthroughSimulationMode(mode) {
    this.walkthrough = { simulationMode: mode === 'pause' ? 'pause' : 'continue' };
    this.queueSave();
  }

  ensureMonitorSelection() {
    const missing = Number(this.monitor.layout) - this.monitor.cameraIds.length;
    if (missing <= 0) return;
    for (const record of this.list) {
      if (this.monitor.cameraIds.length >= Number(this.monitor.layout)) break;
      if (!this.monitor.cameraIds.includes(record.id)) this.monitor.cameraIds.push(record.id);
    }
  }

  refreshHelpers() {
    for (const record of this.records.values()) this.helpers.update(record, record.id === this.selectedId);
  }

  setHelpersVisible(visible) {
    this.helpers.setVisible(visible);
  }

  serialize() {
    return {
      version: CAMERA_CONFIG_VERSION,
      project: { name: this.projectName, signature: this.projectSignature },
      cameras: this.list.map((record) => structuredClone(record.config)),
      director: structuredClone(this.director),
      cameraCues: this.cues?.serialize() || [],
      walkthrough: { ...this.walkthrough },
      monitor: structuredClone(this.monitor),
      activeCameraId: this.activeCameraId,
      crowd: this.sceneManager.crowdSimulation?.serialize() || null
    };
  }

  queueSave() {
    if (!this.projectLoaded) return;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.save(), 450);
  }

  save() {
    if (!this.projectLoaded) return false;
    const saved = CameraStorage.writeAutosave(this.projectSignature, this.serialize());
    if (!saved) this.callbacks.onStorageError?.();
    return saved;
  }

  uniqueName(base) {
    let name = base;
    let index = 2;
    while (this.list.some((record) => record.config.name === name)) {
      name = `${base} ${index}`;
      index += 1;
    }
    return name;
  }

  commitChange(label, before) {
    const after = this.serialize();
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      this.undoStack.push({ label, before, after });
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
      this.redoStack = [];
    }
    this.queueSave();
    this.refreshHelpers();
    this.notify(label);
  }

  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.applySnapshot(entry.before);
    this.redoStack.push(entry);
    this.notify(`Undo: ${entry.label}`);
    return true;
  }

  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this.applySnapshot(entry.after);
    this.undoStack.push(entry);
    this.notify(`Redo: ${entry.label}`);
    return true;
  }

  applySnapshot(snapshot) {
    const selectionManager = this.sceneManager.selectionManager;
    const selectedObjects = selectionManager?.selectedObjects || [];
    const selectedCameraId = selectedObjects.length === 1
      ? this.getRecord(selectedObjects[0])?.id
      : null;
    const selectedUuids = selectedObjects.map((object) => object.uuid);
    const activeId = this.activeCameraId;
    const selectedId = this.selectedId;
    this.restoreProject(snapshot, { notify: false, restoreCrowd: false });
    if (this.records.has(activeId)) this.activeCameraId = activeId;
    if (this.records.has(selectedId)) this.selectedId = selectedId;
    if (selectedCameraId && this.records.has(selectedCameraId)) {
      selectionManager?.selectObjects([this.records.get(selectedCameraId).camera]);
    } else if (selectionManager) {
      selectionManager.restoreSelection(selectedUuids);
    }
    this.refreshHelpers();
    this.sceneManager.transformManager?.syncSelection();
    this.queueSave();
  }

  deleteRecord(id) {
    const record = this.records.get(id);
    if (!record) return;
    this.helpers.remove(id);
    record.camera.removeFromParent();
    this.records.delete(id);
  }

  clearRecords() {
    for (const id of [...this.records.keys()]) this.deleteRecord(id);
  }

  notify(reason) {
    this.callbacks.onChange?.(reason, this);
    this.callbacks.onHistoryChange?.(this.canUndo, this.canRedo);
  }

  dispose() {
    window.clearTimeout(this.saveTimer);
    this.save();
    this.helpers.dispose();
    this.clearRecords();
  }
}
