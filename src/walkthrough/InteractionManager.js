import * as THREE from 'three';

const GENERIC_NAMES = /(auxscene|scene|ruang_acara|imported_model|gltf_scene)/i;

function isVisible(object) {
  let current = object;
  while (current) {
    if (!current.visible) return false;
    current = current.parent;
  }
  return true;
}

export class InteractionManager {
  constructor(sceneManager, controller, physics, callbacks = {}) {
    this.sceneManager = sceneManager;
    this.controller = controller;
    this.physics = physics;
    this.callbacks = callbacks;
    this.raycaster = new THREE.Raycaster();
    this.raycaster.near = 0.05;
    this.target = null;
    this.distance = 0;
    this.elapsed = 0;
  }

  update(delta) {
    if (!this.controller.active || this.controller.suspended) {
      this.clear();
      return;
    }

    this.elapsed += delta;
    if (this.elapsed < 0.1) return;
    this.elapsed = 0;

    const camera = this.sceneManager.camera;
    camera.updateMatrixWorld();
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    this.raycaster.far = 5 * this.physics.unitScale;
    const crowdRoots = (this.sceneManager.crowdSimulation?.characters?.list || [])
      .filter((record) => record.visible)
      .map((record) => record.root);
    const hit = this.raycaster.intersectObjects([...this.sceneManager.modelRoots, ...crowdRoots], true)
      .find((intersection) => isVisible(intersection.object));

    if (!hit) {
      this.clear();
      return;
    }

    const object = this.resolveInteractiveObject(hit.object);
    this.target = object;
    this.distance = hit.distance;
    this.callbacks.onTargetChange?.(object, hit.distance);
  }

  resolveInteractiveObject(object) {
    const crowdRecord = this.getCrowdRecord(object);
    if (crowdRecord) return crowdRecord;
    if (object.userData.walkthroughInteractive) return object;

    let current = object;
    while (current?.parent && !this.isModelRoot(current.parent)) {
      const parent = current.parent;
      if (parent.isGroup && parent.name && !GENERIC_NAMES.test(parent.name)) return parent;
      current = parent;
    }
    return object;
  }

  isModelRoot(object) {
    return this.sceneManager.modelRoots.includes(object);
  }

  isTargetValid(object) {
    if (!object) return false;
    const record = this.getCrowdRecord(object);
    if (record) {
      const characters = this.sceneManager.crowdSimulation?.characters;
      return Boolean(characters?.records.has(record.id) && record.visible && record.root?.parent && isVisible(record.root));
    }
    if (!object.isObject3D) return false;
    let current = object;
    let attached = false;
    while (current) {
      if (this.isModelRoot(current) || current === this.sceneManager.scene) {
        attached = true;
        break;
      }
      current = current.parent;
    }
    return attached && isVisible(object);
  }

  handleCrowdTargetRemoved(characterId) {
    if (!this.target) return false;
    const record = this.getCrowdRecord(this.target);
    if (record?.id === characterId || !this.isTargetValid(this.target)) {
      this.clear();
      return true;
    }
    return false;
  }

  interact() {
    if (!this.target || !this.controller.active || this.controller.suspended) return;
    if (!this.isTargetValid(this.target)) {
      this.clear();
      return;
    }
    const record = this.getCrowdRecord(this.target);
    this.callbacks.onInteract?.(this.target, this.describe(this.target), this.distance, record);
  }

  getCrowdRecord(object) {
    if (object?.root?.isObject3D && object.agent) return object;
    return this.sceneManager.crowdSimulation?.characters?.getRecord(object) || null;
  }

  describe(object) {
    if (!this.isTargetValid(object)) return 'Objek tidak lagi tersedia dalam scene.';
    const record = this.getCrowdRecord(object);
    if (record) return this.describeCharacter(record);
    if (object.userData.walkthroughInfo) return object.userData.walkthroughInfo;
    const name = object.name || object.type;
    if (/panggung|stage/i.test(name)) return 'Area panggung utama untuk pidato, pemimpin acara, dan tata ruang peserta.';
    if (/penerima|reception/i.test(name)) return 'Meja penerima tamu untuk registrasi, penyambutan, dan informasi acara.';
    if (/proyektor|projector|layar|screen|multimedia/i.test(name)) return 'Perangkat dan layar multimedia untuk presentasi serta panduan acara.';
    if (/pimpinan|leadership/i.test(name)) return 'Area duduk pimpinan dengan akses langsung ke panggung.';
    if (/konsumsi|consum/i.test(name)) return 'Area penyajian konsumsi dan ruang jeda peserta.';
    if (/kamera|camera/i.test(name)) return 'Titik pemotretan dan dokumentasi acara.';
    if (/kursi|chair/i.test(name)) return 'Kursi peserta dalam tata ruang acara.';
    return `Objek ${name} dalam scene. Arahkan pandangan ke objek lain dan tekan E untuk melihat informasinya.`;
  }

  describeCharacter(record) {
    const crowd = this.sceneManager.crowdSimulation;
    const status = record.seating?.status === 'seated' ? 'Duduk' : record.agent.state;
    const destination = record.destination;
    let route = `${record.navigationMode.toUpperCase()} · ${record.navigation.status} · ${record.navigation.points} titik`;
    const flowState = record.eventFlow;
    const flow = crowd?.eventFlow?.flows.find((entry) => entry.id === flowState?.flowId);
    if (flow) {
      const stages = crowd.eventFlow.getStages(flow);
      const stage = stages[flowState.stageIndex];
      const waypoint = stage?.type === 'waypoint'
        ? crowd.navigation.waypoints.records.get(stage.id)
        : null;
      route = stage
        ? `${flow.name} · tahap ${flowState.stageIndex + 1}/${stages.length} · ${waypoint?.name || stage.type}`
        : `${flow.name} · rute selesai`;
    }
    const area = crowd?.density?.areaFor(record.position);
    return `${crowd.characters.roleName(record.role)} · Status: ${status} · Tujuan: ${destination.x.toFixed(2)}, ${destination.y.toFixed(2)}, ${destination.z.toFixed(2)} · Rute: ${route} · Area: ${area?.name || 'Di luar area analisis'}.`;
  }

  clear() {
    if (!this.target) return;
    this.target = null;
    this.distance = 0;
    this.callbacks.onTargetChange?.(null, 0);
  }

  dispose() {
    this.clear();
  }
}
