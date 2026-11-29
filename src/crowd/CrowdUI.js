import { CHARACTER_ROLES } from './CharacterManager.js';
import { EVENT_FLOW_TEMPLATES } from './EventFlowManager.js';
import { SCHEDULE_ACTIONS, formatSimulationClock, parseSimulationClock } from './EventScheduleManager.js';

export class CrowdUI {
  constructor({ container, manager, onNotice }) {
    this.container = container;
    this.manager = manager;
    this.onNotice = onNotice;
    this.selectedSeatingAreaId = null;
    this.selectedScheduleId = null;
    this.selectedDensityAreaId = null;
    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = '.glb,model/gltf-binary';
    this.fileInput.hidden = true;
    this.fileInput.addEventListener('change', () => {
      const file = this.fileInput.files?.[0];
      this.fileInput.value = '';
      if (file) manager.importCharacter(file);
    });
    container.appendChild(this.fileInput);
    this.render();
  }

  render() {
    const previousScroll = this.container.querySelector('.crowd-sidebar-scroll')?.scrollTop || 0;
    const scroll = document.createElement('div');
    scroll.className = 'crowd-sidebar-scroll';
    const manager = this.manager;
    const characters = manager.characterManager.list;
    const selected = manager.characterManager.selectedRecord;
    const assets = manager.characterLoader.assets;

    const library = this.section('CHARACTER LIBRARY', `${assets.length} aset`);
    const actions = document.createElement('div');
    actions.className = 'crowd-action-row';
    actions.appendChild(this.button('Impor GLB', 'primary-button camera-ui-button', () => this.fileInput.click()));
    actions.appendChild(this.button('Placeholder', 'secondary-button camera-ui-button', () => manager.addPlaceholder()));
    library.appendChild(actions);
    const hint = document.createElement('p');
    hint.className = 'crowd-ui-hint';
    hint.textContent = 'Placeholder hanya untuk pengecekan layout. Ganti dengan GLB manusia berskeletal sebelum produksi.';
    library.appendChild(hint);

    if (assets.length) {
      const assetList = document.createElement('div');
      assetList.className = 'crowd-asset-list';
      for (const asset of assets) {
        const item = document.createElement('div');
        item.className = 'crowd-asset-item';
        const title = document.createElement('strong');
        title.textContent = asset.name;
        const detail = document.createElement('span');
        const diagnostics = manager.characterLoader.getDiagnostics(asset);
        detail.textContent = `${diagnostics.format} · ${diagnostics.status.toUpperCase()} · ${diagnostics.meshCount} mesh · ${diagnostics.skinnedMeshCount} SkinnedMesh · ${diagnostics.boneCount} bone`;
        const clips = document.createElement('span');
        clips.textContent = `Clip: ${diagnostics.clips.map((clip) => clip.name).join(', ') || 'tidak ada'} · Idle ${diagnostics.idle ? 'ada' : 'tidak'} / Walking ${diagnostics.walking ? 'ada' : 'tidak'} / Running ${diagnostics.running ? 'ada' : 'tidak'} / Sitting ${diagnostics.sitting ? 'ada' : 'tidak'}`;
        clips.title = clips.textContent;
        item.append(title, detail, clips);
        const missingKinds = [
          ['Idle', diagnostics.idle],
          ['Walking', diagnostics.walking],
          ['Running', diagnostics.running],
          ['Sitting', diagnostics.sitting]
        ].filter(([, available]) => !available).map(([kind]) => kind);
        if (missingKinds.length) {
          const warning = document.createElement('span');
          warning.className = 'crowd-ui-warning';
          warning.textContent = `Animasi belum tersedia: ${missingKinds.join(', ')}.`;
          item.appendChild(warning);
        }
        if (asset.status === 'missing') {
          const relinkInput = document.createElement('input');
          relinkInput.type = 'file';
          relinkInput.accept = '.glb,model/gltf-binary';
          relinkInput.hidden = true;
          relinkInput.addEventListener('change', () => {
            const file = relinkInput.files?.[0];
            if (file) manager.relinkAsset(asset.id, file);
          });
          const relink = this.button('Relink GLB', 'secondary-button camera-ui-button', () => relinkInput.click());
          item.append(relinkInput, relink);
          const missing = document.createElement('span');
          missing.className = 'crowd-ui-warning';
          missing.textContent = asset.missingReason;
          item.appendChild(missing);
        }
        assetList.appendChild(item);
      }
      library.appendChild(assetList);
    }
    scroll.appendChild(library);

    const countSection = this.section('JUMLAH KARAKTER', `maks ${manager.maxCharacters}`);
    const quickCounts = document.createElement('div');
    quickCounts.className = 'crowd-action-row';
    for (const count of [5, 10, 25, 50, 100]) {
      const button = this.button(String(count), 'secondary-button camera-ui-button', () => manager.setCharacterCount(count));
      button.disabled = count > manager.maxCharacters;
      button.title = `Atur total karakter menjadi ${count}`;
      quickCounts.appendChild(button);
    }
    countSection.appendChild(quickCounts);
    const customCount = document.createElement('div');
    customCount.className = 'crowd-action-row';
    const countInput = document.createElement('input');
    countInput.type = 'number';
    countInput.min = 0;
    countInput.max = manager.maxCharacters;
    countInput.step = 1;
    countInput.value = characters.length;
    countInput.className = 'camera-ui-input';
    countInput.setAttribute('aria-label', 'Jumlah karakter khusus');
    const applyCount = this.button('Terapkan', 'secondary-button camera-ui-button', () => manager.setCharacterCount(countInput.value));
    customCount.append(countInput, applyCount);
    countSection.appendChild(customCount);
    const countHint = document.createElement('p');
    countHint.className = 'crowd-ui-hint';
    countHint.textContent = 'Mengatur total karakter. Aset skeletal yang sama digunakan bersama agar geometry dan material tidak digandakan.';
    countSection.appendChild(countHint);
    scroll.appendChild(countSection);
    this.appendQualitySection(scroll);
    this.appendTimelineSection(scroll);
    this.appendScheduleSection(scroll);

    const characterSection = this.section('CHARACTER LIST', `${characters.length} karakter`);
    const characterList = document.createElement('div');
    characterList.className = 'crowd-character-list';
    if (!characters.length) {
      const empty = document.createElement('p');
      empty.className = 'crowd-ui-hint';
      empty.textContent = 'Belum ada karakter. Impor GLB atau tambahkan placeholder.';
      characterList.appendChild(empty);
    }
    for (const record of characters) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `crowd-character-item${record.id === manager.characterManager.selectedId ? ' is-selected' : ''}`;
      const name = document.createElement('strong');
      name.textContent = record.name;
      const detail = document.createElement('span');
      detail.textContent = `${manager.characterManager.roleName(record.role)} · ${record.missingAsset ? 'MISSING ASSET' : record.placeholder ? 'PLACEHOLDER' : record.assetName} · ${record.visible ? record.agent.state : 'hidden'}`;
      button.append(name, detail);
      button.addEventListener('click', () => manager.selectCharacter(record.id));
      characterList.appendChild(button);
    }
    characterSection.appendChild(characterList);
    scroll.appendChild(characterSection);

