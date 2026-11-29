import { isEffectivelyLocked } from '../editor/EditorCommands.js';

export class Toolbar {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.gridVisible = true;
    this.axesVisible = true;
    this.isLoading = false;
    this.dragDepth = 0;
    this.transformMode = 'translate';
    this.snapEnabled = false;
    this.hasModels = false;
    this.walkthroughReady = false;
    this.walkthroughActive = false;
    this.cameraStudioActive = false;
    this.directorActive = false;
    this.crowdStudioActive = false;
    this.modelHistory = { canUndo: false, canRedo: false };
    this.cameraHistory = { canUndo: false, canRedo: false };

    this.elements = {
      importButton: document.querySelector('#import-button'),
      emptyImportButton: document.querySelector('#empty-import-button'),
      dropImportButton: document.querySelector('#drop-import-button'),
      sampleButton: document.querySelector('#sample-button'),
      fileInput: document.querySelector('#file-input'),
      walkthroughButton: document.querySelector('#walkthrough-button'),
      crowdButton: document.querySelector('#crowd-button'),
      cameraStudioButton: document.querySelector('#camera-studio-button'),
      sceneTab: document.querySelector('#scene-tab'),
      cameraTab: document.querySelector('#camera-tab'),
      crowdTab: document.querySelector('#crowd-tab'),
      editorModeBadge: document.querySelector('#editor-mode-badge'),
      frameButton: document.querySelector('#frame-button'),
      gridButton: document.querySelector('#grid-button'),
      axesButton: document.querySelector('#axes-button'),
      fullscreenButton: document.querySelector('#fullscreen-button'),
      undoButton: document.querySelector('#undo-button'),
      redoButton: document.querySelector('#redo-button'),
      moveButton: document.querySelector('#move-button'),
      rotateButton: document.querySelector('#rotate-button'),
      scaleButton: document.querySelector('#scale-button'),
      snapButton: document.querySelector('#snap-button'),
      snapStep: document.querySelector('#snap-step'),
      duplicateButton: document.querySelector('#duplicate-button'),
      deleteButton: document.querySelector('#delete-button'),
      lockButton: document.querySelector('#lock-button'),
      visibilityButton: document.querySelector('#visibility-button'),
      toggleLeftPanel: document.querySelector('#toggle-left-panel'),
      toggleRightPanel: document.querySelector('#toggle-right-panel'),
      viewportShell: document.querySelector('#viewport-shell'),
      dropOverlay: document.querySelector('#drop-overlay'),
      loadingOverlay: document.querySelector('#loading-overlay'),
      loadingLabel: document.querySelector('#loading-label'),
      loadingDetail: document.querySelector('#loading-detail'),
      progressBar: document.querySelector('#progress-bar'),
      emptyState: document.querySelector('#empty-state'),
      selectionChip: document.querySelector('#selection-chip'),
      toastRegion: document.querySelector('#toast-region'),
      projectName: document.querySelector('#project-name'),
      objectCount: document.querySelector('#object-count'),
      statusText: document.querySelector('#status-text'),
      statusDot: document.querySelector('#status-dot'),
      statFps: document.querySelector('#stat-fps'),
      statCalls: document.querySelector('#stat-calls'),
      statTriangles: document.querySelector('#stat-triangles'),
      hierarchySearch: document.querySelector('#hierarchy-search')
    };

