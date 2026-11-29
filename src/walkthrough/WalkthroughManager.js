import * as THREE from 'three';
import { CollisionManager } from './CollisionManager.js';
import { PlayerPhysics } from './PlayerPhysics.js';
import { FirstPersonController } from './FirstPersonController.js';
import { TeleportManager } from './TeleportManager.js';
import { InteractionManager } from './InteractionManager.js';
import { MobileJoystick } from './MobileJoystick.js';
import { WalkthroughHUD } from './WalkthroughHUD.js';

const SETTINGS_KEY = 'muktamar-walkthrough-settings-v1';
const DEFAULT_SETTINGS = {
  unitsPerMeter: 1,
  eyeHeight: 1.7,
  colliderHeight: 1.8,
  radius: 0.3,
  walkSpeed: 1.8,
  runSpeed: 4.2,
  sensitivity: 0.0022,
  gravity: 9.81,
  fov: 72,
  stepHeight: 0.35,
  jumpHeight: 0.65,
  simulationMode: 'continue'
};

const SETTINGS_LIMITS = {
  eyeHeight: [0.5, 4],
  colliderHeight: [0.5, 4],
  radius: [0.1, 1],
  walkSpeed: [0.5, 8],
  runSpeed: [1, 16],
  sensitivity: [0.0002, 0.02],
  gravity: [1, 30],
  fov: [40, 110],
  stepHeight: [0.05, 1],
  jumpHeight: [0.1, 3]
};

export class WalkthroughManager {
  constructor({
    sceneManager,
    selectionManager,
    transformManager,
    historyManager,
    toolbar,
    cameraStudio,
    onNotice,
    onFullscreen
  }) {
    this.sceneManager = sceneManager;
    this.selectionManager = selectionManager;
    this.transformManager = transformManager;
    this.historyManager = historyManager;
    this.toolbar = toolbar;
    this.cameraStudio = cameraStudio;
    this.onNotice = onNotice;
    this.active = false;
    this.ready = false;
    this.initializing = null;
    this.editorState = null;
    this.walkthroughState = null;
    this.settings = this.readSettings();
    this.hudElapsed = 0;
    this.lastLocationId = undefined;

    this.hud = new WalkthroughHUD({
      onExit: () => this.exit(),
      onFullscreen: () => this.callbacks.onFullscreen?.(),
      onReset: () => this.resetPosition(),
      onJump: () => this.physics?.queueJump(),
      onSprint: (enabled) => this.controller?.setSprint(enabled),
      onPointerLock: () => this.controller?.requestPointerLock(),
      onTeleport: (id) => this.teleport(id),
      onAddLocation: (name, position) => this.addLocation(name, position),
      onUpdateLocation: (id, updates) => this.updateLocation(id, updates),
      onDeleteLocation: (id) => this.deleteLocation(id),
      onRestorePresets: () => this.restorePresets(),
      onSettingsChange: (settings) => this.applySettings(settings),
      onResetSettings: () => this.applySettings(DEFAULT_SETTINGS),
      onDrawerChange: (open) => this.setSuspended(open),
      getFootPosition: () => this.controller?.footPosition
    });

    this.mobile = new MobileJoystick(
      () => this.controller,
      { onJump: () => this.physics?.queueJump() }
    );
    document.body.appendChild(this.mobile.root);
    this.callbacks = { onFullscreen };
  }