    const navigation = manager.navigation;
    const navStats = navigation.pathfinder.stats;
    const waypoints = navigation.waypoints.list;
    const selectedWaypoint = navigation.waypoints.records.get(navigation.waypoints.selectedId);
    const navSection = this.section('NAVIGASI & WAYPOINT', `${navStats.walkable} sel bebas`);
    const navActions = document.createElement('div');
    navActions.className = 'crowd-action-row';
    navActions.appendChild(this.button('Rebuild grid', 'secondary-button camera-ui-button', () => manager.rebuildNavigation()));
    navActions.appendChild(this.button(navigation.showGrid ? 'Grid: ON' : 'Grid: OFF', 'secondary-button camera-ui-button', () => manager.setGridVisible(!navigation.showGrid)));
    navActions.appendChild(this.button(navigation.showPaths ? 'Rute: ON' : 'Rute: OFF', 'secondary-button camera-ui-button', () => manager.setPathsVisible(!navigation.showPaths)));
    navSection.appendChild(navActions);
    navSection.appendChild(this.selectField('Mode semua karakter', [
      { id: 'astar', name: 'A* grid' },
      { id: 'manual', name: 'Waypoint berarah' },
      { id: 'direct', name: 'Langsung' }
    ], navigation.defaultMode, (value) => manager.setNavigationMode(value)));
    const navHint = document.createElement('p');
    navHint.className = 'crowd-ui-hint';
    navHint.textContent = `${navStats.cols} × ${navStats.rows} sel · ${navStats.blocked} terhalang · build ${navigation.lastBuildMs} ms. Grid mengikuti collision model dan radius karakter.`;
    navSection.appendChild(navHint);

    const waypointActions = document.createElement('div');
    waypointActions.className = 'crowd-action-row';
    waypointActions.appendChild(this.button('Tambah di scene', 'primary-button camera-ui-button', () => manager.setWaypointPlacement('waypoint')));
    waypointActions.appendChild(this.button('Hubungkan', 'secondary-button camera-ui-button', () => manager.setWaypointPlacement('connect')));
    waypointActions.appendChild(this.button('Hapus WP', 'secondary-button camera-ui-button', () => {
      if (selectedWaypoint) manager.removeWaypoint(selectedWaypoint.id);
    }));
    navSection.appendChild(waypointActions);
    if (waypoints.length) {
      const waypointOptions = waypoints.map((record) => ({ id: record.id, name: `${record.name} · ${record.connections.size} koneksi` }));
      navSection.appendChild(this.selectField('Waypoint terpilih', waypointOptions, selectedWaypoint?.id || waypoints[0].id, (value) => manager.selectWaypoint(value)));
    } else {
      const emptyWaypoints = document.createElement('p');
      emptyWaypoints.className = 'crowd-ui-hint';
      emptyWaypoints.textContent = 'Belum ada waypoint. Klik “Tambah di scene”, lalu klik permukaan/lantai.';
      navSection.appendChild(emptyWaypoints);
    }
    if (selectedWaypoint) {
      navSection.appendChild(this.textField('Nama waypoint', selectedWaypoint.name, (value) => {
        manager.updateWaypoint(selectedWaypoint.id, { name: value });
      }));
      const waypointGrid = document.createElement('div');
      waypointGrid.className = 'crowd-form-grid';
      for (let axis = 0; axis < 3; axis += 1) {
        waypointGrid.appendChild(this.numberField(`WP ${['X', 'Y', 'Z'][axis]}`, selectedWaypoint.position.getComponent(axis), -1000, 1000, 0.1, (value) => {
          const position = selectedWaypoint.position.toArray();
          position[axis] = value;
          manager.updateWaypoint(selectedWaypoint.id, { position });
        }));
      }
      navSection.appendChild(waypointGrid);
      const connections = [...selectedWaypoint.connections.entries()].map(([id, speed]) => {
        const target = navigation.waypoints.records.get(id);
        return `${target?.name || id} (${speed.toFixed(1)} m/s)`;
      });
      const connectionHint = document.createElement('p');
      connectionHint.className = 'crowd-ui-hint';
      connectionHint.textContent = connections.length ? `Keluar ke: ${connections.join(', ')}` : 'Belum ada koneksi keluar. Arah panah menunjukkan jalur yang diizinkan.';
      navSection.appendChild(connectionHint);
    }
    if (navigation.placementMode) {
      const placement = document.createElement('p');
      placement.className = 'crowd-ui-warning';
      placement.textContent = navigation.placementMode === 'connect'
        ? 'Klik waypoint tujuan untuk membuat koneksi berarah dari waypoint terpilih.'
        : navigation.placementMode === 'destination'
          ? 'Klik scene untuk mengatur tujuan karakter terpilih.'
          : 'Klik scene untuk menambahkan waypoint pada permukaan/lantai.';
      navSection.appendChild(placement);
    }
    scroll.appendChild(navSection);
    this.appendSeatingSection(scroll);
    this.appendDensitySection(scroll);
    this.appendEventFlowSection(scroll);

