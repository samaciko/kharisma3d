const LOCATION_FORM_ID = 'walkthrough-location-form';
const SETTINGS_FORM_ID = 'walkthrough-settings-form';

export class WalkthroughHUD {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.locations = [];
    this.currentLocationId = null;
    this.settings = null;
    this.editingLocationId = null;
    this.drawer = null;
    this.toastTimer = null;

    this.root = document.createElement('div');
    this.root.id = 'walkthrough-hud';
    this.root.className = 'walkthrough-hud';
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="walkthrough-topbar">
        <div class="walkthrough-mode-label"><span class="walkthrough-live-dot"></span>WALKTHROUGH</div>
        <div class="walkthrough-location-block">
          <span class="walkthrough-overline">LOKASI SAAT INI</span>
          <strong data-hud="location">Di dalam ruangan</strong>
        </div>
        <div class="walkthrough-metrics">
          <div><span class="walkthrough-overline">KECEPATAN</span><strong data-hud="speed">0.0 m/s</strong></div>
          <div><span class="walkthrough-overline">STATUS</span><strong data-hud="ground">Di lantai</strong></div>
        </div>
        <div class="walkthrough-top-actions">
          <button type="button" class="walkthrough-icon-button" data-action="locations" title="Daftar lokasi" aria-label="Daftar lokasi">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-6.1 7-12A7 7 0 0 0 5 9c0 5.9 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/></svg>
            <span>Lokasi</span>
          </button>
          <button type="button" class="walkthrough-icon-button" data-action="settings" title="Pengaturan player" aria-label="Pengaturan player">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/></svg>
          </button>
          <button type="button" class="walkthrough-icon-button" data-action="fullscreen" title="Fullscreen" aria-label="Fullscreen">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M21 16v5h-5M8 21H3v-5"/></svg>
          </button>
          <button type="button" class="walkthrough-exit-button" data-action="exit">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
            Keluar
          </button>
        </div>
      </div>

      <div class="walkthrough-crosshair" aria-hidden="true"><span></span><span></span></div>
      <button type="button" class="walkthrough-lock-hint" data-action="pointer-lock" hidden>Klik untuk mengunci mouse</button>

      <div class="walkthrough-interaction" data-hud="interaction" hidden>
        <span class="walkthrough-interaction-key">E</span>
        <div><strong data-hud="interaction-title"></strong><span data-hud="interaction-text"></span></div>
      </div>

      <div class="walkthrough-bottom-bar">
        <div class="walkthrough-control-hints">
          <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Berjalan</span>
          <span><kbd>Shift</kbd> Lari</span>
          <span><kbd>Space</kbd> Lompat</span>
          <span><kbd>E</kbd> Interaksi</span>
          <span><kbd>Esc</kbd> Bebas mouse</span>
        </div>
        <div class="walkthrough-desktop-actions">
          <button type="button" class="walkthrough-text-button" data-action="reset">Reset posisi</button>
        </div>
      </div>

      <div class="walkthrough-mobile-actions">
        <button type="button" class="walkthrough-mobile-button" data-action="jump">Lompat</button>
        <button type="button" class="walkthrough-mobile-button" data-action="sprint" aria-pressed="false">Lari</button>
        <button type="button" class="walkthrough-mobile-button" data-action="reset">Reset</button>
      </div>

