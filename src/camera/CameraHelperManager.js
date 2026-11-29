import * as THREE from 'three';

export class CameraHelperManager {
  constructor(sceneManager) {
    this.sceneManager = sceneManager;
    this.entries = new Map();
    this.group = new THREE.Group();
    this.group.name = 'VIRTUAL_CAMERA_HELPERS';
    this.group.layers.set(1);
    sceneManager.scene.add(this.group);
  }

  create(record) {
    const root = new THREE.Group();
    root.name = `CAMERA_VISUAL_${record.id}`;
    root.layers.set(1);

    const bodyMaterial = new THREE.MeshStandardMaterial({
      color: 0x26384a,
      roughness: 0.5,
      metalness: 0.45,
      emissive: 0x0c1720,
      emissiveIntensity: 0.8
    });
    const trimMaterial = new THREE.MeshStandardMaterial({
      color: 0x45d6b0,
      roughness: 0.35,
      metalness: 0.5,
      emissive: 0x45d6b0,
      emissiveIntensity: 0.35
    });
    const darkMaterial = new THREE.MeshStandardMaterial({ color: 0x121a23, roughness: 0.7, metalness: 0.25 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.24, 0.42), bodyMaterial);
    body.position.z = 0.03;
    body.userData.cameraId = record.id;
    root.add(body);

    const top = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.09, 0.24), trimMaterial);
    top.position.set(0, 0.16, -0.01);
    top.userData.cameraId = record.id;
    root.add(top);

    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.18, 20), darkMaterial);
    lens.rotation.x = Math.PI / 2;
    lens.position.z = -0.28;
    lens.userData.cameraId = record.id;
    root.add(lens);

    const lensGlass = new THREE.Mesh(
      new THREE.CircleGeometry(0.085, 20),
      new THREE.MeshBasicMaterial({ color: 0x78baff, transparent: true, opacity: 0.8 })
    );
    lensGlass.position.z = -0.375;
    lensGlass.rotation.y = Math.PI;
    lensGlass.userData.cameraId = record.id;
    root.add(lensGlass);

    const tripod = new THREE.Group();
    tripod.name = `CAMERA_TRIPOD_${record.id}`;
    tripod.layers.set(1);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 1, 10), darkMaterial);
    column.position.y = -0.5;
    tripod.add(column);
    for (let index = 0; index < 3; index += 1) {
      const angle = index * Math.PI * 2 / 3;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 1, 8), darkMaterial);
      leg.position.set(Math.cos(angle) * 0.16, -0.88, Math.sin(angle) * 0.16);
      leg.rotation.z = Math.cos(angle) * 0.25;
      leg.rotation.x = Math.sin(angle) * 0.25;
      tripod.add(leg);
    }
    root.add(tripod);

    const frustum = new THREE.CameraHelper(record.camera);
    frustum.name = `CAMERA_FRUSTUM_${record.id}`;
    frustum.layers.set(1);
    frustum.material.transparent = true;
    frustum.material.opacity = 0.4;
    frustum.material.depthTest = false;
    frustum.material.depthWrite = false;
    frustum.renderOrder = 12;

    const targetGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3()
    ]);
    const targetLine = new THREE.Line(
      targetGeometry,
      new THREE.LineDashedMaterial({
        color: 0xf1bd64,
        dashSize: 0.12,
        gapSize: 0.08,
        transparent: true,
        opacity: 0.65,
        depthTest: false
      })
    );
    targetLine.layers.set(1);
    targetLine.renderOrder = 12;

    const targetMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xf1bd64, depthTest: false })
    );
    targetMarker.layers.set(1);
    targetMarker.renderOrder = 13;

    const selection = new THREE.Mesh(
      new THREE.TorusGeometry(0.34, 0.008, 8, 48),
      new THREE.MeshBasicMaterial({ color: 0x45d6b0, transparent: true, opacity: 0.95, depthTest: false })
    );
    selection.layers.set(1);
    selection.visible = false;
    selection.renderOrder = 14;

    root.traverse((object) => object.layers.set(1));
    this.group.add(root, frustum, targetLine, targetMarker, selection);
    const entry = {
      root,
      body,
      tripod,
      column,
      legs: tripod.children.filter((child) => child !== column),
      frustum,
      targetLine,
      targetMarker,
      selection,
      materials: [bodyMaterial, trimMaterial, darkMaterial, lensGlass.material]
    };
    this.entries.set(record.id, entry);
    return entry;
  }

  update(record, selected = false) {
    const entry = this.entries.get(record.id);
    if (!entry) return;
    const config = record.config;
    const visible = config.visible;
    entry.root.visible = visible;
    entry.root.position.fromArray(config.position);
    entry.root.quaternion.fromArray(config.quaternion);
    entry.tripod.visible = config.tripodHeight > 0.01;
    entry.tripod.scale.y = Math.max(0.01, config.tripodHeight);
    entry.frustum.visible = visible && config.frustumVisible;
    entry.targetLine.visible = visible && config.targetMode !== 'none';
    entry.targetMarker.visible = visible && config.targetMode !== 'none';
    entry.selection.visible = visible && selected;
    entry.selection.position.fromArray(config.position);
    entry.selection.quaternion.copy(this.sceneManager.camera.quaternion);

    record.camera.updateMatrixWorld(true);
    entry.frustum.update();
    const positions = entry.targetLine.geometry.attributes.position;
    positions.setXYZ(0, config.position[0], config.position[1], config.position[2]);
    positions.setXYZ(1, config.target[0], config.target[1], config.target[2]);
    positions.needsUpdate = true;
    entry.targetLine.computeLineDistances();
    entry.targetMarker.position.fromArray(config.target);
    entry.selection.scale.setScalar(config.tripodHeight > 1 ? 1.15 : 0.9);
  }

  setVisible(visible) {
    this.group.visible = visible;
  }

  getPickTargets() {
    return [...this.entries.values()].filter((entry) => entry.root.visible).map((entry) => entry.body);
  }

  remove(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.root.removeFromParent();
    entry.frustum.removeFromParent();
    entry.targetLine.removeFromParent();
    entry.targetMarker.removeFromParent();
    entry.selection.removeFromParent();
    entry.root.traverse((object) => {
      object.geometry?.dispose();
    });
    entry.frustum.geometry?.dispose();
    entry.frustum.material?.dispose();
    entry.targetLine.geometry.dispose();
    entry.targetLine.material.dispose();
    entry.targetMarker.geometry.dispose();
    entry.targetMarker.material.dispose();
    entry.selection.geometry.dispose();
    entry.selection.material.dispose();
    for (const material of entry.materials) material.dispose();
    this.entries.delete(id);
  }

  dispose() {
    for (const id of [...this.entries.keys()]) this.remove(id);
    this.group.removeFromParent();
  }
}