    if (selected) {
      const properties = this.section('CHARACTER PROPERTIES', selected.missingAsset ? 'MISSING ASSET' : selected.placeholder ? 'PLACEHOLDER' : 'SKELETAL');
      const characterActions = document.createElement('div');
      characterActions.className = 'crowd-action-row';
      characterActions.appendChild(this.button('Duplikasi', 'secondary-button camera-ui-button', () => manager.duplicateSelected()));
      characterActions.appendChild(this.button(selected.visible ? 'Sembunyikan' : 'Tampilkan', 'secondary-button camera-ui-button', () => manager.toggleSelectedVisibility()));
      characterActions.appendChild(this.button('Hapus', 'secondary-button camera-ui-button', () => manager.removeSelected()));
      properties.appendChild(characterActions);
      properties.appendChild(this.textField('Nama', selected.name, (value) => {
        manager.updateSelected({ name: value });
      }));
      properties.appendChild(this.selectField('Role', CHARACTER_ROLES, selected.role, (value) => {
        manager.updateSelected({ role: value });
      }));
      const dimensions = document.createElement('div');
      dimensions.className = 'crowd-form-grid';
      dimensions.appendChild(this.numberField('Tinggi (m)', selected.height, 0.5, 3, 0.05, (value) => {
        manager.updateSelected({ height: value });
      }));
      dimensions.appendChild(this.numberField('Skala', selected.scale, 0.05, 10, 0.01, (value) => {
        manager.updateSelected({ scale: value });
      }));
      dimensions.appendChild(this.numberField('Orientasi (°)', selected.rotationY, -360, 360, 1, (value) => {
        manager.updateSelected({ rotationY: value });
      }));
      dimensions.appendChild(this.numberField('Skala waktu animasi', selected.animationSpeed, 0, 4, 0.1, (value) => {
        manager.updateSelected({ animationSpeed: value });
      }));
      properties.appendChild(dimensions);

      const movement = document.createElement('div');
      movement.className = 'crowd-form-grid';
      movement.appendChild(this.selectField('Perilaku', [
        { id: 'idle', name: 'Idle / diam' },
        { id: 'go-to-destination', name: 'Menuju tujuan' },
        { id: 'run-to-destination', name: 'Berlari menuju tujuan' }
      ], selected.behavior, (value) => manager.updateSelected({ behavior: value })));
      movement.appendChild(this.numberField('Kecepatan (m/s)', selected.walkingSpeed, 0.1, 8, 0.1, (value) => {
        manager.updateSelected({ walkingSpeed: value });
      }));
      properties.appendChild(movement);

      const navigationSection = this.section('NAVIGASI KARAKTER', selected.navigation?.status || 'idle');
      const navigationMode = this.selectField('Mode navigasi', [
        { id: 'astar', name: 'A* grid + obstacle' },
        { id: 'manual', name: 'Waypoint berarah' },
        { id: 'direct', name: 'Langsung (tanpa path)' }
      ], selected.navigationMode || 'astar', (value) => manager.updateSelected({ navigationMode: value }));
      navigationSection.appendChild(navigationMode);
      const navigationActions = document.createElement('div');
      navigationActions.className = 'crowd-action-row';
      navigationActions.appendChild(this.button('Hitung ulang rute', 'secondary-button camera-ui-button', () => {
        manager.navigation.planForRecord(selected);
      }));
      navigationActions.appendChild(this.button('Pilih tujuan di scene', 'secondary-button camera-ui-button', () => manager.setWaypointPlacement('destination')));
      navigationSection.appendChild(navigationActions);
      const routeHint = document.createElement('p');
      routeHint.className = (selected.navigation?.status === 'route_invalid' || selected.agent.state === 'route_invalid')
        ? 'crowd-ui-warning'
        : 'crowd-ui-hint';
      routeHint.textContent = selected.navigation?.reason || `${selected.navigation?.points || 0} titik rute aktif · ${selected.agent.pathIndex} / ${Math.max(0, selected.agent.path.length - 1)} waypoint perjalanan.`;
      navigationSection.appendChild(routeHint);
      properties.appendChild(navigationSection);

      const positionGrid = document.createElement('div');
      positionGrid.className = 'crowd-form-grid';
      const updatePosition = (axis, value) => {
        const position = selected.position.toArray();
        position[axis] = value;
        manager.updateSelected({ position });
      };
      positionGrid.appendChild(this.numberField('Posisi X', selected.position.x, -1000, 1000, 0.1, (value) => updatePosition(0, value)));
      positionGrid.appendChild(this.numberField('Posisi Y', selected.position.y, -1000, 1000, 0.1, (value) => updatePosition(1, value)));
      positionGrid.appendChild(this.numberField('Posisi Z', selected.position.z, -1000, 1000, 0.1, (value) => updatePosition(2, value)));
      properties.appendChild(positionGrid);

      const destinationGrid = document.createElement('div');
      destinationGrid.className = 'crowd-form-grid';
      const updateDestination = (axis, value) => {
        const destination = selected.destination.toArray();
        destination[axis] = value;
        manager.updateSelected({ destination, behavior: 'go-to-destination' });
      };
      destinationGrid.appendChild(this.numberField('Tujuan X', selected.destination.x, -1000, 1000, 0.1, (value) => updateDestination(0, value)));
      destinationGrid.appendChild(this.numberField('Tujuan Y', selected.destination.y, -1000, 1000, 0.1, (value) => updateDestination(1, value)));
      destinationGrid.appendChild(this.numberField('Tujuan Z', selected.destination.z, -1000, 1000, 0.1, (value) => updateDestination(2, value)));
      properties.appendChild(destinationGrid);
      if (selected.agent.state === 'blocked') {
        const blocked = document.createElement('p');
        blocked.className = 'crowd-ui-warning';
        blocked.textContent = `Gerakan dihentikan sementara karena obstacle.${selected.navigation?.reason ? ` ${selected.navigation.reason}` : ' Coba hitung ulang rute atau pilih mode waypoint.'}`;
        properties.appendChild(blocked);
      }

      const availableKinds = new Set(selected.animator.clips.map((clip) => clip.kind));
      const animationOptions = [
        { id: 'idle', name: 'Idle', kind: 'idle' },
        { id: 'walking', name: 'Walking', kind: 'walking' },
        { id: 'running', name: 'Running', kind: 'running' },
        { id: 'standing', name: 'Standing', kind: 'standing' },
        { id: 'sitting', name: 'Sitting', kind: 'sitting' },
        { id: 'turning', name: 'Turning', kind: 'turning' },
        { id: 'waving', name: 'Waving', kind: 'waving' }
      ].filter((option) => availableKinds.has(option.kind));
      for (const clip of selected.animator.clips) {
        if (!animationOptions.some((option) => option.id === clip.name)) {
          animationOptions.push({ id: clip.name, name: `${clip.name} · ${clip.kind}` });
        }
      }
      const animationField = this.selectField('Animasi', animationOptions, selected.animator.currentClip || 'idle', (value) => {
        manager.updateSelected({ animation: value });
      });
      animationField.querySelector('select').disabled = selected.animator.clips.length === 0;
      properties.appendChild(animationField);
      if (selected.animator.fallback) {
        const fallback = document.createElement('p');
        fallback.className = 'crowd-ui-warning';
        fallback.textContent = selected.animator.fallback;
        properties.appendChild(fallback);
      }
      if (selected.missingAsset) {
        const missing = document.createElement('p');
        missing.className = 'crowd-ui-warning';
        missing.textContent = 'File GLB aset ini tidak tersedia. Karakter ditampilkan sebagai placeholder jujur; gunakan Relink GLB pada Character Library untuk memulihkan model dan animasi.';
        properties.appendChild(missing);
      } else if (selected.placeholder) {
        const placeholder = document.createElement('p');
        placeholder.className = 'crowd-ui-warning';
        placeholder.textContent = 'Placeholder tidak memiliki skeletal animation. Impor GLB karakter untuk mengaktifkan animasi.';
        properties.appendChild(placeholder);
      } else {
        properties.appendChild(this.selectField('Ganti model', assets.filter((asset) => asset.status === 'ready').map((asset) => ({ id: asset.id, name: asset.name })), selected.assetId, (value) => {
          manager.replaceSelectedModel(value);
        }));
      }
      scroll.appendChild(properties);
    }

