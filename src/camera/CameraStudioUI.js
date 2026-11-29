import { CAMERA_PRESETS } from './VirtualCameraManager.js';
import { CameraStorage, normalizeProject } from './CameraStorage.js';
import { formatSimulationClock, parseSimulationClock } from '../crowd/EventScheduleManager.js';

export class CameraStudioUI {
  constructor({
    sidebar,
    dock,
    directorBar,
    cameraManager,
    cueManager,
    director,
    path,
    placement,
    onNotice,
    onSelect,
    onExport,
    onMonitorToggle
  }) {
    this.sidebar = sidebar;
    this.dock = dock;
    this.directorBar = directorBar;
    this.cameraManager = cameraManager;
    this.cueManager = cueManager;
    this.director = director;
    this.path = path;
    this.placement = placement;
    this.onNotice = onNotice;
    this.onSelect = onSelect;
    this.onExport = onExport;
    this.onMonitorToggle = onMonitorToggle;
    this.monitorVisible = true;
    this.editingCueId = null;
    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = '.json,application/json';
    this.fileInput.hidden = true;
    this.fileInput.addEventListener('change', () => this.openProject(this.fileInput.files?.[0]));
    document.body.appendChild(this.fileInput);
  }

  renderSidebar() {
    this.sidebar.replaceChildren();
    const scroll = document.createElement('div');
    scroll.className = 'camera-sidebar-scroll';

    const actions = document.createElement('div');
    actions.className = 'camera-create-actions';
    actions.appendChild(this.button('Kamera Baru', 'primary', () => {
      const record = this.cameraManager.create();
      this.select(record.id);
    }));
    actions.appendChild(this.button('Di Editor', 'secondary', () => {
      const record = this.cameraManager.createFromEditor();
      this.select(record.id);
    }));
    actions.appendChild(this.button('Klik Permukaan', 'secondary', () => {
      if (this.director.active) {
        this.onNotice?.('Director sedang aktif', 'Kembali ke Editor View sebelum menempatkan kamera pada permukaan.', 'warning');
        return;
      }
      this.placement.begin();
      this.onNotice('Placement kamera', 'Klik permukaan model untuk menempatkan kamera. Tekan Esc untuk membatalkan.', 'success');
    }));
    scroll.appendChild(actions);

    const presetSection = this.section('PRESET KAMERA');
    const presetActions = document.createElement('div');
    presetActions.className = 'camera-create-actions';
    presetActions.appendChild(this.button('Buat 8 Kamera', 'secondary', () => {
      const created = this.cameraManager.createAllPresets();
      this.onNotice?.(created.length ? 'Delapan preset siap' : 'Preset sudah tersedia', created.length ? `${created.length} kamera ditambahkan tanpa menghapus kamera lama.` : 'Semua kamera preset sudah ada dalam proyek.', 'success');
    }));
    presetSection.appendChild(presetActions);
    const presetGrid = document.createElement('div');
    presetGrid.className = 'camera-preset-grid';
    for (const preset of CAMERA_PRESETS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = preset.name;
      button.addEventListener('click', () => {
        const record = this.cameraManager.createPreset(preset.id);
        if (record) this.select(record.id);
      });
      presetGrid.appendChild(button);
    }
    presetSection.appendChild(presetGrid);
    scroll.appendChild(presetSection);

    const listSection = this.section('DAFTAR KAMERA', `${this.cameraManager.list.length} CAM`);
    if (!this.cameraManager.list.length) {
      const empty = document.createElement('p');
      empty.className = 'camera-list-empty';
      empty.textContent = 'Belum ada kamera. Gunakan preset atau tambahkan dari posisi editor.';
      listSection.appendChild(empty);
    }
    const list = document.createElement('div');
    list.className = 'camera-list';
    for (const record of this.cameraManager.list) {
      const config = record.config;
      const item = document.createElement('article');
      item.className = `camera-list-item${record.id === this.cameraManager.selectedId ? ' is-selected' : ''}${config.visible ? '' : ' is-hidden'}`;
      item.dataset.cameraId = record.id;

      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'camera-list-main';
      const copy = document.createElement('span');
      copy.className = 'camera-list-copy';
      const name = document.createElement('strong');
      name.textContent = config.name;
      const meta = document.createElement('small');
      meta.textContent = `${config.resolutionWidth}×${config.resolutionHeight} · ${config.fov.toFixed(1)}°${config.locked ? ' · TERKUNCI' : ''}`;
      copy.append(name, meta);
      main.appendChild(copy);
      if (record.id === this.cameraManager.activeCameraId) {
        const badge = document.createElement('span');
        badge.className = 'camera-active-badge';
        badge.textContent = 'ACTIVE';
        main.appendChild(badge);
      }
      main.addEventListener('click', () => this.select(record.id));
      item.appendChild(main);

      const actions = document.createElement('div');
      actions.className = 'camera-list-actions';
      actions.appendChild(this.iconButton(config.visible ? 'S' : 'T', config.visible ? 'Sembunyikan kamera' : 'Tampilkan kamera', () => {
        this.cameraManager.updateConfig(record.id, { visible: !config.visible }, config.visible ? 'Kamera disembunyikan' : 'Kamera ditampilkan');
      }));
      actions.appendChild(this.iconButton(config.locked ? 'U' : 'L', config.locked ? 'Buka kunci kamera' : 'Kunci kamera', () => {
        this.cameraManager.updateConfig(record.id, { locked: !config.locked }, config.locked ? 'Kamera dibuka' : 'Kamera dikunci');
      }));
      actions.appendChild(this.iconButton('D', 'Duplikat kamera', () => {
        const duplicate = this.cameraManager.duplicate(record.id);
        if (duplicate) this.select(duplicate.id);
      }, config.locked));
      actions.appendChild(this.iconButton('×', 'Hapus kamera', () => {
        this.cameraManager.remove(record.id);
      }, config.locked));
      const monitor = document.createElement('button');
      monitor.type = 'button';
      monitor.className = `camera-monitor-toggle${this.cameraManager.monitor.cameraIds.includes(record.id) ? ' is-active' : ''}`;
      monitor.textContent = 'M';
      monitor.title = 'Tampilkan/sembunyikan dari monitor';
      monitor.addEventListener('click', () => {
        const ids = this.cameraManager.monitor.cameraIds.includes(record.id)
          ? this.cameraManager.monitor.cameraIds.filter((id) => id !== record.id)
          : [...this.cameraManager.monitor.cameraIds, record.id].slice(-Number(this.cameraManager.monitor.layout));
        this.cameraManager.setMonitor(this.cameraManager.monitor.layout, ids);
      });
      actions.appendChild(monitor);
      item.appendChild(actions);
      list.appendChild(item);
    }
    listSection.appendChild(list);
    scroll.appendChild(listSection);
    this.appendFollowSection(scroll);
    this.appendCueSection(scroll);

    const projectSection = this.section('PROYEK KAMERA');
    const projectActions = document.createElement('div');
    projectActions.className = 'camera-project-actions';
    projectActions.appendChild(this.button('Simpan JSON', 'secondary', () => this.saveProject()));
    projectActions.appendChild(this.button('Buka JSON', 'secondary', () => this.fileInput.click()));
    projectSection.appendChild(projectActions);
    const autosave = document.createElement('p');
    autosave.className = 'camera-autosave';
    autosave.textContent = 'Autosave lokal aktif untuk model ini. Simpan JSON untuk arsip proyek.';
    projectSection.appendChild(autosave);
    scroll.appendChild(projectSection);

    const pathSection = this.section('CINEMATIC PATH');
    const pathActions = document.createElement('div');
    pathActions.className = 'camera-path-actions';
    pathActions.appendChild(this.button('+ Waypoint', 'secondary', () => this.path.addWaypoint()));
    pathActions.appendChild(this.button('Hapus Terakhir', 'secondary', () => {
      const record = this.path.record;
      if (record) this.path.deleteWaypoint(record.config.waypoints.length - 1);
    }));
    pathActions.appendChild(this.button('Play', 'primary', () => this.path.resume()));
    pathActions.appendChild(this.button('Stop', 'secondary', () => this.path.stop()));
    pathSection.appendChild(pathActions);
    const waypointCount = document.createElement('p');
    waypointCount.className = 'camera-autosave';
    const count = this.path.record?.config.waypoints.length || 0;
    waypointCount.textContent = `${count} waypoint · minimal 2 untuk playback · ${this.path.playing ? (this.path.paused ? 'dijeda' : 'berjalan') : 'siap'}`;
    pathSection.appendChild(waypointCount);
    scroll.appendChild(pathSection);

    this.sidebar.appendChild(scroll);
  }

