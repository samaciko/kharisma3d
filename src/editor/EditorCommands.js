import * as THREE from 'three';

export function isEffectivelyLocked(object) {
  let current = object;
  while (current) {
    if (current.userData.locked) return true;
    current = current.parent;
  }
  return false;
}

export function getTopLevelObjects(objects) {
  return objects.filter((object) => !objects.some((candidate) => (
    candidate !== object && isDescendant(candidate, object)
  )));
}

function isDescendant(parent, object) {
  let current = object;
  while (current) {
    if (current === parent) return true;
    current = current.parent;
  }
  return false;
}

export class EditorCommands {
  constructor(sceneManager, selectionManager, historyManager, callbacks = {}) {
    this.sceneManager = sceneManager;
    this.selectionManager = selectionManager;
    this.historyManager = historyManager;
    this.callbacks = callbacks;
  }

  duplicate(objects = this.selectionManager.selectedObjects) {
    const cameraRecords = this.getCameraRecords(objects);
    if (cameraRecords.length === objects.length && cameraRecords.length) {
      let count = 0;
      for (const record of cameraRecords) {
        if (this.sceneManager.cameraStudio.cameraManager.duplicate(record.id)) count += 1;
      }
      return count;
    }
    const candidates = getTopLevelObjects(objects)
      .filter((object) => !isEffectivelyLocked(object));
    if (!candidates.length) {
      this.notify('Tidak dapat menduplikasi', 'Pilih setidaknya satu objek yang tidak dikunci.', 'warning');
      return 0;
    }

    const skipped = objects.filter((object) => isEffectivelyLocked(object)).length;
    const clones = [];

    this.historyManager.execute('Duplikat objek', () => {
      for (const object of candidates) {
        const parent = object.parent;
        if (!parent) continue;

        const clone = object.clone(true);
        clone.name = this.getUniqueName(object, parent);
        clone.userData.locked = false;
        clone.userData.isDuplicated = true;
        clone.position.add(new THREE.Vector3(1, 0, 1));
        parent.add(clone);

        const rootIndex = this.sceneManager.modelRoots.indexOf(object);
        if (rootIndex !== -1) {
          clone.userData.isImportedRoot = true;
          this.sceneManager.modelRoots.splice(rootIndex + 1, 0, clone);
        }

        clones.push(clone);
      }

      this.sceneManager.scene.updateMatrixWorld(true);
      this.selectionManager.selectObjects(clones);
    });

    this.notify(
      'Objek diduplikasi',
      `${clones.length} objek dibuat. Material dan tekstur digunakan bersama dengan aset asli.${skipped ? ` ${skipped} objek terkunci dilewati.` : ''}`,
      'success',
      3500
    );
    return clones.length;
  }

  remove(objects = this.selectionManager.selectedObjects) {
    const cameraRecords = this.getCameraRecords(objects);
    if (cameraRecords.length === objects.length && cameraRecords.length) {
      let count = 0;
      for (const record of cameraRecords) {
        if (this.sceneManager.cameraStudio.cameraManager.remove(record.id)) count += 1;
      }
      return count;
    }
    const candidates = getTopLevelObjects(objects)
      .filter((object) => !isEffectivelyLocked(object));
    if (!candidates.length) {
      this.notify('Tidak dapat menghapus', 'Pilih setidaknya satu objek yang tidak dikunci.', 'warning');
      return 0;
    }

    const skipped = objects.filter((object) => isEffectivelyLocked(object)).length;

    this.historyManager.execute('Hapus objek', () => {
      for (const object of candidates) {
        object.removeFromParent();
        const rootIndex = this.sceneManager.modelRoots.indexOf(object);
        if (rootIndex !== -1) this.sceneManager.modelRoots.splice(rootIndex, 1);
      }
      this.selectionManager.clear();
      this.sceneManager.scene.updateMatrixWorld(true);
    });

    this.notify(
      'Objek dihapus',
      `${candidates.length} objek dihapus. Gunakan Undo untuk mengembalikannya.${skipped ? ` ${skipped} objek terkunci dilewati.` : ''}`,
      'success',
      3500
    );
    return candidates.length;
  }

