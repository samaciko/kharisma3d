import * as THREE from 'three';

class MinHeap {
  constructor() {
    this.items = [];
  }

  push(index, score) {
    const item = { index, score };
    this.items.push(item);
    let current = this.items.length - 1;
    while (current > 0) {
      const parent = Math.floor((current - 1) / 2);
      if (this.items[parent].score <= score) break;
      this.items[current] = this.items[parent];
      current = parent;
    }
    this.items[current] = item;
  }

  pop() {
    if (!this.items.length) return null;
    const root = this.items[0];
    const last = this.items.pop();
    if (this.items.length) {
      let current = 0;
      while (true) {
        const left = current * 2 + 1;
        const right = left + 1;
        if (left >= this.items.length) break;
        let smallest = left;
        if (right < this.items.length && this.items[right].score < this.items[left].score) smallest = right;
        if (this.items[smallest].score >= last.score) break;
        this.items[current] = this.items[smallest];
        current = smallest;
      }
      this.items[current] = last;
    }
    return root;
  }

  get size() {
    return this.items.length;
  }
}

const NEIGHBORS = [
  [-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1],
  [-1, -1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [1, 1, Math.SQRT2]
];

const GROUND_NAME = /(lantai|floor|ground|carpet|karpet|platform)/i;

export class CrowdPathfinding {
  constructor(sceneManager, { cellSize = 0.45, radius = 0.3, height = 1.75, maxCells = 4096 } = {}) {
    this.sceneManager = sceneManager;
    this.cellSize = cellSize;
    this.radius = radius;
    this.height = height;
    this.maxCells = maxCells;
    this.version = 0;
    this.cols = 0;
    this.rows = 0;
    this.minX = 0;
    this.minZ = 0;
    this.baseY = 0;
    this.blocked = new Uint8Array();
    this.obstacles = [];
  }

  rebuild({ cellSize, radius, height } = {}) {
    if (Number.isFinite(cellSize)) this.cellSize = Math.min(1.2, Math.max(0.25, cellSize));
    if (Number.isFinite(radius)) this.radius = Math.min(0.65, Math.max(0.15, radius));
    if (Number.isFinite(height)) this.height = Math.min(3, Math.max(0.5, height));
    this.sceneManager.scene.updateMatrixWorld(true);
    const bounds = this.sceneManager.getModelBounds();
    const empty = bounds.isEmpty();
    const min = empty ? new THREE.Vector3(-10, 0, -10) : bounds.min;
    const max = empty ? new THREE.Vector3(10, 1, 10) : bounds.max;
    const margin = 2;
    this.minX = min.x - margin;
    this.minZ = min.z - margin;
    this.baseY = empty ? 0 : Math.max(0, min.y + 0.02);
    const width = max.x - min.x + margin * 2;
    const depth = max.z - min.z + margin * 2;
    const adjustedCell = Math.max(this.cellSize, Math.sqrt((width * depth) / this.maxCells));
    this.cellSize = adjustedCell;
    this.cols = Math.max(1, Math.ceil(width / adjustedCell));
    this.rows = Math.max(1, Math.ceil(depth / adjustedCell));
    this.blocked = new Uint8Array(this.cols * this.rows);
    this.collectObstacles();
    for (let row = 0; row < this.rows; row += 1) {
      for (let col = 0; col < this.cols; col += 1) {
        const x = this.minX + (col + 0.5) * this.cellSize;
        const z = this.minZ + (row + 0.5) * this.cellSize;
        this.blocked[row * this.cols + col] = this.isBlockedPoint(x, z) ? 1 : 0;
      }
    }
    this.version += 1;
    return this.stats;
  }

  collectObstacles() {
    this.obstacles = [];
    for (const root of this.sceneManager.modelRoots) {
      root.traverse((object) => {
        if (!object.isMesh || !object.geometry) return;
        let current = object;
        let visible = true;
        let collisionEnabled = true;
        while (current) {
          if (current.visible === false) visible = false;
          if (current.userData?.walkthroughCollision === false) collisionEnabled = false;
          current = current.parent;
        }
        if (!visible || !collisionEnabled) return;
        if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
        if (!object.geometry.boundingBox) return;
        const box = object.geometry.boundingBox.clone().applyMatrix4(object.matrixWorld);
        if (GROUND_NAME.test(object.name || '') && box.max.y <= this.baseY + 0.18) return;
        if (box.max.y <= this.baseY + 0.1 || box.min.y >= this.baseY + this.height) return;
        this.obstacles.push(box);
      });
    }
  }

  isBlockedPoint(x, z) {
    const radius = this.radius;
    for (const box of this.obstacles) {
      if (x + radius < box.min.x || x - radius > box.max.x) continue;
      if (z + radius < box.min.z || z - radius > box.max.z) continue;
      return true;
    }
    return false;
  }

  worldToCell(point) {
    const col = Math.floor((point.x - this.minX) / this.cellSize);
    const row = Math.floor((point.z - this.minZ) / this.cellSize);
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return -1;
    return row * this.cols + col;
  }

  cellToWorld(index) {
    const col = index % this.cols;
    const row = Math.floor(index / this.cols);
    return new THREE.Vector3(
      this.minX + (col + 0.5) * this.cellSize,
      this.baseY,
      this.minZ + (row + 0.5) * this.cellSize
    );
  }

  isWalkableIndex(index) {
    return index >= 0 && index < this.blocked.length && this.blocked[index] === 0;
  }

  nearestWalkable(position) {
    if (!this.blocked.length) return null;
    const col = THREE.MathUtils.clamp(Math.floor((position.x - this.minX) / this.cellSize), 0, this.cols - 1);
    const row = THREE.MathUtils.clamp(Math.floor((position.z - this.minZ) / this.cellSize), 0, this.rows - 1);
    for (let radius = 0; radius <= Math.max(this.cols, this.rows); radius += 1) {
      for (let offsetZ = -radius; offsetZ <= radius; offsetZ += 1) {
        for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
          if (radius > 0 && Math.abs(offsetX) !== radius && Math.abs(offsetZ) !== radius) continue;
          const nextCol = col + offsetX;
          const nextRow = row + offsetZ;
          if (nextCol < 0 || nextRow < 0 || nextCol >= this.cols || nextRow >= this.rows) continue;
          const index = nextRow * this.cols + nextCol;
          if (this.isWalkableIndex(index)) return this.cellToWorld(index);
        }
      }
    }
    return null;
  }

  hasLineOfSight(from, to) {
    const distance = Math.hypot(to.x - from.x, to.z - from.z);
    const samples = Math.max(1, Math.ceil(distance / (this.cellSize * 0.4)));
    for (let step = 1; step <= samples; step += 1) {
      const t = step / samples;
      const x = THREE.MathUtils.lerp(from.x, to.x, t);
      const z = THREE.MathUtils.lerp(from.z, to.z, t);
      const index = this.worldToCell({ x, z });
      if (!this.isWalkableIndex(index)) return false;
    }
    return true;
  }

  findPath(start, goal, { speed = 1.35 } = {}) {
    if (!this.blocked.length) this.rebuild();
    const startIndex = this.worldToCell(start);
    const goalIndex = this.worldToCell(goal);
    if (!this.isWalkableIndex(startIndex)) return { ok: false, reason: 'Posisi awal berada di area terhalang.', points: [] };
    if (!this.isWalkableIndex(goalIndex)) return { ok: false, reason: 'Tujuan berada di area terhalang.', points: [] };
    if (startIndex === goalIndex) {
      const point = goal.clone();
      point.y = this.baseY;
      return { ok: true, points: [point], expanded: 0, version: this.version };
    }

    const total = this.blocked.length;
    const costs = new Float64Array(total);
    costs.fill(Infinity);
    const parents = new Int32Array(total);
    parents.fill(-1);
    const closed = new Uint8Array(total);
    const open = new MinHeap();
    const goalCol = goalIndex % this.cols;
    const goalRow = Math.floor(goalIndex / this.cols);
    const safeSpeed = Math.max(0.1, Number(speed) || 1.35);
    const heuristic = (index) => {
      const col = index % this.cols;
      const row = Math.floor(index / this.cols);
      const dx = Math.abs(col - goalCol);
      const dz = Math.abs(row - goalRow);
      return (Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz)) * this.cellSize / safeSpeed;
    };

    costs[startIndex] = 0;
    open.push(startIndex, heuristic(startIndex));
    let expanded = 0;
    let found = false;
    while (open.size && expanded < total * 3) {
      const current = open.pop().index;
      if (closed[current]) continue;
      closed[current] = 1;
      expanded += 1;
      if (current === goalIndex) {
        found = true;
        break;
      }
      const col = current % this.cols;
      const row = Math.floor(current / this.cols);
      for (const [offsetX, offsetZ, distance] of NEIGHBORS) {
        const nextCol = col + offsetX;
        const nextRow = row + offsetZ;
        if (nextCol < 0 || nextRow < 0 || nextCol >= this.cols || nextRow >= this.rows) continue;
        const next = nextRow * this.cols + nextCol;
        if (closed[next] || !this.isWalkableIndex(next)) continue;
        if (offsetX !== 0 && offsetZ !== 0) {
          if (!this.isWalkableIndex(row * this.cols + nextCol) || !this.isWalkableIndex(nextRow * this.cols + col)) continue;
        }
        const nextCost = costs[current] + distance * this.cellSize / safeSpeed;
        if (nextCost >= costs[next]) continue;
        costs[next] = nextCost;
        parents[next] = current;
        open.push(next, nextCost + heuristic(next));
      }
    }
    if (!found) return { ok: false, reason: 'Tidak ada jalur navigasi yang dapat dilalui.', points: [], expanded, version: this.version };

    const indices = [];
    let current = goalIndex;
    while (current !== -1) {
      indices.push(current);
      current = parents[current];
    }
    indices.reverse();
    const raw = indices.map((index) => this.cellToWorld(index));
    const points = this.smoothPath(start, goal, raw);
    return { ok: true, points, expanded, version: this.version };
  }

  smoothPath(start, goal, raw) {
    if (raw.length <= 2) {
      const first = start.clone();
      first.y = this.baseY;
      const last = goal.clone();
      last.y = this.baseY;
      return [first, last];
    }
    const result = [];
    let anchor = 0;
    result.push(raw[0]);
    while (anchor < raw.length - 1) {
      let furthest = anchor + 1;
      for (let candidate = raw.length - 1; candidate > anchor + 1; candidate -= 1) {
        if (this.hasLineOfSight(raw[anchor], raw[candidate])) {
          furthest = candidate;
          break;
        }
      }
      result.push(raw[furthest]);
      anchor = furthest;
    }
    const first = start.clone();
    first.y = this.baseY;
    const last = goal.clone();
    last.y = this.baseY;
    if (result.length === 1 || !this.hasLineOfSight(first, result[1] || result[0])) result.unshift(first);
    else result[0] = first;
    if (!this.hasLineOfSight(result[result.length - 1], last)) result.push(last);
    else result[result.length - 1] = last;
    return result;
  }

  createGridVisual() {
    const positions = new Float32Array(this.blocked.length * 3);
    const colors = new Float32Array(this.blocked.length * 3);
    const low = new THREE.Color(0x45d6b0);
    const high = new THREE.Color(0xff6b6b);
    for (let index = 0; index < this.blocked.length; index += 1) {
      const point = this.cellToWorld(index);
      positions[index * 3] = point.x;
      positions[index * 3 + 1] = point.y + 0.025;
      positions[index * 3 + 2] = point.z;
      const color = this.blocked[index] ? high : low;
      colors[index * 3] = color.r;
      colors[index * 3 + 1] = color.g;
      colors[index * 3 + 2] = color.b;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = new THREE.PointsMaterial({ size: 0.055, vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false });
    const points = new THREE.Points(geometry, material);
    points.name = 'CROWD_NAVIGATION_GRID';
    return points;
  }

  get stats() {
    let blockedCount = 0;
    for (const value of this.blocked) blockedCount += value;
    return {
      cols: this.cols,
      rows: this.rows,
      cells: this.blocked.length,
      blocked: blockedCount,
      walkable: this.blocked.length - blockedCount,
      cellSize: this.cellSize,
      version: this.version
    };
  }
}
