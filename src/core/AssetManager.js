import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MAX_FILE_SIZE = 300 * 1024 * 1024;

export class AssetManager {
  constructor() {
    this.loader = new GLTFLoader();
  }

  async importGLB(file, onProgress = () => {}) {
    if (!(file instanceof File)) {
      throw new Error('Pilih file GLB yang valid.');
    }

    if (!file.name.toLowerCase().endsWith('.glb')) {
      throw new Error('Tahap ini menerima file berformat .glb.');
    }

    if (file.size > MAX_FILE_SIZE) {
      throw new Error('Ukuran GLB melebihi batas 300 MB.');
    }

    const magic = new TextDecoder().decode(new Uint8Array(await file.slice(0, 4).arrayBuffer()));
    if (magic !== 'glTF') {
      throw new Error('File bukan GLB yang valid. Ekspor ulang dari SketchUp sebagai GLB.');
    }

    const objectUrl = URL.createObjectURL(file);

    try {
      const gltf = await this.loader.loadAsync(objectUrl, (event) => {
        if (event.total > 0) {
          onProgress(Math.min(event.loaded / event.total, 1));
        }
      });

      gltf.scene.updateMatrixWorld(true);
      return {
        scene: gltf.scene,
        animations: gltf.animations || [],
        metadata: this.inspectModel(gltf.scene, file)
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Model GLB gagal dimuat: ${detail}`);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  inspectModel(model, file) {
    const meshes = [];
    const materials = new Set();
    const textures = new Set();
    let vertices = 0;
    let triangles = 0;
    let objects = 0;

    model.traverse((object) => {
      objects += 1;
      if (!object.isMesh) return;

      meshes.push(object);
      const geometry = object.geometry;
      if (geometry?.attributes?.position) {
        vertices += geometry.attributes.position.count;
      }
      if (geometry?.index) {
        triangles += geometry.index.count / 3;
      } else if (geometry?.attributes?.position) {
        triangles += geometry.attributes.position.count / 3;
      }

      const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of objectMaterials) {
        if (!material) continue;
        materials.add(material);
        for (const value of Object.values(material)) {
          if (value?.isTexture) textures.add(value);
        }
      }
    });

    const bounds = new THREE.Box3().setFromObject(model);
    const dimensions = bounds.isEmpty()
      ? new THREE.Vector3()
      : bounds.getSize(new THREE.Vector3());

    return {
      fileName: file.name,
      fileSize: file.size,
      objectCount: objects,
      meshCount: meshes.length,
      materialCount: materials.size,
      textureCount: textures.size,
      vertices,
      triangles: Math.round(triangles),
      dimensions
    };
  }
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value.toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}
