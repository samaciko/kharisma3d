export class MultiCameraMonitor {
  constructor(container, cameraManager, previewManager, callbacks = {}) {
    this.container = container;
    this.cameraManager = cameraManager;
    this.previewManager = previewManager;
    this.callbacks = callbacks;
    this.signature = '';
    this.cards = [];
  }

  render() {
    const records = this.cameraManager.getMonitorRecords();
    const signature = JSON.stringify([
      this.cameraManager.monitor.layout,
      this.cameraManager.activeCameraId,
      records.map((record) => [record.id, record.config.name, record.config.resolutionWidth, record.config.resolutionHeight, record.config.fov.toFixed(1)])
    ]);
    if (signature === this.signature && this.container.childElementCount) return;
    this.signature = signature;
    this.container.replaceChildren();
    this.cards = [];

    const header = document.createElement('div');
    header.className = 'monitor-header';
    const title = document.createElement('div');
    title.className = 'monitor-title';
    title.innerHTML = '<span class="live-dot"></span><strong>MULTI CAMERA MONITOR</strong><span>LIVE RENDER</span>';
    header.appendChild(title);

    const layouts = document.createElement('div');
    layouts.className = 'monitor-layouts';
    layouts.setAttribute('aria-label', 'Layout monitor');
    for (const layout of [1, 2, 4, 6]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = String(layout);
      button.className = layout === this.cameraManager.monitor.layout ? 'is-active' : '';
      button.title = `Tampilkan ${layout} kamera`;
      button.addEventListener('click', () => {
        this.cameraManager.setMonitor(layout, this.cameraManager.monitor.cameraIds);
        this.render();
      });
      layouts.appendChild(button);
    }
    header.appendChild(layouts);
    this.container.appendChild(header);

    if (!records.length) {
      const empty = document.createElement('div');
      empty.className = 'monitor-empty';
      empty.textContent = 'Buat kamera virtual untuk melihat preview langsung.';
      this.container.appendChild(empty);
      this.previewManager.sync([], []);
      return;
    }

    const grid = document.createElement('div');
    grid.className = `monitor-grid layout-${this.cameraManager.monitor.layout}`;
    records.forEach((record, index) => {
      const card = document.createElement('article');
      card.className = 'monitor-card';
      card.dataset.cameraId = record.id;
      card.style.aspectRatio = `${record.config.resolutionWidth} / ${record.config.resolutionHeight}`;

      const screen = document.createElement('div');
      screen.className = 'monitor-screen';
      const canvas = document.createElement('canvas');
      canvas.className = 'monitor-canvas';
      canvas.setAttribute('aria-label', `Preview langsung ${record.config.name}`);
      screen.appendChild(canvas);

      const badges = document.createElement('div');
      badges.className = 'monitor-badges';
      const live = document.createElement('span');
      live.className = 'monitor-live';
      live.textContent = 'LIVE';
      badges.appendChild(live);
      if (record.id === this.cameraManager.activeCameraId) {
        const active = document.createElement('span');
        active.className = 'monitor-active';
        active.textContent = 'ACTIVE';
        badges.appendChild(active);
      }
      screen.appendChild(badges);

      const footer = document.createElement('div');
      footer.className = 'monitor-card-footer';
      const copy = document.createElement('div');
      copy.className = 'monitor-card-copy';
      const name = document.createElement('strong');
      name.textContent = record.config.name;
      const meta = document.createElement('span');
      meta.textContent = `${record.config.resolutionWidth}×${record.config.resolutionHeight} · ${record.config.fov.toFixed(1)}° FOV`;
      copy.append(name, meta);
      footer.appendChild(copy);

      const select = document.createElement('select');
      select.className = 'monitor-source';
      select.setAttribute('aria-label', `Sumber preview ${index + 1}`);
      for (const optionRecord of this.cameraManager.list) {
        const option = document.createElement('option');
        option.value = optionRecord.id;
        option.textContent = optionRecord.config.name;
        option.selected = optionRecord.id === record.id;
        select.appendChild(option);
      }
      select.addEventListener('change', () => {
        const ids = this.cameraManager.monitor.cameraIds.slice();
        ids[index] = select.value;
        this.cameraManager.setMonitor(this.cameraManager.monitor.layout, ids);
        this.signature = '';
        this.render();
      });
      footer.appendChild(select);

      const actions = document.createElement('div');
      actions.className = 'monitor-card-actions';
      const activate = document.createElement('button');
      activate.type = 'button';
      activate.textContent = 'Aktifkan';
      activate.title = `Gunakan perspektif ${record.config.name}`;
      activate.addEventListener('click', () => this.callbacks.onActivate?.(record.id));
      const enlarge = document.createElement('button');
      enlarge.type = 'button';
      enlarge.textContent = 'Perbesar';
      enlarge.title = 'Tampilkan kamera ini saja';
      enlarge.addEventListener('click', () => {
        this.cameraManager.setMonitor(1, [record.id]);
        this.signature = '';
        this.render();
      });
      actions.append(activate, enlarge);
      footer.appendChild(actions);
      card.append(screen, footer);
      grid.appendChild(card);
      this.cards.push({ record, canvas, name, meta, card });
    });
    this.container.appendChild(grid);
    this.previewManager.layout = this.cameraManager.monitor.layout;
    this.previewManager.sync(records, this.cards.map((card) => card.canvas));
    this.previewManager.invalidate();
  }

  update(delta) {
    this.previewManager.update(delta);
  }

  dispose() {
    this.previewManager.sync([], []);
  }
}
