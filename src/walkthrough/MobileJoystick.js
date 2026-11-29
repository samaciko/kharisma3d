export class MobileJoystick {
  constructor(getController, callbacks = {}) {
    this.getController = getController;
    this.callbacks = callbacks;
    this.joystickPointer = null;
    this.lookPointer = null;
    this.lastLook = null;
    this.isMobile = this.detectMobile();

    this.root = document.createElement('div');
    this.root.className = 'mobile-walkthrough-controls';
    this.root.hidden = true;

    this.lookZone = document.createElement('div');
    this.lookZone.className = 'mobile-look-zone';
    this.lookZone.setAttribute('aria-label', 'Area drag untuk mengarahkan pandangan');

    this.joystick = document.createElement('div');
    this.joystick.className = 'mobile-joystick';
    this.joystick.setAttribute('aria-label', 'Joystick gerakan player');
    this.base = document.createElement('div');
    this.base.className = 'mobile-joystick-base';
    this.knob = document.createElement('div');
    this.knob.className = 'mobile-joystick-knob';
    this.base.appendChild(this.knob);
    this.joystick.appendChild(this.base);
    this.root.append(this.lookZone, this.joystick);

    this.onJoystickDown = (event) => this.startJoystick(event);
    this.onJoystickMove = (event) => this.moveJoystick(event);
    this.onJoystickUp = (event) => this.endJoystick(event);
    this.onLookDown = (event) => this.startLook(event);
    this.onLookMove = (event) => this.moveLook(event);
    this.onLookUp = (event) => this.endLook(event);
    this.onResize = () => {
      this.isMobile = this.detectMobile();
      this.setActive(!this.root.hidden);
    };

    this.joystick.addEventListener('pointerdown', this.onJoystickDown);
    this.joystick.addEventListener('pointermove', this.onJoystickMove);
    this.joystick.addEventListener('pointerup', this.onJoystickUp);
    this.joystick.addEventListener('pointercancel', this.onJoystickUp);
    this.lookZone.addEventListener('pointerdown', this.onLookDown);
    this.lookZone.addEventListener('pointermove', this.onLookMove);
    this.lookZone.addEventListener('pointerup', this.onLookUp);
    this.lookZone.addEventListener('pointercancel', this.onLookUp);
    window.addEventListener('resize', this.onResize);
  }

  detectMobile() {
    return window.matchMedia('(pointer: coarse)').matches
      || navigator.maxTouchPoints > 0
      || window.innerWidth <= 900;
  }

  setActive(active) {
    this.root.hidden = !active || !this.isMobile;
    if (this.root.hidden) this.reset();
  }

  startJoystick(event) {
    if (event.button !== 0 || this.joystickPointer !== null) return;
    event.preventDefault();
    this.joystickPointer = event.pointerId;
    this.joystick.setPointerCapture(event.pointerId);
    this.moveJoystick(event);
  }

  moveJoystick(event) {
    if (event.pointerId !== this.joystickPointer) return;
    event.preventDefault();
    const rect = this.base.getBoundingClientRect();
    const maxDistance = rect.width * 0.32;
    let x = event.clientX - (rect.left + rect.width * 0.5);
    let y = event.clientY - (rect.top + rect.height * 0.5);
    const length = Math.hypot(x, y);
    if (length > maxDistance) {
      x = (x / length) * maxDistance;
      y = (y / length) * maxDistance;
    }
    this.knob.style.transform = `translate(${x}px, ${y}px)`;
    this.getController()?.setMoveInput(x / maxDistance, -y / maxDistance);
  }

  endJoystick(event) {
    if (event.pointerId !== this.joystickPointer) return;
    this.joystickPointer = null;
    this.knob.style.transform = 'translate(0, 0)';
    this.getController()?.setMoveInput(0, 0);
  }

  startLook(event) {
    if (event.button !== 0 || this.lookPointer !== null) return;
    event.preventDefault();
    this.lookPointer = event.pointerId;
    this.lastLook = { x: event.clientX, y: event.clientY };
    this.lookZone.setPointerCapture(event.pointerId);
  }

  moveLook(event) {
    if (event.pointerId !== this.lookPointer || !this.lastLook) return;
    event.preventDefault();
    const deltaX = event.clientX - this.lastLook.x;
    const deltaY = event.clientY - this.lastLook.y;
    this.lastLook = { x: event.clientX, y: event.clientY };
    this.getController()?.look(deltaX, deltaY, 1.35);
  }

  endLook(event) {
    if (event.pointerId !== this.lookPointer) return;
    this.lookPointer = null;
    this.lastLook = null;
  }

  reset() {
    this.joystickPointer = null;
    this.lookPointer = null;
    this.lastLook = null;
    this.knob.style.transform = 'translate(0, 0)';
    this.getController()?.setMoveInput(0, 0);
  }

  dispose() {
    this.reset();
    this.joystick.removeEventListener('pointerdown', this.onJoystickDown);
    this.joystick.removeEventListener('pointermove', this.onJoystickMove);
    this.joystick.removeEventListener('pointerup', this.onJoystickUp);
    this.joystick.removeEventListener('pointercancel', this.onJoystickUp);
    this.lookZone.removeEventListener('pointerdown', this.onLookDown);
    this.lookZone.removeEventListener('pointermove', this.onLookMove);
    this.lookZone.removeEventListener('pointerup', this.onLookUp);
    this.lookZone.removeEventListener('pointercancel', this.onLookUp);
    window.removeEventListener('resize', this.onResize);
    this.root.remove();
  }
}
