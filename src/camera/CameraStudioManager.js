import { VirtualCameraManager } from './VirtualCameraManager.js';
import { CameraPlacement } from './CameraPlacement.js';
import { CameraPreviewManager } from './CameraPreviewManager.js';
import { CameraDirector } from './CameraDirector.js';
import { CameraCueManager } from './CameraCueManager.js';
import { CameraPath } from './CameraPath.js';
import { MultiCameraMonitor } from './MultiCameraMonitor.js';
import { CameraStudioUI } from './CameraStudioUI.js';
import { CameraStorage } from './CameraStorage.js';

export class CameraStudioManager {
  constructor({ sceneManager, selectionManager, transformManager, toolbar, onNotice, onSelectionStateChange }) {
    this.sceneManager = sceneManager;
    this.selectionManager = selectionManager;
    this.transformManager = transformManager;
    this.toolbar = toolbar;
    this.onNotice = onNotice;
    this.onSelectionStateChange = onSelectionStateChange;
    this.active = false;
    this.monitorVisible = true;
    this.wasActiveBeforeWalkthrough = false;
    this.lastTimelineTime = null;

    this.cameraManager = new VirtualCameraManager(sceneManager, {
      onChange: (reason) => this.handleCameraChange(reason),
      onHistoryChange: (canUndo, canRedo) => this.toolbar?.setCameraHistoryState?.(canUndo, canRedo),
      onStorageError: () => this.notify('Autosave kamera gagal', 'Penyimpanan lokal penuh atau tidak tersedia. Gunakan Simpan JSON.', 'warning')
    });
    this.previewManager = new CameraPreviewManager(sceneManager);
    this.director = new CameraDirector(this.cameraManager, {
      onStateChange: () => this.handleDirectorChange()
    });
    this.cues = new CameraCueManager(this.cameraManager, this.director, {
      onChange: (reason) => {
        this.cameraManager.refreshHelpers();
        this.ui?.render();
        this.monitor?.render();
        this.previewManager.invalidate();
        if (reason !== 'camera-cue-load') this.cameraManager.queueSave();
      }
    });
    this.cameraManager.cues = this.cues;
    this.path = new CameraPath(this.cameraManager, this.director, {
      onStateChange: () => {
        this.ui?.render();
        this.previewManager.invalidate();
      }
    });
    this.placement = new CameraPlacement(sceneManager, {
      onStateChange: (placing) => {
        this.toolbar?.setStatus(placing ? 'Placement kamera · klik permukaan model' : 'Placement kamera dibatalkan', placing ? 'busy' : 'ready');
      },
      onPlace: (config) => {
        const record = this.cameraManager.create('Camera Surface', config);
        this.selectCamera(record.id);
        this.notify('Kamera ditempatkan', 'Kamera dibuat pada permukaan yang diklik dan mengarah ke pusat model.', 'success');
      }
    });
    this.ui = new CameraStudioUI({
      sidebar: document.querySelector('#camera-sidebar-panel'),
      dock: document.querySelector('#camera-dock'),
      directorBar: document.querySelector('#director-bar'),
      cameraManager: this.cameraManager,
      cueManager: this.cues,
      director: this.director,
      path: this.path,
      placement: this.placement,
      onNotice: (title, message, type) => this.notify(title, message, type),
      onSelect: (id) => this.selectCamera(id),
      onMonitorToggle: (visible) => this.setMonitorVisible(visible)
    });
    this.monitor = new MultiCameraMonitor(
      document.querySelector('#multi-camera-monitor'),
      this.cameraManager,
      this.previewManager,
      { onActivate: (id) => this.director.smoothTo(id) }
    );

    this.onKeyDown = (event) => this.handleShortcut(event);
    document.addEventListener('keydown', this.onKeyDown, true);
  }

  handleCameraChange(reason) {
    this.onSelectionStateChange?.();
    if (reason === 'live') {
      this.previewManager.invalidate();
      return;
    }
    this.cameraManager.refreshHelpers();
    this.ui?.render();
    this.monitor?.render();
    this.previewManager.invalidate();
  }

  handleDirectorChange() {
    this.ui?.renderDirector();
    this.monitor?.render();
    this.previewManager.invalidate();
    this.toolbar?.setCameraStudioState(this.active, this.director.active);
    if (this.director.active) {
      const record = this.cameraManager.records.get(this.director.currentId);
      this.toolbar?.setStatus(`Director aktif · ${record?.config.name || 'kamera'}`, 'ready');
    }
  }

  setActive(active) {
    if (this.sceneManager.walkthroughManager?.active) return false;
    if (this.director.active) this.director.stop();
    this.active = active;
    document.body.classList.toggle('camera-studio-active', active);
    document.body.classList.toggle('camera-panel-open', active);
    if (active && window.innerWidth <= 900) document.body.classList.add('left-panel-open');
    else document.body.classList.remove('left-panel-open');
    document.querySelector('#camera-sidebar-panel').hidden = !active;
    document.querySelector('#scene-tab').classList.toggle('is-active', !active);
    document.querySelector('#scene-tab').setAttribute('aria-selected', String(!active));
    document.querySelector('#camera-tab').classList.toggle('is-active', active);
    document.querySelector('#camera-tab').setAttribute('aria-selected', String(active));
    const heading = document.querySelector('.left-sidebar .panel-heading h1');
    const eyebrow = document.querySelector('.left-sidebar .panel-heading .eyebrow');
    if (heading) heading.textContent = active ? 'Camera Studio' : 'Hierarki Objek';
    if (eyebrow) eyebrow.textContent = active ? 'VIRTUAL PRODUCTION' : 'SCENE';
    document.querySelector('#camera-dock').hidden = !active || !this.monitorVisible;
    this.cameraManager.setHelpersVisible(active);
    this.previewManager.setActive(active && this.monitorVisible);
    this.toolbar?.setCameraStudioState(active, this.director.active);
    if (active) {
      this.ui.render();
      this.monitor.render();
      this.toolbar?.setStatus('Camera Studio aktif · preview render langsung', 'ready');
    } else if (this.selectionManager?.selectedObjects.some((object) => this.cameraManager.isCameraObject(object))) {
      this.selectionManager.clear();
      this.transformManager?.syncSelection();
    }
    return true;
  }