  appendFollowSection(scroll) {
    const section = this.section('FOLLOW TARGET CROWD');
    const record = this.cameraManager.selectedRecord;
    if (!record) {
      const empty = document.createElement('p');
      empty.className = 'camera-list-empty';
      empty.textContent = 'Pilih kamera untuk mengatur target crowd.';
      section.appendChild(empty);
      scroll.appendChild(section);
      return;
    }
    if (record.followStatus?.available === false) {
      const warning = document.createElement('p');
      warning.className = 'crowd-ui-warning camera-follow-warning';
      warning.textContent = record.followStatus.reason || 'Target crowd tidak tersedia.';
      section.appendChild(warning);
    }
    const targets = this.cameraManager.getCrowdTargets();
    if (!targets.length) {
      const empty = document.createElement('p');
      empty.className = 'camera-list-empty';
      empty.textContent = 'Belum ada karakter crowd terlihat.';
      section.appendChild(empty);
    } else {
      const selectedTarget = targets.find((target) => target.key === record.config.followCharacterKey)
        || targets.find((target) => target.id === record.config.followCharacterId);
      const options = [
        { id: '', name: '— Pilih karakter target —' },
        ...targets.map((target) => ({
          id: target.key,
          name: `${target.name} · ${target.role} · ${target.state}`
        }))
      ];
      section.appendChild(this.selectField('Karakter target', options, selectedTarget?.key || '', (value) => {
        if (!value) {
          this.cameraManager.updateConfig(record.id, {
            followTarget: false,
            followCharacterId: '',
            followCharacterKey: '',
            targetMode: 'none'
          }, 'Follow target dibersihkan');
          return;
        }
        const target = targets.find((entry) => entry.key === value);
        if (!target) return;
        this.cameraManager.updateConfig(record.id, {
          followTarget: true,
          followCharacterId: target.id,
          followCharacterKey: target.key,
          targetMode: 'none'
        }, 'Follow target crowd diperbarui');
      }));
      const actions = document.createElement('div');
      actions.className = 'camera-create-actions';
      actions.appendChild(this.button(record.config.followTarget ? 'Stop Tracking' : 'Mulai Tracking', record.config.followTarget ? 'secondary' : 'primary', () => {
        if (!selectedTarget && !record.config.followTarget) return;
        this.cameraManager.updateConfig(record.id, {
          followTarget: !record.config.followTarget,
          followCharacterId: selectedTarget?.id || record.config.followCharacterId,
          followCharacterKey: selectedTarget?.key || record.config.followCharacterKey
        }, record.config.followTarget ? 'Follow target dihentikan' : 'Follow target dimulai');
      }, !selectedTarget && !record.config.followTarget));
      actions.appendChild(this.button('Ganti Target', 'secondary', () => {
        const currentIndex = targets.findIndex((target) => target.key === record.config.followCharacterKey);
        const target = targets[(currentIndex + 1 + targets.length) % targets.length];
        this.cameraManager.updateConfig(record.id, {
          followTarget: true,
          followCharacterId: target.id,
          followCharacterKey: target.key,
          targetMode: 'none'
        }, 'Follow target crowd diganti');
      }, targets.length < 2));
      section.appendChild(actions);
    }
    const grid = document.createElement('div');
    grid.className = 'camera-follow-grid';
    grid.appendChild(this.numberField('Jarak (m)', record.config.followDistance, 1, 50, 0.1, (value) => {
      this.cameraManager.updateConfig(record.id, { followDistance: value });
    }));
    grid.appendChild(this.numberField('Tinggi kamera (m)', record.config.followHeight, 0.2, 8, 0.1, (value) => {
      this.cameraManager.updateConfig(record.id, { followHeight: value });
    }));
    grid.appendChild(this.numberField('Smoothing', record.config.followSmoothing, 0.5, 30, 0.5, (value) => {
      this.cameraManager.updateConfig(record.id, { followSmoothing: value });
    }));
    section.appendChild(grid);
    const note = document.createElement('p');
    note.className = 'camera-autosave';
    note.textContent = 'Tracking hanya membaca posisi karakter. Posisi, orientasi, jadwal, dan rute karakter tidak diubah.';
    section.appendChild(note);
    scroll.appendChild(section);
  }