  toggleVisibility(objects = this.selectionManager.selectedObjects) {
    const cameraRecords = this.getCameraRecords(objects);
    if (cameraRecords.length === objects.length && cameraRecords.length) {
      const visible = !cameraRecords.every((record) => record.config.visible);
      for (const record of cameraRecords) {
        this.sceneManager.cameraStudio.cameraManager.updateConfig(record.id, { visible });
      }
      return true;
    }
    const candidates = getTopLevelObjects(objects);
    if (!candidates.length) return false;

    const visible = !candidates.every((object) => object.visible);
    this.historyManager.execute(visible ? 'Tampilkan objek' : 'Sembunyikan objek', () => {
      for (const object of candidates) object.visible = visible;
    });
    return true;
  }

  toggleLock(objects = this.selectionManager.selectedObjects) {
    const cameraRecords = this.getCameraRecords(objects);
    if (cameraRecords.length === objects.length && cameraRecords.length) {
      const locked = !cameraRecords.every((record) => record.config.locked);
      for (const record of cameraRecords) {
        this.sceneManager.cameraStudio.cameraManager.updateConfig(record.id, { locked });
      }
      return true;
    }
    const candidates = getTopLevelObjects(objects);
    if (!candidates.length) return false;

    const blocked = candidates.find((object) => {
      let current = object.parent;
      while (current) {
        if (current.userData.locked) return true;
        current = current.parent;
      }
      return false;
    });

    if (blocked) {
      this.notify('Grup induk terkunci', `Buka kunci induk dari ${blocked.name || blocked.type} terlebih dahulu.`, 'warning');
      return false;
    }

    const lock = !candidates.every((object) => Boolean(object.userData.locked));
    this.historyManager.execute(lock ? 'Kunci objek' : 'Buka kunci objek', () => {
      for (const object of candidates) object.userData.locked = lock;
    });
    return true;
  }

  applyTransform(object, property, axis, value) {
    if (!object || isEffectivelyLocked(object) || !Number.isFinite(value)) return false;
    const cameraRecord = this.sceneManager.cameraStudio?.cameraManager.getRecord(object);
    if (cameraRecord) {
      if (property === 'scale') return false;
      if (property === 'rotation') {
        const euler = new THREE.Euler().setFromQuaternion(object.quaternion, 'XYZ');
        euler[axis] = THREE.MathUtils.degToRad(value);
        return this.sceneManager.cameraStudio.cameraManager.updateConfig(cameraRecord.id, {
          rotation: { x: euler.x, y: euler.y, z: euler.z }
        }, `Rotasi kamera ${axis.toUpperCase()}`);
      }
      const vector = object[property].clone();
      vector[axis] = value;
      return this.sceneManager.cameraStudio.cameraManager.updateConfig(cameraRecord.id, {
        [property]: vector.toArray()
      }, `Posisi kamera ${axis.toUpperCase()}`);
    }

    return this.historyManager.execute(`Ubah ${property} ${axis.toUpperCase()}`, () => {
      if (property === 'rotation') {
        object.rotation[axis] = THREE.MathUtils.degToRad(value);
      } else {
        object[property][axis] = value;
      }
      object.updateMatrixWorld(true);
    });
  }

  setCollision(objects, enabled, collisionManager = null) {
    const candidates = getTopLevelObjects(objects);
    if (!candidates.length) return false;

    const changed = this.historyManager.execute(
      enabled ? 'Aktifkan collision Walkthrough' : 'Nonaktifkan collision Walkthrough',
      () => {
        for (const object of candidates) {
          object.userData.walkthroughCollision = enabled;
          collisionManager?.setObjectCollision([object], enabled);
        }
      }
    );
    collisionManager?.setObjectCollision(candidates, enabled);
    return changed;
  }

  getCameraRecords(objects) {
    const manager = this.sceneManager.cameraStudio?.cameraManager;
    if (!manager) return [];
    return objects.map((object) => manager.getRecord(object)).filter(Boolean);
  }

  canModifySelection() {
    return getTopLevelObjects(this.selectionManager.selectedObjects)
      .some((object) => !isEffectivelyLocked(object));
  }

  getUniqueName(object, parent) {
    const base = `${object.name || object.type}_COPY`;
    let name = base;
    let suffix = 2;
    while (parent.children.some((child) => child.name === name)) {
      name = `${base}_${suffix}`;
      suffix += 1;
    }
    return name;
  }

  notify(title, message, type = 'success', duration = 4000) {
    this.callbacks.onNotice?.(title, message, type, duration);
  }
}
