import * as THREE from 'three';

const FULLSCREEN_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FULLSCREEN_FRAGMENT = `
  uniform sampler2D tDiffuse;
  uniform float exposure;
  varying vec2 vUv;

  vec3 RRTAndODTFit(vec3 color) {
    vec3 a = color * (color + 0.0245786) - 0.000090537;
    vec3 b = color * (0.983729 * color + 0.4329510) + 0.238081;
    return a / b;
  }

  vec3 ACESFilmic(vec3 color) {
    mat3 ACESInputMat = mat3(
      vec3(0.59719, 0.07600, 0.02840),
      vec3(0.35458, 0.90834, 0.13383),
      vec3(0.04823, 0.01566, 0.83777)
    );
    mat3 ACESOutputMat = mat3(
      vec3(1.60475, -0.10208, -0.00327),
      vec3(-0.53108, 1.10813, -0.07276),
      vec3(-0.07367, -0.00605, 1.07602)
    );
    color = ACESInputMat * color;
    color = RRTAndODTFit(color);
    color = ACESOutputMat * color;
    return clamp(color, 0.0, 1.0);
  }

  vec3 linearToSRGB(vec3 color) {
    return mix(color * 12.92, 1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, color));
  }

  void main() {
    vec3 color = texture2D(tDiffuse, vUv).rgb * exposure;
    gl_FragColor = vec4(linearToSRGB(ACESFilmic(color)), 1.0);
  }
`;

export class CameraPreviewManager {
  constructor(sceneManager) {
    this.sceneManager = sceneManager;
    this.renderer = sceneManager.renderer.renderer;
    this.entries = new Map();
    this.elapsed = 0;
    this.active = false;
    this.layout = 1;
    this.outputSceneObjects = this.createOutputPass();
  }

  createOutputPass() {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        exposure: { value: this.sceneManager.renderer.renderer.toneMappingExposure }
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: FULLSCREEN_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      toneMapped: false
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    quad.name = 'CAMERA_OUTPUT_PASS';
    quad.frustumCulled = false;
    quad.layers.set(2);
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    camera.position.z = 1;
    camera.layers.set(2);
    this.sceneManager.scene.add(quad);
    return { quad, material, camera };
  }

  setActive(active) {
    this.active = active;
    if (!active) {
      for (const entry of this.entries.values()) entry.lastRender = -Infinity;
    }
  }

  sync(records, canvases) {
    const validIds = new Set(records.map((record) => record.id));
    for (const [id, entry] of this.entries) {
      if (!validIds.has(id) || !canvases.includes(entry.canvas)) {
        entry.target?.dispose();
        entry.rawTarget?.dispose();
        this.entries.delete(id);
      }
    }
    records.forEach((record, index) => {
      const canvas = canvases[index];
      if (!canvas) return;
      let entry = this.entries.get(record.id);
      if (!entry || entry.canvas !== canvas) {
        entry?.target?.dispose();
        entry?.rawTarget?.dispose();
        entry = {
          canvas,
          record,
          target: null,
          rawTarget: null,
          pixels: null,
          imageData: null,
          context: canvas.getContext('2d', { alpha: false }),
          lastRender: -Infinity,
          width: 0,
          height: 0
        };
        this.entries.set(record.id, entry);
      }
      entry.record = record;
    });
  }

  update(delta, force = false) {
    if (!this.active || this.sceneManager.walkthroughManager?.active) return;
    this.elapsed += delta;
    const mobile = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 900;
    const interval = this.layout === 6 ? (mobile ? 1 / 6 : 1 / 10) : (mobile ? 1 / 8 : 1 / 12);
    if (!force && this.elapsed < interval) return;
    this.elapsed = 0;
    let rendered = 0;
    const limit = this.layout === 6 ? 2 : 4;
    const candidates = [...this.entries.values()]
      .filter((entry) => entry.canvas.isConnected && entry.canvas.clientWidth >= 2 && entry.canvas.clientHeight >= 2)
      .sort((left, right) => left.lastRender - right.lastRender);
    for (const entry of candidates) {
      const ready = force || this.elapsedFor(entry) >= interval;
      if (!ready) continue;
      const maxWidth = this.layout >= 4 ? 420 : 720;
      const cssWidth = entry.canvas.clientWidth;
      const cssHeight = entry.canvas.clientHeight;
      const width = Math.max(64, Math.min(maxWidth, Math.round(cssWidth * Math.min(window.devicePixelRatio || 1, 1.5))));
      const height = Math.max(36, Math.round(width * cssHeight / cssWidth));
      this.renderPreview(entry, width, height);
      rendered += 1;
      if (rendered >= limit) break;
    }
  }

  elapsedFor(entry) {
    return performance.now() / 1000 - entry.lastRender;
  }

  invalidate() {
    for (const entry of this.entries.values()) entry.lastRender = -Infinity;
  }

  renderPreview(entry, width, height) {
    const { context, canvas, record } = entry;
    const { rawTarget, target } = this.ensureTargets(entry, width, height, false);
    this.renderPair(record.camera, rawTarget, target, width, height);
    const pixels = this.readPixels(target, width, height, entry);
    const imageData = context.createImageData(width, height);
    this.flipPixels(pixels, imageData.data, width, height);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.putImageData(imageData, 0, 0);
    entry.lastRender = performance.now() / 1000;
  }

