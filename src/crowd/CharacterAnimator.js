import * as THREE from 'three';

const CLIP_RULES = [
  { kind: 'sitting', pattern: /(sit|seat|duduk)/i },
  { kind: 'running', pattern: /(run|sprint|lari)/i },
  { kind: 'walking', pattern: /(walk|step|jalan)/i },
  { kind: 'turning', pattern: /(turn|rotate|belok)/i },
  { kind: 'waving', pattern: /(wave|hello|sapa|lam)/i },
  { kind: 'standing', pattern: /(stand|breath|diam)/i },
  { kind: 'idle', pattern: /(idle|rest|diam)/i }
];

export function classifyClip(name) {
  return CLIP_RULES.find((rule) => rule.pattern.test(name))?.kind || 'idle';
}

export class CharacterAnimator {
  constructor(model, clips = []) {
    this.model = model;
    this.mixer = clips.length ? new THREE.AnimationMixer(model) : null;
    this.actions = new Map();
    this.clips = clips.map((clip) => ({ name: clip.name, kind: classifyClip(clip.name), duration: clip.duration }));
    this.currentClip = null;
    this.currentKind = null;
    this.fallback = '';
    this.speed = 1;
    this.enabled = true;
    this.loop = true;

    for (const clip of clips) {
      const action = this.mixer.clipAction(clip);
      action.loop = THREE.LoopRepeat;
      action.clampWhenFinished = false;
      this.actions.set(clip.name, action);
    }
  }

  get hasSitting() {
    return this.clips.some((clip) => clip.kind === 'sitting');
  }

  play(requested, { fade = 0.18 } = {}) {
    if (!this.actions.size) return false;
    const exactClip = this.clips.find((clip) => clip.name === requested);
    const kind = CLIP_RULES.find((rule) => rule.kind === requested)?.kind || classifyClip(String(requested || ''));
    const candidates = this.clips.filter((clip) => clip.kind === kind);
    const clipName = exactClip?.name || candidates[0]?.name;
    const next = clipName ? this.actions.get(clipName) : null;
    if (!next) return false;

    const previous = this.currentClip ? this.actions.get(this.currentClip) : null;
    if (previous === next && next.isRunning()) return true;

    next.enabled = true;
    next.setEffectiveWeight(1);
    next.setEffectiveTimeScale(1);
    next.reset();
    next.fadeIn(fade);
    if (previous && previous !== next) previous.fadeOut(fade);
    next.play();
    this.currentClip = clipName;
    this.currentKind = exactClip?.kind || kind;
    this.fallback = '';

    const oneShot = ['turning', 'waving'].includes(this.currentKind);
    if (oneShot) {
      next.setLoop(THREE.LoopOnce, 1);
      next.clampWhenFinished = true;
    } else {
      next.setLoop(this.loop ? THREE.LoopRepeat : THREE.LoopOnce, this.loop ? Infinity : 1);
      next.clampWhenFinished = !this.loop;
    }
    return true;
  }

  playSitting() {
    if (this.play('sitting')) return true;
    const fallback = this.play('idle') || this.play('standing');
    this.fallback = fallback ? 'Animasi Sitting tidak tersedia; pose Idle digunakan.' : '';
    return fallback;
  }

  playMovement(requested) {
    if (this.play(requested)) return true;
    const fallbacks = requested === 'running'
      ? ['walking', 'standing', 'idle']
      : ['standing', 'idle'];
    for (const fallback of fallbacks) {
      if (this.play(fallback)) {
        this.fallback = `Animasi ${requested} tidak tersedia; ${fallback} digunakan.`;
        return true;
      }
    }
    return false;
  }

  setSpeed(speed) {
    this.speed = Math.max(0, Number(speed) || 0);
    if (this.mixer) this.mixer.timeScale = this.speed;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.mixer) return;
    this.mixer.timeScale = this.enabled ? this.speed : 0;
  }

  setLoop(loop) {
    this.loop = Boolean(loop);
    if (this.currentClip && this.currentKind !== 'turning' && this.currentKind !== 'waving') {
      const action = this.actions.get(this.currentClip);
      action.setLoop(this.loop ? THREE.LoopRepeat : THREE.LoopOnce, this.loop ? Infinity : 1);
      action.clampWhenFinished = !this.loop;
    }
  }

  update(delta) {
    if (this.mixer && this.enabled && this.speed > 0) this.mixer.update(delta);
  }

  dispose() {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer.uncacheRoot(this.model);
      this.mixer = null;
    }
    this.actions.clear();
    this.clips = [];
    this.currentClip = null;
    this.currentKind = null;
    this.model.traverse((object) => object.skeleton?.dispose());
  }
}
