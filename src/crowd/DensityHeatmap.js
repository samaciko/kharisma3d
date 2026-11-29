import * as THREE from 'three';

const MAX_CELLS = 4096;
const COLD = new THREE.Color(0x2456d8);
const MILD = new THREE.Color(0x2dd4bf);
const WARM = new THREE.Color(0xf5c451);
const HOT = new THREE.Color(0xf05a47);

function finite(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

export class DensityHeatmap {
  constructor(sceneManager) {
    this.sceneManager = sceneManager;
    this.enabled = false;
    this.opacity = 0.42;
    this.gridSize = 1;
    this.active = false;
    this.suspended = false;
    this.group = new THREE.Group();
    this.group.name = 'CROWD_DENSITY_HEATMAP';
    this.group.visible = false;
    this.sceneManager.scene.add(this.group);
    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.geometry.rotateX(-Math.PI / 2);
    this.material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: this.opacity,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, MAX_CELLS);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.raycast = () => {};
    this.group.add(this.mesh);
    this.dummy = new THREE.Object3D();
    this.color = new THREE.Color();
    this.cells = [];
  }

  get visible() {
    return this.group.visible;
  }

  setActive(active) {
    this.active = Boolean(active);
    this.syncVisibility();
  }

  setSuspended(suspended) {
    this.suspended = Boolean(suspended);
    this.syncVisibility();
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.syncVisibility();
    return this.enabled;
  }

  setOpacity(value) {
    this.opacity = finite(value, this.opacity, 0.05, 0.9);
    this.material.opacity = this.opacity;
    return this.opacity;
  }

  setGridSize(value) {
    this.gridSize = finite(value, this.gridSize, 0.25, 4);
    return this.gridSize;
  }

  syncVisibility() {
    this.group.visible = this.enabled && this.active && !this.suspended;
  }

  update(analysis) {
    const samples = analysis?.heatmap;
    if (!samples || !samples.bounds || !samples.counts?.length) {
      this.mesh.count = 0;
      this.cells = [];
      return;
    }
    const { bounds, counts, cols, rows, cellSize } = samples;
    const total = Math.min(MAX_CELLS, counts.length);
    this.mesh.count = total;
    this.cells = [];
    for (let index = 0; index < total; index += 1) {
      const count = counts[index];
      const col = index % cols;
      const row = Math.floor(index / cols);
      const x = bounds.min.x + (col + 0.5) * cellSize;
      const z = bounds.min.z + (row + 0.5) * cellSize;
      const density = count / Math.max(0.01, cellSize * cellSize);
      const ratio = THREE.MathUtils.clamp(density / 2.5, 0, 1);
      if (ratio < 0.5) this.color.copy(COLD).lerp(MILD, ratio * 2);
      else if (ratio < 0.78) this.color.copy(MILD).lerp(WARM, (ratio - 0.5) / 0.28);
      else this.color.copy(WARM).lerp(HOT, (ratio - 0.78) / 0.22);
      this.dummy.position.set(x, bounds.min.y + 0.035, z);
      this.dummy.scale.set(count > 0 ? cellSize * 0.96 : 0, 1, count > 0 ? cellSize * 0.96 : 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(index, this.dummy.matrix);
      this.mesh.setColorAt(index, this.color);
      if (count > 0) this.cells.push({ x, z, count, density });
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  serialize() {
    return { enabled: this.enabled, opacity: this.opacity, gridSize: this.gridSize };
  }

  load(data = {}) {
    this.enabled = data.enabled === true;
    this.opacity = finite(data.opacity, this.opacity, 0.05, 0.9);
    this.gridSize = finite(data.gridSize, this.gridSize, 0.25, 4);
    this.material.opacity = this.opacity;
    this.syncVisibility();
  }

  dispose() {
    this.group.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
