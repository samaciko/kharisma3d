import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Renderer } from './Renderer.js';

export class SceneManager {
  constructor(container) {
    this.container = container;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x090e15);

    this.camera = new THREE.PerspectiveCamera(48, 1, 0.05, 2000);
    this.camera.position.set(12, 9, 14);
    this.camera.layers.enable(1);
    this.renderCamera = this.camera;

    this.renderer = new Renderer(container);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 0.2;
    this.controls.maxDistance = 5000;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0, 1, 0);

    this.modelRoots = [];
    this.animationMixers = [];
    this.walkthroughManager = null;
    this.cameraStudio = null;
    this.crowdSimulation = null;
    this.fps = 0;
    this.fpsFrames = 0;
    this.fpsElapsed = 0;

    this.createLighting();
    this.createHelpers();

    this.renderer.onResize = (aspect) => {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    };

    this.renderer.start((delta) => this.update(delta));
  }

  createLighting() {
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer.renderer);
    const roomEnvironment = new RoomEnvironment();
    this.environmentTarget = pmremGenerator.fromScene(roomEnvironment, 0.04);
    this.scene.environment = this.environmentTarget.texture;
    this.scene.environmentIntensity = 0.55;
    roomEnvironment.dispose();
    pmremGenerator.dispose();

    const hemisphere = new THREE.HemisphereLight(0xdcecff, 0x182131, 1.25);
    this.scene.add(hemisphere);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.5);
    keyLight.position.set(9, 16, 10);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 0.1;
    keyLight.shadow.camera.far = 80;
    keyLight.shadow.camera.left = -24;
    keyLight.shadow.camera.right = 24;
    keyLight.shadow.camera.top = 24;
    keyLight.shadow.camera.bottom = -24;
    keyLight.shadow.bias = -0.0003;
    keyLight.shadow.normalBias = 0.025;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x9fc7ff, 0.7);
    fillLight.position.set(-10, 8, -8);
    this.scene.add(fillLight);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 160),
      new THREE.MeshStandardMaterial({
        color: 0x0e1620,
        roughness: 0.94,
        metalness: 0.02
      })
    );
    floor.name = 'STUDIO_FLOOR';
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.035;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  createHelpers() {
    this.grid = new THREE.GridHelper(60, 60, 0x36536a, 0x223143);
    this.grid.name = 'GRID_HELPER';
    this.grid.position.y = -0.02;
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.52;
    this.grid.material.depthWrite = false;
    this.grid.layers.set(1);
    this.scene.add(this.grid);

    this.axes = new THREE.AxesHelper(3);
    this.axes.name = 'AXIS_HELPER';
    this.axes.position.y = 0.005;
    this.axes.material.depthTest = false;
    this.axes.renderOrder = 10;
    this.axes.layers.set(1);
    this.scene.add(this.axes);
  }

  addModel(model, sourceName = '') {
    const wrapper = new THREE.Group();
    wrapper.name = sourceName || model.name || 'IMPORTED_MODEL';
    wrapper.userData.isImportedRoot = true;
    wrapper.userData.sourceFile = sourceName;
    wrapper.add(model);

    this.scene.add(wrapper);
    this.modelRoots.push(wrapper);

    if (model.animations?.length) {
      const mixer = new THREE.AnimationMixer(model);
      for (const clip of model.animations) {
        mixer.clipAction(clip).play();
      }
      this.animationMixers.push(mixer);
    }

    this.scene.updateMatrixWorld(true);
    return wrapper;
  }

  getModelBounds(objects = this.modelRoots) {
    const bounds = new THREE.Box3();
    for (const object of objects) {
      if (object) bounds.expandByObject(object);
    }
    return bounds;
  }

  frameObjects(objects = this.modelRoots) {
    const validObjects = objects.filter(Boolean);
    if (!validObjects.length) return false;

    const bounds = this.getModelBounds(validObjects);
    if (bounds.isEmpty()) return false;

    const center = bounds.getCenter(new THREE.Vector3());
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 0.25);

    const verticalFov = THREE.MathUtils.degToRad(this.camera.fov);
    const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * this.camera.aspect);
    const limitingFov = Math.min(verticalFov, horizontalFov);
    const distance = (radius / Math.sin(limitingFov / 2)) * 1.12;

    let direction = this.camera.position.clone().sub(this.controls.target);
    if (direction.lengthSq() < 0.001) direction.set(1, 0.72, 1);
    direction.normalize();

    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(direction, distance);
    this.camera.near = Math.max(0.01, distance / 1000);
    this.camera.far = Math.max(100, distance * 100 + radius * 10);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    return true;
  }

  setGridVisible(visible) {
    this.grid.visible = visible;
  }

  setAxesVisible(visible) {
    this.axes.visible = visible;
  }

  update(delta) {
    if (!this.walkthroughManager?.active && this.controls.enabled) this.controls.update();

    for (const mixer of this.animationMixers) {
      mixer.update(delta);
    }

    if (!this.walkthroughManager?.active) this.selectionManager?.updateHelpers();
    this.crowdSimulation?.update(delta);
    this.walkthroughManager?.update(delta);
    this.cameraStudio?.update(delta);
    this.renderCamera = this.walkthroughManager?.active
      ? this.camera
      : this.cameraStudio?.director.renderCamera || this.camera;
    this.renderer.render(this.scene, this.renderCamera);

    this.fpsFrames += 1;
    this.fpsElapsed += delta;
    if (this.fpsElapsed >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsElapsed);
      this.fpsFrames = 0;
      this.fpsElapsed = 0;
      this.onStats?.({
        fps: this.fps,
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles
      });
    }
    this.cameraStudio?.updatePreviews(delta);
  }

  dispose() {
    this.renderer.dispose();
    this.controls.dispose();
    this.environmentTarget.dispose();
    this.scene.traverse((object) => {
      if (!object.isMesh) return;
      object.geometry?.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (!material) continue;
        for (const value of Object.values(material)) {
          if (value?.isTexture) value.dispose();
        }
        material.dispose();
      }
    });
  }
}
