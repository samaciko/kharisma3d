export const STORAGE_KEY = 'muktamar-camera-project-v1';
export const CAMERA_CONFIG_VERSION = 2;

export const RESOLUTION_PRESETS = {
  '1920x1080': { width: 1920, height: 1080, label: '1920 × 1080 · Full HD' },
  '1280x720': { width: 1280, height: 720, label: '1280 × 720 · HD' },
  '3840x2160': { width: 3840, height: 2160, label: '3840 × 2160 · 4K UHD' },
  '1080x1920': { width: 1080, height: 1920, label: '1080 × 1920 · Vertical' },
  '1080x1080': { width: 1080, height: 1080, label: '1080 × 1080 · Square' },
  custom: { width: 1920, height: 1080, label: 'Custom' }
};

export const SENSOR_PRESETS = {
  'full-frame': { width: 36, height: 24, label: 'Full Frame · 36 × 24 mm' },
  'super-35': { width: 24.9, height: 14, label: 'Super 35 · 24.9 × 14 mm' },
  'aps-c': { width: 23.6, height: 15.7, label: 'APS-C · 23.6 × 15.7 mm' },
  'micro-four-thirds': { width: 17.3, height: 13, label: 'Micro Four Thirds · 17.3 × 13 mm' },
  square: { width: 24, height: 24, label: 'Square · 24 × 24 mm' }
};

export const DEFAULT_CAMERA = {
  name: 'Camera 01',
  preset: 'custom',
  cameraType: 'perspective',
  visible: true,
  locked: false,
  frustumVisible: true,
  tripodHeight: 1.5,
  position: [0, 1.7, 8],
  quaternion: [0, 0, 0, 1],
  target: [0, 1.5, 0],
  targetMode: 'stage',
  targetObjectUuid: '',
  targetObjectName: '',
  followTarget: false,
  followCharacterId: '',
  followCharacterKey: '',
  followDistance: 5,
  followHeight: 1.5,
  followSmoothing: 8,
  fov: 45,
  focalLength: 29.0207,
  sensorPreset: 'full-frame',
  sensorWidth: 36,
  sensorHeight: 24,
  aspect: 16 / 9,
  resolutionPreset: '1920x1080',
  resolutionWidth: 1920,
  resolutionHeight: 1080,
  near: 0.05,
  far: 500,
  waypoints: [],
  path: { duration: 12, speed: 1, loop: true, smooth: true }
};

