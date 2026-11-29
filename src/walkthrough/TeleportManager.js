import * as THREE from 'three';

const STORAGE_PREFIX = 'muktamar-walkthrough-locations-v1';

export class TeleportManager {
  constructor(sceneManager, collisionManager, controller, physics) {
    this.sceneManager = sceneManager;
    this.collisionManager = collisionManager;
    this.controller = controller;
    this.physics = physics;
    this.locations = [];
    this.signature = '';
    this.currentLocationId = null;
    this.counter = 0;
    this.setScene();
  }

  setScene() {
    const signature = this.sceneManager.modelRoots
      .map((root) => root.userData.sourceFile || root.name)
      .join('|') || 'empty';
    if (signature === this.signature) return;

    this.signature = signature;
    this.currentLocationId = null;
    const saved = this.readStorage();
    this.locations = saved || this.createPresets();
    if (!this.locations.length) this.locations = this.createPresets();
    this.notifyChange();
  }

  rebuildPresets() {
    const custom = this.locations.filter((location) => !location.preset);
    this.locations = [...this.createPresets(), ...custom];
    this.persist();
    this.notifyChange();
  }

  createPresets() {
    const bounds = this.sceneManager.getModelBounds();
    if (bounds.isEmpty()) return [];

    const unit = this.physics.unitScale;
    const center = bounds.getCenter(new THREE.Vector3());
    const floor = bounds.min.y + 0.02;
    const location = (id, name, x, z, yaw = 0, pitch = -0.03) => ({
      id: `preset-${id}`,
      name,
      position: { x, y: floor, z },
      yaw,
      pitch,
      preset: true
    });

    const reception = this.findNamedObject(/penerima|reception/i);
    const leadership = this.findNamedObject(/pimpinan|leadership/i);
    const stage = this.findNamedObject(/panggung|stage/i);
    const consumption = this.findNamedObject(/konsumsi|consum/i);
    const multimedia = this.findNamedObject(/proyektor|projector/i)
      || this.findNamedObject(/layar|screen/i);
    const camera = this.findNamedObject(/kamera|camera/i);

    const presets = [
      location('entrance', 'Pintu Masuk', center.x, bounds.max.z - 0.65 * unit),
      location(
        'reception',
        'Area Penerima Tamu',
        reception ? reception.center.x : bounds.min.x + 1.4 * unit,
        reception ? reception.max.z + 0.75 * unit : bounds.max.z - 1.5 * unit
      ),
      location('guest', 'Area Tamu', center.x, center.z + 1.1 * unit),
      location(
        'leadership',
        'Area Pimpinan',
        leadership ? leadership.center.x : bounds.max.x - 1.5 * unit,
        leadership ? leadership.max.z + 0.9 * unit : bounds.min.z + 1.8 * unit
      ),
      location(
        'stage',
        'Panggung',
        stage ? stage.center.x : center.x,
        stage ? stage.max.z + 0.8 * unit : bounds.min.z + 1.4 * unit
      ),
      location(
        'consumption',
        'Area Konsumsi',
        consumption ? consumption.center.x : bounds.max.x - 1.4 * unit,
        consumption ? consumption.min.z - 0.8 * unit : bounds.max.z - 2.2 * unit,
        Math.PI
      ),
      location(
        'multimedia',
        'Area Multimedia',
        multimedia ? multimedia.center.x : center.x,
        multimedia ? multimedia.center.z - 1.2 * unit : center.z - 1.5 * unit
      ),
      location(
        'camera',
        'Area Kamera',
        camera ? camera.center.x : bounds.min.x + 1.2 * unit,
        camera ? camera.center.z + 0.8 * unit : center.z
      )
    ];

    return presets;
  }

