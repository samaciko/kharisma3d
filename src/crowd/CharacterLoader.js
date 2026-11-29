import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { classifyClip } from './CharacterAnimator.js';

function createAssetId() {
  const random = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `char-asset-${random}`;
}

async function fingerprintFile(file) {
  if (globalThis.crypto?.subtle && typeof file.arrayBuffer === 'function') {
    try {
      const buffer = await file.arrayBuffer();
      const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
      const hash = [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
      return `sha256:${hash}`;
    } catch {
      return `${file.name}:${file.size}:${file.lastModified}`;
    }
  }
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export class CharacterLoader {
  constructor(assetManager) {
    this.assetManager = assetManager;
    this.assets = [];
    this.cache = new Map();
  }

  async loadFile(file, { name = '', onProgress, cacheKey: explicitKey, id = '' } = {}) {
    const cacheKey = explicitKey || await fingerprintFile(file);
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const started = performance.now();
    const result = await this.assetManager.importGLB(file, onProgress || (() => {}));
    const inspection = this.inspectCharacter(result.scene);
    if (!inspection.hasSkeleton) {
      throw new Error('GLB tidak memiliki SkinnedMesh/tulang. Gunakan karakter manusia dengan skeletal animation.');
    }

    const dimensions = result.metadata.dimensions || new THREE.Vector3(1, 1, 1);
    const asset = {
      id: id || createAssetId(),
      name: name || file.name.replace(/\.glb$/i, ''),
      fileName: file.name,
      fileSize: file.size,
      sourceKind: 'file',
      sourceUrl: '',
      sourceFile: file,
      sourceKey: cacheKey,
      status: 'ready',
      loadMs: Math.round((performance.now() - started) * 100) / 100,
      scene: result.scene,
      animations: result.animations,
      metadata: result.metadata,
      sourceHeight: Math.max(dimensions.y, 0.01),
      skinnedMeshCount: inspection.skinnedMeshCount,
      boneCount: inspection.boneCount,
      references: 0
    };
    this.cache.set(cacheKey, asset);
    this.assets.push(asset);
    return asset;
  }

  async loadUrl(url, { name = '', fileName = '', onProgress } = {}) {
    const cacheKey = `url:${url}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Aset karakter tidak dapat dimuat (HTTP ${response.status}).`);
    const blob = await response.blob();
    const urlName = fileName || decodeURIComponent(url.split('/').pop()?.split('?')[0] || '');
    const resolvedName = /\.glb$/i.test(urlName) ? urlName : 'character.glb';
    const file = new File([blob], resolvedName, { type: 'model/gltf-binary' });
    const asset = await this.loadFile(file, { name, onProgress, cacheKey });
    asset.sourceKind = 'url';
    asset.sourceUrl = url;
    return asset;
  }

  registerMissing(input = {}) {
    const id = String(input.id || '');
    if (!id) return null;
    const existing = this.get(id);
    if (existing?.status === 'ready') return existing;
    if (existing) return existing;
    const asset = {
      id,
      name: String(input.name || input.fileName || 'Aset karakter hilang').slice(0, 80),
      fileName: String(input.fileName || '').slice(0, 240),
      fileSize: Math.max(0, Number(input.fileSize) || 0),
      sourceKind: input.sourceKind === 'url' ? 'url' : 'file',
      sourceUrl: String(input.sourceUrl || ''),
      sourceFile: null,
      sourceKey: String(input.sourceKey || ''),
      status: 'missing',
      missingReason: 'File GLB tidak tersedia di sesi ini. Pilih Relink GLB untuk memulihkan.',
      loadMs: Math.max(0, Number(input.loadMs) || 0),
      scene: null,
      animations: [],
      metadata: {
        meshCount: Math.max(0, Number(input.meshCount) || 0),
        materialCount: Math.max(0, Number(input.materialCount) || 0),
        textureCount: Math.max(0, Number(input.textureCount) || 0),
        objectCount: Math.max(0, Number(input.objectCount) || 0),
        vertices: Math.max(0, Number(input.vertices) || 0),
        triangles: Math.max(0, Number(input.triangles) || 0)
      },
      sourceHeight: Math.max(0.01, Number(input.sourceHeight) || 1.75),
      skinnedMeshCount: Math.max(0, Number(input.skinnedMeshCount) || 0),
      boneCount: Math.max(0, Number(input.boneCount) || 0),
      references: 0
    };
    this.assets.push(asset);
    return asset;
  }

  serializeReferences() {
    return this.assets.map((asset) => ({
      id: asset.id,
      name: asset.name,
      fileName: asset.fileName,
      fileSize: asset.fileSize,
      sourceKind: asset.sourceKind,
      sourceUrl: asset.sourceUrl,
      sourceKey: asset.sourceKey || '',
      status: asset.status,
      loadMs: asset.loadMs || 0,
      sourceHeight: asset.sourceHeight,
      meshCount: asset.metadata?.meshCount || 0,
      materialCount: asset.metadata?.materialCount || 0,
      textureCount: asset.metadata?.textureCount || 0,
      objectCount: asset.metadata?.objectCount || 0,
      vertices: asset.metadata?.vertices || 0,
      triangles: asset.metadata?.triangles || 0,
      skinnedMeshCount: asset.skinnedMeshCount,
      boneCount: asset.boneCount
    }));
  }

  restoreReferences(items = []) {
    for (const input of Array.isArray(items) ? items : []) {
      if (!input || typeof input !== 'object') continue;
      const asset = this.get(input.id);
      if (asset?.status === 'ready') continue;
      this.registerMissing(input);
    }
  }

  async relink(id, file) {
    const missing = this.get(id);
    if (!missing || missing.status === 'ready') return missing;
    const asset = await this.loadFile(file, {
      name: missing.name,
      id: missing.id,
      cacheKey: `relink:${missing.id}`
    });
    const index = this.assets.findIndex((entry) => entry.id === missing.id);
    const loadedIndex = this.assets.indexOf(asset);
    if (index >= 0) {
      if (loadedIndex >= 0 && loadedIndex !== index) this.assets.splice(loadedIndex, 1);
      this.assets[index] = asset;
    }
    for (const [key, value] of this.cache) {
      if (value === missing) this.cache.set(key, asset);
    }
    return asset;
  }

  getDiagnostics(asset) {
    if (!asset) return null;
    const clips = (asset.animations || []).map((clip) => ({
      name: clip.name,
      kind: classifyClip(clip.name),
      duration: Number(clip.duration) || 0
    }));
    const kinds = new Set(clips.map((clip) => clip.kind));
    return {
      id: asset.id,
      name: asset.name,
      format: 'GLB',
      status: asset.status,
      fileName: asset.fileName,
      meshCount: asset.metadata?.meshCount || 0,
      skinnedMeshCount: asset.skinnedMeshCount || 0,
      boneCount: asset.boneCount || 0,
      clips,
      idle: kinds.has('idle') || kinds.has('standing'),
      walking: kinds.has('walking'),
      running: kinds.has('running'),
      sitting: kinds.has('sitting'),
      loadMs: asset.loadMs || 0
    };
  }

  instantiate(asset) {
    if (!asset || !asset.scene || asset.status !== 'ready') {
      throw new Error('Aset karakter belum tersedia atau perlu relink GLB.');
    }
    const model = cloneSkeleton(asset.scene);
    model.name = asset.name;
    model.layers.set(0);
    model.traverse((object) => {
      object.layers.set(0);
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
    });
    asset.references += 1;
    return { model, animations: asset.animations };
  }

  release(asset) {
    if (!asset) return;
    asset.references = Math.max(0, asset.references - 1);
  }

  get(id) {
    return this.assets.find((asset) => asset.id === id) || null;
  }

  inspectCharacter(model) {
    let skinnedMeshCount = 0;
    let boneCount = 0;
    model.traverse((object) => {
      if (object.isSkinnedMesh) skinnedMeshCount += 1;
      if (object.isBone) boneCount += 1;
    });
    return { skinnedMeshCount, boneCount, hasSkeleton: skinnedMeshCount > 0 && boneCount > 0 };
  }

  dispose() {
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    const skeletons = new Set();
    for (const asset of this.assets) {
      asset.scene?.traverse((object) => {
        if (object.geometry) geometries.add(object.geometry);
        if (object.skeleton) skeletons.add(object.skeleton);
        const values = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of values) {
          if (!material) continue;
          materials.add(material);
          for (const value of Object.values(material)) {
            if (value?.isTexture) textures.add(value);
          }
        }
      });
    }
    for (const skeleton of skeletons) skeleton.dispose();
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    for (const texture of textures) texture.dispose();
    this.assets = [];
    this.cache.clear();
  }
}
