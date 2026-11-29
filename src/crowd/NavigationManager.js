import * as THREE from 'three';
import { CrowdPathfinding } from './CrowdPathfinding.js';
import { WaypointManager } from './WaypointManager.js';

export class NavigationManager {
  constructor(sceneManager, { onChange } = {}) {
    this.sceneManager = sceneManager;
    this.onChange = onChange;
    this.pathfinder = new CrowdPathfinding(sceneManager);
    this.rebuilding = false;
    this.waypoints = new WaypointManager(sceneManager, { onChange: () => this.onChange?.('waypoint') });
    this.gridVisual = null;
    this.pathGroup = new THREE.Group();
    this.pathGroup.name = 'CROWD_PATHS';
    this.sceneManager.scene.add(this.pathGroup);
    this.pathVisuals = new Map();
    this.raycaster = new THREE.Raycaster();
    this.placementMode = null;
    this.defaultMode = 'astar';
    this.showGrid = false;
    this.showPaths = false;
    this.version = 0;
    this.lastBuildMs = 0;
  }

  initialize() {
    const stats = this.rebuild();
    return stats;
  }

  rebuild() {
    if (this.rebuilding) return this.pathfinder.stats;
    this.rebuilding = true;
    try {
      const started = performance.now();
      const stats = this.pathfinder.rebuild({ radius: 0.3, height: 1.75 });
      this.lastBuildMs = Math.round((performance.now() - started) * 100) / 100;
      this.refreshGrid();
      this.invalidatePaths();
      return stats;
    } finally {
      this.rebuilding = false;
      this.onChange?.('rebuild');
    }
  }

  setPlacementMode(mode) {
    this.placementMode = ['waypoint', 'connect', 'destination'].includes(mode) ? mode : null;
    this.onChange?.('placement');
    return this.placementMode;
  }

  placeWaypoint(position) {
    const record = this.waypoints.add(position);
    this.version += 1;
    this.onChange?.('add');
    return record;
  }

  removeWaypoint(id) {
    const existing = this.waypoints.records.get(id);
    const removedPosition = existing?.position.clone() || null;
    const removedName = existing?.name || id;
    const result = this.waypoints.remove(id);
    if (!result) return false;

    this.sceneManager.crowdSimulation?.eventFlow?.handleWaypointRemoved(id);
    this.sceneManager.crowdSimulation?.schedule?.handleWaypointRemoved?.(id);
    this.version += 1;

    const records = this.sceneManager.crowdSimulation?.characters?.list || [];
    for (const record of records) {
      const isDirectTarget = record.targetWaypointId === id
        || (removedPosition && record.behavior !== 'idle' && record.destination.distanceToSquared(removedPosition) <= 0.04);
      const usesIntermediate = Array.isArray(record.routeWaypointIds) && record.routeWaypointIds.includes(id);

      if (isDirectTarget) {
        record.agent.invalidateRoute(`Waypoint tujuan "${removedName}" telah dihapus.`);
      } else if (usesIntermediate) {
        record.routeWaypointIds = record.routeWaypointIds.filter((entry) => entry !== id);
        if (record.behavior !== 'idle') {
          record.agent.clearPath('replanning');
          const routed = this.planForRecord(record);
          if (!routed) {
            record.agent.invalidateRoute(`Waypoint penghubung "${removedName}" dihapus dan jalur alternatif tidak tersedia.`);
          }
        } else {
          record.navigation = {
            status: 'route_invalid',
            reason: `Waypoint "${removedName}" pada rute telah dihapus.`,
            version: this.pathfinder.version,
            points: 0
          };
          record.agent.setState('route_invalid');
        }
      } else if (record.behavior !== 'idle') {
        const routed = this.planForRecord(record);
        if (!routed && record.navigationMode === 'manual') {
          record.agent.invalidateRoute(`Waypoint "${removedName}" dihapus dan rute tidak terhubung.`);
        }
      }
    }
    this.notifyChange();
    return true;
  }