  ensureTargets(entry, width, height, exact) {
    if (!entry.rawTarget || !entry.target || entry.width !== width || entry.height !== height) {
      entry.rawTarget?.dispose();
      entry.target?.dispose();
      const maxSize = this.renderer.capabilities.maxTextureSize;
      if (width > maxSize || height > maxSize) throw new Error(`Resolusi melebihi batas GPU ${maxSize}px.`);
      const floatSupported = this.renderer.extensions.has('EXT_color_buffer_float');
      entry.rawTarget = new THREE.WebGLRenderTarget(width, height, {
        type: floatSupported ? THREE.HalfFloatType : THREE.UnsignedByteType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false
      });
      entry.rawTarget.texture.colorSpace = THREE.LinearSRGBColorSpace;
      entry.target = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.UnsignedByteType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false
      });
      entry.target.texture.colorSpace = THREE.SRGBColorSpace;
      entry.pixels = new Uint8Array(width * height * 4);
      entry.width = width;
      entry.height = height;
    }
    return { rawTarget: entry.rawTarget, target: entry.target };
  }

  renderPair(camera, rawTarget, target, width, height) {
    const previous = this.captureState();
    try {
      this.renderer.setScissorTest(false);
      this.renderer.autoClear = true;
      this.renderer.shadowMap.autoUpdate = true;
      this.renderer.setRenderTarget(rawTarget);
      this.renderer.setViewport(0, 0, width, height);
      this.renderer.render(this.sceneManager.scene, camera);
      this.outputSceneObjects.material.uniforms.tDiffuse.value = rawTarget.texture;
      this.outputSceneObjects.material.uniforms.exposure.value = this.renderer.toneMappingExposure;
      this.renderer.setRenderTarget(target);
      this.renderer.setViewport(0, 0, width, height);
      this.renderer.render(this.sceneManager.scene, this.outputSceneObjects.camera);
    } finally {
      this.restoreState(previous);
    }
  }

  captureState() {
    return {
      target: this.renderer.getRenderTarget(),
      viewport: this.renderer.getViewport(new THREE.Vector4()),
      scissor: this.renderer.getScissor(new THREE.Vector4()),
      scissorTest: this.renderer.getScissorTest(),
      clearColor: this.renderer.getClearColor(new THREE.Color()),
      clearAlpha: this.renderer.getClearAlpha(),
      autoClear: this.renderer.autoClear,
      shadowAutoUpdate: this.renderer.shadowMap.autoUpdate
    };
  }

  restoreState(state) {
    this.renderer.setRenderTarget(state.target);
    this.renderer.setViewport(state.viewport);
    this.renderer.setScissor(state.scissor);
    this.renderer.setScissorTest(state.scissorTest);
    this.renderer.setClearColor(state.clearColor, state.clearAlpha);
    this.renderer.autoClear = state.autoClear;
    this.renderer.shadowMap.autoUpdate = state.shadowAutoUpdate;
  }

  readPixels(target, width, height, entry) {
    if (!entry.pixels || entry.pixels.length !== width * height * 4) {
      entry.pixels = new Uint8Array(width * height * 4);
    }
    this.renderer.readRenderTargetPixels(target, 0, 0, width, height, entry.pixels);
    return entry.pixels;
  }

  flipPixels(source, destination, width, height) {
    const rowSize = width * 4;
    for (let y = 0; y < height; y += 1) {
      const sourceOffset = (height - y - 1) * rowSize;
      destination.set(source.subarray(sourceOffset, sourceOffset + rowSize), y * rowSize);
    }
  }

  async exportStill(record, format = 'png') {
    const config = record.config;
    const width = Math.round(config.resolutionWidth);
    const height = Math.round(config.resolutionHeight);
    const maxSize = this.renderer.capabilities.maxTextureSize;
    if (width > maxSize || height > maxSize) {
      throw new Error(`Resolusi ${width}×${height} melebihi batas GPU ${maxSize}px.`);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { alpha: false });
    const entry = {
      canvas,
      context,
      rawTarget: null,
      target: null,
      pixels: null,
      width: 0,
      height: 0
    };
    const { rawTarget, target } = this.ensureTargets(entry, width, height, true);
    try {
      this.renderPair(record.camera, rawTarget, target, width, height);
      const pixels = this.readPixels(target, width, height, entry);
      const imageData = context.createImageData(width, height);
      this.flipPixels(pixels, imageData.data, width, height);
      context.putImageData(imageData, 0, 0);
      const type = format === 'jpg' || format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.95));
      if (!blob) throw new Error('Gagal membuat file gambar.');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const extension = type === 'image/jpeg' ? 'jpg' : 'png';
      link.href = url;
      link.download = `${record.config.name.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}-${width}x${height}.${extension}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { width, height, format: extension };
    } finally {
      rawTarget.dispose();
      target.dispose();
    }
  }

  dispose() {
    for (const entry of this.entries.values()) {
      entry.rawTarget?.dispose();
      entry.target?.dispose();
    }
    this.entries.clear();
    this.outputSceneObjects.quad.removeFromParent();
    this.outputSceneObjects.quad.geometry.dispose();
    this.outputSceneObjects.material.dispose();
  }
}
