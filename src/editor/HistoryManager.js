const HISTORY_LIMIT = 80;

export class HistoryManager {
  constructor(sceneManager, selectionManager) {
    this.sceneManager = sceneManager;
    this.selectionManager = selectionManager;
    this.undoStack = [];
    this.redoStack = [];
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  captureState() {
    const records = new Map();
    const orderedRecords = [];

    const visit = (object, parentUuid) => {
      const record = {
        object,
        uuid: object.uuid,
        parentUuid,
        children: object.children.map((child) => child.uuid),
        name: object.name,
        visible: object.visible,
        position: object.position.toArray(),
        quaternion: object.quaternion.toArray(),
        scale: object.scale.toArray(),
        userData: {
          locked: Boolean(object.userData.locked),
          isImportedRoot: Boolean(object.userData.isImportedRoot),
          sourceFile: object.userData.sourceFile || '',
          walkthroughCollision: typeof object.userData.walkthroughCollision === 'boolean'
            ? object.userData.walkthroughCollision
            : null
        }
      };
      records.set(object.uuid, record);
      orderedRecords.push(record);
      for (const child of object.children) {
        visit(child, object.uuid);
      }
    };

    for (const root of this.sceneManager.modelRoots) {
      visit(root, null);
    }

    const selection = this.selectionManager.selectedObjects.map((object) => object.uuid);
    const signature = JSON.stringify(orderedRecords.map((record) => [
      record.uuid,
      record.parentUuid,
      record.children,
      record.name,
      record.visible,
      record.position,
      record.quaternion,
      record.scale,
      record.userData.locked,
      record.userData.isImportedRoot,
      record.userData.sourceFile,
      record.userData.walkthroughCollision
    ]));

    return {
      roots: this.sceneManager.modelRoots.map((root) => root.uuid),
      records,
      orderedRecords,
      selection,
      signature
    };
  }

  restoreState(state) {
    for (const root of this.sceneManager.modelRoots) {
      root.removeFromParent();
    }

    for (const record of state.orderedRecords) {
      record.object.removeFromParent();
      record.object.clear();
    }

    for (const record of state.orderedRecords) {
      const object = record.object;
      object.name = record.name;
      object.visible = record.visible;
      object.position.fromArray(record.position);
      object.quaternion.fromArray(record.quaternion);
      object.scale.fromArray(record.scale);
      object.userData.locked = record.userData.locked;
      object.userData.isImportedRoot = record.userData.isImportedRoot;
      if (record.userData.sourceFile) {
        object.userData.sourceFile = record.userData.sourceFile;
      }
      if (record.userData.walkthroughCollision === null) {
        delete object.userData.walkthroughCollision;
      } else {
        object.userData.walkthroughCollision = record.userData.walkthroughCollision;
      }
      object.updateMatrix();
    }

    for (const record of state.orderedRecords) {
      if (!record.parentUuid) continue;
      const parent = state.records.get(record.parentUuid)?.object;
      if (parent) parent.add(record.object);
    }

    this.sceneManager.modelRoots = state.roots
      .map((uuid) => state.records.get(uuid)?.object)
      .filter(Boolean);

    for (const root of this.sceneManager.modelRoots) {
      this.sceneManager.scene.add(root);
    }

    this.sceneManager.scene.updateMatrixWorld(true);
    this.selectionManager.restoreSelection(state.selection);
  }

  execute(label, mutation) {
    const before = this.captureState();
    mutation();
    const after = this.captureState();

    if (before.signature === after.signature) return false;

    this.undoStack.push({ label, before, after });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.notifyChange(label);
    return true;
  }

  commitTransform(label, before) {
    const after = this.captureState();
    if (before.signature === after.signature) return false;

    this.undoStack.push({ label, before, after });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.notifyChange(label);
    return true;
  }

  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.restoreState(entry.before);
    this.redoStack.push(entry);
    this.notifyChange(`Undo: ${entry.label}`);
    return true;
  }

  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this.restoreState(entry.after);
    this.undoStack.push(entry);
    this.notifyChange(`Redo: ${entry.label}`);
    return true;
  }

  clear() {
    this.undoStack = [];
    this.redoStack = [];
    this.notifyChange('History dibersihkan');
  }

  notifyChange(label = '') {
    this.onChange?.({
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      label
    });
  }
}
