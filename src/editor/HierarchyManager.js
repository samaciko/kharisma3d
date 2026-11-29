const ICONS = {
  chevron: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m4 6 4 4 4-4" /></svg>',
  group: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.35"><path d="m10 2.8 6.2 3.6v7.2L10 17.2l-6.2-3.6V6.4L10 2.8Z" /><path d="m3.8 6.4 6.2 3.6 6.2-3.6M10 10v7.2" /></svg>',
  mesh: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.35"><path d="m10 2.8 6.2 3.6v7.2L10 17.2l-6.2-3.6V6.4L10 2.8Z" /><path d="m3.8 6.4 6.2 3.6 6.2-3.6M10 10v7.2" /><path d="m10 2.8 6.2 7.2-6.2 2.2-6.2-2.2L10 2.8Z" opacity=".45" /></svg>',
  camera: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 6.5h3l1.3-2h5.4l1.3 2h3v9H3v-9Z" /><circle cx="10" cy="10.8" r="2.7" /></svg>',
  light: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M10 2v2M4.3 4.3l1.4 1.4M2 10h2M15.7 4.3l-1.4 1.4M16 10h2" /><path d="M6.3 12.4a4 4 0 1 1 7.4 0l-.8 1.7H7.1l-.8-1.7ZM8 16h4" /></svg>',
  object: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="3.5" y="3.5" width="13" height="13" rx="2" /><path d="M7 3.5v13M13 3.5v13" opacity=".45" /></svg>',
  eye: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2.5 10s2.8-4.5 7.5-4.5 7.5 4.5 7.5 4.5-2.8 4.5-7.5 4.5S2.5 10 2.5 10Z" /><circle cx="10" cy="10" r="2.1" /></svg>',
  eyeOff: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 3l14 14M7.4 5.9A8.6 8.6 0 0 1 10 5.5c4.7 0 7.5 4.5 7.5 4.5a13 13 0 0 1-2.2 2.6M12.4 14.2a8.7 8.7 0 0 1-2.4.3C5.3 14.5 2.5 10 2.5 10a13.4 13.4 0 0 1 2.1-2.5" /></svg>',
  lock: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="4.5" y="8.5" width="11" height="8" rx="1.5" /><path d="M7 8.5V6a3 3 0 0 1 6 0v2.5M10 11.5v2" /></svg>',
  unlock: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="4.5" y="8.5" width="11" height="8" rx="1.5" /><path d="M7 8.5V6a3 3 0 0 1 5.7-1.3M10 11.5v2" /></svg>'
};

export class HierarchyManager {
  constructor(sceneManager, selectionManager, container, searchInput, countElement, callbacks = {}) {
    this.sceneManager = sceneManager;
    this.selectionManager = selectionManager;
    this.container = container;
    this.searchInput = searchInput;
    this.countElement = countElement;
    this.callbacks = callbacks;
    this.expandedObjects = new Set();
    this.rows = new Map();
    this.query = '';

    searchInput.addEventListener('input', () => {
      this.query = searchInput.value.trim().toLowerCase();
      this.render();
    });
  }

  render() {
    this.container.replaceChildren();
    this.rows.clear();

    const roots = this.sceneManager.modelRoots;
    let totalObjects = 0;
    for (const root of roots) {
      root.traverse(() => { totalObjects += 1; });
    }
    this.countElement.textContent = String(totalObjects);

    if (!roots.length) {
      this.renderEmpty('Scene masih kosong', 'Impor GLB untuk menampilkan seluruh Group, Mesh, material, dan objek lainnya.');
      return;
    }

    if (this.query) {
      const hasMatch = roots.some((root) => this.branchMatches(root));
      if (!hasMatch) {
        this.renderEmpty('Objek tidak ditemukan', 'Coba nama lain seperti PANGGUNG, KURSI_TAMU, KARPET, atau GEDUNG.');
        return;
      }
    }

    const list = document.createElement('ul');
    list.className = 'tree-list';
    list.setAttribute('role', 'group');
    this.container.appendChild(list);

    for (const root of roots) {
      const node = this.createNode(root, 0);
      if (node) list.appendChild(node);
    }

    this.updateSelection();
  }

  renderEmpty(title, description) {
    const empty = document.createElement('div');
    empty.className = 'hierarchy-empty';
    empty.innerHTML = `${ICONS.group}<strong></strong><span></span>`;
    empty.querySelector('strong').textContent = title;
    empty.querySelector('span').textContent = description;
    this.container.appendChild(empty);
  }

  branchMatches(object) {
    if (!this.query) return true;
    if (object.name.toLowerCase().includes(this.query)) return true;
    return object.children.some((child) => this.branchMatches(child));
  }