    this.bindButtons();
    this.bindDragAndDrop();
    this.bindKeyboard();
    document.addEventListener('fullscreenchange', () => this.updateFullscreenButton());
    this.setHistoryState(false, false);
    this.setTransformMode('translate');
    this.setSnapEnabled(false);
    this.setSelectionState({ hasSelection: false, canModify: false, locked: false });
    this.updateWalkthroughButton();
  }

  bindButtons() {
    for (const button of [
      this.elements.importButton,
      this.elements.emptyImportButton,
      this.elements.dropImportButton
    ]) {
      button.addEventListener('click', () => this.elements.fileInput.click());
    }

    this.elements.fileInput.addEventListener('change', () => {
      const file = this.elements.fileInput.files?.[0];
      this.elements.fileInput.value = '';
      if (file) this.callbacks.onImportFile?.(file);
    });

    this.elements.sampleButton.addEventListener('click', () => this.callbacks.onLoadSample?.());
    this.elements.walkthroughButton.addEventListener('click', () => this.callbacks.onWalkthrough?.());
    this.elements.crowdButton.addEventListener('click', () => this.callbacks.onCrowd?.());
    this.elements.cameraStudioButton.addEventListener('click', () => this.callbacks.onCameraStudio?.());
    this.elements.sceneTab.addEventListener('click', () => this.callbacks.onSceneTab?.());
    this.elements.cameraTab.addEventListener('click', () => this.callbacks.onCameraStudio?.());
    this.elements.crowdTab.addEventListener('click', () => this.callbacks.onCrowd?.());
    this.elements.frameButton.addEventListener('click', () => this.callbacks.onFrame?.());
    this.elements.gridButton.addEventListener('click', () => this.toggleGrid());
    this.elements.axesButton.addEventListener('click', () => this.toggleAxes());
    this.elements.fullscreenButton.addEventListener('click', () => this.callbacks.onFullscreen?.());
    this.elements.toggleLeftPanel.addEventListener('click', () => this.togglePanel('left'));
    this.elements.toggleRightPanel.addEventListener('click', () => this.togglePanel('right'));

    this.elements.undoButton.addEventListener('click', () => this.callbacks.onUndo?.());
    this.elements.redoButton.addEventListener('click', () => this.callbacks.onRedo?.());
    this.elements.moveButton.addEventListener('click', () => this.setTransformMode('translate', true));
    this.elements.rotateButton.addEventListener('click', () => this.setTransformMode('rotate', true));
    this.elements.scaleButton.addEventListener('click', () => this.setTransformMode('scale', true));
    this.elements.snapButton.addEventListener('click', () => this.setSnapEnabled(!this.snapEnabled, true));
    this.elements.snapStep.addEventListener('change', () => {
      this.callbacks.onSnapStep?.(Number(this.elements.snapStep.value));
    });
    this.elements.duplicateButton.addEventListener('click', () => this.callbacks.onDuplicate?.());
    this.elements.deleteButton.addEventListener('click', () => this.callbacks.onDelete?.());
    this.elements.lockButton.addEventListener('click', () => this.callbacks.onToggleLock?.());
    this.elements.visibilityButton.addEventListener('click', () => this.callbacks.onToggleVisibility?.());
  }

  bindDragAndDrop() {
    const shell = this.elements.viewportShell;

    shell.addEventListener('dragenter', (event) => {
      if (!this.hasFiles(event)) return;
      event.preventDefault();
      this.dragDepth += 1;
      this.elements.dropOverlay.hidden = false;
    });

    shell.addEventListener('dragover', (event) => {
      if (!this.hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    });

    shell.addEventListener('dragleave', (event) => {
      if (!this.hasFiles(event)) return;
      this.dragDepth = Math.max(0, this.dragDepth - 1);
      if (this.dragDepth === 0) this.elements.dropOverlay.hidden = true;
    });

    shell.addEventListener('drop', (event) => {
      if (!this.hasFiles(event)) return;
      event.preventDefault();
      this.dragDepth = 0;
      this.elements.dropOverlay.hidden = true;

      const files = [...event.dataTransfer.files];
      if (files.length !== 1) {
        this.toast('Pilih satu file', 'Jatuhkan satu model GLB pada setiap proses impor.', 'warning');
        return;
      }
      this.callbacks.onImportFile?.(files[0]);
    });
  }

  bindKeyboard() {
    document.addEventListener('keydown', (event) => {
      if (this.walkthroughActive || this.callbacks.isWalkthroughActive?.()) return;
      const target = event.target;
      const isTyping = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable;

      if (event.key === '/' && !isTyping) {
        event.preventDefault();
        this.elements.hierarchySearch.focus();
        return;
      }

      if (isTyping || this.isLoading) return;
      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (modifier && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) this.callbacks.onRedo?.();
        else this.callbacks.onUndo?.();
      } else if (modifier && key === 'y') {
        event.preventDefault();
        this.callbacks.onRedo?.();
      } else if (modifier && key === 'd') {
        event.preventDefault();
        this.callbacks.onDuplicate?.();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        this.callbacks.onDelete?.();
      } else if (key === 'w' && !modifier) {
        event.preventDefault();
        this.setTransformMode('translate', true);
      } else if (key === 'e' && !modifier) {
        event.preventDefault();
        this.setTransformMode('rotate', true);
      } else if (key === 'r' && !modifier) {
        event.preventDefault();
        this.setTransformMode('scale', true);
      } else if (key === 'l' && !modifier) {
        event.preventDefault();
        this.callbacks.onToggleLock?.();
      } else if (key === 'h' && !modifier) {
        event.preventDefault();
        this.callbacks.onToggleVisibility?.();
      } else if (key === 'f' && !modifier) {
        event.preventDefault();
        this.callbacks.onFrame?.();
      } else if (key === 'g' && !modifier) {
        event.preventDefault();
        this.toggleGrid();
      } else if (event.key === 'Escape') {
        this.callbacks.onClearSelection?.();
        document.body.classList.remove('left-panel-open', 'right-panel-open');
      }
    });
  }

  hasFiles(event) {
    return event.dataTransfer?.types?.includes('Files') || false;
  }

  setHistoryState(canUndo, canRedo) {
    this.modelHistory = { canUndo, canRedo };
    this.updateHistoryButtons();
  }

  setCameraHistoryState(canUndo, canRedo) {
    this.cameraHistory = { canUndo, canRedo };
    this.updateHistoryButtons();
  }

  updateHistoryButtons() {
    const canUndo = this.modelHistory.canUndo || this.cameraHistory.canUndo;
    const canRedo = this.modelHistory.canRedo || this.cameraHistory.canRedo;
    this.elements.undoButton.disabled = !canUndo;
    this.elements.redoButton.disabled = !canRedo;
    this.elements.undoButton.setAttribute('aria-disabled', String(!canUndo));
    this.elements.redoButton.setAttribute('aria-disabled', String(!canRedo));
  }

  setTransformMode(mode, notify = false) {
    if (!['translate', 'rotate', 'scale'].includes(mode)) return;
    this.transformMode = mode;
    const buttons = {
      translate: this.elements.moveButton,
      rotate: this.elements.rotateButton,
      scale: this.elements.scaleButton
    };
    for (const [name, button] of Object.entries(buttons)) {
      button.classList.toggle('is-active', name === mode);
      button.setAttribute('aria-pressed', String(name === mode));
    }
    if (notify) this.callbacks.onSetTransformMode?.(mode);
  }

  setSnapEnabled(enabled, notify = false) {
    this.snapEnabled = enabled;
    this.elements.snapButton.classList.toggle('is-active', enabled);
    this.elements.snapButton.setAttribute('aria-pressed', String(enabled));
    this.elements.snapButton.setAttribute('aria-label', enabled ? 'Matikan snap to grid' : 'Aktifkan snap to grid');
    this.elements.snapStep.disabled = !enabled;
    if (notify) this.callbacks.onToggleSnap?.(enabled);
  }

  setSelectionState({ hasSelection, canModify, locked }) {
    this.elements.duplicateButton.disabled = !hasSelection || !canModify;
    this.elements.deleteButton.disabled = !hasSelection || !canModify;
    this.elements.lockButton.disabled = !hasSelection;
    this.elements.visibilityButton.disabled = !hasSelection;
    this.elements.lockButton.classList.toggle('is-active', locked);
    this.elements.lockButton.setAttribute('aria-pressed', String(locked));
    this.elements.lockButton.setAttribute('aria-label', locked ? 'Buka kunci objek terpilih' : 'Kunci objek terpilih');
  }

  toggleGrid() {
    this.gridVisible = !this.gridVisible;
    this.elements.gridButton.classList.toggle('is-active', this.gridVisible);
    this.elements.gridButton.setAttribute('aria-pressed', String(this.gridVisible));
    this.elements.gridButton.setAttribute('aria-label', this.gridVisible ? 'Sembunyikan grid' : 'Tampilkan grid');
    this.callbacks.onToggleGrid?.(this.gridVisible);
  }

  toggleAxes() {
    this.axesVisible = !this.axesVisible;
    this.elements.axesButton.classList.toggle('is-active', this.axesVisible);
    this.elements.axesButton.setAttribute('aria-pressed', String(this.axesVisible));
    this.elements.axesButton.setAttribute('aria-label', this.axesVisible ? 'Sembunyikan axis helper' : 'Tampilkan axis helper');
    this.callbacks.onToggleAxes?.(this.axesVisible);
  }

  togglePanel(side) {
    const body = document.body;
    const leftOpen = body.classList.contains('left-panel-open');
    const rightOpen = body.classList.contains('right-panel-open');
    const shouldOpen = side === 'left' ? !leftOpen : !rightOpen;
    body.classList.remove('left-panel-open', 'right-panel-open');
    if (shouldOpen) body.classList.add(`${side}-panel-open`);
  }

  setProjectName(name) {
    this.elements.projectName.textContent = name;
    this.elements.projectName.title = name;
  }

  setHasModels(hasModels) {
    this.hasModels = hasModels;
    this.elements.emptyState.hidden = hasModels;
    this.updateWalkthroughButton();
  }

  setWalkthroughReady(ready) {
    this.walkthroughReady = ready;
    this.updateWalkthroughButton();
  }

  setWalkthroughState(active) {
    this.walkthroughActive = active;
    this.elements.walkthroughButton.classList.toggle('is-active', active);
    this.elements.walkthroughButton.setAttribute('aria-pressed', String(active));
    this.elements.walkthroughButton.title = active ? 'Keluar Walkthrough' : 'Masuk First Person Walkthrough';
    this.elements.editorModeBadge.innerHTML = active
      ? '<i></i> WALKTHROUGH'
      : '<i></i> EDIT MODE';
    this.updateWalkthroughButton();
  }

  setCameraStudioState(active, directorActive = false) {
    this.cameraStudioActive = active;
    this.directorActive = directorActive;
    this.elements.cameraStudioButton.classList.toggle('is-active', active);
    this.elements.cameraStudioButton.setAttribute('aria-pressed', String(active));
    this.elements.cameraStudioButton.title = active ? 'Tutup Camera Studio' : 'Buka Camera Studio';
    if (!this.walkthroughActive) {
      this.elements.editorModeBadge.innerHTML = directorActive
        ? '<i></i> DIRECTOR'
        : active ? '<i></i> CAMERA STUDIO' : '<i></i> EDIT MODE';
    }
  }

  setCrowdStudioState(active) {
    this.crowdStudioActive = Boolean(active);
    this.elements.crowdButton.classList.toggle('is-active', this.crowdStudioActive);
    this.elements.crowdButton.setAttribute('aria-pressed', String(this.crowdStudioActive));
    this.elements.crowdButton.title = this.crowdStudioActive ? 'Tutup Crowd Simulation' : 'Buka Crowd Simulation';
    if (!this.walkthroughActive) {
      this.elements.editorModeBadge.innerHTML = this.directorActive
        ? '<i></i> DIRECTOR'
        : this.cameraStudioActive
          ? '<i></i> CAMERA STUDIO'
          : this.crowdStudioActive ? '<i></i> CROWD' : '<i></i> EDIT MODE';
    }
  }

  updateWalkthroughButton() {
    this.elements.walkthroughButton.disabled = (
      !this.hasModels || !this.walkthroughReady || this.walkthroughActive || this.isLoading
    );
  }

  updateSelectionChip(objects) {
    if (!objects.length) {
      this.elements.selectionChip.hidden = true;
      return;
    }
    const locked = objects.every((object) => isEffectivelyLocked(object));
    const label = objects.length === 1
      ? `${objects[0].name || objects[0].type}${locked ? ' · TERKUNCI' : ''}`
      : `${objects.length} objek terpilih`;
    this.elements.selectionChip.textContent = label;
    this.elements.selectionChip.title = label;
    this.elements.selectionChip.hidden = false;
  }

  setLoading(loading, options = {}) {
    this.isLoading = loading;
    this.elements.loadingOverlay.hidden = !loading;
    this.elements.importButton.disabled = loading;
    this.elements.dropImportButton.disabled = loading;
    this.elements.importButton.setAttribute('aria-busy', String(loading));
    this.updateWalkthroughButton();
    if (!loading) {
      this.elements.progressBar.style.width = '0%';
      return;
    }

    this.elements.loadingLabel.textContent = options.label || 'Memuat model 3D';
    this.elements.loadingDetail.textContent = options.detail || 'Menyiapkan material dan hierarki objek...';
    const progress = Number.isFinite(options.progress) ? Math.max(0, Math.min(options.progress, 1)) : 0;
    this.elements.progressBar.style.width = `${progress * 100}%`;
    this.setStatus(options.label || 'Memuat model 3D', 'busy');
  }

  setImportProgress(progress) {
    if (!this.isLoading) return;
    this.elements.progressBar.style.width = `${Math.max(0, Math.min(progress, 1)) * 100}%`;
    this.elements.loadingDetail.textContent = `Memuat aset ${Math.round(progress * 100)}%`;
  }

  setStats(stats) {
    this.elements.statFps.textContent = String(stats.fps);
    this.elements.statCalls.textContent = String(stats.calls);
    this.elements.statTriangles.textContent = String(stats.triangles);
  }

  setStatus(message, state = 'ready') {
    this.elements.statusText.textContent = message;
    this.elements.statusText.title = message;
    this.elements.statusDot.className = `status-dot${state === 'ready' ? '' : ` ${state}`}`;
  }

  toast(title, message, type = 'success', duration = 5000) {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = '<span class="toast-dot"></span><div class="toast-copy"><strong></strong><span></span></div><button class="toast-close" type="button" aria-label="Tutup notifikasi">×</button>';
    toast.querySelector('strong').textContent = title;
    toast.querySelector('span:not(.toast-dot)').textContent = message;
    toast.querySelector('.toast-close').addEventListener('click', () => toast.remove());
    this.elements.toastRegion.appendChild(toast);

    if (duration > 0) window.setTimeout(() => toast.remove(), duration);
    return toast;
  }

  updateFullscreenButton() {
    const active = Boolean(document.fullscreenElement);
    const button = this.elements.fullscreenButton;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-label', active ? 'Keluar fullscreen' : 'Masuk fullscreen');
    button.title = active ? 'Keluar fullscreen' : 'Fullscreen';
  }
}