  findNamedObject(pattern) {
    const matches = [];
    for (const root of this.sceneManager.modelRoots) {
      root.traverse((object) => {
        if (!object.name || !pattern.test(object.name)) return;
        const box = new THREE.Box3().setFromObject(object);
        if (box.isEmpty()) return;
        const size = box.getSize(new THREE.Vector3());
        matches.push({
          object,
          center: box.getCenter(new THREE.Vector3()),
          min: box.min.clone(),
          max: box.max.clone(),
          size
        });
      });
    }
    matches.sort((a, b) => a.object.name.length - b.object.name.length);
    return matches[0] || null;
  }

  getLocations() {
    return this.locations.map((location) => ({
      ...location,
      position: { ...location.position }
    }));
  }

  getLocation(id) {
    return this.locations.find((location) => location.id === id) || null;
  }

  getDefaultLocation() {
    return this.getLocation('preset-entrance') || this.locations[0] || null;
  }

  teleport(id) {
    const location = this.getLocation(id);
    if (!location) return false;

    const safePosition = this.collisionManager.findSafeSpawn(location.position, this.physics, this.physics.body);
    if (!safePosition) return false;

    this.controller.beginTeleport(
      safePosition,
      location.yaw,
      Number.isFinite(location.pitch) ? location.pitch : -0.03
    );
    this.currentLocationId = id;
    this.notifyChange();
    return true;
  }

  addLocation(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return null;

    this.counter += 1;
    const location = {
      id: `custom-${Date.now()}-${this.counter}`,
      name: trimmed.slice(0, 80),
      position: { ...this.controller.footPosition },
      yaw: this.controller.yaw,
      pitch: this.controller.pitch,
      preset: false
    };
    this.locations.push(location);
    this.currentLocationId = location.id;
    this.persist();
    this.notifyChange();
    return location;
  }

  updateLocation(id, updates) {
    const location = this.getLocation(id);
    if (!location) return false;

    const name = String(updates.name || '').trim();
    const position = updates.position;
    if (!name || !position || !['x', 'y', 'z'].every((axis) => Number.isFinite(position[axis]))) return false;

    location.name = name.slice(0, 80);
    location.position = { x: position.x, y: position.y, z: position.z };
    location.yaw = Number.isFinite(updates.yaw) ? updates.yaw : location.yaw;
    location.pitch = Number.isFinite(updates.pitch) ? updates.pitch : location.pitch;
    location.preset = false;
    this.persist();
    this.notifyChange();
    return true;
  }

  deleteLocation(id) {
    const index = this.locations.findIndex((location) => location.id === id);
    if (index === -1) return false;
    this.locations.splice(index, 1);
    if (this.currentLocationId === id) this.currentLocationId = null;
    this.persist();
    this.notifyChange();
    return true;
  }

  restorePresets() {
    this.locations = this.createPresets();
    this.currentLocationId = null;
    this.persist();
    this.notifyChange();
  }

  detectCurrentLocation() {
    if (!this.physics.body) return null;
    const foot = this.controller.footPosition;
    let nearest = null;
    let nearestDistance = Infinity;
    const threshold = 2.25 * this.physics.unitScale;

    for (const location of this.locations) {
      const distance = Math.hypot(foot.x - location.position.x, foot.z - location.position.z);
      if (distance < nearestDistance && distance <= threshold) {
        nearest = location;
        nearestDistance = distance;
      }
    }
    return nearest;
  }

  readStorage() {
    try {
      const raw = window.localStorage.getItem(`${STORAGE_PREFIX}:${this.signature}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return null;
      return parsed.filter((location) => (
        location && typeof location.id === 'string' && typeof location.name === 'string'
        && location.position && ['x', 'y', 'z'].every((axis) => Number.isFinite(location.position[axis]))
      ));
    } catch {
      return null;
    }
  }

  persist() {
    try {
      window.localStorage.setItem(`${STORAGE_PREFIX}:${this.signature}`, JSON.stringify(this.locations));
    } catch {
      this.onStorageError?.();
    }
  }

  notifyChange() {
    this.onChange?.();
  }
}