  updateWaypoint(id, updates = {}) {
    const result = this.waypoints.update(id, updates);
    if (result) {
      this.sceneManager.crowdSimulation?.eventFlow?.handleWaypointUpdated(id);
      this.version += 1;
      this.invalidatePaths();
    }
    return result;
  }

  connectWaypoints(fromId, toId, options) {
    const result = this.waypoints.connect(fromId, toId, options);
    if (result) {
      this.version += 1;
      this.invalidatePaths();
    }
    return result;
  }

  plan(start, goal, { mode = this.defaultMode, speed = 1.35 } = {}) {
    if (mode === 'manual' || mode === 'waypoint') {
      return this.waypoints.findPath(start, goal, speed, this.pathfinder);
    }
    return this.pathfinder.findPath(start, goal, { speed });
  }

  applyPath(record, result) {
    if (!record?.agent) return false;
    const nextVersion = this.pathfinder.version || this.version;
    const ok = Boolean(result?.ok && result.points?.length);
    const previousStatus = record.navigation?.status;
    if (ok && Array.isArray(result.waypointIds)) {
      record.routeWaypointIds = [...result.waypointIds];
    } else if (!ok) {
      record.routeWaypointIds = [];
    }
    record.agent.setPath(ok ? result.points : [], ok ? nextVersion : this.pathfinder.version);
    record.navigation = ok ? { status: 'routed', reason: '', version: nextVersion, points: result.points.length } : {
      status: 'failed',
      reason: result?.reason || 'Jalur navigasi tidak tersedia.',
      version: nextVersion,
      points: 0
    };
    this.updatePathVisual(record.id, ok ? result.points : []);
    if (!ok) this.recordFailure(record, result?.reason || 'Jalur navigasi tidak tersedia.', previousStatus);
    return ok;
  }

  planForRecord(record) {
    if (!record) return false;
    if (![record.root.position.x, record.root.position.y, record.root.position.z, record.destination.x, record.destination.y, record.destination.z].every(Number.isFinite)) {
      record.agent.invalidateRoute('Koordinat asal atau tujuan tidak valid.');
      this.notifyChange();
      return false;
    }
    const mode = record.navigationMode || this.defaultMode;
    if (mode === 'direct') {
      record.agent.clearPath('direct');
      record.agent.pathVersion = this.pathfinder.version;
      record.navigation = { status: 'direct', reason: '', version: this.pathfinder.version, points: 0 };
      this.updatePathVisual(record.id, []);
      return true;
    }
    if (!this.pathfinder.blocked.length) this.initialize();
    const result = this.plan(record.root.position, record.destination, { mode, speed: record.walkingSpeed });
    const routed = this.applyPath(record, result);
    this.notifyChange();
    return routed;
  }

  planAll(mode) {
    const selectedMode = mode || this.defaultMode;
    const results = { ok: 0, failed: 0 };
    for (const record of this.sceneManager.crowdSimulation?.characters?.list || []) {
      record.navigationMode = selectedMode;
      if (this.planForRecord(record)) results.ok += 1;
      else results.failed += 1;
    }
    this.onChange?.('paths');
    return results;
  }

  recordFailure(record, reason, previousStatus = record.navigation?.status) {
    if (previousStatus !== 'failed') {
      this.sceneManager.crowdSimulation?.onNotice?.(
        'Rute karakter gagal',
        `${record.name}: ${reason}`,
        'warning'
      );
    }
    record.agent.fail(reason);
  }

  notifyChange() {
    this.onChange?.('paths');
  }

  invalidatePaths() {
    const records = this.sceneManager.crowdSimulation?.characters?.list || [];
    const activeIds = new Set(records.map((record) => record.id));
    for (const record of records) {
      if (record.behavior !== 'idle') this.planForRecord(record);
      else {
        record.navigation = { status: 'idle', reason: '', version: this.pathfinder.version, points: 0 };
        this.updatePathVisual(record.id, []);
      }
    }
    for (const id of this.pathVisuals.keys()) {
      if (!activeIds.has(id)) this.updatePathVisual(id, []);
    }
  }