    const license = this.section('LISENSI ASET');
    const licenseText = document.createElement('p');
    licenseText.className = 'crowd-ui-hint';
    licenseText.textContent = 'Gunakan GLB dengan lisensi yang mengizinkan penggunaan dan distribusi proyek. Referensi file disimpan tanpa menyalin isi aset.';
    license.appendChild(licenseText);
    scroll.appendChild(license);

    this.container.replaceChildren(scroll, this.fileInput);
    scroll.scrollTop = previousScroll;
  }

  appendQualitySection(scroll) {
    const section = this.section('KUALITAS VISUAL CROWD', this.manager.visualQuality.toUpperCase());
    section.appendChild(this.selectField('Kualitas visual', [
      { id: 'high', name: 'High — animasi dan shadow penuh' },
      { id: 'medium', name: 'Medium — animasi jarak menengah, tanpa shadow' },
      { id: 'low', name: 'Low — LOD dekat, tanpa shadow' }
    ], this.manager.visualQuality, (value) => this.manager.setCrowdVisualQuality(value)));
    const hint = document.createElement('p');
    hint.className = 'crowd-ui-hint';
    hint.textContent = 'Hanya memengaruhi animasi, jarak update, dan shadow. Logika simulasi, jumlah karakter, visibilitas, dan hasil Timeline tidak berubah.';
    section.appendChild(hint);
    scroll.appendChild(section);
  }

  appendTimelineSection(scroll) {
    const manager = this.manager;
    const timeline = manager.timeline;
    const section = this.section('TIMELINE SIMULATION', timeline.status.toUpperCase());
    const playback = document.createElement('div');
    playback.className = 'crowd-action-row';
    const play = this.button('Play Simulation', 'primary-button camera-ui-button', () => manager.playTimeline());
    play.disabled = timeline.playing || timeline.status === 'seeking';
    const pause = this.button('Pause', 'secondary-button camera-ui-button', () => manager.pauseTimeline());
    pause.disabled = !timeline.playing;
    const resume = this.button('Resume', 'secondary-button camera-ui-button', () => manager.resumeTimeline());
    resume.disabled = !['paused', 'stopped'].includes(timeline.status) || timeline.status === 'seeking';
    const stop = this.button('Stop', 'secondary-button camera-ui-button', () => manager.stopTimeline());
    stop.disabled = !['running', 'paused', 'seeking'].includes(timeline.status);
    const reset = this.button('Reset', 'secondary-button camera-ui-button', () => manager.resetTimeline());
    reset.disabled = timeline.status === 'seeking';
    const rewind = this.button('Ke waktu awal', 'secondary-button camera-ui-button', () => manager.seekTimeline(0));
    rewind.disabled = timeline.status === 'seeking';
    playback.append(play, pause, resume, stop, reset, rewind);
    section.appendChild(playback);

    const sliderField = document.createElement('label');
    sliderField.className = 'crowd-field';
    const sliderTitle = document.createElement('span');
    sliderTitle.textContent = `${timeline.clockText} · ${timeline.time.toFixed(1)} / ${timeline.duration.toFixed(0)} dtk`;
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.id = 'timeline-slider';
    slider.min = 0;
    slider.max = timeline.duration;
    slider.step = 0.1;
    slider.value = timeline.time;
    slider.setAttribute('aria-label', 'Waktu simulasi');
    slider.addEventListener('change', () => manager.seekTimeline(Number(slider.value)));
    sliderField.append(sliderTitle, slider);
    section.appendChild(sliderField);

    const settings = document.createElement('div');
    settings.className = 'crowd-form-grid';
    settings.appendChild(this.numberField('Durasi acara (menit)', timeline.duration / 60, 1, 1440, 1, (value) => manager.setTimelineDuration(value * 60)));
    settings.appendChild(this.selectField('Kecepatan simulasi', [1, 2, 5, 10, 30].map((speed) => ({ id: String(speed), name: `${speed}x` })), String(timeline.speed), (value) => manager.setTimelineSpeed(Number(value))));
    section.appendChild(settings);
    section.appendChild(this.textField('Jam mulai acara', formatSimulationClock(timeline.startClock), (value) => {
      const parsed = parseSimulationClock(value);
      if (parsed === null) this.onNotice('Waktu tidak valid', 'Gunakan format HH:MM, misalnya 07:00.', 'warning');
      else manager.setTimelineStartClock(parsed);
    }));
    const hint = document.createElement('p');
    hint.className = 'crowd-ui-hint';
    hint.textContent = manager.seekProgress?.active
      ? `Membangun ulang simulasi hingga ${manager.seekProgress.target.toFixed(1)} dtk · ${Math.round(manager.seekProgress.progress * 100)}%`
      : 'Seek memakai replay langkah tetap dari kondisi awal agar posisi karakter tidak berpindah acak. Waktu simulasi terpisah dari waktu nyata.';
    section.appendChild(hint);
    scroll.appendChild(section);
  }

  appendScheduleSection(scroll) {
    const manager = this.manager;
    const schedule = manager.schedule;
    const items = schedule.items;
    if (!items.some((item) => item.id === this.selectedScheduleId)) this.selectedScheduleId = items[0]?.id || null;
    const selected = items.find((item) => item.id === this.selectedScheduleId) || null;
    const section = this.section('EVENT SCHEDULE', `${items.length} kegiatan`);
    const actions = document.createElement('div');
    actions.className = 'crowd-action-row';
    actions.appendChild(this.button('Tambah jadwal', 'primary-button camera-ui-button', () => {
      const lastTime = items.at(-1)?.time || 0;
      const created = manager.createSchedule({ name: 'Kegiatan baru', time: Math.min(manager.timeline.duration, lastTime + 900), action: 'none', targetId: '' });
      if (created) {
        this.selectedScheduleId = created.id;
        this.render();
      }
    }));
    section.appendChild(actions);
    const hint = document.createElement('p');
    hint.className = 'crowd-ui-hint';
    hint.textContent = 'Setiap jadwal memiliki status eksekusi dan hanya dipicu sekali. Urutan tombol Naik/Turun menentukan prioritas saat waktu sama.';
    section.appendChild(hint);

    const list = document.createElement('div');
    list.className = 'crowd-schedule-list';
    for (const [index, item] of items.entries()) {
      const card = document.createElement('article');
      card.className = `crowd-schedule-item${item.id === selected?.id ? ' is-selected' : ''}`;
      const header = document.createElement('div');
      header.className = 'crowd-schedule-header';
      const title = document.createElement('strong');
      title.textContent = `${formatSimulationClock(manager.timeline.startClock + item.time)} — ${item.name}`;
      const status = document.createElement('span');
      status.textContent = item.status;
      header.append(title, status);
      card.appendChild(header);
      card.addEventListener('click', (event) => {
        if (event.target.closest('button,input,select,label')) return;
        this.selectedScheduleId = item.id;
        this.render();
      });
      card.appendChild(this.textField('Nama kegiatan', item.name, (value) => manager.updateSchedule(item.id, { name: value })));
      card.appendChild(this.textField('Waktu (HH:MM)', formatSimulationClock(manager.timeline.startClock + item.time), (value) => {
        const clock = parseSimulationClock(value);
        if (clock === null) {
          this.onNotice('Waktu tidak valid', 'Gunakan format HH:MM, misalnya 07:15.', 'warning');
          return;
        }
        const offset = ((clock - manager.timeline.startClock) % 86400 + 86400) % 86400;
        manager.updateSchedule(item.id, { time: offset });
      }));
      card.appendChild(this.selectField('Aksi jadwal', SCHEDULE_ACTIONS, item.action, (value) => manager.updateSchedule(item.id, { action: value, targetId: '' })));
      let targetOptions = [];
      if (item.action === 'play-flow') targetOptions = manager.eventFlow.flows.map((flow) => ({ id: flow.id, name: flow.name }));
      else if (item.action === 'seat-all') targetOptions = manager.seating.areas.map((area) => ({ id: area.id, name: area.name }));
      else if (item.action === 'go-waypoint') targetOptions = manager.navigation.waypoints.list.map((waypoint) => ({ id: waypoint.id, name: waypoint.name }));
      if (targetOptions.length) {
        card.appendChild(this.selectField('Target aksi', [{ id: '', name: 'Pilih target' }, ...targetOptions], item.targetId, (value) => manager.updateSchedule(item.id, { targetId: value })));
      }
      if (item.lastResult) {
        const result = document.createElement('p');
        result.className = item.status === 'skipped' ? 'crowd-ui-warning' : 'crowd-ui-hint';
        result.textContent = item.lastResult;
        card.appendChild(result);
      }
      const controls = document.createElement('div');
      controls.className = 'crowd-action-row';
      const up = this.button('Naik', 'secondary-button camera-ui-button', () => manager.moveSchedule(item.id, -1));
      up.disabled = index === 0;
      const down = this.button('Turun', 'secondary-button camera-ui-button', () => manager.moveSchedule(item.id, 1));
      down.disabled = index === items.length - 1;
      const remove = this.button('Hapus', 'secondary-button camera-ui-button', () => manager.removeSchedule(item.id));
      controls.append(up, down, remove);
      card.appendChild(controls);
      list.appendChild(card);
    }
    section.appendChild(list);
    scroll.appendChild(section);
  }

  appendSeatingSection(scroll) {
    const manager = this.manager;
    const seating = manager.seating;
    const areas = seating.areas;
    const stats = seating.stats;
    if (!areas.some((area) => area.id === this.selectedSeatingAreaId)) this.selectedSeatingAreaId = areas[0]?.id || null;
    const area = areas.find((entry) => entry.id === this.selectedSeatingAreaId) || null;
    const characters = manager.characterManager.list;
    const selectedCharacter = manager.characterManager.selectedRecord;
    const section = this.section('SEATING AREA', `${stats.free} kursi kosong`);
    const actions = document.createElement('div');
    actions.className = 'crowd-action-row';
    actions.appendChild(this.button('Scan ulang', 'secondary-button camera-ui-button', () => manager.rebuildSeating()));
    actions.appendChild(this.button('Tambah karpet', 'primary-button camera-ui-button', () => {
      const created = manager.addSeatingArea({ name: 'Area karpet baru' });
      if (created) {
        this.selectedSeatingAreaId = created.id;
        this.render();
      }
    }));
    actions.appendChild(this.button(seating.showPoints ? 'Titik: ON' : 'Titik: OFF', 'secondary-button camera-ui-button', () => manager.setSeatingPointsVisible(!seating.showPoints)));
    section.appendChild(actions);
    const summary = document.createElement('p');
    summary.className = 'crowd-ui-hint';
    summary.textContent = `${stats.points} titik duduk · ${stats.occupied} terisi · ${stats.free} kosong. Kursi dikenali dari nama/geometri; area karpet dibatasi pada bounds.`;
    section.appendChild(summary);
    if (areas.length) {
      section.appendChild(this.selectField('Area tempat duduk', areas.map((entry) => ({
        id: entry.id,
        name: `${entry.name} · ${entry.type === 'chairs' ? 'kursi' : 'karpet'}`
      })), area.id, (value) => {
        this.selectedSeatingAreaId = value;
        this.render();
      }));
    }
    if (area) {
      section.appendChild(this.textField('Nama area', area.name, (value) => manager.updateSeatingArea(area.id, { name: value })));
      section.appendChild(this.selectField('Status area', [
        { id: 'enabled', name: 'Aktif' },
        { id: 'disabled', name: 'Nonaktif' }
      ], area.enabled ? 'enabled' : 'disabled', (value) => manager.updateSeatingArea(area.id, { enabled: value === 'enabled' })));
      if (area.type === 'carpet') {
        const areaGrid = document.createElement('div');
        areaGrid.className = 'crowd-form-grid';
        areaGrid.appendChild(this.numberField('Lebar (m)', area.width, 0.5, 60, 0.1, (value) => manager.updateSeatingArea(area.id, { width: value })));
        areaGrid.appendChild(this.numberField('Kedalaman (m)', area.depth, 0.5, 60, 0.1, (value) => manager.updateSeatingArea(area.id, { depth: value })));
        areaGrid.appendChild(this.numberField('Baris', area.rows, 0, 100, 1, (value) => manager.updateSeatingArea(area.id, { rows: value })));
        areaGrid.appendChild(this.numberField('Kolom', area.cols, 0, 100, 1, (value) => manager.updateSeatingArea(area.id, { cols: value })));
        areaGrid.appendChild(this.numberField('Jarak (m)', area.spacing, 0.35, 5, 0.05, (value) => manager.updateSeatingArea(area.id, { spacing: value })));
        areaGrid.appendChild(this.numberField('Kapasitas', area.capacity, 0, 512, 1, (value) => manager.updateSeatingArea(area.id, { capacity: value })));
        areaGrid.appendChild(this.numberField('Arah hadap (°)', area.facing, -360, 360, 1, (value) => manager.updateSeatingArea(area.id, { facing: value })));
        section.appendChild(areaGrid);
        const centerGrid = document.createElement('div');
        centerGrid.className = 'crowd-form-grid';
        for (let axis = 0; axis < 3; axis += 1) {
          centerGrid.appendChild(this.numberField(`Pusat ${['X', 'Y', 'Z'][axis]}`, area.center.getComponent(axis), -1000, 1000, 0.1, (value) => {
            const center = area.center.toArray();
            center[axis] = value;
            manager.updateSeatingArea(area.id, { center });
          }));
        }
        section.appendChild(centerGrid);
        section.appendChild(this.button('Hapus area karpet', 'secondary-button camera-ui-button', () => manager.removeSeatingArea(area.id)));
      } else {
        const chairHint = document.createElement('p');
        chairHint.className = 'crowd-ui-hint';
        chairHint.textContent = 'Area kursi dibuat otomatis dari model. Nonaktifkan area atau gunakan area karpet untuk layout tambahan.';
        section.appendChild(chairHint);
      }
    }
    const assignActions = document.createElement('div');
    assignActions.className = 'crowd-action-row';
    const assignSelected = this.button('Dudukkan terpilih', 'secondary-button camera-ui-button', () => manager.assignSelectedSeat(area?.id || ''));
    assignSelected.disabled = !selectedCharacter;
    const assignAll = this.button('Dudukkan semua', 'primary-button camera-ui-button', () => manager.assignAllSeats(area?.id || ''));
    assignAll.disabled = !characters.length;
    const release = this.button('Lepas kursi', 'secondary-button camera-ui-button', () => manager.releaseSelectedSeat());
    release.disabled = !selectedCharacter?.seating;
    assignActions.append(assignSelected, assignAll, release);
    section.appendChild(assignActions);
    if (selectedCharacter?.seating) {
      const seatingState = document.createElement('p');
      seatingState.className = selectedCharacter.seating.fallback ? 'crowd-ui-warning' : 'crowd-ui-hint';
      seatingState.textContent = `${selectedCharacter.name}: ${selectedCharacter.seating.status}${selectedCharacter.seating.fallback ? ` · ${selectedCharacter.seating.fallback}` : ''}`;
      section.appendChild(seatingState);
    } else if (selectedCharacter?.seatingRecovery) {
      const recoveryState = document.createElement('p');
      recoveryState.className = 'crowd-ui-warning';
      recoveryState.textContent = `${selectedCharacter.name}: ${selectedCharacter.seatingRecovery.status} · ${selectedCharacter.seatingRecovery.reason}`;
      section.appendChild(recoveryState);
    }
    scroll.appendChild(section);
  }

  appendDensitySection(scroll) {
    const manager = this.manager;
    const density = manager.density;
    const analysis = density.analysis || density.refresh();
    const section = this.section('CROWD DENSITY', analysis.warningCount ? `${analysis.warningCount} peringatan` : 'Normal');
    const stats = document.createElement('div');
    stats.className = 'crowd-stat-grid';
    const cards = [
      ['Total karakter', analysis.total],
      ['Berjalan', analysis.walking],
      ['Duduk', analysis.seated],
      ['Menunggu', analysis.waiting],
      ['Kapasitas kursi', analysis.seatingCapacity],
      ['Kursi terisi', analysis.chairsOccupied],
      ['Karpet terisi', analysis.carpetOccupied],
      ['Keterisian', `${analysis.fillPercent.toFixed(1)}%`],
      ['Bergerak / diam', `${analysis.moving} / ${analysis.stationary}`],
      ['Area terpadat', analysis.densest?.name || '—']
    ];
    for (const [label, value] of cards) {
      const card = document.createElement('div');
      card.className = 'crowd-stat-card';
      const title = document.createElement('span');
      title.textContent = label;
      const strong = document.createElement('strong');
      strong.textContent = String(value);
      card.append(title, strong);
      stats.appendChild(card);
    }
    section.appendChild(stats);

    const areaList = document.createElement('div');
    areaList.className = 'crowd-density-area-list';
    for (const area of density.areas) {
      const count = analysis.areaCounts[area.id] || 0;
      const percentage = area.capacity ? count / area.capacity * 100 : 0;
      const status = density.statusFor(count, area.capacity);
      const row = document.createElement('div');
      row.className = `crowd-density-area is-${status}${area.id === this.selectedDensityAreaId ? ' is-selected' : ''}`;
      row.addEventListener('click', (event) => {
        if (event.target.closest('button,input,select,label')) return;
        this.selectedDensityAreaId = area.id;
        this.render();
      });
      const title = document.createElement('strong');
      title.textContent = area.name;
      const values = document.createElement('span');
      values.textContent = `${count} / ${area.capacity} · ${percentage.toFixed(0)}% · ${status}`;
      row.append(title, values);
      areaList.appendChild(row);
    }
    section.appendChild(areaList);

    const heatmapHeading = document.createElement('h4');
    heatmapHeading.textContent = 'Heatmap kepadatan';
    section.appendChild(heatmapHeading);
    const heatmapToggle = document.createElement('label');
    heatmapToggle.className = 'crowd-ui-checkbox';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = density.heatmap.enabled;
    checkbox.addEventListener('change', () => manager.setHeatmapEnabled(checkbox.checked));
    heatmapToggle.append(checkbox, document.createTextNode('Tampilkan overlay heatmap'));
    section.appendChild(heatmapToggle);
    const opacity = document.createElement('label');
    opacity.className = 'crowd-field';
    const opacityTitle = document.createElement('span');
    opacityTitle.textContent = `Transparansi opacity · ${Math.round(density.heatmap.opacity * 100)}%`;
    const opacityInput = document.createElement('input');
    opacityInput.type = 'range';
    opacityInput.min = 0.05;
    opacityInput.max = 0.9;
    opacityInput.step = 0.05;
    opacityInput.value = density.heatmap.opacity;
    opacityInput.addEventListener('input', () => {
      manager.setHeatmapOpacity(Number(opacityInput.value));
      opacityTitle.textContent = `Transparansi opacity · ${Math.round(Number(opacityInput.value) * 100)}%`;
    });
    opacity.append(opacityTitle, opacityInput);
    section.appendChild(opacity);
    const heatmapSettings = document.createElement('div');
    heatmapSettings.className = 'crowd-form-grid';
    heatmapSettings.appendChild(this.numberField('Ukuran grid (meter)', density.heatmap.gridSize, 0.25, 4, 0.25, (value) => manager.setHeatmapGridSize(value)));
    heatmapSettings.appendChild(this.numberField('Ambang warning (%)', density.warningThreshold, 10, 100, 1, (value) => manager.setDensityThresholds(value, density.criticalThreshold)));
    heatmapSettings.appendChild(this.numberField('Ambang padat (%)', density.criticalThreshold, 10, 100, 1, (value) => manager.setDensityThresholds(density.warningThreshold, value)));
    section.appendChild(heatmapSettings);
    const heatmapHint = document.createElement('p');
    heatmapHint.className = 'crowd-ui-hint';
    heatmapHint.textContent = density.heatmap.suspended
      ? 'Overlay disembunyikan sementara saat Walkthrough aktif.'
      : 'Warna dihitung dari jumlah karakter per luas sel. Overlay tidak mengubah material model dan tidak menghalangi seleksi objek.';
    section.appendChild(heatmapHint);

    const areaActions = document.createElement('div');
    areaActions.className = 'crowd-action-row';
    areaActions.appendChild(this.button('Tambah area', 'primary-button camera-ui-button', () => {
      const bounds = manager.sceneManager.getModelBounds();
      const center = bounds.isEmpty() ? { x: 0, z: 0 } : bounds.getCenter(manager.sceneManager.camera.position.clone());
      const area = manager.addDensityArea({ name: `Area analisis ${density.areas.length + 1}`, kind: 'custom', center: { x: center.x, y: manager.navigation.pathfinder?.baseY || 0, z: center.z }, width: 4, depth: 4, capacity: 20 });
      if (area) {
        this.selectedDensityAreaId = area.id;
        this.render();
      }
    }));
    section.appendChild(areaActions);
    const selected = density.areas.find((area) => area.id === this.selectedDensityAreaId) || null;
    if (selected) {
      const editor = document.createElement('div');
      editor.className = 'crowd-density-editor';
      editor.appendChild(this.textField('Nama area', selected.name, (value) => manager.updateDensityArea(selected.id, { name: value })));
      editor.appendChild(this.selectField('Jenis area', ['entry', 'main', 'vip', 'exit', 'custom'].map((kind) => ({ id: kind, name: kind.toUpperCase() })), selected.kind, (value) => manager.updateDensityArea(selected.id, { kind: value })));
      const positions = document.createElement('div');
      positions.className = 'crowd-form-grid';
      positions.appendChild(this.numberField('Pusat X', selected.center.x, -1000, 1000, 0.1, (value) => manager.updateDensityArea(selected.id, { center: { x: value, y: selected.center.y, z: selected.center.z } })));
      positions.appendChild(this.numberField('Pusat Z', selected.center.z, -1000, 1000, 0.1, (value) => manager.updateDensityArea(selected.id, { center: { x: selected.center.x, y: selected.center.y, z: value } })));
      positions.appendChild(this.numberField('Lebar', selected.width, 0.5, 200, 0.5, (value) => manager.updateDensityArea(selected.id, { width: value })));
      positions.appendChild(this.numberField('Kedalaman', selected.depth, 0.5, 200, 0.5, (value) => manager.updateDensityArea(selected.id, { depth: value })));
      positions.appendChild(this.numberField('Kapasitas', selected.capacity, 0, 10000, 1, (value) => manager.updateDensityArea(selected.id, { capacity: value })));
      editor.appendChild(positions);
      const enabled = document.createElement('label');
      enabled.className = 'crowd-ui-checkbox';
      const enabledBox = document.createElement('input');
      enabledBox.type = 'checkbox';
      enabledBox.checked = selected.enabled;
      enabledBox.addEventListener('change', () => manager.updateDensityArea(selected.id, { enabled: enabledBox.checked }));
      enabled.append(enabledBox, document.createTextNode('Area aktif dalam analisis'));
      editor.appendChild(enabled);
      editor.appendChild(this.button('Hapus area terpilih', 'secondary-button camera-ui-button', () => {
        manager.removeDensityArea(selected.id);
        this.selectedDensityAreaId = null;
        this.render();
      }));
      section.appendChild(editor);
    }

    const warnings = document.createElement('div');
    warnings.className = analysis.warningCount ? 'crowd-ui-warning' : 'crowd-ui-hint';
    warnings.textContent = analysis.warnings.length
      ? analysis.warnings.map((warning) => `${warning.name}: ${warning.count}/${warning.capacity} (${warning.percentage.toFixed(0)}%)`).join(' · ')
      : 'Tidak ada area yang melampaui ambang kepadatan.';
    section.appendChild(warnings);
    const disclaimer = document.createElement('p');
    disclaimer.className = 'crowd-ui-hint';
    disclaimer.textContent = 'Analisis kepadatan ini hanya alat bantu visualisasi. Bukan sertifikasi keselamatan atau analisis evakuasi resmi.';
    section.appendChild(disclaimer);
    scroll.appendChild(section);
  }

  appendEventFlowSection(scroll) {
    const manager = this.manager;
    const eventFlow = manager.eventFlow;
    const flows = eventFlow.flows;
    const flow = eventFlow.selectedFlow;
    const waypoints = manager.navigation.waypoints.list;
    const areas = manager.seating.areas;
    const section = this.section('EVENT FLOW', manager.paused ? 'DIJEDA' : eventFlow.status.toUpperCase());
    const templates = document.createElement('div');
    templates.className = 'crowd-action-row';
    for (const template of EVENT_FLOW_TEMPLATES) {
      templates.appendChild(this.button(template.name, 'secondary-button camera-ui-button', () => manager.createEventFlow(template.id)));
    }
    section.appendChild(templates);
    const templateHint = document.createElement('p');
    templateHint.className = 'crowd-ui-hint';
    templateHint.textContent = 'Template membuat konfigurasi awal. Lengkapi waypoint dan tujuan, lalu jalankan simulasi.';
    section.appendChild(templateHint);

    if (flows.length) {
      const flowList = document.createElement('div');
      flowList.className = 'crowd-character-list';
      for (const entry of flows) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `crowd-character-item${entry.id === flow?.id ? ' is-selected' : ''}`;
        const name = document.createElement('strong');
        name.textContent = entry.name;
        const detail = document.createElement('span');
        detail.textContent = `${entry.status} · ${entry.spawned}/${entry.count} diluncurkan · ${entry.completed} tiba`;
        button.append(name, detail);
        button.addEventListener('click', () => manager.selectEventFlow(entry.id));
        flowList.appendChild(button);
      }
      section.appendChild(flowList);
    } else {
      const empty = document.createElement('p');
      empty.className = 'crowd-ui-hint';
      empty.textContent = 'Belum ada alur. Pilih template untuk membuat alur kedatangan, tamu undangan, petugas, atau kepulangan.';
      section.appendChild(empty);
    }

    const playback = document.createElement('div');
    playback.className = 'crowd-action-row';
    const play = this.button('Play', 'primary-button camera-ui-button', () => manager.playEventFlow(flow?.id));
    play.disabled = !flow || ['running', 'paused'].includes(flow.status);
    const pause = this.button('Pause', 'secondary-button camera-ui-button', () => manager.pauseSimulation());
    pause.disabled = eventFlow.status !== 'running';
    const resume = this.button('Resume', 'secondary-button camera-ui-button', () => manager.resumeSimulation());
    resume.disabled = eventFlow.status !== 'paused';
    const stop = this.button('Stop', 'secondary-button camera-ui-button', () => manager.stopSimulation());
    stop.disabled = !['running', 'paused'].includes(eventFlow.status);
    const reset = this.button('Reset', 'secondary-button camera-ui-button', () => manager.resetSimulation());
    reset.disabled = !flow || (!flow.characterIds.length && flow.status === 'idle');
    playback.append(play, pause, resume, stop, reset);
    section.appendChild(playback);

    if (flow) {
      const stats = document.createElement('p');
      stats.className = 'crowd-ui-hint';
      stats.textContent = `Waktu ${flow.elapsed.toFixed(1)} s · aktif ${eventFlow.activeCharacterCount(flow)} · gagal ${flow.failed}. Prioritas 1 paling tinggi dan diproses lebih dulu.`;
      section.appendChild(stats);
      section.appendChild(this.textField('Nama alur', flow.name, (value) => manager.updateEventFlow(flow.id, { name: value })));
      section.appendChild(this.selectField('Role', CHARACTER_ROLES, flow.role, (value) => manager.updateEventFlow(flow.id, { role: value })));
      const flowGrid = document.createElement('div');
      flowGrid.className = 'crowd-form-grid';
      flowGrid.appendChild(this.numberField('Jumlah orang', flow.count, 1, 100, 1, (value) => manager.updateEventFlow(flow.id, { count: value })));
      flowGrid.appendChild(this.numberField('Interval (s)', flow.interval, 0.2, 60, 0.1, (value) => manager.updateEventFlow(flow.id, { interval: value })));
      flowGrid.appendChild(this.numberField('Kecepatan (m/s)', flow.speed, 0.1, 8, 0.1, (value) => manager.updateEventFlow(flow.id, { speed: value })));
      flowGrid.appendChild(this.numberField('Prioritas (1–5)', flow.priority, 1, 5, 1, (value) => manager.updateEventFlow(flow.id, { priority: value })));
      flowGrid.appendChild(this.numberField('Waktu mulai (s)', flow.startTime, 0, 3600, 1, (value) => manager.updateEventFlow(flow.id, { startTime: value })));
      flowGrid.appendChild(this.numberField('Waktu selesai (s)', flow.endTime, 0, 3600, 1, (value) => manager.updateEventFlow(flow.id, { endTime: value })));
      section.appendChild(flowGrid);

      const waypointOptions = [{ id: '', name: 'Pilih waypoint awal' }, ...waypoints.map((record) => ({ id: record.id, name: record.name }))];
      section.appendChild(this.selectField('Titik awal', waypointOptions, flow.startWaypointId, (value) => manager.updateEventFlow(flow.id, { startWaypointId: value })));
      if (waypoints.length) {
        const routeTitle = document.createElement('span');
        routeTitle.className = 'crowd-ui-hint';
        routeTitle.textContent = 'Urutan rute sebelum tujuan akhir:';
        section.appendChild(routeTitle);
        const routeList = document.createElement('div');
        routeList.className = 'crowd-checkbox-list';
        for (const waypoint of waypoints) {
          const label = document.createElement('label');
          label.className = 'crowd-checkbox-item';
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.checked = flow.routeWaypointIds.includes(waypoint.id);
          checkbox.addEventListener('change', () => {
            const routeWaypointIds = checkbox.checked
              ? [...flow.routeWaypointIds, waypoint.id]
              : flow.routeWaypointIds.filter((id) => id !== waypoint.id);
            manager.updateEventFlow(flow.id, { routeWaypointIds });
          });
          const text = document.createElement('span');
          text.textContent = waypoint.name;
          label.append(checkbox, text);
          routeList.appendChild(label);
        }
        section.appendChild(routeList);
      } else {
        const noWaypoints = document.createElement('p');
        noWaypoints.className = 'crowd-ui-warning';
        noWaypoints.textContent = 'Buat waypoint di scene untuk menentukan titik awal, urutan rute, dan tujuan.';
        section.appendChild(noWaypoints);
      }

      section.appendChild(this.selectField('Jenis tujuan', [
        { id: 'seating', name: 'Area tempat duduk' },
        { id: 'waypoint', name: 'Waypoint akhir' }
      ], flow.destinationType, (value) => {
        const destinationId = value === 'seating' ? areas[0]?.id || '' : waypoints[0]?.id || '';
        manager.updateEventFlow(flow.id, { destinationType: value, destinationId });
      }));
      const destinationOptions = flow.destinationType === 'seating'
        ? areas.map((area) => ({ id: area.id, name: area.name }))
        : waypoints.map((waypoint) => ({ id: waypoint.id, name: waypoint.name }));
      if (destinationOptions.length) {
        section.appendChild(this.selectField('Tujuan akhir', destinationOptions, flow.destinationId, (value) => manager.updateEventFlow(flow.id, { destinationId: value })));
      }
      const validation = eventFlow.validate(flow);
      const validationHint = document.createElement('p');
      validationHint.className = validation.ok ? 'crowd-ui-hint' : 'crowd-ui-warning';
      validationHint.textContent = validation.ok ? 'Konfigurasi siap dijalankan.' : validation.reason;
      section.appendChild(validationHint);
      section.appendChild(this.button('Hapus alur', 'secondary-button camera-ui-button', () => manager.removeEventFlow(flow.id)));
    }
    scroll.appendChild(section);
  }

  section(title, badge = '') {
    const section = document.createElement('section');
    section.className = 'crowd-ui-section';
    const heading = document.createElement('h3');
    heading.textContent = title;
    if (badge) {
      const count = document.createElement('span');
      count.textContent = badge;
      heading.appendChild(count);
    }
    section.appendChild(heading);
    return section;
  }

  button(label, className, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  textField(label, value, onChange) {
    const field = document.createElement('label');
    field.className = 'crowd-field';
    const title = document.createElement('span');
    title.textContent = label;
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.addEventListener('change', () => onChange(input.value));
    field.append(title, input);
    return field;
  }

  numberField(label, value, min, max, step, onChange) {
    const field = document.createElement('label');
    field.className = 'crowd-field';
    const title = document.createElement('span');
    title.textContent = label;
    const input = document.createElement('input');
    input.type = 'number';
    input.value = Number(value).toFixed(step < 0.1 ? 2 : 1);
    input.min = min;
    input.max = max;
    input.step = step;
    input.addEventListener('change', () => onChange(Number(input.value)));
    field.append(title, input);
    return field;
  }

  selectField(label, options, value, onChange) {
    const field = document.createElement('label');
    field.className = 'crowd-field';
    const title = document.createElement('span');
    title.textContent = label;
    const select = document.createElement('select');
    for (const option of options) {
      const element = document.createElement('option');
      element.value = option.id;
      element.textContent = option.name;
      select.appendChild(element);
    }
    select.value = value;
    select.addEventListener('change', () => onChange(select.value));
    field.append(title, select);
    return field;
  }
}
