import './style.css';
import * as THREE from 'three';
import { SceneManager } from './core/SceneManager.js';
import { AssetManager, formatBytes } from './core/AssetManager.js';
import { SelectionManager } from './editor/SelectionManager.js';
import { HierarchyManager } from './editor/HierarchyManager.js';
import { HistoryManager } from './editor/HistoryManager.js';
import { EditorCommands, isEffectivelyLocked } from './editor/EditorCommands.js';
import { TransformManager } from './editor/TransformManager.js';
import { PropertiesPanel } from './ui/PropertiesPanel.js';
import { Toolbar } from './ui/Toolbar.js';
import { WalkthroughManager } from './walkthrough/WalkthroughManager.js';
import { CameraStudioManager } from './camera/CameraStudioManager.js';
import { CrowdSimulationManager } from './crowd/CrowdSimulationManager.js';

function startApplication() {
  const sceneManager = new SceneManager(document.querySelector('#viewport'));
  const selectionManager = new SelectionManager(sceneManager);
  sceneManager.selectionManager = selectionManager;

  const historyManager = new HistoryManager(sceneManager, selectionManager);
  const transformManager = new TransformManager(sceneManager, selectionManager, historyManager);
  sceneManager.transformManager = transformManager;
  selectionManager.transformManager = transformManager;

  const hierarchyManager = new HierarchyManager(
    sceneManager,
    selectionManager,
    document.querySelector('#hierarchy-tree'),
    document.querySelector('#hierarchy-search'),
    document.querySelector('#object-count'),
    {
      onToggleVisibility: (object) => editorCommands.toggleVisibility([object]),
      onToggleLock: (object) => editorCommands.toggleLock([object])
    }
  );

  const propertiesPanel = new PropertiesPanel(document.querySelector('#properties-content'), {
    onAction: (action, objects) => {
      if (action === 'duplicate') editorCommands.duplicate(objects);
      else if (action === 'delete') editorCommands.remove(objects);
      else if (action === 'lock') editorCommands.toggleLock(objects);
      else if (action === 'visibility') editorCommands.toggleVisibility(objects);
    },
    onTransformInput: (object, property, axis, value) => (
      editorCommands.applyTransform(object, property, axis, value)
    ),
    isCollisionEnabled: (object) => (
      walkthroughManager.collisionManager?.isCollisionEnabled(object)
      ?? object.userData.walkthroughCollision !== false
    ),
    onCollisionToggle: (objects, enabled) => (
      editorCommands.setCollision(objects, enabled, walkthroughManager.collisionManager)
    ),
    getCameraRecord: (object) => cameraStudio?.cameraManager.getRecord(object),
    onCameraUpdate: (id, updates, label) => cameraStudio?.cameraManager.updateConfig(id, updates, label),
    onCameraActivate: (id) => cameraStudio?.director.smoothTo(id),
    onCameraExport: (format) => cameraStudio?.exportStill(format),
    onCameraPath: (action) => {
      if (action === 'add') cameraStudio?.path.addWaypoint();
      else {
        const record = cameraStudio?.path.record;
        if (record) cameraStudio?.path.deleteWaypoint(record.config.waypoints.length - 1);
      }
    },
    getSceneObjects: () => {
      const objects = [];
      for (const root of sceneManager.modelRoots) {
        root.traverse((object) => objects.push(object));
      }
      return objects;
    },
    getSelectedObjects: () => selectionManager.selectedObjects
  });

  const editorCommands = new EditorCommands(sceneManager, selectionManager, historyManager, {
    onNotice: (title, message, type, duration) => toolbar.toast(title, message, type, duration)
  });

  const assetManager = new AssetManager();
  const sampleUrl = new URL('../assets/models/contoh-ruang-acara.glb', import.meta.url).href;

  const toolbar = new Toolbar({
    onImportFile: (file) => importModelFile(file),
    onLoadSample: () => loadSample(),
    onWalkthrough: () => walkthroughManager.enter(),
    isWalkthroughActive: () => walkthroughManager.active,
    onCrowd: () => crowdSimulation.toggle(),
    onCameraStudio: () => {
      crowdSimulation.setActive(false);
      cameraStudio.toggle();
    },
    onSceneTab: () => {
      crowdSimulation.setActive(false);
      cameraStudio.setActive(false);
    },
    onFrame: () => frameView(),
    onToggleGrid: (visible) => sceneManager.setGridVisible(visible),
    onToggleAxes: (visible) => sceneManager.setAxesVisible(visible),
    onFullscreen: () => toggleFullscreen(),
    onClearSelection: () => selectionManager.clear(),
    onUndo: () => undo(),
    onRedo: () => redo(),
    onSetTransformMode: (mode) => setTransformMode(mode),
    onToggleSnap: (enabled) => setSnapEnabled(enabled),
    onSnapStep: (step) => {
      transformManager.setTranslationSnap(step);
      toolbar.setStatus(`Jarak snap: ${step} unit`, 'ready');
    },
    onDuplicate: () => editorCommands.duplicate(),
    onDelete: () => editorCommands.remove(),
    onToggleLock: () => editorCommands.toggleLock(),
    onToggleVisibility: () => editorCommands.toggleVisibility()
  });

  const cameraStudio = new CameraStudioManager({
    sceneManager,
    selectionManager,
    transformManager,
    toolbar,
    onNotice: (title, message, type, duration) => toolbar.toast(title, message, type, duration),
    onSelectionStateChange: () => updateSelectionControls(selectionManager.selectedObjects)
  });
  sceneManager.cameraStudio = cameraStudio;
  if (import.meta.env.DEV) window.__MUKTAMAR_CAMERA_STUDIO__ = cameraStudio;

  const crowdSimulation = new CrowdSimulationManager({
    sceneManager,
    toolbar,
    assetManager,
    cameraStudio,
    selectionManager,
    transformManager,
    onNotice: (title, message, type, duration) => toolbar.toast(title, message, type, duration)
  });
  sceneManager.crowdSimulation = crowdSimulation;
  if (import.meta.env.DEV) window.__MUKTAMAR_CROWD__ = crowdSimulation;

  const walkthroughManager = new WalkthroughManager({
    sceneManager,
    selectionManager,
    transformManager,
    historyManager,
    toolbar,
    cameraStudio,
    onNotice: (title, message, type, duration) => toolbar.toast(title, message, type, duration),
    onFullscreen: () => toggleFullscreen()
  });

  sceneManager.onStats = (stats) => toolbar.setStats(stats);

  selectionManager.onChange = (objects) => {
    hierarchyManager.updateSelection();
    propertiesPanel.render(objects);
    updateSelectionControls(objects);
    transformManager.syncSelection();
    const cameraRecord = objects.length === 1 ? cameraStudio.cameraManager.getRecord(objects[0]) : null;
    if (cameraRecord) {
      cameraStudio.cameraManager.selectedId = cameraRecord.id;
      cameraStudio.cameraManager.refreshHelpers();
      cameraStudio.ui.renderSidebar();
      cameraStudio.monitor.render();
    }
  };

  historyManager.onChange = ({ canUndo, canRedo, label }) => {
    toolbar.setHistoryState(canUndo, canRedo);
    if (label) toolbar.setStatus(label, 'ready');
    hierarchyManager.render();
    toolbar.setHasModels(sceneManager.modelRoots.length > 0);
    const objects = selectionManager.selectedObjects;
    propertiesPanel.render(objects);
    updateSelectionControls(objects);
    transformManager.syncSelection();
    walkthroughManager.sceneChanged();
    cameraStudio.sceneChanged();
    crowdSimulation.sceneChanged();
  };

  transformManager.onLiveChange = () => propertiesPanel.refreshTransforms();

  hierarchyManager.render();
  propertiesPanel.render();
  updateSelectionControls([]);
  toolbar.setProjectName('Proyek tanpa judul');

  function updateSelectionControls(objects) {
    toolbar.updateSelectionChip(objects);
    toolbar.setSelectionState({
      hasSelection: objects.length > 0,
      canModify: editorCommands.canModifySelection(),
      locked: objects.length > 0 && objects.every((object) => isEffectivelyLocked(object))
    });
  }

  function undo() {
    const selectedCamera = selectionManager.selectedObjects.length === 1
      ? cameraStudio.cameraManager.getRecord(selectionManager.selectedObjects[0])
      : null;
    if (selectedCamera && cameraStudio.cameraManager.canUndo) {
      transformManager.detach();
      cameraStudio.cameraManager.undo();
      const record = cameraStudio.cameraManager.selectedRecord;
      if (record) cameraStudio.selectCamera(record.id);
      else selectionManager.clear();
      return;
    }
    if (!historyManager.canUndo) {
      toolbar.toast('Tidak ada aksi untuk dibatalkan', 'Lakukan edit terlebih dahulu.', 'warning', 2500);
      return;
    }
    transformManager.detach();
    historyManager.undo();
  }

  function redo() {
    const selectedCamera = selectionManager.selectedObjects.length === 1
      ? cameraStudio.cameraManager.getRecord(selectionManager.selectedObjects[0])
      : null;
    if (selectedCamera && cameraStudio.cameraManager.canRedo) {
      transformManager.detach();
      cameraStudio.cameraManager.redo();
      const record = cameraStudio.cameraManager.selectedRecord;
      if (record) cameraStudio.selectCamera(record.id);
      else selectionManager.clear();
      return;
    }
    if (!historyManager.canRedo) {
      toolbar.toast('Tidak ada aksi untuk diulang', 'Gunakan Undo terlebih dahulu.', 'warning', 2500);
      return;
    }
    transformManager.detach();
    historyManager.redo();
  }

  function setTransformMode(mode) {
    transformManager.setMode(mode);
    const labels = { translate: 'Move', rotate: 'Rotate', scale: 'Scale' };
    toolbar.setStatus(`Mode ${labels[mode]} aktif`, 'ready');
  }

  function setSnapEnabled(enabled) {
    transformManager.setSnapEnabled(enabled);
    toolbar.setStatus(enabled ? 'Snap to grid aktif' : 'Snap to grid nonaktif', 'ready');
  }

  async function importModelFile(file) {
    if (toolbar.isLoading) return;

    toolbar.setLoading(true, {
      label: `Mengimpor ${file.name}`,
      detail: 'Memvalidasi GLB dan menyiapkan material...'
    });

    try {
      const result = await assetManager.importGLB(file, (progress) => {
        toolbar.setImportProgress(progress);
      });

      const projectName = file.name.replace(/\.glb$/i, '');
      const modelRoot = sceneManager.addModel(result.scene, file.name);
      historyManager.clear();
      selectionManager.clear();
      transformManager.syncSelection();
      hierarchyManager.render();
      sceneManager.frameObjects([modelRoot]);
      toolbar.setProjectName(projectName);
      toolbar.setHasModels(true);
      walkthroughManager.sceneChanged();
      crowdSimulation.sceneChanged();
      cameraStudio.setProject(projectName, getProjectSignature());

      const metadata = result.metadata;
      toolbar.toast(
        'Model berhasil dimuat',
        `${metadata.meshCount} mesh · ${metadata.materialCount} material · ${metadata.textureCount} tekstur · ${formatBytes(metadata.fileSize)}`
      );

      if (metadata.meshCount === 1) {
        window.setTimeout(() => {
          toolbar.toast(
            'Model hanya memiliki satu mesh',
            'Untuk mengedit PANGGUNG, KURSI, atau objek individual, pisahkan mesh di SketchUp sebelum ekspor ulang.',
            'warning',
            9000
          );
        }, 600);
      }

      toolbar.setLoading(false);
      toolbar.setStatus(
        `${projectName} dimuat · ${metadata.objectCount} objek · ${metadata.meshCount} mesh`
      );
      sceneManager.renderer.domElement.focus({ preventScroll: true });
    } catch (error) {
      console.error(error);
      toolbar.setLoading(false);
      const message = error instanceof Error ? error.message : 'Terjadi kesalahan saat mengimpor model.';
      toolbar.setStatus('Impor model gagal', 'error');
      toolbar.toast('Impor gagal', message, 'error', 0);
    }
  }

  async function loadSample() {
    if (toolbar.isLoading) return;

    toolbar.setStatus('Menyiapkan contoh ruang acara...', 'busy');
    try {
      const response = await fetch(sampleUrl);
      if (!response.ok) throw new Error(`Contoh lokal tidak dapat dimuat (HTTP ${response.status}).`);
      const blob = await response.blob();
      const file = new File([blob], 'contoh-ruang-acara.glb', { type: 'model/gltf-binary' });
      await importModelFile(file);
    } catch (error) {
      console.error(error);
      const message = error instanceof Error ? error.message : 'Contoh ruang acara gagal dimuat.';
      toolbar.setStatus('Contoh gagal dimuat', 'error');
      toolbar.toast('Contoh tidak tersedia', message, 'error', 0);
    }
  }

  function getProjectSignature() {
    const bounds = sceneManager.getModelBounds();
    const size = bounds.isEmpty() ? [0, 0, 0] : bounds.getSize(new THREE.Vector3()).toArray();
    const sources = sceneManager.modelRoots.map((root) => root.userData.sourceFile || root.name).sort();
    return `${sources.join('|')}:${size.map((value) => value.toFixed(3)).join(',')}`;
  }

  function frameView() {
    const selected = selectionManager.selectedObjects;
    const framed = sceneManager.frameObjects(selected.length ? selected : sceneManager.modelRoots);
    if (!framed) {
      toolbar.toast('Scene masih kosong', 'Impor model GLB terlebih dahulu untuk menggunakan Frame.', 'warning', 3500);
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.querySelector('#viewport-shell').requestFullscreen();
      }
    } catch (error) {
      console.error(error);
      toolbar.toast('Fullscreen tidak tersedia', 'Browser atau kebijakan perangkat menolak mode fullscreen.', 'warning');
    }
  }

  walkthroughManager.initialize();

  window.addEventListener('beforeunload', () => {
    walkthroughManager.dispose();
    cameraStudio.dispose();
    crowdSimulation.dispose();
    transformManager.dispose();
    selectionManager.dispose();
    sceneManager.dispose();
  }, { once: true });
}

try {
  startApplication();
} catch (error) {
  console.error(error);
  const emptyState = document.querySelector('#empty-state');
  emptyState.querySelector('h2').textContent = 'WebGL tidak dapat dijalankan';
  emptyState.querySelector('p').textContent = 'Aktifkan akselerasi hardware atau gunakan browser modern yang mendukung WebGL 2.';
  emptyState.querySelector('.empty-state-actions').hidden = true;
  document.querySelector('#status-text').textContent = 'Inisialisasi WebGL gagal';
  document.querySelector('#status-dot').classList.add('error');
}