  updatePathVisual(id, points) {
    const old = this.pathVisuals.get(id);
    if (old) {
      old.geometry.dispose();
      old.material.dispose();
      old.removeFromParent();
      this.pathVisuals.delete(id);
    }
    if (!this.showPaths || !points?.length) return;
    const elevated = points.map((point) => new THREE.Vector3(point.x, point.y + 0.07, point.z));
    const geometry = new THREE.BufferGeometry().setFromPoints(elevated);
    const material = new THREE.LineDashedMaterial({
      color: 0x45d6b0,
      dashSize: 0.16,
      gapSize: 0.11,
      transparent: true,
      opacity: 0.85,
      depthTest: false
    });
    const line = new THREE.Line(geometry, material);
    line.computeLineDistances();
    line.renderOrder = 20;
    line.layers.set(0);
    line.visible = this.sceneManager.crowdSimulation?.active !== false;
    this.pathGroup.add(line);
    this.pathVisuals.set(id, line);
  }

  refreshGrid() {
    if (this.gridVisual) {
      this.gridVisual.geometry.dispose();
      this.gridVisual.material.dispose();
      this.gridVisual.removeFromParent();
      this.gridVisual = null;
    }
    if (this.showGrid) {
      this.gridVisual = this.pathfinder.createGridVisual();
      this.gridVisual.layers.set(0);
      this.gridVisual.visible = this.sceneManager.crowdSimulation?.active !== false;
      this.sceneManager.scene.add(this.gridVisual);
    }
  }

  setGridVisible(visible) {
    this.showGrid = Boolean(visible);
    this.refreshGrid();
    if (this.gridVisual) this.gridVisual.visible = this.sceneManager.crowdSimulation?.active !== false;
    this.onChange?.('grid');
  }

  setPathsVisible(visible) {
    this.showPaths = Boolean(visible);
    for (const [id, line] of this.pathVisuals) {
      line.removeFromParent();
      line.geometry.dispose();
      line.material.dispose();
      this.pathVisuals.delete(id);
    }
    this.pathGroup.visible = this.showPaths;
    if (this.showPaths) {
      for (const record of this.sceneManager.crowdSimulation?.characters?.list || []) {
        this.updatePathVisual(record.id, record.agent.path || []);
      }
    }
    this.onChange?.('paths');
  }

  setWaypointsVisible(visible) {
    this.waypoints.group.visible = Boolean(visible) && this.sceneManager.crowdSimulation?.active !== false;
    this.onChange?.('waypoints');
  }

  getSelection(clientX, clientY) {
    const rect = this.sceneManager.renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(pointer, this.sceneManager.camera);
    if (this.waypoints.group.visible) {
      const nodes = this.raycaster.intersectObjects(this.waypoints.nodeMeshes, false);
      if (nodes[0]?.object.userData.waypointId) {
        return { type: 'waypoint', id: nodes[0].object.userData.waypointId, object: nodes[0].object };
      }
    }
    const hits = this.raycaster.intersectObjects(this.sceneManager.modelRoots, true);
    if (hits[0]) return { type: 'surface', point: hits[0].point.clone(), object: hits[0].object };
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.pathfinder.baseY);
    const point = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(floorPlane, point)
      ? { type: 'floor', point }
      : null;
  }

  dispose() {
    for (const line of this.pathVisuals.values()) {
      line.geometry.dispose();
      line.material.dispose();
      line.removeFromParent();
    }
    this.pathVisuals.clear();
    this.gridVisual?.geometry.dispose();
    this.gridVisual?.material.dispose();
    this.gridVisual?.removeFromParent();
    this.pathGroup.removeFromParent();
    this.waypoints.dispose();
  }
}
