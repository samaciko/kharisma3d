import { CharacterLoader } from './CharacterLoader.js';
import { CharacterManager } from './CharacterManager.js';
import { CrowdDensityManager } from './CrowdDensityManager.js';
import { CrowdUI } from './CrowdUI.js';
import { EventFlowManager } from './EventFlowManager.js';
import { EventScheduleManager } from './EventScheduleManager.js';
import { NavigationManager } from './NavigationManager.js';
import { SeatingManager } from './SeatingManager.js';
import { TimelineManager } from './TimelineManager.js';
import * as THREE from 'three';

const CROWD_CONFIG_VERSION = 2;

function recordObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function recordList(value) {
  return Array.isArray(value) ? value : [];
}

export class CrowdSimulationManager {
  constructor({ sceneManager, toolbar, assetManager, cameraStudio, selectionManager, transformManager, onNotice }) {
    this.sceneManager = sceneManager;
    this.toolbar = toolbar;
    this.cameraStudio = cameraStudio;
    this.selectionManager = selectionManager;
    this.transformManager = transformManager;
    this.onNotice = onNotice;
    this.active = false;
    this.paused = false;
    this.visualQuality = 'high';
    this.restoring = false;
    this.densityElapsed = 0;
    this.seekProgress = null;
    const constrainedDevice = window.innerWidth <= 900 || (navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
    this.maxCharacters = constrainedDevice ? 50 : 100;
    this.sceneManager.crowdSimulation = this;
    this.navigation = new NavigationManager(sceneManager, { onChange: (reason) => this.handleConfigChange(`navigation-${reason}`) });
    this.seating = new SeatingManager(sceneManager, {
      onChange: () => this.handleConfigChange('seating'),
      onNotice: (...args) => this.notice(...args)
    });
    this.eventFlow = new EventFlowManager(sceneManager, {
      onChange: (reason) => this.handleConfigChange(`flow-${reason}`),
      onNotice: (...args) => this.notice(...args)
    });
    this.density = new CrowdDensityManager(sceneManager, {
      onChange: (reason) => this.handleConfigChange(reason)
    });
    this.schedule = new EventScheduleManager(sceneManager, {
      onChange: (reason) => this.handleConfigChange(reason),
      onNotice: (...args) => this.notice(...args)
    });
    this.timeline = new TimelineManager(sceneManager, {
      onChange: (reason) => this.handleTimelineChange(reason),
      onProgress: (progress) => {
        this.seekProgress = progress;
        if (!this.restoring) this.ui?.render();
      }
    });
    this.onViewportPointerDown = (event) => this.handleViewportPointerDown(event);
    this.sceneManager.renderer.domElement.addEventListener('pointerdown', this.onViewportPointerDown, true);
    this.characterLoader = new CharacterLoader(assetManager);
    this.characterManager = new CharacterManager(sceneManager, this.characterLoader, {
      onChange: (reason) => this.handleConfigChange(`character-${reason}`),
      onArrive: () => {
        if (!this.timeline.replaying) this.toolbar?.setStatus('Karakter mencapai tujuan', 'ready');
      },
      onBlocked: (record) => {
        if (!this.timeline.replaying) this.toolbar?.setStatus(`${record.name} menunggu jalur · obstacle terdeteksi`, 'busy');
      },
      onPathChange: () => this.renderUI()
    }, { maxCharacters: this.maxCharacters });
    this.ui = new CrowdUI({
      container: document.querySelector('#crowd-sidebar-panel'),
      manager: this,
      onNotice
    });
    this.onKeyDown = (event) => this.handleShortcut(event);
    document.addEventListener('keydown', this.onKeyDown, true);
  }

  get characters() {
    return this.characterManager;
  }

  toggle() {
    return this.setActive(!this.active);
  }

  setActive(active) {
    if (active && this.sceneManager.walkthroughManager?.active) return false;
    if (active) this.cameraStudio?.setActive(false);
    if (active && !this.active) {
      this.editorSelectionEnabled = this.selectionManager?.enabled ?? true;
      this.editorTransformEnabled = this.transformManager?.enabled ?? true;
      this.editorSelection = [...(this.selectionManager?.selectedObjects || [])];
      this.selectionManager?.clear();
      this.selectionManager?.setEnabled(false);
      this.transformManager?.setEnabled(false);
    } else if (!active && this.active && !this.sceneManager.walkthroughManager?.active) {
      this.selectionManager?.setEnabled(this.editorSelectionEnabled !== false);
      this.transformManager?.setEnabled(this.editorTransformEnabled !== false);
      if (this.editorSelection?.length) this.selectionManager?.selectObjects(this.editorSelection);
      this.editorSelection = [];
    }
    this.active = Boolean(active);
    document.body.classList.toggle('crowd-simulation-active', this.active);
    if (this.active && window.innerWidth <= 900) document.body.classList.add('left-panel-open');
    else document.body.classList.remove('left-panel-open');
    document.querySelector('#crowd-sidebar-panel').hidden = !this.active;
    document.querySelector('#scene-tab').classList.toggle('is-active', !this.active && !this.cameraStudio?.active);
    document.querySelector('#scene-tab').setAttribute('aria-selected', String(!this.active && !this.cameraStudio?.active));
    document.querySelector('#camera-tab').classList.toggle('is-active', Boolean(this.cameraStudio?.active));
    document.querySelector('#camera-tab').setAttribute('aria-selected', String(Boolean(this.cameraStudio?.active)));
    document.querySelector('#crowd-tab').classList.toggle('is-active', this.active);
    document.querySelector('#crowd-tab').setAttribute('aria-selected', String(this.active));
    const heading = document.querySelector('.left-sidebar .panel-heading h1');
    const eyebrow = document.querySelector('.left-sidebar .panel-heading .eyebrow');
    if (heading) heading.textContent = this.active ? 'Crowd Simulation' : this.cameraStudio?.active ? 'Camera Studio' : 'Hierarki Objek';
    if (eyebrow) eyebrow.textContent = this.active ? 'EVENT FLOW' : this.cameraStudio?.active ? 'VIRTUAL PRODUCTION' : 'SCENE';
    this.toolbar?.setCrowdStudioState(this.active);
    this.density.heatmap.setActive(this.active);
    if (this.active) {
      if (!this.navigation.pathfinder.blocked.length) this.navigation.initialize();
      this.density.refresh();
      this.navigation.waypoints.group.visible = true;
      if (this.navigation.gridVisual) this.navigation.gridVisual.visible = this.navigation.showGrid;
      this.navigation.pathGroup.visible = this.navigation.showPaths;
      for (const line of this.navigation.pathVisuals.values()) line.visible = true;
      this.seating.setVisible(this.seating.showPoints);
      this.ui.render();
      this.toolbar?.setStatus('Crowd Studio aktif · impor GLB skeletal untuk animasi', 'ready');
    } else {
      this.navigation.setPlacementMode(null);
      this.navigation.waypoints.group.visible = false;
      if (this.navigation.gridVisual) this.navigation.gridVisual.visible = false;
      this.navigation.pathGroup.visible = false;
      this.seating.setVisible(false);
    }
    return true;
  }

  async importCharacter(file) {
    if (this.toolbar?.isLoading) return null;
    if (this.characterManager.list.length >= this.maxCharacters) {
      this.toolbar?.toast('Batas karakter tercapai', `Perangkat ini dibatasi ${this.maxCharacters} karakter.`, 'warning');
      return null;
    }
    this.toolbar?.setLoading(true, {
      label: `Mengimpor karakter ${file.name}`,
      detail: 'Memeriksa skeletal mesh dan animation clips...'
    });
    try {
      const record = await this.characterManager.import(file, {
        onProgress: (progress) => this.toolbar?.setImportProgress(progress)
      });
      this.characterManager.select(record.id);
      this.toolbar?.toast(
        'Karakter berhasil dimuat',
        `${record.animator.clips.length} clip · ${record.assetName} · tinggi ${record.height.toFixed(2)} m`,
        'success'
      );
      this.toolbar?.setStatus(`${record.name} siap · ${record.animator.clips.length} animation clip`, 'ready');
      return record;
    } catch (error) {
      console.error(error);
      this.toolbar?.toast('Karakter gagal dimuat', error.message || 'GLB karakter tidak valid.', 'error', 0);
      return null;
    } finally {
      this.toolbar?.setLoading(false);
    }
  }

  addPlaceholder() {
    if (this.characterManager.list.length >= this.maxCharacters) {
      this.toolbar?.toast('Batas karakter tercapai', `Perangkat ini dibatasi ${this.maxCharacters} karakter.`, 'warning');
      return null;
    }
    const position = this.nextSpawnPosition(this.characterManager.list.length);
    const record = this.characterManager.createPlaceholder('jamaah', { position });
    this.characterManager.select(record.id);
    this.toolbar?.toast('Placeholder ditambahkan', 'Ganti placeholder dengan GLB manusia berskeletal untuk animasi nyata.', 'warning');
    return record;
  }

  setCharacterCount(requested) {
    const count = Math.min(this.maxCharacters, Math.max(0, Math.floor(Number(requested) || 0)));
    this.characterManager.batch(() => {
      const current = this.characterManager.list;
      if (count < current.length) {
        for (const record of current.slice(count).reverse()) this.characterManager.remove(record.id);
      } else if (count > current.length) {
        const candidateAsset = this.characterLoader.get(current.find((record) => record.id === this.characterManager.selectedId)?.assetId);
        const selectedAsset = (candidateAsset?.status === 'ready' ? candidateAsset : null)
          || this.characterLoader.assets.find((asset) => asset.status === 'ready')
          || null;
        const amount = count - current.length;
        for (let index = 0; index < amount; index += 1) {
          const position = this.nextSpawnPosition(current.length + index);
          if (selectedAsset) this.characterManager.addAsset(selectedAsset, { position });
          else this.characterManager.createPlaceholder('jamaah', { position });
        }
      }
      const selectedId = this.characterManager.list.at(-1)?.id || null;
      if (selectedId) this.characterManager.select(selectedId);
    });
    this.toolbar?.setStatus(`Jumlah karakter diatur ke ${this.characterManager.list.length}`, 'ready');
    return this.characterManager.list.length;
  }

  nextSpawnPosition(index) {
    const bounds = this.sceneManager.getModelBounds();
    const base = bounds.isEmpty() ? new THREE.Vector3(0, 0, 2) : new THREE.Vector3(
      (bounds.min.x + bounds.max.x) * 0.5,
      bounds.min.y,
      bounds.max.z + 1.5
    );
    const columns = Math.max(1, Math.ceil(Math.sqrt(Math.max(this.maxCharacters, 1))));
    return [
      base.x + ((index % columns) - (columns - 1) * 0.5) * 0.8,
      base.y,
      base.z + Math.floor(index / columns) * 0.8
    ];
  }

  duplicateSelected() {
    if (this.characterManager.list.length >= this.maxCharacters) {
      this.toolbar?.toast('Batas karakter tercapai', `Perangkat ini dibatasi ${this.maxCharacters} karakter.`, 'warning');
      return false;
    }
    const record = this.characterManager.duplicate();
    if (!record) return false;
    this.characterManager.select(record.id);
    this.toolbar?.setStatus(`${record.name} diduplikasi`, 'ready');
    return true;
  }

  removeSelected() {
    const record = this.characterManager.selectedRecord;
    if (!record || !this.characterManager.remove(record.id)) return false;
    this.toolbar?.setStatus(`${record.name} dihapus dari crowd`, 'ready');
    return true;
  }

  toggleSelectedVisibility() {
    const record = this.characterManager.selectedRecord;
    if (!record) return false;
    return this.characterManager.updateSettings(record.id, { visible: !record.visible });
  }

  selectCharacter(id) {
    return this.characterManager.select(id);
  }

  updateSelected(updates) {
    return this.characterManager.updateSettings(this.characterManager.selectedId, updates);
  }

  replaceSelectedModel(assetId) {
    const record = this.characterManager.selectedRecord;
    if (!record) return false;
    const success = this.characterManager.replaceModel(record.id, assetId);
    if (success) {
      this.queueProjectSave();
      this.toolbar?.toast('Model karakter diganti', 'Geometry dan material dibagikan dari cache aset.', 'success');
    }
    return success;
  }

  async relinkAsset(assetId, file) {
    if (!file || this.toolbar?.isLoading) return null;
    this.toolbar?.setLoading(true, {
      label: `Relink ${file.name}`,
      detail: 'Memeriksa skeletal mesh dan animation clips...'
    });
    try {
      const asset = await this.characterLoader.relink(assetId, file);
      for (const record of this.characterManager.list) {
        if (record.assetId === assetId) this.characterManager.relinkAsset(assetId, asset);
      }
      this.queueProjectSave();
      this.renderUI();
      this.toolbar?.toast('Aset berhasil direlink', `${asset.name} · ${asset.animations.length} animation clip`, 'success');
      return asset;
    } catch (error) {
      console.error(error);
      this.toolbar?.toast('Relink gagal', error.message || 'GLB karakter tidak valid.', 'error', 0);
      return null;
    } finally {
      this.toolbar?.setLoading(false);
    }
  }

  update(delta) {
    if (!this.paused) {
      if (this.timeline.playing) this.timeline.update(delta);
      else {
        this.eventFlow.update(delta);
        this.characterManager.update(delta);
      }
    }
    this.densityElapsed += delta;
    if (this.densityElapsed >= 0.25) {
      this.densityElapsed = 0;
      this.density.refresh();
      if (this.active) this.ui?.render();
    }
  }

  sceneChanged() {
    this.navigation.rebuild();
    this.seating.rebuild();
    this.density.rebuildDefaults();
    this.density.refresh();
    return this.navigation.pathfinder.stats;
  }

  rebuildNavigation() {
    const stats = this.navigation.rebuild();
    this.toolbar?.setStatus(`Navigasi dibangun · ${stats.walkable} sel dapat dilalui`, 'ready');
    return stats;
  }

  rebuildSeating() {
    const stats = this.seating.rebuild();
    this.toolbar?.setStatus(`Seating dipindai · ${stats.points} titik duduk`, 'ready');
    return stats;
  }

  addSeatingArea(options) {
    const area = this.seating.addArea(options);
    this.toolbar?.setStatus(`${area.name} dibuat · ${this.seating.stats.points} titik duduk`, 'ready');
    return area;
  }

  updateSeatingArea(id, updates) {
    return this.seating.updateArea(id, updates);
  }

  removeSeatingArea(id) {
    return this.seating.removeArea(id);
  }

  setSeatingPointsVisible(visible) {
    return this.seating.setPointsVisible(visible);
  }

  assignSelectedSeat(areaId = '') {
    const record = this.characterManager.selectedRecord;
    if (!record) return null;
    const point = this.seating.assign(record, { areaId });
    if (point) this.toolbar?.setStatus(`${record.name} menuju ${point.name}`, 'ready');
    return point;
  }

  assignAllSeats(areaId = '', roles = []) {
    const result = this.seating.assignAll({ areaId, roles });
    this.toolbar?.setStatus(`${result.assigned} karakter mendapat tempat duduk`, result.assigned ? 'ready' : 'busy');
    return result;
  }

  releaseSelectedSeat() {
    const record = this.characterManager.selectedRecord;
    if (!record) return false;
    const released = this.seating.release(record, { silent: false });
    if (released) {
      record.agent.setBehavior('idle');
      this.toolbar?.setStatus(`Tempat duduk ${record.name} dilepas`, 'ready');
    }
    return released;
  }

  createEventFlow(templateIdOrOptions) {
    const flow = typeof templateIdOrOptions === 'string'
      ? this.eventFlow.createFromTemplate(templateIdOrOptions)
      : this.eventFlow.create(templateIdOrOptions || {});
    if (flow) this.toolbar?.setStatus(`Alur ${flow.name} dibuat · lengkapi waypoint`, 'ready');
    return flow;
  }

  updateEventFlow(id, updates) {
    return this.eventFlow.updateConfig(id, updates);
  }

  removeEventFlow(id) {
    return this.eventFlow.remove(id);
  }

  selectEventFlow(id) {
    return this.eventFlow.select(id);
  }

  playEventFlow(id) {
    if (this.timeline.playing || this.timeline.replaying) {
      this.onNotice?.('Timeline sedang berjalan', 'Gunakan kontrol Timeline atau jedai simulasi sebelum menjalankan alur manual.', 'warning');
      return false;
    }
    return this.eventFlow.play(id);
  }

  pauseSimulation() {
    return this.timeline.playing ? this.timeline.pause() : this.eventFlow.pause();
  }

  resumeSimulation() {
    return ['paused', 'stopped'].includes(this.timeline.status) && (this.timeline.baseline || this.timeline.time > 0)
      ? this.resumeTimeline()
      : this.eventFlow.resume();
  }

  stopSimulation() {
    return this.timeline.status !== 'idle' ? this.timeline.stop() : this.eventFlow.stop();
  }

  resetSimulation() {
    return this.timeline.baseline || this.timeline.time > 0 || this.timeline.status !== 'idle'
      ? this.timeline.reset()
      : this.eventFlow.reset();
  }

  setPaused(paused) {
    if (this.timeline?.replaying && !paused) return this.paused;
    this.paused = Boolean(paused);
    if (!this.restoring) this.ui?.render();
    return this.paused;
  }

  playTimeline() {
    return this.timeline.play();
  }

  pauseTimeline() {
    return this.timeline.pause();
  }

  resumeTimeline() {
    return this.timeline.needsReplay
      ? this.timeline.seek(this.timeline.time, { resume: true })
      : this.timeline.resume();
  }

  stopTimeline() {
    return this.timeline.stop();
  }

  resetTimeline() {
    return this.timeline.reset();
  }

  seekTimeline(time) {
    return this.timeline.seek(time);
  }

  setTimelineDuration(value) {
    const result = this.timeline.setDuration(value);
    this.queueProjectSave();
    return result;
  }

  setTimelineSpeed(value) {
    const result = this.timeline.setSpeed(value);
    this.queueProjectSave();
    return result;
  }

  setTimelineStartClock(value) {
    const result = this.timeline.setStartClock(value);
    this.queueProjectSave();
    return result;
  }

  createSchedule(options) {
    return this.schedule.create(options);
  }

  updateSchedule(id, updates) {
    return this.schedule.update(id, updates);
  }

  moveSchedule(id, direction) {
    return this.schedule.move(id, direction);
  }

  removeSchedule(id) {
    return this.schedule.remove(id);
  }

  setCrowdVisualQuality(quality) {
    this.visualQuality = this.characterManager.setVisualQuality(quality);
    this.queueProjectSave();
    this.renderUI();
    return this.visualQuality;
  }

  setHeatmapEnabled(enabled) {
    const result = this.density.heatmap.setEnabled(enabled);
    this.queueProjectSave();
    return result;
  }

  setHeatmapOpacity(value) {
    const result = this.density.heatmap.setOpacity(value);
    this.queueProjectSave();
    return result;
  }

  setHeatmapGridSize(value) {
    const result = this.density.heatmap.setGridSize(value);
    this.density.refresh();
    this.queueProjectSave();
    return result;
  }

  setHeatmapSuspended(suspended) {
    return this.density.heatmap.setSuspended(suspended);
  }

  setDensityThresholds(warningThreshold, criticalThreshold) {
    this.density.warningThreshold = THREE.MathUtils.clamp(Number(warningThreshold) || 70, 10, 100);
    this.density.criticalThreshold = Math.max(this.density.warningThreshold, THREE.MathUtils.clamp(Number(criticalThreshold) || 90, 10, 100));
    this.density.refresh();
    this.queueProjectSave();
    return true;
  }

  addDensityArea(options) {
    const area = this.density.addArea(options);
    this.queueProjectSave();
    return area;
  }

  updateDensityArea(id, updates) {
    const result = this.density.updateArea(id, updates);
    if (result) this.queueProjectSave();
    return result;
  }

  removeDensityArea(id) {
    const result = this.density.removeArea(id);
    if (result) this.queueProjectSave();
    return result;
  }

  serialize() {
    return {
      version: CROWD_CONFIG_VERSION,
      visualQuality: this.visualQuality,
      characters: this.characterManager.serialize(),
      assetRefs: this.characterLoader.serializeReferences(),
      selectedCharacterId: this.characterManager.selectedId,
      timeline: this.timeline.serialize(),
      schedule: this.schedule.serialize(),
      density: this.density.serialize(),
      heatmap: this.density.heatmap.serialize(),
      navigation: {
        defaultMode: this.navigation.defaultMode,
        showGrid: this.navigation.showGrid,
        showPaths: this.navigation.showPaths
      },
      waypoints: this.navigation.waypoints.serialize(),
      seatingAreas: this.seating.serialize(),
      seatingPointsVisible: this.seating.showPoints,
      flows: this.eventFlow.serialize(),
      selectedFlowId: this.eventFlow.selectedId
    };
  }

  restore(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
    const version = Number(data.version) || 1;
    if (version > CROWD_CONFIG_VERSION) return false;
    const snapshot = {
      visualQuality: data.visualQuality,
      characters: recordList(data.characters),
      assetRefs: recordList(data.assetRefs),
      selectedCharacterId: String(data.selectedCharacterId || ''),
      timeline: recordObject(data.timeline),
      schedule: recordList(data.schedule),
      density: recordObject(data.density),
      heatmap: recordObject(data.heatmap),
      navigation: recordObject(data.navigation),
      waypoints: recordList(data.waypoints),
      seatingAreas: recordList(data.seatingAreas),
      seatingPointsVisible: data.seatingPointsVisible,
      flows: recordList(data.flows),
      selectedFlowId: String(data.selectedFlowId || '')
    };
    this.restoring = true;
    try {
      this.timeline.load(snapshot.timeline);
      this.eventFlow.load(snapshot.flows, snapshot.selectedFlowId);
      if (!this.navigation.pathfinder.blocked.length) this.navigation.initialize();
      this.navigation.waypoints.load(snapshot.waypoints);
      this.navigation.defaultMode = ['direct', 'astar', 'manual'].includes(snapshot.navigation.defaultMode)
        ? snapshot.navigation.defaultMode
        : 'astar';
      if (typeof snapshot.navigation.showGrid === 'boolean') this.navigation.setGridVisible(snapshot.navigation.showGrid);
      if (typeof snapshot.navigation.showPaths === 'boolean') this.navigation.setPathsVisible(snapshot.navigation.showPaths);
      this.navigation.invalidatePaths();
      this.seating.load(snapshot.seatingAreas);
      if (typeof snapshot.seatingPointsVisible === 'boolean') this.seating.setPointsVisible(snapshot.seatingPointsVisible);
      this.schedule.load(snapshot.schedule);
      this.density.load(snapshot.density);
      this.density.heatmap.load(snapshot.heatmap);
      this.characterLoader.restoreReferences(snapshot.assetRefs);
      for (const character of snapshot.characters) {
        if (!character || typeof character !== 'object' || !character.assetId) continue;
        if (!this.characterLoader.get(character.assetId)) this.characterLoader.registerMissing(character);
      }
      this.visualQuality = this.characterManager.setVisualQuality(snapshot.visualQuality);
      this.characterManager.restore(snapshot.characters);
      this.characterManager.select(
        this.characterManager.records.has(snapshot.selectedCharacterId) ? snapshot.selectedCharacterId : null
      );
      this.cameraStudio?.cameraManager?.reconcileFollowTargets?.({
        reason: 'Target crowd tersimpan tidak tersedia saat proyek dibuka.'
      });
      this.density.refresh();
      this.setPaused(this.timeline.time > 0);
      return true;
    } finally {
      this.restoring = false;
      this.ui?.render();
    }
  }

  renderUI() {
    if (!this.restoring && !this.timeline?.replaying) this.ui?.render();
  }

  handleConfigChange(reason) {
    if (this.restoring || this.timeline?.replaying) return;
    this.ui?.render();
    this.queueProjectSave();
  }

  handleTimelineChange(reason) {
    if (this.restoring || this.timeline?.replaying) return;
    this.ui?.render();
    if (typeof reason === 'string' && !['timeline-play', 'timeline-resume', 'timeline-seek-start'].includes(reason)) this.queueProjectSave();
  }

  notice(...args) {
    if (!this.restoring && !this.timeline?.replaying) this.onNotice?.(...args);
  }

  queueProjectSave() {
    if (this.restoring || this.timeline?.replaying) return;
    this.cameraStudio?.cameraManager?.queueSave?.();
  }

  setNavigationMode(mode) {
    if (!['direct', 'astar', 'manual'].includes(mode)) return false;
    this.navigation.defaultMode = mode;
    const results = this.navigation.planAll(mode);
    this.queueProjectSave();
    this.toolbar?.setStatus(`Mode ${mode} · ${results.ok} rute siap, ${results.failed} gagal`, results.failed ? 'busy' : 'ready');
    return true;
  }

  setGridVisible(visible) {
    this.navigation.setGridVisible(visible);
    this.queueProjectSave();
    return this.navigation.showGrid;
  }

  setPathsVisible(visible) {
    this.navigation.setPathsVisible(visible);
    this.queueProjectSave();
    return this.navigation.showPaths;
  }

  setWaypointPlacement(mode) {
    if (mode === 'connect' && !this.navigation.waypoints.selectedId) {
      this.toolbar?.toast('Waypoint belum dipilih', 'Pilih waypoint sumber dari daftar terlebih dahulu.', 'warning');
      return null;
    }
    return this.navigation.setPlacementMode(mode);
  }

  selectWaypoint(id) {
    return this.navigation.waypoints.select(id);
  }

  updateWaypoint(id, updates) {
    return this.navigation.updateWaypoint(id, updates);
  }

  removeWaypoint(id) {
    return this.navigation.removeWaypoint(id);
  }

  handleViewportPointerDown(event) {
    if (!this.active || event.button !== 0 || !this.navigation.placementMode) return;
    const hit = this.navigation.getSelection(event.clientX, event.clientY);
    if (!hit) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const mode = this.navigation.placementMode;
    if (mode === 'waypoint') {
      if (!hit.point) return;
      this.navigation.placeWaypoint(hit.point);
      this.navigation.setPlacementMode(null);
    } else if (mode === 'connect') {
      if (hit.type !== 'waypoint') return;
      const sourceId = this.navigation.waypoints.selectedId;
      if (this.navigation.connectWaypoints(sourceId, hit.id, { speed: this.characterManager.selectedRecord?.walkingSpeed || 1.35 })) {
        this.toolbar?.setStatus('Koneksi waypoint berarah dibuat', 'ready');
      }
      this.navigation.setPlacementMode(null);
    } else if (mode === 'destination') {
      const record = this.characterManager.selectedRecord;
      if (!record || !hit.point) return;
      record.agent.setDestination(hit.point, 'go-to-destination');
      this.navigation.setPlacementMode(null);
      this.toolbar?.setStatus(`Tujuan ${record.name} diatur dari viewport`, 'ready');
    }
  }

  handleShortcut(event) {
    if (!this.active) return;
    const target = event.target;
    const typing = target instanceof HTMLInputElement
      || target instanceof HTMLTextAreaElement
      || target instanceof HTMLSelectElement
      || target?.isContentEditable;
    if (typing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.duplicateSelected();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.removeSelected();
    } else if (!event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'h') {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.toggleSelectedVisibility();
    }
  }

  dispose() {
    document.removeEventListener('keydown', this.onKeyDown, true);
    this.sceneManager.renderer.domElement.removeEventListener('pointerdown', this.onViewportPointerDown, true);
    this.characterManager.dispose();
    this.characterLoader.dispose();
    this.eventFlow.dispose();
    this.navigation.dispose();
    this.seating.dispose();
    this.density.dispose();
    if (this.sceneManager.crowdSimulation === this) this.sceneManager.crowdSimulation = null;
  }
}