  async initialize() {
    if (this.ready) return true;
    if (this.initializing) return this.initializing;

    this.initializing = (async () => {
      const RAPIER = await import('@dimforge/rapier3d-compat');
      await RAPIER.init();
      this.collisionManager = new CollisionManager(this.sceneManager, RAPIER);
      this.collisionManager.unitScale = this.settings.unitsPerMeter;
      this.physics = new PlayerPhysics(this.collisionManager, this.settings);
      this.controller = new FirstPersonController(
        this.sceneManager.camera,
        this.sceneManager.renderer.domElement,
        this.physics,
        {
          isTyping: () => this.isTyping(),
          onInteract: () => this.interactionManager?.interact(),
          onPointerLockChange: () => this.updateHUD(true)
        }
      );
      this.teleportManager = new TeleportManager(
        this.sceneManager,
        this.collisionManager,
        this.controller,
        this.physics
      );
      this.teleportManager.onChange = () => this.syncLocations();
      this.teleportManager.onStorageError = () => this.notify(
        'Lokasi tidak tersimpan',
        'Penyimpanan lokal browser tidak tersedia. Lokasi tetap dapat digunakan selama sesi ini.',
        'warning'
      );
      this.interactionManager = new InteractionManager(
        this.sceneManager,
        this.controller,
        this.physics,
        {
          onInteract: (object, description, _distance, record) => {
            this.hud.toast(`${record?.name || object.name || object.type}: ${description}`, 9000);
          }
        }
      );
      this.ready = true;
      if (import.meta.env.DEV) window.__MUKTAMAR_WALKTHROUGH__ = this;
      this.toolbar.setWalkthroughReady(true);
      this.syncLocations();
      return true;
    })();

    try {
      return await this.initializing;
    } catch (error) {
      console.error(error);
      this.initializing = null;
      this.toolbar.setStatus('Rapier gagal diinisialisasi', 'error');
      this.notify('Walkthrough belum siap', 'Engine fisika gagal dimuat. Muat ulang halaman lalu coba lagi.', 'error', 0);
      return false;
    }
  }

  sceneChanged() {
    this.collisionManager && (this.collisionManager.dirty = true);
    this.teleportManager?.setScene();
  }

