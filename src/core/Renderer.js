import * as THREE from 'three';

export class Renderer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.domElement = this.renderer.domElement;
    this.domElement.id = 'three-canvas';
    this.domElement.tabIndex = 0;
    this.domElement.setAttribute('aria-label', 'Viewport 3D interaktif');
    this.container.appendChild(this.domElement);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.resize();
  }

  resize() {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(width, height, false);
    this.onResize?.(width / height);
  }

  render(scene, camera) {
    this.renderer.render(scene, camera);
  }

  start(onUpdate) {
    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => {
      onUpdate(this.clock.getDelta());
    });
  }

  stop() {
    this.renderer.setAnimationLoop(null);
  }

  get info() {
    return this.renderer.info;
  }

  dispose() {
    this.stop();
    this.resizeObserver.disconnect();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.domElement.remove();
  }
}
