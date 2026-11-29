import * as THREE from 'three';
import { isEffectivelyLocked } from '../editor/EditorCommands.js';
import { RESOLUTION_PRESETS, SENSOR_PRESETS } from '../camera/CameraStorage.js';

const numberFormatter = new Intl.NumberFormat('id-ID');
const ICON_INFO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" /></svg>';
const ICON_OBJECT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" /><path d="m4 7.5 8 4.5 8-4.5M12 12v9" /></svg>';
const ICON_DUPLICATE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="8" y="8" width="11" height="11" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></svg>';
const ICON_DELETE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></svg>';
const ICON_LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></svg>';
const ICON_UNLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 7.5-2M12 14v3" /></svg>';
const ICON_EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.5 12s3.2-5.2 9.5-5.2 9.5 5.2 9.5 5.2-3.2 5.2-9.5 5.2S2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="2.7" /></svg>';
const ICON_EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4l16 16M9.5 7a10.8 10.8 0 0 1 2.5-.3c6.3 0 9.5 5.3 9.5 5.3a15 15 0 0 1-2.6 3.1M14.5 17a10.7 10.7 0 0 1-2.5.3C5.7 17.3 2.5 12 2.5 12a15 15 0 0 1 2.5-3" /></svg>';

export class PropertiesPanel {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
  }

  render(selectedObjects = []) {
    this.container.replaceChildren();
    if (!selectedObjects.length) {
      this.renderEmpty();
      return;
    }

    if (selectedObjects.length > 1) {
      this.renderMultiple(selectedObjects);
      return;
    }

    const object = selectedObjects[0];
    const cameraRecord = this.callbacks.getCameraRecord?.(object);
    if (cameraRecord) {
      this.container.appendChild(this.renderCamera(cameraRecord));
      return;
    }
    this.container.appendChild(this.renderIdentity(object));
    this.container.appendChild(this.renderTransform(object));
    this.container.appendChild(this.renderDimensions(selectedObjects));
    this.container.appendChild(this.renderObjectDetails(object));

    const materials = this.collectMaterials(selectedObjects);
    if (materials.length) this.container.appendChild(this.renderMaterials(materials));
    this.container.appendChild(this.renderSource(object));
    this.container.appendChild(this.renderWalkthrough(object));
  }

  renderEmpty() {
    const empty = document.createElement('div');
    empty.className = 'properties-empty';
    empty.innerHTML = `<div class="properties-empty-icon">${ICON_INFO}</div><strong>Belum ada objek dipilih</strong><p>Pilih objek di viewport atau Scene Hierarchy untuk mengedit transform dan detail aset.</p>`;
    this.container.appendChild(empty);
  }

  renderIdentity(object) {
    const section = this.createSection('OBJEK TERPILIH', '');
    const identity = document.createElement('div');
    identity.className = 'object-identity';
    identity.innerHTML = `<div class="object-identity-icon">${ICON_OBJECT}</div><div class="object-identity-copy"><strong></strong><span></span></div>`;
    identity.querySelector('strong').textContent = object.name || object.type;
    identity.querySelector('strong').title = object.name || object.type;
    identity.querySelector('span').textContent = `${object.type} · ${object.uuid.slice(0, 8)}`;
    section.appendChild(identity);
    section.appendChild(this.renderActions([object]));
    return section;
  }

  renderActions(objects) {
    const locked = objects.every((object) => isEffectivelyLocked(object));
    const canModify = objects.some((object) => !isEffectivelyLocked(object));
    const visible = objects.every((object) => object.visible);
    const actions = document.createElement('div');
    actions.className = 'property-actions';

    const lockButton = this.createActionButton('lock', locked ? 'Buka kunci' : 'Kunci', locked ? ICON_UNLOCK : ICON_LOCK, false, 'L');
    lockButton.classList.toggle('is-active', locked);
    const visibilityButton = this.createActionButton('visibility', visible ? 'Sembunyikan' : 'Tampilkan', visible ? ICON_EYE_OFF : ICON_EYE, false, 'H');
    visibilityButton.classList.toggle('is-active', !visible);

    actions.appendChild(this.createActionButton('duplicate', 'Duplikat', ICON_DUPLICATE, !canModify, 'Ctrl+D'));
    actions.appendChild(this.createActionButton('delete', 'Hapus', ICON_DELETE, !canModify, 'Delete'));
    actions.appendChild(lockButton);
    actions.appendChild(visibilityButton);

    for (const button of actions.querySelectorAll('button')) {
      button.addEventListener('click', () => this.callbacks.onAction?.(button.dataset.action, objects));
    }
    return actions;
  }

  createActionButton(action, label, icon, disabled, shortcut) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'property-action';
    button.dataset.action = action;
    button.disabled = disabled;
    button.title = `${label} (${shortcut})`;
    button.innerHTML = `${icon}<span></span>`;
    button.querySelector('span').textContent = label;
    return button;
  }

  renderTransform(object) {
    const locked = isEffectivelyLocked(object);
    const section = this.createSection('TRANSFORM', locked ? 'TERKUNCI' : 'LOCAL');

    section.appendChild(this.createVectorField('Posisi', 'position', object.position, '', object, locked));
    section.appendChild(this.createVectorField('Rotasi', 'rotation', object.rotation, '°', object, locked));
    section.appendChild(this.createVectorField('Skala', 'scale', object.scale, '', object, locked));

    const note = document.createElement('p');
    note.className = 'property-note';
    note.textContent = locked
      ? 'Objek atau grup induknya dikunci. Buka kunci untuk mengaktifkan transformasi.'
      : 'Masukkan nilai lalu tekan Enter atau keluar dari field. Rotasi menggunakan derajat.';
    section.appendChild(note);
    return section;
  }

  createVectorField(title, property, vector, suffix, object, locked) {
    const wrapper = document.createElement('div');
    wrapper.className = 'transform-field';
    const label = document.createElement('div');
    label.className = 'transform-field-label';
    label.textContent = title;
    wrapper.appendChild(label);

    const grid = document.createElement('div');
    grid.className = 'property-grid';
    for (const axis of ['x', 'y', 'z']) {
      const rawValue = property === 'rotation' ? THREE.MathUtils.radToDeg(vector[axis]) : vector[axis];
      const field = document.createElement('label');
      field.className = 'property-value';
      field.innerHTML = '<span></span><input type="number" />';
      field.querySelector('span').textContent = axis.toUpperCase();
      const input = field.querySelector('input');
      input.step = property === 'rotation' ? '1' : '0.01';
      input.value = this.formatInputValue(rawValue);
      input.dataset.transform = property;
      input.dataset.axis = axis;
      input.disabled = locked;
      input.setAttribute('aria-label', `${title} ${axis.toUpperCase()}`);
      input.addEventListener('change', () => {
        const value = input.valueAsNumber;
        const applied = Number.isFinite(value)
          ? this.callbacks.onTransformInput?.(object, property, axis, value)
          : false;
        if (!applied) {
          const currentValue = property === 'rotation'
            ? THREE.MathUtils.radToDeg(object[property][axis])
            : object[property][axis];
          input.value = this.formatInputValue(currentValue);
        }
      });
      grid.appendChild(field);
    }
    wrapper.appendChild(grid);
    return wrapper;
  }

  refreshTransforms() {
    const objects = this.selectedObjects;
    if (objects.length !== 1) return;
    const object = objects[0];

    for (const input of this.container.querySelectorAll('input[data-transform]')) {
      if (document.activeElement === input) continue;
      const property = input.dataset.transform;
      const axis = input.dataset.axis;
      const value = property === 'rotation'
        ? THREE.MathUtils.radToDeg(object[property][axis])
        : object[property][axis];
      input.value = this.formatInputValue(value);
    }

    const bounds = new THREE.Box3().setFromObject(object);
    if (!bounds.isEmpty()) {
      const size = bounds.getSize(new THREE.Vector3());
      const values = this.container.querySelectorAll('.dimension-display strong');
      [size.x, size.y, size.z].forEach((value, index) => {
        if (values[index]) values[index].textContent = numberFormatter.format(Number(value.toFixed(3)));
      });
    }
  }

  renderDimensions(objects) {
    const section = this.createSection('DIMENSI BOUNDING BOX', 'ESTIMASI');
    const bounds = new THREE.Box3();
    for (const object of objects) bounds.expandByObject(object);
    const size = bounds.isEmpty() ? new THREE.Vector3() : bounds.getSize(new THREE.Vector3());

    const display = document.createElement('div');
    display.className = 'dimension-display';
    for (const [axis, value] of [['X / Lebar', size.x], ['Y / Tinggi', size.y], ['Z / Dalam', size.z]]) {
      const label = document.createElement('span');
      label.textContent = axis;
      const strong = document.createElement('strong');
      strong.textContent = numberFormatter.format(Number(value.toFixed(3)));
      display.append(label, strong);
    }
    section.appendChild(display);

    const note = document.createElement('p');
    note.className = 'property-note';
    note.textContent = 'Unit mengikuti skala aset GLB. Nilai dihitung dari world bounding box, bukan dimensi yang diasumsikan.';
    section.appendChild(note);
    return section;
  }

  renderObjectDetails(object) {
    const section = this.createSection('DETAIL OBJEK', '');
    let meshCount = 0;
    let objectCount = 0;
    let vertices = 0;
    let triangles = 0;

    object.traverse((child) => {
      objectCount += 1;
      if (!child.isMesh || !child.geometry) return;
      meshCount += 1;
      vertices += child.geometry.attributes.position?.count || 0;
      triangles += child.geometry.index
        ? child.geometry.index.count / 3
        : (child.geometry.attributes.position?.count || 0) / 3;
    });

    this.appendInfoRow(section, 'Tipe', object.type);
    this.appendInfoRow(section, 'Mesh', String(meshCount));
    this.appendInfoRow(section, 'Total objek', String(objectCount));
    this.appendInfoRow(section, 'Vertices', numberFormatter.format(vertices));
    this.appendInfoRow(section, 'Triangles', numberFormatter.format(Math.round(triangles)));
    this.appendInfoRow(section, 'Visibilitas', object.visible ? 'Terlihat' : 'Disembunyikan');
    this.appendInfoRow(section, 'Kunci', isEffectivelyLocked(object) ? 'Terkunci' : 'Terbuka');
    if (object.geometry?.type) this.appendInfoRow(section, 'Geometri', object.geometry.type);
    return section;
  }

  collectMaterials(objects) {
    const materials = new Set();
    for (const object of objects) {
      object.traverse((child) => {
        if (!child.isMesh) return;
        const childMaterials = Array.isArray(child.material) ? child.material : [child.material];
        for (const material of childMaterials) {
          if (material) materials.add(material);
        }
      });
    }
    return [...materials];
  }

  renderMaterials(materials) {
    const section = this.createSection('MATERIAL', `${materials.length} MATERIAL`);
    const list = document.createElement('div');
    list.className = 'material-list';

    materials.forEach((material, index) => {
      const item = document.createElement('div');
      item.className = 'material-item';
      const swatch = document.createElement('span');
      swatch.className = 'material-swatch';
      swatch.style.background = material.color?.getStyle?.() || '#2a3543';

      const copy = document.createElement('div');
      copy.className = 'material-copy';
      const name = document.createElement('strong');
      name.textContent = material.name || `Material ${index + 1}`;
      name.title = name.textContent;
      const detail = document.createElement('span');
      const textureCount = Object.values(material).filter((value) => value?.isTexture).length;
      detail.textContent = `${material.type}${textureCount ? ` · ${textureCount} tekstur` : ''}`;
      copy.append(name, detail);
      item.append(swatch, copy);
      list.appendChild(item);
    });

    section.appendChild(list);
    return section;
  }

  renderCamera(record) {
    const { camera, config } = record;
    const update = (updates, label = 'Kamera diperbarui') => (
      this.callbacks.onCameraUpdate?.(record.id, updates, label)
    );
    const container = document.createElement('div');
    container.className = 'camera-properties';

    const identity = this.createSection('KAMERA VIRTUAL', config.preset.toUpperCase());
    const nameField = this.createCameraField('Nama kamera', config.name, 'text', (value) => {
      update({ name: value }, 'Nama kamera diubah');
    });
    nameField.querySelector('input').maxLength = 80;
    identity.appendChild(nameField);
    identity.appendChild(this.renderActions([camera]));
    const activate = document.createElement('button');
    activate.type = 'button';
    activate.className = 'secondary-button camera-property-full-button';
    activate.textContent = 'Aktifkan di Director';
    activate.addEventListener('click', () => this.callbacks.onCameraActivate?.(record.id));
    identity.appendChild(activate);
    container.appendChild(identity);

    const transform = this.createSection('TRANSFORM KAMERA', config.locked ? 'TERKUNCI' : 'WORLD');
    transform.appendChild(this.createVectorField('Posisi', 'position', camera.position, '', camera, config.locked));
    transform.appendChild(this.createVectorField('Rotasi', 'rotation', camera.rotation, '°', camera, config.locked));
    const tripod = this.createCameraField('Tinggi tripod', config.tripodHeight, 'number', (value) => {
      update({ tripodHeight: value }, 'Tinggi tripod diubah');
    });
    tripod.querySelector('input').min = '0';
    tripod.querySelector('input').max = '8';
    tripod.querySelector('input').step = '0.05';
    transform.appendChild(tripod);
    container.appendChild(transform);

    const lens = this.createSection('LENSA & PROJEKSI', 'PERSPECTIVE');
    const fov = this.createCameraField('Field of View (°)', config.fov, 'number', (value) => {
      update({ fov: value }, 'FOV kamera diubah');
    });
    fov.querySelector('input').min = '5';
    fov.querySelector('input').max = '150';
    fov.querySelector('input').step = '0.1';
    lens.appendChild(fov);
    const focal = this.createCameraField('Focal length (mm)', Number(config.focalLength.toFixed(3)), 'number', (value) => {
      update({ focalLength: value }, 'Focal length kamera diubah');
    });
    focal.querySelector('input').min = '1';
    focal.querySelector('input').max = '1000';
    focal.querySelector('input').step = '0.1';
    lens.appendChild(focal);

    const sensor = document.createElement('label');
    sensor.className = 'camera-property-field';
    sensor.innerHTML = '<span>Sensor size</span><select></select>';
    const sensorSelect = sensor.querySelector('select');
    for (const [id, preset] of Object.entries(SENSOR_PRESETS)) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = preset.label;
      option.selected = id === config.sensorPreset;
      sensorSelect.appendChild(option);
    }
    sensorSelect.addEventListener('change', () => {
      const preset = SENSOR_PRESETS[sensorSelect.value];
      update({ sensorPreset: sensorSelect.value, sensorWidth: preset.width, sensorHeight: preset.height }, 'Sensor kamera diubah');
    });
    lens.appendChild(sensor);
    lens.appendChild(this.createCameraField('Sensor lebar (mm)', config.sensorWidth, 'number', (value) => {
      update({ sensorWidth: value, sensorPreset: 'custom' }, 'Sensor kamera diubah');
    }));
    lens.appendChild(this.createCameraField('Sensor tinggi (mm)', config.sensorHeight, 'number', (value) => {
      update({ sensorHeight: value, sensorPreset: 'custom' }, 'Sensor kamera diubah');
    }));
    this.appendInfoRow(lens, 'Aspect ratio', `${config.aspect.toFixed(4)} : 1`);
    lens.appendChild(this.createCameraField('Near clip', config.near, 'number', (value) => update({ near: value }, 'Near clip diubah')));
    lens.appendChild(this.createCameraField('Far clip', config.far, 'number', (value) => update({ far: value }, 'Far clip diubah')));
    container.appendChild(lens);

    const output = this.createSection('OUTPUT KAMERA', config.cameraType.toUpperCase());
    const resolution = document.createElement('label');
    resolution.className = 'camera-property-field';
    resolution.innerHTML = '<span>Resolution preset</span><select></select>';
    const resolutionSelect = resolution.querySelector('select');
    for (const [id, preset] of Object.entries(RESOLUTION_PRESETS)) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = preset.label;
      option.selected = id === config.resolutionPreset;
      resolutionSelect.appendChild(option);
    }
    resolutionSelect.addEventListener('change', () => {
      update({ resolutionPreset: resolutionSelect.value }, 'Resolusi kamera diubah');
    });
    output.appendChild(resolution);
    const width = this.createCameraField('Lebar (px)', config.resolutionWidth, 'number', (value) => {
      update({ resolutionWidth: Math.round(value), resolutionPreset: 'custom' }, 'Resolusi kamera diubah');
    });
    width.querySelector('input').min = '16';
    width.querySelector('input').max = '8192';
    width.querySelector('input').step = '1';
    const height = this.createCameraField('Tinggi (px)', config.resolutionHeight, 'number', (value) => {
      update({ resolutionHeight: Math.round(value), resolutionPreset: 'custom' }, 'Resolusi kamera diubah');
    });
    height.querySelector('input').min = '16';
    height.querySelector('input').max = '8192';
    height.querySelector('input').step = '1';
    output.append(width, height);
    const exports = document.createElement('div');
    exports.className = 'camera-export-actions';
    for (const format of ['png', 'jpg']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary-button';
      button.textContent = `Export ${format.toUpperCase()}`;
      button.addEventListener('click', () => this.callbacks.onCameraExport?.(format));
      exports.appendChild(button);
    }
    output.appendChild(exports);
    const note = document.createElement('p');
    note.className = 'property-note';
    note.textContent = 'Export menggunakan resolusi kamera dan pipeline tone mapping yang sama dengan preview.';
    output.appendChild(note);
    container.appendChild(output);

    const target = this.createSection('TARGET TRACKING', config.targetMode.toUpperCase());
    const mode = document.createElement('label');
    mode.className = 'camera-property-field';
    mode.innerHTML = '<span>Mode target</span><select></select>';
    const modeSelect = mode.querySelector('select');
    for (const [id, label] of Object.entries({ none: 'None / Manual', stage: 'Stage', podium: 'Podium', leadership: 'Leadership Area', object: 'Hierarchy Object' })) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = label;
      option.selected = id === config.targetMode;
      modeSelect.appendChild(option);
    }
    modeSelect.addEventListener('change', () => update({ targetMode: modeSelect.value }, 'Target tracking diubah'));
    target.appendChild(mode);

    const sceneObjects = this.callbacks.getSceneObjects?.() || [];
    const objectSelect = document.createElement('label');
    objectSelect.className = 'camera-property-field';
    objectSelect.innerHTML = '<span>Objek target</span><select></select>';
    const targetSelect = objectSelect.querySelector('select');
    for (const object of sceneObjects) {
      const option = document.createElement('option');
      option.value = object.uuid;
      option.textContent = object.name || object.type;
      option.selected = object.uuid === config.targetObjectUuid;
      targetSelect.appendChild(option);
    }
    targetSelect.disabled = config.targetMode !== 'object';
    targetSelect.addEventListener('change', () => {
      const object = sceneObjects.find((entry) => entry.uuid === targetSelect.value);
      update({ targetObjectUuid: targetSelect.value, targetObjectName: object?.name || '' }, 'Objek target diubah');
    });
    target.appendChild(objectSelect);
    for (const axis of ['x', 'y', 'z']) {
      const field = this.createCameraField(`Target ${axis.toUpperCase()}`, config.target[axis === 'x' ? 0 : axis === 'y' ? 1 : 2], 'number', (value) => {
        const next = config.target.slice();
        next[axis === 'x' ? 0 : axis === 'y' ? 1 : 2] = value;
        update({ target: next, targetMode: 'none' }, 'Target kamera diubah');
      });
      target.appendChild(field);
    }
    const aim = document.createElement('button');
    aim.type = 'button';
    aim.className = 'secondary-button camera-property-full-button';
    aim.textContent = 'Aim ke Stage';
    aim.addEventListener('click', () => update({ targetMode: 'stage' }, 'Kamera mengarah ke stage'));
    target.appendChild(aim);
    container.appendChild(target);

    const display = this.createSection('HELPER & PATH', `${config.waypoints.length} WAYPOINT`);
    display.appendChild(this.createCameraCheckbox('Tampilkan kamera', config.visible, (checked) => update({ visible: checked }, 'Visibilitas kamera diubah')));
    display.appendChild(this.createCameraCheckbox('Tampilkan frustum', config.frustumVisible, (checked) => update({ frustumVisible: checked }, 'Frustum kamera diubah')));
    display.appendChild(this.createCameraCheckbox('Kunci transformasi', config.locked, (checked) => update({ locked: checked }, 'Kunci kamera diubah')));
    const pathActions = document.createElement('div');
    pathActions.className = 'camera-export-actions';
    const addWaypoint = document.createElement('button');
    addWaypoint.type = 'button';
    addWaypoint.className = 'secondary-button';
    addWaypoint.textContent = '+ Waypoint';
    addWaypoint.addEventListener('click', () => this.callbacks.onCameraPath?.('add'));
    const deleteWaypoint = document.createElement('button');
    deleteWaypoint.type = 'button';
    deleteWaypoint.className = 'secondary-button';
    deleteWaypoint.textContent = 'Hapus Terakhir';
    deleteWaypoint.addEventListener('click', () => this.callbacks.onCameraPath?.('delete'));
    pathActions.append(addWaypoint, deleteWaypoint);
    display.appendChild(pathActions);
    container.appendChild(display);
    return container;
  }

  createCameraField(label, value, type, onChange) {
    const wrapper = document.createElement('label');
    wrapper.className = 'camera-property-field';
    const title = document.createElement('span');
    title.textContent = label;
    const input = document.createElement('input');
    input.type = type;
    input.value = type === 'number' ? String(Number(value.toFixed(4))) : String(value);
    input.step = type === 'number' ? '0.01' : undefined;
    input.addEventListener('change', () => {
      const next = type === 'number' ? input.valueAsNumber : input.value.trim();
      if (type === 'number' && !Number.isFinite(next)) return;
      if (type === 'text' && !next) return;
      onChange(next);
    });
    wrapper.append(title, input);
    return wrapper;
  }

  createCameraCheckbox(label, checked, onChange) {
    const row = document.createElement('label');
    row.className = 'collision-toggle';
    const copy = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = label;
    copy.appendChild(title);
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    row.append(copy, input);
    return row;
  }

  renderWalkthrough(object) {
    const section = this.createSection('WALKTHROUGH', 'COLLISION');
    const enabled = this.callbacks.isCollisionEnabled?.(object)
      ?? object.userData.walkthroughCollision !== false;
    const row = document.createElement('label');
    row.className = 'collision-toggle';
    const copy = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = 'Collision player';
    const description = document.createElement('small');
    description.textContent = 'Objek menjadi penghalang saat Walkthrough aktif.';
    copy.append(title, description);
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = enabled;
    checkbox.addEventListener('change', () => {
      const applied = this.callbacks.onCollisionToggle?.([object], checkbox.checked);
      if (applied === false) checkbox.checked = !checkbox.checked;
    });
    row.append(copy, checkbox);
    section.appendChild(row);

    const note = document.createElement('p');
    note.className = 'property-note';
    note.textContent = 'Collider dibuat otomatis dari proxy geometri: trimesh untuk arsitektur dan tangga, box untuk furnitur. File GLB dan material tidak diubah.';
    section.appendChild(note);
    return section;
  }

  renderSource(object) {
    const section = this.createSection('SUMBER ASET', '');
    let current = object;
    let sourceFile = '';
    while (current) {
      if (current.userData.sourceFile) {
        sourceFile = current.userData.sourceFile;
        break;
      }
      current = current.parent;
    }
    this.appendInfoRow(section, 'File', sourceFile || 'Objek scene');
    this.appendInfoRow(section, 'Nama asli', object.name || object.type);
    this.appendInfoRow(section, 'UUID', object.uuid);
    return section;
  }

  renderMultiple(objects) {
    const identity = this.createSection('MULTI SELECTION', `${objects.length} OBJEK`);
    const summary = document.createElement('div');
    summary.className = 'multi-summary';
    summary.innerHTML = `<strong>${objects.length}</strong><span>objek terpilih</span>`;
    identity.appendChild(summary);
    identity.appendChild(this.renderActions(objects));

    const lockedCount = objects.filter((object) => isEffectivelyLocked(object)).length;
    const note = document.createElement('p');
    note.className = 'property-note';
    note.textContent = lockedCount
      ? `Gizmo mengubah ${objects.length - lockedCount} objek yang tidak dikunci. ${lockedCount} objek terkunci tetap.`
      : 'Gizmo mengubah seluruh objek terpilih secara bersama.';
    identity.appendChild(note);
    this.container.appendChild(identity);
    this.container.appendChild(this.renderDimensions(objects));

    const details = this.createSection('RINGKASAN', '');
    let meshCount = 0;
    const materials = this.collectMaterials(objects);
    for (const object of objects) {
      object.traverse((child) => {
        if (child.isMesh) meshCount += 1;
      });
    }
    this.appendInfoRow(details, 'Total mesh', String(meshCount));
    this.appendInfoRow(details, 'Material unik', String(materials.length));
    this.appendInfoRow(details, 'Objek terkunci', String(lockedCount));
    this.container.appendChild(details);
    this.container.appendChild(this.renderMaterials(materials));
  }

  createSection(title, meta) {
    const section = document.createElement('section');
    section.className = 'property-section';
    const heading = document.createElement('h3');
    heading.className = 'section-title';
    const titleElement = document.createElement('span');
    titleElement.textContent = title;
    heading.appendChild(titleElement);
    if (meta) {
      const badge = document.createElement('span');
      badge.textContent = meta;
      heading.appendChild(badge);
    }
    section.appendChild(heading);
    return section;
  }

  appendInfoRow(section, label, value) {
    const row = document.createElement('div');
    row.className = 'info-row';
    const labelElement = document.createElement('span');
    labelElement.textContent = label;
    const valueElement = document.createElement('strong');
    valueElement.textContent = value;
    valueElement.title = value;
    row.append(labelElement, valueElement);
    section.appendChild(row);
  }

  formatInputValue(value) {
    const normalized = Math.abs(value) < 0.0005 ? 0 : value;
    return normalized.toFixed(3);
  }

  get selectedObjects() {
    return this.callbacks.getSelectedObjects?.() || [];
  }
}