  appendCueSection(scroll) {
    const section = this.section('CAMERA CUE TIMELINE', `${this.cueManager?.items.length || 0} CUE`);
    const actions = document.createElement('div');
    actions.className = 'camera-create-actions';
    actions.appendChild(this.button(this.editingCueId ? 'Edit Cue' : '+ Camera Cue', 'secondary', () => {
      this.cueFormOpen = !this.cueFormOpen;
      if (!this.cueFormOpen) this.editingCueId = null;
      this.renderSidebar();
    }));
    section.appendChild(actions);

    if (this.cueFormOpen) {
      const editing = this.cueManager.items.find((item) => item.id === this.editingCueId);
      const form = document.createElement('form');
      form.className = 'camera-cue-form';
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.maxLength = 80;
      nameInput.required = true;
      nameInput.placeholder = 'Contoh: Entrance';
      nameInput.value = editing?.name || '';
      nameInput.setAttribute('aria-label', 'Nama camera cue');
      const timeInput = document.createElement('input');
      timeInput.type = 'text';
      timeInput.required = true;
      timeInput.placeholder = 'HH.MM';
      timeInput.value = editing ? formatSimulationClock(editing.time).replace(':', '.') : '07.15';
      timeInput.setAttribute('aria-label', 'Waktu camera cue');
      const cameraSelect = document.createElement('select');
      cameraSelect.required = true;
      cameraSelect.setAttribute('aria-label', 'Kamera camera cue');
      for (const record of this.cameraManager.list) {
        const option = document.createElement('option');
        option.value = record.id;
        option.textContent = record.config.name;
        cameraSelect.appendChild(option);
      }
      cameraSelect.value = editing?.cameraId || this.cameraManager.selectedRecord?.id || this.cameraManager.list[0]?.id || '';
      const transitionSelect = document.createElement('select');
      transitionSelect.setAttribute('aria-label', 'Transisi camera cue');
      transitionSelect.innerHTML = '<option value="cut">Cut</option><option value="smooth">Smooth Transition</option>';
      transitionSelect.value = editing?.transition || 'cut';
      const durationInput = document.createElement('input');
      durationInput.type = 'number';
      durationInput.min = 0;
      durationInput.max = 10;
      durationInput.step = 0.1;
      durationInput.value = String(editing?.transitionDuration ?? 1.2);
      durationInput.setAttribute('aria-label', 'Durasi transisi cue');
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.className = 'primary-button camera-ui-button';
      submit.textContent = editing ? 'Simpan Perubahan' : 'Tambah Cue';
      submit.disabled = !this.cameraManager.list.length;
      const cancel = this.button('Batal', 'secondary', () => {
        this.cueFormOpen = false;
        this.editingCueId = null;
        this.renderSidebar();
      });
      cancel.type = 'button';
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const time = parseSimulationClock(timeInput.value);
        if (time === null) {
          this.onNotice?.('Waktu cue tidak valid', 'Gunakan format HH.MM atau HH:MM, misalnya 08.30.', 'warning');
          return;
        }
        const payload = {
          name: nameInput.value,
          time,
          cameraId: cameraSelect.value,
          transition: transitionSelect.value,
          transitionDuration: Number(durationInput.value)
        };
        if (!payload.cameraId || !this.cameraManager.records.has(payload.cameraId)) {
          this.onNotice?.('Kamera cue tidak valid', 'Pilih kamera yang masih tersedia.', 'warning');
          return;
        }
        if (editing) this.cueManager.update(editing.id, payload);
        else this.cueManager.create(payload);
        this.cueFormOpen = false;
        this.editingCueId = null;
        this.renderSidebar();
      });
      form.append(nameInput, timeInput, cameraSelect, transitionSelect, durationInput);
      const formActions = document.createElement('div');
      formActions.className = 'camera-create-actions';
      formActions.append(submit, cancel);
      form.appendChild(formActions);
      section.appendChild(form);
    }

    if (!this.cueManager?.items.length) {
      const empty = document.createElement('p');
      empty.className = 'camera-list-empty';
      empty.textContent = 'Belum ada cue. Aktifkan Sync Timeline untuk menjalankan cue berdasarkan waktu acara.';
      section.appendChild(empty);
    }
    const list = document.createElement('div');
    list.className = 'camera-cue-list';
    this.cueManager?.items.forEach((cue, index) => {
      const camera = this.cameraManager.records.get(cue.cameraId);
      const item = document.createElement('article');
      item.className = 'camera-cue-item';
      const copy = document.createElement('div');
      copy.className = 'camera-list-copy';
      const title = document.createElement('strong');
      title.textContent = `${formatSimulationClock(cue.time)} · ${cue.name}`;
      const meta = document.createElement('small');
      meta.textContent = `${camera?.config.name || 'Kamera terhapus'} · ${cue.transition === 'smooth' ? `Smooth ${cue.transitionDuration.toFixed(1)} dtk` : 'Cut'}`;
      copy.append(title, meta);
      const buttons = document.createElement('div');
      buttons.className = 'camera-list-actions';
      buttons.appendChild(this.iconButton('E', 'Edit camera cue', () => {
        this.editingCueId = cue.id;
        this.cueFormOpen = true;
        this.renderSidebar();
      }));
      buttons.appendChild(this.iconButton('↑', 'Naikkan camera cue', () => this.cueManager.move(cue.id, -1), index === 0));
      buttons.appendChild(this.iconButton('↓', 'Turunkan camera cue', () => this.cueManager.move(cue.id, 1), index === this.cueManager.items.length - 1));
      buttons.appendChild(this.iconButton('×', 'Hapus camera cue', () => {
        this.cueManager.remove(cue.id);
        if (this.editingCueId === cue.id) {
          this.editingCueId = null;
          this.cueFormOpen = false;
        }
      }));
      item.append(copy, buttons);
      list.appendChild(item);
    });
    section.appendChild(list);
    const note = document.createElement('p');
    note.className = 'camera-autosave';
    note.textContent = 'Waktu cue memakai jam acara. Seek maju/mundur hanya menerapkan cue terakhir yang berlaku, tanpa mengulang cue sebelumnya.';
    section.appendChild(note);
    scroll.appendChild(section);
  }

  renderDirector() {
    this.directorBar.replaceChildren();
    const primary = document.createElement('div');
    primary.className = 'director-primary';
    const directorButton = this.button(this.director.active ? 'Editor View' : 'Director', this.director.active ? 'secondary' : 'primary', () => {
      if (this.director.active) this.director.stop();
      else this.director.start();
    });
    primary.appendChild(directorButton);
    const status = document.createElement('span');
    status.className = 'director-status';
    status.textContent = this.director.active
      ? `DIRECTOR · ${this.cameraManager.records.get(this.director.currentId)?.config.name || '—'}`
      : 'EDITOR VIEW';
    primary.appendChild(status);
    primary.appendChild(this.button('Cut', 'secondary', () => this.director.cut(this.cameraManager.activeCameraId), !this.director.active));
    primary.appendChild(this.button('Smooth', 'secondary', () => this.director.smoothTo(this.cameraManager.activeCameraId), !this.director.active));
    primary.appendChild(this.button(this.director.playing && !this.director.paused ? 'Pause' : 'Play Sequence', 'secondary', () => this.director.togglePlayback(), !this.cameraManager.director.sequence.length));
    primary.appendChild(this.button('‹', 'secondary', () => this.director.previousShot(), !this.cameraManager.director.sequence.length));
    primary.appendChild(this.button('›', 'secondary', () => this.director.nextShot(), !this.cameraManager.director.sequence.length));
    this.directorBar.appendChild(primary);

    const durationLabel = document.createElement('label');
    durationLabel.className = 'director-duration';
    durationLabel.innerHTML = '<span>Transisi</span><input type="number" min="0" max="10" step="0.1"><small>dtk</small>';
    const durationInput = durationLabel.querySelector('input');
    durationInput.value = String(this.cameraManager.director.transitionDuration);
    durationInput.addEventListener('change', () => {
      this.cameraManager.setDirector(this.cameraManager.director.sequence, durationInput.valueAsNumber, {
        timelineSync: this.cameraManager.director.timelineSync,
        holdDuration: this.cameraManager.director.holdDuration
      });
    });
    this.directorBar.appendChild(durationLabel);

    const holdLabel = document.createElement('label');
    holdLabel.className = 'director-number';
    holdLabel.innerHTML = '<span>Jeda shot</span><input type="number" min="0.1" max="60" step="0.1"><small>dtk</small>';
    const holdInput = holdLabel.querySelector('input');
    holdInput.value = String(this.cameraManager.director.holdDuration);
    holdInput.addEventListener('change', () => {
      this.cameraManager.setDirector(this.cameraManager.director.sequence, this.cameraManager.director.transitionDuration, {
        timelineSync: this.cameraManager.director.timelineSync,
        holdDuration: holdInput.valueAsNumber
      });
    });
    this.directorBar.appendChild(holdLabel);

    const syncLabel = document.createElement('label');
    syncLabel.className = 'director-check';
    syncLabel.innerHTML = '<input type="checkbox"><span>Sync Timeline</span>';
    syncLabel.querySelector('input').checked = this.cameraManager.director.timelineSync;
    syncLabel.title = 'Gunakan waktu simulasi untuk transisi, sequence, dan camera cue.';
    syncLabel.querySelector('input').addEventListener('change', (event) => {
      this.cameraManager.setDirector(this.cameraManager.director.sequence, this.cameraManager.director.transitionDuration, {
        timelineSync: event.target.checked,
        holdDuration: this.cameraManager.director.holdDuration
      });
    });
    this.directorBar.appendChild(syncLabel);

    const sequence = document.createElement('div');
    sequence.className = 'director-sequence';
    for (const id of this.cameraManager.director.sequence) {
      const record = this.cameraManager.records.get(id);
      if (!record) continue;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = record.config.name;
      chip.title = 'Klik untuk aktivasi, klik kanan untuk menghapus';
      chip.addEventListener('click', () => this.director.smoothTo(id));
      chip.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        this.cameraManager.setDirector(this.cameraManager.director.sequence.filter((entry) => entry !== id));
      });
      sequence.appendChild(chip);
    }
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'sequence-add';
    add.textContent = '+ Shot';
    add.title = 'Tambahkan kamera aktif ke sequence';
    add.addEventListener('click', () => {
      const id = this.cameraManager.activeCameraId;
      if (id) this.cameraManager.setDirector([...this.cameraManager.director.sequence, id]);
    });
    sequence.appendChild(add);
    this.directorBar.appendChild(sequence);

    const secondary = document.createElement('div');
    secondary.className = 'director-secondary';
    secondary.appendChild(this.button(this.monitorVisible ? 'Sembunyikan Monitor' : 'Tampilkan Monitor', 'text', () => {
      this.monitorVisible = !this.monitorVisible;
      this.onMonitorToggle?.(this.monitorVisible);
      this.renderDirector();
    }));
    const path = this.path.record?.config.path;
    if (path) {
      const duration = this.numberField('Durasi', path.duration, 1, 120, 0.5, (value) => this.path.updateSettings({ duration: value }));
      const speed = this.numberField('Speed', path.speed, 0.1, 4, 0.1, (value) => this.path.updateSettings({ speed: value }));
      secondary.append(duration, speed);
      const loop = document.createElement('label');
      loop.className = 'director-check';
      loop.innerHTML = '<input type="checkbox"><span>Loop</span>';
      loop.querySelector('input').checked = path.loop;
      loop.querySelector('input').addEventListener('change', (event) => this.path.updateSettings({ loop: event.target.checked }));
      secondary.appendChild(loop);
      const smooth = document.createElement('label');
      smooth.className = 'director-check';
      smooth.innerHTML = '<input type="checkbox"><span>Smooth</span>';
      smooth.querySelector('input').checked = path.smooth;
      smooth.querySelector('input').addEventListener('change', (event) => this.path.updateSettings({ smooth: event.target.checked }));
      secondary.appendChild(smooth);
      secondary.appendChild(this.button(this.path.playing && !this.path.paused ? 'Pause Path' : 'Play Path', 'text', () => {
        if (this.path.playing && !this.path.paused) this.path.pause();
        else this.path.resume();
      }, this.path.record.config.waypoints.length < 2));
      secondary.appendChild(this.button('Stop Path', 'text', () => this.path.stop()));
    }
    this.directorBar.appendChild(secondary);
  }

  render() {
    this.renderSidebar();
    this.renderDirector();
  }

  select(id) {
    this.cameraManager.select(id);
    this.onSelect?.(id);
  }

  async saveProject() {
    this.cameraManager.save();
    CameraStorage.downloadProject(this.cameraManager.serialize());
    this.onNotice('Proyek kamera disimpan', 'File JSON berisi kamera, sequence, monitor, target, waypoint, dan konfigurasi crowd.', 'success');
  }

  async openProject(file) {
    this.fileInput.value = '';
    if (!file) return;
    try {
      const project = normalizeProject(JSON.parse(await file.text()));
      this.cameraManager.restoreProject(project);
      this.cameraManager.save();
      this.onNotice('Proyek kamera dibuka', `${project.cameras.length} kamera dipulihkan pada model aktif.`, 'success');
    } catch (error) {
      this.onNotice('Proyek kamera gagal dibuka', error.message || 'Format JSON tidak valid.', 'error');
    }
  }

  section(title, meta = '') {
    const section = document.createElement('section');
    section.className = 'camera-ui-section';
    const heading = document.createElement('h3');
    const strong = document.createElement('strong');
    strong.textContent = title;
    heading.appendChild(strong);
    if (meta) {
      const badge = document.createElement('span');
      badge.textContent = meta;
      heading.appendChild(badge);
    }
    section.appendChild(heading);
    return section;
  }

  button(label, variant, onClick, disabled = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${variant}-button camera-ui-button`;
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener('click', onClick);
    return button;
  }

  iconButton(label, title, onClick, disabled = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'camera-icon-button';
    button.textContent = label;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.disabled = disabled;
    button.addEventListener('click', onClick);
    return button;
  }

  selectField(label, options, value, onChange) {
    const wrapper = document.createElement('label');
    wrapper.className = 'camera-select-field';
    const title = document.createElement('span');
    title.textContent = label;
    const select = document.createElement('select');
    select.className = 'camera-ui-input';
    for (const option of options) {
      const element = document.createElement('option');
      element.value = option.id;
      element.textContent = option.name;
      select.appendChild(element);
    }
    select.value = value;
    select.addEventListener('change', () => onChange(select.value));
    wrapper.append(title, select);
    return wrapper;
  }

  numberField(label, value, min, max, step, onChange) {
    const wrapper = document.createElement('label');
    wrapper.className = 'director-number';
    wrapper.innerHTML = `<span>${label}</span><input type="number" min="${min}" max="${max}" step="${step}">`;
    const input = wrapper.querySelector('input');
    input.value = String(value);
    input.addEventListener('change', () => {
      if (Number.isFinite(input.valueAsNumber)) onChange(input.valueAsNumber);
    });
    return wrapper;
  }
}