export function clampNumber(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

export function vectorArray(value, fallback) {
  if (!Array.isArray(value) || value.length < 3) return [...fallback];
  return value.slice(0, 3).map((entry, index) => (
    Number.isFinite(Number(entry)) ? Number(entry) : fallback[index]
  ));
}

export function focalLengthFromFov(fov, sensorHeight) {
  const radians = THREE_FOV_RADIANS(fov);
  return sensorHeight / (2 * Math.tan(radians / 2));
}

export function fovFromFocalLength(focalLength, sensorHeight) {
  return THREE_RADIANS_DEG(2 * Math.atan(sensorHeight / (2 * focalLength)));
}

function THREE_FOV_RADIANS(value) {
  return THREE_Math.degToRad(clampNumber(value, 45, 1, 150));
}

function THREE_RADIANS_DEG(value) {
  return THREE_Math.radToDeg(value);
}

const THREE_Math = {
  degToRad: (degrees) => degrees * Math.PI / 180,
  radToDeg: (radians) => radians * 180 / Math.PI
};

export function normalizeResolution(value) {
  if (!value || value === 'custom') {
    return {
      preset: 'custom',
      width: clampNumber(value?.width, 1920, 16, 8192),
      height: clampNumber(value?.height, 1080, 16, 8192)
    };
  }
  const preset = RESOLUTION_PRESETS[value.preset || value.resolutionPreset || value.name];
  if (preset) return { preset: value.preset || value.resolutionPreset || value.name, ...preset };
  return {
    preset: 'custom',
    width: clampNumber(value.width, 1920, 16, 8192),
    height: clampNumber(value.height, 1080, 16, 8192)
  };
}

export function normalizeCamera(input = {}, index = 0) {
  const resolution = normalizeResolution(input.resolution || input);
  const width = Math.round(clampNumber(input.resolutionWidth, resolution.width, 16, 8192));
  const height = Math.round(clampNumber(input.resolutionHeight, resolution.height, 16, 8192));
  const sensorWidth = clampNumber(input.sensorWidth, DEFAULT_CAMERA.sensorWidth, 1, 100);
  const sensorHeight = clampNumber(input.sensorHeight, DEFAULT_CAMERA.sensorHeight, 1, 100);
  const fov = clampNumber(input.fov, DEFAULT_CAMERA.fov, 5, 150);
  const quaternion = Array.isArray(input.quaternion) && input.quaternion.length === 4
    ? input.quaternion.map((value) => clampNumber(value, 0, -2, 2))
    : [...DEFAULT_CAMERA.quaternion];

  return {
    id: typeof input.id === 'string' && input.id ? input.id : createCameraId(index),
    name: String(input.name || `Camera ${String(index + 1).padStart(2, '0')}`).slice(0, 80),
    preset: String(input.preset || 'custom').slice(0, 40),
    cameraType: 'perspective',
    visible: input.visible !== false,
    locked: input.locked === true,
    frustumVisible: input.frustumVisible !== false,
    tripodHeight: clampNumber(input.tripodHeight, DEFAULT_CAMERA.tripodHeight, 0, 8),
    position: vectorArray(input.position, DEFAULT_CAMERA.position),
    quaternion,
    target: vectorArray(input.target, DEFAULT_CAMERA.target),
    targetMode: ['none', 'stage', 'podium', 'leadership', 'object'].includes(input.targetMode)
      ? input.targetMode
      : 'stage',
    targetObjectUuid: String(input.targetObjectUuid || ''),
    targetObjectName: String(input.targetObjectName || ''),
    followTarget: input.followTarget === true,
    followCharacterId: String(input.followCharacterId || ''),
    followCharacterKey: String(input.followCharacterKey || ''),
    followDistance: clampNumber(input.followDistance, DEFAULT_CAMERA.followDistance, 1, 50),
    followHeight: clampNumber(input.followHeight, DEFAULT_CAMERA.followHeight, 0.2, 8),
    followSmoothing: clampNumber(input.followSmoothing, DEFAULT_CAMERA.followSmoothing, 0.5, 30),
    fov,
    focalLength: clampNumber(input.focalLength, focalLengthFromFov(fov, sensorHeight), 1, 1000),
    sensorPreset: String(input.sensorPreset || 'full-frame'),
    sensorWidth,
    sensorHeight,
    aspect: width / height,
    resolutionPreset: resolution.preset,
    resolutionWidth: width,
    resolutionHeight: height,
    near: clampNumber(input.near, DEFAULT_CAMERA.near, 0.001, 10000),
    far: clampNumber(input.far, DEFAULT_CAMERA.far, 0.01, 100000),
    waypoints: Array.isArray(input.waypoints)
      ? input.waypoints.slice(0, 200).map(normalizeWaypoint)
      : [],
    path: {
      duration: clampNumber(input.path?.duration, DEFAULT_CAMERA.path.duration, 1, 120),
      speed: clampNumber(input.path?.speed, DEFAULT_CAMERA.path.speed, 0.1, 4),
      loop: input.path?.loop !== false,
      smooth: input.path?.smooth !== false
    }
  };
}

export function normalizeWaypoint(input = {}) {
  return {
    position: vectorArray(input.position, DEFAULT_CAMERA.position),
    quaternion: Array.isArray(input.quaternion) && input.quaternion.length === 4
      ? input.quaternion.map((value) => clampNumber(value, 0, -2, 2))
      : [...DEFAULT_CAMERA.quaternion],
    target: vectorArray(input.target, DEFAULT_CAMERA.target)
  };
}

export function createCameraId(index = 0) {
  const random = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `cam-${random}-${index}`;
}

export function normalizeProject(input = {}) {
  const cameras = Array.isArray(input.cameras)
    ? input.cameras.slice(0, 64).map(normalizeCamera)
    : [];
  return {
    version: CAMERA_CONFIG_VERSION,
    project: {
      name: String(input.project?.name || ''),
      signature: String(input.project?.signature || '')
    },
    cameras,
    director: {
      sequence: Array.isArray(input.director?.sequence)
        ? input.director.sequence.filter((id) => typeof id === 'string').slice(0, 64)
        : [],
      transitionDuration: clampNumber(input.director?.transitionDuration, 1.2, 0, 10),
      timelineSync: input.director?.timelineSync === true,
      holdDuration: clampNumber(input.director?.holdDuration, 1.5, 0.1, 60)
    },
    cameraCues: Array.isArray(input.cameraCues)
      ? input.cameraCues.filter((cue) => cue && typeof cue === 'object').slice(0, 100)
      : [],
    walkthrough: input.walkthrough && typeof input.walkthrough === 'object'
      ? { simulationMode: input.walkthrough.simulationMode === 'pause' ? 'pause' : 'continue' }
      : null,
    monitor: {
      layout: [1, 2, 4, 6].includes(Number(input.monitor?.layout)) ? Number(input.monitor.layout) : 4,
      cameraIds: Array.isArray(input.monitor?.cameraIds)
        ? input.monitor.cameraIds.filter((id) => typeof id === 'string').slice(0, 6)
        : []
    },
    activeCameraId: typeof input.activeCameraId === 'string' ? input.activeCameraId : '',
    crowd: input.crowd && typeof input.crowd === 'object' ? input.crowd : null
  };
}

export class CameraStorage {
  static autosaveKey(signature) {
    return `${STORAGE_KEY}:${signature || 'default'}`;
  }

  static readAutosave(signature) {
    try {
      const value = window.localStorage.getItem(this.autosaveKey(signature));
      return value ? normalizeProject(JSON.parse(value)) : null;
    } catch {
      return null;
    }
  }

  static writeAutosave(signature, project) {
    try {
      window.localStorage.setItem(this.autosaveKey(signature), JSON.stringify(project));
      return true;
    } catch {
      return false;
    }
  }

  static downloadProject(project) {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${this.safeFilename(project.project?.name)}-cameras.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  static safeFilename(value) {
    return String(value || 'muktamar-camera-project')
      .replace(/[^a-z0-9-_]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'muktamar-camera-project';
  }
}