  createNode(object, depth) {
    if (!this.branchMatches(object)) return null;

    const children = object.children.filter((child) => this.branchMatches(child));
    const expanded = this.query ? true : this.expandedObjects.has(object) || (depth < 2 && object.children.length > 0);

    const item = document.createElement('li');
    item.className = `tree-node${expanded ? '' : ' collapsed'}`;
    item.setAttribute('role', 'none');

    const row = document.createElement('div');
    row.className = 'tree-row';
    row.dataset.objectId = object.uuid;
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-selected', 'false');
    row.setAttribute('tabindex', '0');

    const toggle = document.createElement('button');
    toggle.className = `tree-toggle${children.length ? '' : ' leaf'}`;
    toggle.type = 'button';
    toggle.tabIndex = -1;
    toggle.setAttribute('aria-label', expanded ? 'Tutup hierarki' : 'Buka hierarki');
    toggle.innerHTML = ICONS.chevron;
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      if (this.expandedObjects.has(object)) {
        this.expandedObjects.delete(object);
      } else {
        this.expandedObjects.add(object);
      }
      this.render();
    });

    const typeIcon = document.createElement('span');
    typeIcon.className = 'tree-type-icon';
    typeIcon.innerHTML = this.getIcon(object);

    const name = document.createElement('span');
    name.className = 'tree-name';
    name.textContent = object.name || object.type;
    name.title = object.name || object.type;

    const typeLabel = document.createElement('span');
    typeLabel.className = 'tree-type-label';
    typeLabel.textContent = this.getTypeLabel(object);

    const visibility = document.createElement('button');
    visibility.className = 'tree-visibility';
    visibility.type = 'button';
    visibility.tabIndex = -1;
    visibility.innerHTML = object.visible ? ICONS.eye : ICONS.eyeOff;
    visibility.title = object.visible ? 'Sembunyikan objek' : 'Tampilkan objek';
    visibility.setAttribute('aria-label', visibility.title);
    visibility.addEventListener('click', (event) => {
      event.stopPropagation();
      this.callbacks.onToggleVisibility?.(object);
    });

    const lock = document.createElement('button');
    lock.className = 'tree-lock';
    lock.type = 'button';
    lock.tabIndex = -1;
    lock.innerHTML = object.userData.locked ? ICONS.lock : ICONS.unlock;
    lock.title = object.userData.locked ? 'Buka kunci objek' : 'Kunci objek';
    lock.setAttribute('aria-label', lock.title);
    lock.addEventListener('click', (event) => {
      event.stopPropagation();
      this.callbacks.onToggleLock?.(object);
    });

    row.append(toggle, typeIcon, name, typeLabel, lock, visibility);
    row.addEventListener('click', (event) => {
      this.selectionManager.select(object, event.shiftKey || event.ctrlKey || event.metaKey);
    });
    row.addEventListener('dblclick', (event) => {
      event.stopPropagation();
      this.sceneManager.frameObjects([object]);
    });
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.selectionManager.select(object, event.shiftKey);
      }
    });

    if (!object.visible) row.classList.add('is-hidden-object');
    if (object.userData.locked) row.classList.add('is-locked-object');
    this.rows.set(object.uuid, row);
    item.appendChild(row);

    if (children.length && expanded) {
      const childList = document.createElement('ul');
      childList.className = 'tree-children';
      childList.setAttribute('role', 'group');
      for (const child of children) {
        const childNode = this.createNode(child, depth + 1);
        if (childNode) childList.appendChild(childNode);
      }
      item.appendChild(childList);
    }

    return item;
  }

  getIcon(object) {
    if (object.isMesh) return ICONS.mesh;
    if (object.isCamera) return ICONS.camera;
    if (object.isLight) return ICONS.light;
    if (object.isGroup || object.isScene) return ICONS.group;
    return ICONS.object;
  }

  getTypeLabel(object) {
    if (object.isMesh) return 'MESH';
    if (object.isGroup) return 'GROUP';
    if (object.isScene) return 'SCENE';
    if (object.isCamera) return 'CAM';
    if (object.isLight) return 'LIGHT';
    return object.type.replace('Object3D', 'OBJ').toUpperCase().slice(0, 6);
  }

  updateSelection() {
    const selectedIds = new Set(this.selectionManager.selectedObjects.map((object) => object.uuid));
    for (const [id, row] of this.rows) {
      const selected = selectedIds.has(id);
      row.classList.toggle('selected', selected);
      row.setAttribute('aria-selected', String(selected));
    }
  }

  updateVisibility(object) {
    const updateBranch = (current) => {
      const row = this.rows.get(current.uuid);
      if (row) {
        row.classList.toggle('is-hidden-object', !current.visible);
        row.classList.toggle('is-locked-object', Boolean(current.userData.locked));
      }
      const visibilityButton = row?.querySelector('.tree-visibility');
      if (visibilityButton) {
        visibilityButton.innerHTML = current.visible ? ICONS.eye : ICONS.eyeOff;
        visibilityButton.title = current.visible ? 'Sembunyikan objek' : 'Tampilkan objek';
        visibilityButton.setAttribute('aria-label', visibilityButton.title);
      }
      const lockButton = row?.querySelector('.tree-lock');
      if (lockButton) {
        lockButton.innerHTML = current.userData.locked ? ICONS.lock : ICONS.unlock;
        lockButton.title = current.userData.locked ? 'Buka kunci objek' : 'Kunci objek';
        lockButton.setAttribute('aria-label', lockButton.title);
      }
      for (const child of current.children) updateBranch(child);
    };
    updateBranch(object);
  }
}