      <aside class="walkthrough-drawer" data-drawer="locations" hidden aria-label="Daftar lokasi">
        <div class="walkthrough-drawer-header">
          <div><span class="walkthrough-overline">NAVIGASI</span><h2>Lokasi cepat</h2></div>
          <button type="button" class="walkthrough-close-button" data-action="close" aria-label="Tutup panel">×</button>
        </div>
        <div class="walkthrough-drawer-toolbar">
          <button type="button" class="walkthrough-primary-button" data-action="add-location">Simpan posisi ini</button>
          <button type="button" class="walkthrough-secondary-button" data-action="restore-presets">Pulihkan preset</button>
        </div>
        <div class="walkthrough-location-list" data-hud="location-list"></div>
        <form id="${LOCATION_FORM_ID}" class="walkthrough-form" hidden>
          <h3 data-hud="location-form-title">Tambah lokasi</h3>
          <label>Nama lokasi<input name="name" type="text" maxlength="80" required placeholder="Contoh: Sudut ruang acara"></label>
          <div class="walkthrough-form-grid">
            <label>X<input name="x" type="number" step="any" required></label>
            <label>Y<input name="y" type="number" step="any" required></label>
            <label>Z<input name="z" type="number" step="any" required></label>
          </div>
          <div class="walkthrough-form-actions">
            <button type="submit" class="walkthrough-primary-button">Simpan</button>
            <button type="button" class="walkthrough-secondary-button" data-action="cancel-location">Batal</button>
          </div>
        </form>
        <p class="walkthrough-drawer-note">Koordinat menggunakan unit model. Teleport mencari permukaan lantai yang aman secara otomatis.</p>
      </aside>

      <aside class="walkthrough-drawer" data-drawer="settings" hidden aria-label="Pengaturan player">
        <div class="walkthrough-drawer-header">
          <div><span class="walkthrough-overline">PLAYER</span><h2>Pengaturan</h2></div>
          <button type="button" class="walkthrough-close-button" data-action="close" aria-label="Tutup panel">×</button>
        </div>
        <form id="${SETTINGS_FORM_ID}" class="walkthrough-form settings-form">
          <label>Perilaku simulasi saat Walkthrough
            <select name="simulationMode">
              <option value="continue">Continue Simulation on Walkthrough</option>
              <option value="pause">Pause Simulation on Walkthrough</option>
            </select>
          </label>
          <p class="walkthrough-field-note">Mode pause menahan simulasi selama Walkthrough dan mengembalikan status pause sebelumnya saat keluar.</p>
          <label>Unit model GLB
            <select name="unitsPerMeter">
              <option value="1">Meter — 1 unit = 1 m</option>
              <option value="100">Sentimeter — 1 unit = 1 cm</option>
              <option value="1000">Milimeter — 1 unit = 1 mm</option>
            </select>
          </label>
          <p class="walkthrough-field-note">Pilihan unit mengatur ukuran dan kecepatan player tanpa mengubah skala model.</p>
          <div class="walkthrough-form-grid">
            <label>Tinggi mata (m)<input name="eyeHeight" type="number" min="0.5" max="4" step="0.05" required></label>
            <label>Tinggi collider (m)<input name="colliderHeight" type="number" min="0.5" max="4" step="0.05" required></label>
            <label>Radius collider (m)<input name="radius" type="number" min="0.1" max="1" step="0.05" required></label>
            <label>Kecepatan jalan (m/s)<input name="walkSpeed" type="number" min="0.5" max="8" step="0.1" required></label>
            <label>Kecepatan lari (m/s)<input name="runSpeed" type="number" min="1" max="16" step="0.1" required></label>
            <label>Sensitivitas mouse<input name="sensitivity" type="number" min="0.0002" max="0.02" step="0.0001" required></label>
            <label>Gravitasi (m/s²)<input name="gravity" type="number" min="1" max="30" step="0.01" required></label>
            <label>Field of View (°)<input name="fov" type="number" min="40" max="110" step="1" required></label>
            <label>Tinggi autostep (m)<input name="stepHeight" type="number" min="0.05" max="1" step="0.05" required></label>
            <label>Tinggi lompat (m)<input name="jumpHeight" type="number" min="0.1" max="3" step="0.01" required></label>
          </div>
          <div class="walkthrough-form-actions">
            <button type="submit" class="walkthrough-primary-button">Terapkan</button>
            <button type="button" class="walkthrough-secondary-button" data-action="reset-settings">Default</button>
          </div>
        </form>
      </aside>