  toggle() {
    return this.setActive(!this.active);
  }

  setMonitorVisible(visible) {
    this.monitorVisible = visible;
    document.querySelector('#camera-dock').hidden = !this.active || !visible;
    this.previewManager.setActive(this.active && visible);
    if (visible) {
      this.monitor.render();
      this.previewManager.invalidate();
    }
  }

  selectCamera(id) {
    const record = this.cameraManager.records.get(id);
    if (!record) return false;
    this.cameraManager.select(id);
    this.selectionManager?.selectObjects([record.camera]);
    this.transformManager?.syncSelection();
    return true;
  }

  setProject(name, signature) {
    const saved = CameraStorage.readAutosave(signature);
    this.cameraManager.setProject(name, signature, true);
    if (saved?.walkthrough) {
      this.sceneManager.walkthroughManager?.setSimulationMode(saved.walkthrough.simulationMode, { persist: false });
    }
    this.ui?.render();
    this.monitor?.render();
  }

  sceneChanged() {
    this.cameraManager.refreshHelpers();
    this.ui?.render();
    this.monitor?.render();
  }

  update(delta) {
    if (this.sceneManager.walkthroughManager?.active) return;
    const timeline = this.sceneManager.crowdSimulation?.timeline || null;
    const previousTime = this.lastTimelineTime;
    this.lastTimelineTime = timeline?.time ?? null;
    const simulationDelta = timeline && previousTime !== null && timeline.time >= previousTime && !timeline.replaying
      ? Math.max(0, timeline.time - previousTime)
      : 0;
    const synchronizedDelta = this.cameraManager.director.timelineSync && timeline ? simulationDelta : delta;
    this.cameraManager.update(delta);
    this.path.update(synchronizedDelta);
    if (!this.path.playing && !this.path.paused) {
      this.cues.evaluate();
      this.director.update(delta, { simulationDelta, timelineTime: timeline?.time ?? null });
    }
  }

  updatePreviews(delta) {
    if (this.active && this.monitorVisible) this.monitor.update(delta);
  }

  suspendForWalkthrough() {
    this.wasActiveBeforeWalkthrough = this.active;
    this.placement.cancel();
    this.path.stop();
    this.director.stop();
    this.previewManager.setActive(false);
    this.cameraManager.setHelpersVisible(false);
    if (this.active) document.querySelector('#camera-dock').hidden = true;
  }

  resumeAfterWalkthrough() {
    this.lastTimelineTime = this.sceneManager.crowdSimulation?.timeline?.time ?? null;
    this.cameraManager.setHelpersVisible(this.active);
    this.previewManager.setActive(this.active && this.monitorVisible);
    document.querySelector('#camera-dock').hidden = !this.active || !this.monitorVisible;
    if (this.active) {
      this.monitor.render();
      this.previewManager.invalidate();
    }
  }

  handleShortcut(event) {
    const target = event.target;
    const typing = target instanceof HTMLInputElement
      || target instanceof HTMLTextAreaElement
      || target instanceof HTMLSelectElement
      || target?.isContentEditable;
    if (typing || this.sceneManager.walkthroughManager?.active) return;
    if (event.altKey && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      this.sceneManager.crowdSimulation?.setActive(false);
      this.toggle();
      return;
    }
    if (!this.active) return;
    if (this.director.active && /^[1-5]$/.test(event.key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.director.shortcut(event.key);
      return;
    }
    if (this.director.active && event.code === 'Space') {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.director.togglePlayback();
      return;
    }
    if (this.director.active && event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.director.stop();
      return;
    }
    if (this.director.active && event.key === '[') {
      event.preventDefault();
      this.director.previousShot();
    } else if (this.director.active && event.key === ']') {
      event.preventDefault();
      this.director.nextShot();
    }
  }

  async exportStill(format = 'png') {
    const record = this.cameraManager.selectedRecord;
    if (!record) {
      this.notify('Pilih kamera terlebih dahulu', 'Export menggunakan kamera virtual yang sedang dipilih.', 'warning');
      return null;
    }
    try {
      const result = await this.previewManager.exportStill(record, format);
      this.notify('Export kamera berhasil', `${record.config.name} · ${result.width}×${result.height} ${result.format.toUpperCase()}`, 'success');
      return result;
    } catch (error) {
      this.notify('Export kamera gagal', error.message || 'Render target tidak dapat dibuat.', 'error');
      return null;
    }
  }

  notify(title, message, type = 'success') {
    this.onNotice?.(title, message, type);
  }

  dispose() {
    document.removeEventListener('keydown', this.onKeyDown, true);
    this.path.dispose();
    this.director.dispose();
    this.placement.dispose();
    this.monitor.dispose();
    this.previewManager.dispose();
    this.cameraManager.dispose();
    this.ui.fileInput.remove();
  }
}