  enter() {
    if (this.active || !this.ready || !this.sceneManager.modelRoots.length) return false;
    const crowd = this.sceneManager.crowdSimulation;
    if (crowd?.timeline?.replaying) {
      this.notify('Timeline sedang seek', 'Tunggu proses seek selesai sebelum masuk Walkthrough.', 'warning');
      return false;
    }

    this.walkthroughState = {
      paused: crowd?.paused ?? false,
      heatmapSuspended: crowd?.density?.heatmap?.suspended ?? false,
      crowdActive: Boolean(crowd?.active)
    };
    crowd?.setActive(false);
    crowd?.setHeatmapSuspended(true);
    if (this.settings.simulationMode === 'pause') crowd?.setPaused(true);
    this.saveEditorState();
    this.cameraStudio?.suspendForWalkthrough();
    try {
      this.teleportManager.setScene();
      this.collisionManager.unitScale = this.settings.unitsPerMeter;
      const colliderCount = this.collisionManager.rebuild();
      const spawn = this.findSpawn();
      if (!spawn) throw new Error('Tidak ditemukan permukaan lantai yang aman untuk player.');

      this.sceneManager.walkthroughManager = this;
      this.sceneManager.controls.enabled = false;
      this.selectionManager.setEnabled(false);
      this.transformManager.setEnabled(false);
      this.sceneManager.grid.visible = false;
      this.sceneManager.axes.visible = false;
      document.body.classList.add('walkthrough-active');
      document.body.classList.remove('left-panel-open', 'right-panel-open');

      const bounds = this.sceneManager.getModelBounds();
      const size = bounds.isEmpty() ? new THREE.Vector3(10, 5, 10) : bounds.getSize(new THREE.Vector3());
      const unit = this.settings.unitsPerMeter;
      this.sceneManager.camera.fov = this.settings.fov;
      this.sceneManager.camera.near = Math.max(0.005, 0.02 * unit);
      this.sceneManager.camera.far = Math.max(100, Math.max(size.x, size.y, size.z) * 30) * unit;
      this.sceneManager.camera.updateProjectionMatrix();

      this.active = true;
      this.controller.activate(spawn);
      this.hud.setSettings(this.settings);
      this.hud.setActive(true);
      this.mobile.setActive(true);
      this.syncLocations();
      this.toolbar.setWalkthroughState(true);
      this.toolbar.setStatus(`Walkthrough aktif · ${colliderCount} collision proxy`, 'ready');
      this.notify('Walkthrough aktif', 'Klik scene untuk mengunci mouse. Tekan Esc untuk membebaskan mouse.');
      if (!this.isMobile()) this.controller.requestPointerLock();
      this.updateHUD(true);
      return true;
    } catch (error) {
      console.error(error);
      this.active = false;
      this.sceneManager.walkthroughManager = null;
      this.controller?.deactivate();
      this.hud.setActive(false);
      this.mobile.setActive(false);
      const wasCrowdActive = Boolean(this.walkthroughState?.crowdActive);
      this.restoreWalkthroughState();
      this.restoreEditorState();
      if (wasCrowdActive) this.sceneManager.crowdSimulation?.setActive(true);
      this.cameraStudio?.resumeAfterWalkthrough();
      this.notify('Walkthrough tidak dapat dimulai', error.message || 'Scene belum memiliki lantai yang aman.', 'error', 0);
      return false;
    }
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    this.sceneManager.walkthroughManager = null;
    this.setSuspended(false);
    this.hud.setActive(false);
    this.mobile.setActive(false);
    this.controller.deactivate();
    this.interactionManager.clear();
    const wasCrowdActive = Boolean(this.walkthroughState?.crowdActive);
    this.restoreWalkthroughState();
    this.restoreEditorState();
    if (wasCrowdActive) this.sceneManager.crowdSimulation?.setActive(true);
    this.cameraStudio?.resumeAfterWalkthrough();
    this.toolbar.setWalkthroughState(false);
    this.toolbar.setStatus('Kembali ke editor · kamera dan seleksi dipulihkan', 'ready');

    if (document.fullscreenElement === this.sceneManager.container.parentElement) {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  restoreWalkthroughState() {
    const state = this.walkthroughState;
    if (!state) return;
    const crowd = this.sceneManager.crowdSimulation;
    crowd?.setPaused(state.paused);
    crowd?.setHeatmapSuspended(state.heatmapSuspended);
    this.walkthroughState = null;
  }

  update(delta) {
    if (!this.active) return;
    this.controller.update(delta);
    if (this.physics.fell) {
      this.physics.fell = false;
      this.resetPosition();
    }
    this.interactionManager.update(delta);
    this.hudElapsed += delta;
    if (this.hudElapsed >= 0.1) {
      this.hudElapsed = 0;
      this.updateHUD();
    }
  }

  updateHUD(force = false) {
    if (!this.active || !this.hud || !this.physics) return;
    const nearby = this.teleportManager.detectCurrentLocation();
    const locationId = nearby?.id || null;
    if (force || locationId !== this.lastLocationId) {
      this.teleportManager.currentLocationId = locationId;
      this.lastLocationId = locationId;
      this.syncLocations();
    }
    let target = this.interactionManager.target;
    if (target && !this.interactionManager.isTargetValid(target)) {
      this.interactionManager.clear();
      target = null;
    }
    this.hud.update({
      locationName: nearby?.name || 'Di dalam ruangan',
      speed: this.physics.speedMps,
      grounded: this.physics.grounded,
      fell: this.physics.fell,
      pointerLocked: document.pointerLockElement === this.sceneManager.renderer.domElement,
      interaction: target ? {
        title: target.name || target.type,
        text: this.interactionManager.describe(target)
      } : null
    });
  }

  syncLocations() {
    if (!this.teleportManager) return;
    this.hud.setLocations(
      this.teleportManager.getLocations(),
      this.teleportManager.currentLocationId
    );
  }

  findSpawn() {
    const locations = [
      this.teleportManager.getDefaultLocation(),
      ...this.teleportManager.getLocations().filter((location) => !location.preset)
    ];
    for (const location of locations) {
      if (!location) continue;
      const safe = this.collisionManager.findSafeSpawn(
        location.position,
        this.physics,
        this.physics.body
      );
      if (safe) return {
        position: safe,
        yaw: location.yaw,
        pitch: Number.isFinite(location.pitch) ? location.pitch : -0.03
      };
    }

    const bounds = this.sceneManager.getModelBounds();
    if (!bounds.isEmpty()) {
      const center = bounds.getCenter(new THREE.Vector3());
      const safe = this.collisionManager.findSafeSpawn(
        { x: center.x, y: bounds.min.y + 0.05, z: center.z },
        this.physics,
        this.physics.body
      );
      if (safe) return { position: safe, yaw: 0, pitch: -0.03 };
    }
    return null;
  }

  resetPosition() {
    if (!this.active) return false;
    const location = this.teleportManager.getDefaultLocation();
    const spawn = location
      ? this.collisionManager.findSafeSpawn(location.position, this.physics, this.physics.body)
      : this.findSpawn();
    if (!spawn) {
      this.notify('Reset gagal', 'Tidak ditemukan posisi aman. Periksa collision lantai pada model.', 'warning');
      return false;
    }
    this.controller.beginTeleport(
      spawn,
      location?.yaw || 0,
      Number.isFinite(location?.pitch) ? location.pitch : -0.03
    );
    this.physics.fell = false;
    return true;
  }

  teleport(id) {
    if (!this.active) return false;
    const success = this.teleportManager.teleport(id);
    if (!success) this.notify('Teleport gagal', 'Titik lokasi tidak memiliki permukaan aman.', 'warning');
    return success;
  }

  addLocation(name, position) {
    if (!this.active) return false;
    const location = this.teleportManager.addLocation(name);
    if (!location) return false;
    if (position) this.teleportManager.updateLocation(location.id, { name, position });
    this.syncLocations();
    return this.teleportManager.getLocation(location.id);
  }

  updateLocation(id, updates) {
    if (!this.active) return false;
    const success = this.teleportManager.updateLocation(id, updates);
    if (!success) this.notify('Lokasi tidak valid', 'Nama dan koordinat X/Y/Z harus diisi dengan angka.', 'warning');
    this.syncLocations();
    return success;
  }

  deleteLocation(id) {
    if (!this.active) return false;
    const success = this.teleportManager.deleteLocation(id);
    this.syncLocations();
    return success;
  }

  restorePresets() {
    if (!this.active) return false;
    this.teleportManager.restorePresets();
    this.syncLocations();
    return true;
  }

  setSimulationMode(mode, { persist = true } = {}) {
    if (!['pause', 'continue'].includes(mode)) return false;
    this.settings.simulationMode = mode;
    this.cameraStudio?.cameraManager?.setWalkthroughSimulationMode?.(mode);
    if (this.active) {
      const crowd = this.sceneManager.crowdSimulation;
      if (mode === 'pause') crowd?.setPaused(true);
      else if (this.walkthroughState) crowd?.setPaused(this.walkthroughState.paused);
      this.hud.setSettings(this.settings);
    }
    if (persist) this.persistSettings();
    return true;
  }

  applySettings(updates) {
    if (!this.ready || !updates) return false;
    const next = { ...this.settings, ...updates };
    if (![1, 100, 1000].includes(next.unitsPerMeter)) return false;
    if (!['pause', 'continue'].includes(next.simulationMode)) return false;

    for (const [name, [min, max]] of Object.entries(SETTINGS_LIMITS)) {
      if (!Number.isFinite(next[name]) || next[name] < min || next[name] > max) {
        this.notify('Pengaturan tidak valid', `Nilai ${name} harus berada di antara ${min} dan ${max}.`, 'warning');
        return false;
      }
    }
    if (next.runSpeed < next.walkSpeed || next.colliderHeight <= next.radius * 2) {
      this.notify('Pengaturan tidak valid', 'Kecepatan lari harus ≥ kecepatan jalan dan tinggi collider harus > 2 × radius.', 'warning');
      return false;
    }

    const unitChanged = next.unitsPerMeter !== this.settings.unitsPerMeter;
    this.settings = next;
    this.setSimulationMode(next.simulationMode, { persist: false });
    this.physics.configure(next);
    this.collisionManager.setUnitScale(next.unitsPerMeter);
    if (unitChanged) {
      this.teleportManager.rebuildPresets();
      if (this.active) {
        this.collisionManager.rebuild();
        this.resetPosition();
      }
    }
    if (this.active) {
      this.sceneManager.camera.fov = next.fov;
      this.sceneManager.camera.updateProjectionMatrix();
      this.hud.setSettings(next);
    }
    this.persistSettings();
    return true;
  }

  setSuspended(suspended) {
    this.controller?.setSuspended(suspended);
    if (this.active) this.mobile.setActive(!suspended);
  }

  isTyping() {
    const target = document.activeElement;
    return target instanceof HTMLInputElement
      || target instanceof HTMLTextAreaElement
      || target instanceof HTMLSelectElement
      || target?.isContentEditable;
  }

  isMobile() {
    return window.matchMedia('(pointer: coarse)').matches
      || navigator.maxTouchPoints > 0
      || window.innerWidth <= 900;
  }

  saveEditorState() {
    const camera = this.sceneManager.camera;
    this.editorState = {
      position: camera.position.clone(),
      quaternion: camera.quaternion.clone(),
      fov: camera.fov,
      near: camera.near,
      far: camera.far,
      target: this.sceneManager.controls.target.clone(),
      controlsEnabled: this.sceneManager.controls.enabled,
      selectionEnabled: this.selectionManager?.enabled ?? true,
      transformEnabled: this.transformManager?.enabled ?? true,
      gridVisible: this.sceneManager.grid.visible,
      axesVisible: this.sceneManager.axes.visible
    };
  }

  restoreEditorState() {
    const state = this.editorState;
    if (!state) return;
    const controls = this.sceneManager.controls;
    const camera = this.sceneManager.camera;
    controls.enabled = state.controlsEnabled;
    controls.target.copy(state.target);
    camera.position.copy(state.position);
    camera.quaternion.copy(state.quaternion);
    camera.fov = state.fov;
    camera.near = state.near;
    camera.far = state.far;
    camera.updateProjectionMatrix();
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = damping;
    camera.position.copy(state.position);
    camera.quaternion.copy(state.quaternion);
    camera.updateMatrixWorld();
    this.sceneManager.grid.visible = state.gridVisible;
    this.sceneManager.axes.visible = state.axesVisible;
    this.selectionManager.setEnabled(state.selectionEnabled);
    this.transformManager.setEnabled(state.transformEnabled);
    document.body.classList.remove('walkthrough-active');
    this.editorState = null;
  }

  readSettings() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || 'null');
      if (!saved || typeof saved !== 'object') return { ...DEFAULT_SETTINGS };
      const settings = { ...DEFAULT_SETTINGS, ...saved };
      if (![1, 100, 1000].includes(settings.unitsPerMeter)) settings.unitsPerMeter = 1;
      if (!['pause', 'continue'].includes(settings.simulationMode)) settings.simulationMode = 'continue';
      for (const [name, [min, max]] of Object.entries(SETTINGS_LIMITS)) {
        if (!Number.isFinite(settings[name])) settings[name] = DEFAULT_SETTINGS[name];
        else settings[name] = THREE.MathUtils.clamp(settings[name], min, max);
      }
      if (settings.runSpeed < settings.walkSpeed) settings.runSpeed = settings.walkSpeed;
      if (settings.colliderHeight <= settings.radius * 2) {
        settings.colliderHeight = Math.min(4, settings.radius * 2 + 0.1);
      }
      return settings;
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  persistSettings() {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      this.notify('Pengaturan tidak tersimpan', 'Pengaturan hanya berlaku untuk sesi ini.', 'warning');
    }
  }

  notify(title, message, type = 'success', duration = 4500) {
    this.onNotice?.(title, message, type, duration);
  }

  dispose() {
    if (this.active) this.exit();
    this.controller?.dispose();
    this.interactionManager?.dispose();
    this.physics?.dispose();
    this.collisionManager?.dispose();
    this.hud.dispose();
    this.mobile.dispose();
    this.sceneManager.walkthroughManager = null;
  }
}