      <div class="walkthrough-toast" data-hud="toast" role="status" hidden></div>
    `;

    this.elements = {
      location: this.root.querySelector('[data-hud="location"]'),
      speed: this.root.querySelector('[data-hud="speed"]'),
      ground: this.root.querySelector('[data-hud="ground"]'),
      interaction: this.root.querySelector('[data-hud="interaction"]'),
      interactionTitle: this.root.querySelector('[data-hud="interaction-title"]'),
      interactionText: this.root.querySelector('[data-hud="interaction-text"]'),
      lockHint: this.root.querySelector('[data-action="pointer-lock"]'),
      locationList: this.root.querySelector('[data-hud="location-list"]'),
      locationForm: this.root.querySelector(`#${LOCATION_FORM_ID}`),
      locationFormTitle: this.root.querySelector('[data-hud="location-form-title"]'),
      settingsForm: this.root.querySelector(`#${SETTINGS_FORM_ID}`),
      toast: this.root.querySelector('[data-hud="toast"]')
    };

    this.root.addEventListener('click', (event) => this.handleClick(event));
    this.root.addEventListener('pointerdown', (event) => {
      if (event.target.closest('button, input, select, form, .walkthrough-drawer')) {
        event.stopPropagation();
      }
    });
    this.elements.locationForm.addEventListener('submit', (event) => this.submitLocation(event));
    this.elements.settingsForm.addEventListener('submit', (event) => this.submitSettings(event));
    document.body.appendChild(this.root);
  }

  setActive(active) {
    this.root.hidden = !active;
    if (!active) {
      this.closeDrawer();
      this.elements.interaction.hidden = true;
      this.elements.toast.hidden = true;
      this.setSprint(false);
    }
  }

  update(state = {}) {
    if (this.root.hidden) return;
    this.elements.location.textContent = state.locationName || 'Di dalam ruangan';
    this.elements.speed.textContent = `${(state.speed || 0).toFixed(1)} m/s`;
    this.elements.ground.textContent = state.grounded ? 'Di lantai' : (state.fell ? 'Jatuh — reset posisi' : 'Di udara');
    this.elements.ground.classList.toggle('is-airborne', !state.grounded);

    const isMobile = window.matchMedia('(pointer: coarse)').matches
      || navigator.maxTouchPoints > 0
      || window.innerWidth <= 900;
    this.elements.lockHint.hidden = isMobile || Boolean(state.pointerLocked) || Boolean(this.drawer);

    const interaction = state.interaction;
    this.elements.interaction.hidden = !interaction;
    if (interaction) {
      this.elements.interactionTitle.textContent = interaction.title;
      this.elements.interactionText.textContent = interaction.text;
    }
  }

  setLocations(locations, currentLocationId = null) {
    this.locations = locations;
    this.currentLocationId = currentLocationId;
    this.renderLocations();
  }

  renderLocations() {
    this.elements.locationList.replaceChildren();
    if (!this.locations.length) {
      const empty = document.createElement('p');
      empty.className = 'walkthrough-empty';
      empty.textContent = 'Belum ada lokasi tersimpan.';
      this.elements.locationList.appendChild(empty);
      return;
    }

    for (const location of this.locations) {
      const item = document.createElement('div');
      item.className = 'walkthrough-location-item';
      item.dataset.locationId = location.id;
      if (location.id === this.currentLocationId) item.classList.add('is-current');

      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'walkthrough-location-main';
      const name = document.createElement('strong');
      name.textContent = location.name;
      const type = document.createElement('span');
      type.textContent = location.preset ? 'Preset' : 'Lokasi tersimpan';
      main.append(name, type);
      main.addEventListener('click', () => {
        const success = this.callbacks.onTeleport?.(location.id);
        if (success !== false) this.closeDrawer();
      });

      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'walkthrough-location-edit';
      edit.textContent = 'Edit';
      edit.setAttribute('aria-label', `Edit ${location.name}`);
      edit.addEventListener('click', () => this.showLocationForm(location));

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'walkthrough-location-delete';
      remove.textContent = 'Hapus';
      remove.setAttribute('aria-label', `Hapus ${location.name}`);
      remove.addEventListener('click', () => {
        const success = this.callbacks.onDeleteLocation?.(location.id);
        if (success !== false && this.editingLocationId === location.id) this.hideLocationForm();
      });

      item.append(main, edit, remove);
      this.elements.locationList.appendChild(item);
    }
  }

  showLocationForm(location = null) {
    this.editingLocationId = location?.id || null;
    this.elements.locationFormTitle.textContent = location ? 'Edit lokasi' : 'Tambah lokasi';
    const form = this.elements.locationForm.elements;
    const position = location?.position || this.callbacks.getFootPosition?.() || { x: 0, y: 0, z: 0 };
    form.name.value = location?.name || '';
    form.x.value = position.x;
    form.y.value = position.y;
    form.z.value = position.z;
    this.elements.locationForm.hidden = false;
    this.elements.locationForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    form.name.focus({ preventScroll: true });
  }

  hideLocationForm() {
    this.editingLocationId = null;
    this.elements.locationForm.hidden = true;
    this.elements.locationForm.reset();
  }

  submitLocation(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload = {
      name: String(data.get('name') || ''),
      position: {
        x: Number(data.get('x')),
        y: Number(data.get('y')),
        z: Number(data.get('z'))
      }
    };
    const success = this.editingLocationId
      ? this.callbacks.onUpdateLocation?.(this.editingLocationId, payload)
      : this.callbacks.onAddLocation?.(payload.name, payload.position);
    if (success !== false) {
      this.hideLocationForm();
      this.toast(success?.name ? `${success.name} tersimpan` : 'Lokasi tersimpan');
    }
  }

  setSettings(settings) {
    this.settings = { ...settings };
    for (const [name, value] of Object.entries(settings)) {
      const input = this.elements.settingsForm.elements.namedItem(name);
      if (input) input.value = value;
    }
  }

  submitSettings(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const settings = {};
    for (const [name, value] of data.entries()) {
      settings[name] = name === 'simulationMode' ? String(value) : Number(value);
    }
    const applied = this.callbacks.onSettingsChange?.(settings);
    if (applied !== false) {
      this.toast('Pengaturan player diterapkan');
      this.closeDrawer();
    }
  }

  setSprint(active) {
    const button = this.root.querySelector('[data-action="sprint"]');
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }

  openDrawer(name) {
    this.closeDrawer(false);
    const drawer = this.root.querySelector(`[data-drawer="${name}"]`);
    if (!drawer) return;
    drawer.hidden = false;
    this.drawer = drawer;
    this.callbacks.onDrawerChange?.(true);
    if (name === 'locations') this.renderLocations();
  }

  closeDrawer(notify = true) {
    let changed = false;
    for (const drawer of this.root.querySelectorAll('.walkthrough-drawer')) {
      if (!drawer.hidden) changed = true;
      drawer.hidden = true;
    }
    this.hideLocationForm();
    this.drawer = null;
    if (changed && notify) this.callbacks.onDrawerChange?.(false);
  }

  handleClick(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'exit') this.callbacks.onExit?.();
    else if (action === 'locations') this.openDrawer('locations');
    else if (action === 'settings') this.openDrawer('settings');
    else if (action === 'fullscreen') this.callbacks.onFullscreen?.();
    else if (action === 'reset') this.callbacks.onReset?.();
    else if (action === 'jump') this.callbacks.onJump?.();
    else if (action === 'sprint') {
      const active = button.getAttribute('aria-pressed') !== 'true';
      this.setSprint(active);
      this.callbacks.onSprint?.(active);
    } else if (action === 'pointer-lock') this.callbacks.onPointerLock?.();
    else if (action === 'close') this.closeDrawer();
    else if (action === 'add-location') this.showLocationForm();
    else if (action === 'cancel-location') this.hideLocationForm();
    else if (action === 'restore-presets') {
      if (this.callbacks.onRestorePresets?.() !== false) this.toast('Preset lokasi dipulihkan');
    } else if (action === 'reset-settings') {
      this.callbacks.onResetSettings?.();
    }
  }

  toast(message, duration = 2600) {
    window.clearTimeout(this.toastTimer);
    this.elements.toast.textContent = message;
    this.elements.toast.hidden = false;
    this.toastTimer = window.setTimeout(() => {
      this.elements.toast.hidden = true;
    }, duration);
  }

  dispose() {
    window.clearTimeout(this.toastTimer);
    this.root.remove();
  }
}
