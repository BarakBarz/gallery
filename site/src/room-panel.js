// @ts-check
/**
 * @file The room properties panel (#pp) in the plan editor: name, size, height, scale, rotation,
 * wall color, floor, ceiling, pillar, duplicate, delete, and "walk here".
 *
 * Owns: rendering #pp for the selected room and the room-level edits it offers.
 * Must not: handle pointer gestures on the plan (plan.js) or contain edit math (edit.js).
 * Depends on: state.js, edit.js, layout.js, app.js, plan.js, dom.js, util.js.
 */

import { commitPlanEdit, snapshot } from './app.js';
import { button, byId, el } from './dom.js';
import { applyRoomEdit, clampRoomSize, rotatedRect, scaledRect } from './edit.js';
import { DEFAULT_PILLAR_SIZE_M, MAX_CEILING_M, MIN_CEILING_M, PILLAR_SIZES_M, WALL_COLORS } from './layout.js';
import { closePlan, planHeight, planView, toScreenY } from './plan.js';
import { session, state } from './state.js';
import { clamp, deepCopy, makeId } from './util.js';

/** @typedef {import('./state.js').Room} Room */
/** @typedef {import('./edit.js').Rect} Rect */

/** Hebrew names of the floor styles, in menu order. */
export const FLOOR_LABELS = { parquet: 'פרקט סל', planks: 'קרשים כהים', marble: 'שיש משובץ', concrete: 'בטון' };

/** Whether the panel shows the full settings or only the name row. */
let expanded = false;

/**
 * The selected room, if it still exists.
 *
 * @returns {Room|undefined} The room.
 */
function selectedRoom() {
  return state.L.rooms.find((room) => room.id === session.selectedRoomId);
}

/**
 * Change one room's rectangle (and rotation) with art and doors following, as one undo step.
 *
 * @param {Rect} newRect New rectangle.
 * @param {number} [quarterTurns] Clockwise quarter turns.
 * @returns {void}
 */
function editSelectedRect(newRect, quarterTurns = 0) {
  const before = snapshot();
  const result = applyRoomEdit(
    JSON.parse(before),
    /** @type {string} */ (session.selectedRoomId),
    newRect,
    quarterTurns,
  );
  state.L = result.L;
  state.a = result.a;
  state.p = result.p;
  commitPlanEdit(before);
}

/**
 * Set a plain property of the selected room (name, color, floor, ceiling, height).
 *
 * @param {'n'|'wall'|'floor'|'ceil'|'h'} key Room field.
 * @param {string|number} value New value.
 * @returns {void}
 */
function setRoomProperty(key, value) {
  const room = selectedRoom();
  if (!room) return;
  const before = snapshot();
  /** @type {any} */ (room)[key] = value;
  commitPlanEdit(before);
}

/**
 * Set width, depth or height from the number inputs, within the allowed ranges.
 *
 * @param {'w'|'d'|'h'} key Which dimension.
 * @param {string} text Input value, meters.
 * @returns {void}
 */
function setRoomDimension(key, text) {
  const room = selectedRoom();
  if (!room) return;
  const value = +text;
  if (!isFinite(value)) return;
  if (key === 'h') {
    setRoomProperty('h', clamp(value, MIN_CEILING_M, MAX_CEILING_M));
    return;
  }
  const size = clampRoomSize(value);
  editSelectedRect({ x: room.x, z: room.z, w: key === 'w' ? size : room.w, d: key === 'd' ? size : room.d });
}

/**
 * Scale the selected room about its center.
 *
 * @param {number} factor 0.9 or 1.1.
 * @returns {void}
 */
export function scaleSelectedRoom(factor) {
  const room = selectedRoom();
  if (room) editSelectedRect(scaledRect(room, factor));
}

/**
 * Rotate the selected room by 90 degrees about its center.
 *
 * @param {1|-1} direction 1 clockwise, -1 counter-clockwise (on the plan).
 * @returns {void}
 */
export function rotateSelectedRoom(direction) {
  const room = selectedRoom();
  if (room) editSelectedRect(rotatedRect(room), direction);
}

/**
 * Turn the center pillar on or off. Art hung on the pillar is removed with it.
 *
 * @param {boolean} on Pillar wanted.
 * @returns {void}
 */
function setPillar(on) {
  const room = selectedRoom();
  if (!room) return;
  const before = snapshot();
  room.pil = room.pil || { on: 0, s: DEFAULT_PILLAR_SIZE_M };
  room.pil.on = on ? 1 : 0;
  if (!on) state.a = state.a.filter((art) => !(art.rid === room.id && art.pl));
  commitPlanEdit(before);
}

/**
 * Change the pillar size. Art on the pillar is removed, because its faces move.
 *
 * @param {string} text Side length, meters.
 * @returns {void}
 */
function setPillarSize(text) {
  const room = selectedRoom();
  if (!room) return;
  const before = snapshot();
  room.pil.s = +text;
  state.a = state.a.filter((art) => !(art.rid === room.id && art.pl));
  commitPlanEdit(before);
}

/**
 * Delete the selected room with its doors, artworks and pedestals. The last room cannot be deleted.
 *
 * @returns {void}
 */
export function deleteSelectedRoom() {
  const roomId = session.selectedRoomId;
  if (state.L.rooms.length < 2 || !roomId) return;
  const before = snapshot();
  state.L.rooms = state.L.rooms.filter((room) => room.id !== roomId);
  state.L.doors = (state.L.doors || []).filter((door) => door.rid !== roomId);
  state.a = state.a.filter((art) => art.rid !== roomId);
  state.p = state.p.filter((pedestal) => pedestal.rid !== roomId);
  session.selectedRoomId = null;
  commitPlanEdit(before);
}

/**
 * Copy the selected room (without its art) 3 m to its right and select the copy.
 *
 * @returns {void}
 */
function duplicateSelectedRoom() {
  const room = selectedRoom();
  if (!room) return;
  const before = snapshot();
  const copy = deepCopy(room);
  copy.id = makeId();
  copy.x = room.x + room.w + 3;
  copy.n = room.n + ' (עותק)';
  state.L.rooms.push(copy);
  session.selectedRoomId = copy.id;
  commitPlanEdit(before);
}

/**
 * Leave the plan and walk into the selected room.
 *
 * @returns {void}
 */
function walkIntoSelectedRoom() {
  if (!session.selectedRoomId) return;
  session.spawnRoomId = session.selectedRoomId;
  closePlan();
}

/**
 * Expand or collapse the panel. When expanding, scroll the plan so the room stays visible
 * between the top toolbar (62 px) and the panel.
 *
 * @returns {void}
 */
function toggleExpanded() {
  expanded = !expanded;
  renderRoomPanel();
  const room = selectedRoom();
  if (!expanded || !room) return;
  const panelHeight = byId('pp').offsetHeight;
  const roomCenterY = toScreenY(room.z + room.d / 2);
  const top = 62;
  const bottom = planHeight() - 64 - panelHeight;
  if (roomCenterY > bottom - 20 || roomCenterY < top) {
    planView.z += (roomCenterY - (top + bottom) / 2) / planView.scale;
    session.planDirty = true;
  }
}

/**
 * A labeled number input for a dimension.
 *
 * @param {string} label Hebrew label.
 * @param {'w'|'d'|'h'} key Dimension.
 * @param {number} value Current value, meters.
 * @param {number} step Input step, meters.
 * @returns {HTMLElement} Label with input.
 */
function dimensionInput(label, key, value, step) {
  return el('label', {}, [
    label + ' ',
    el('input', {
      attrs: { type: 'number', step, value: +(+value).toFixed(2) },
      on: { change: (event) => setRoomDimension(key, event.target.value) },
    }),
  ]);
}

/**
 * A select element.
 *
 * @param {Array<[string, string]>} options [value, label] pairs.
 * @param {string} selected Selected value.
 * @param {(value: string) => void} onChange Change handler.
 * @returns {HTMLElement} The select.
 */
function selectInput(options, selected, onChange) {
  return el(
    'select',
    { on: { change: (event) => onChange(event.target.value) } },
    options.map(([value, label]) => el('option', { attrs: { value, selected: value === selected }, text: label })),
  );
}

/**
 * Show the panel for the selected room, or hide it when no room is selected or the plan is closed.
 *
 * @returns {void}
 */
export function renderRoomPanel() {
  const panel = byId('pp');
  if (session.mode !== 'plan' || !session.selectedRoomId) {
    panel.classList.remove('on');
    return;
  }
  const room = selectedRoom();
  if (!room) {
    session.selectedRoomId = null;
    panel.classList.remove('on');
    return;
  }
  room.pil = room.pil || { on: 0, s: DEFAULT_PILLAR_SIZE_M };

  const nameRow = el('div', { className: 'row' }, [
    el('input', { props: { value: room.n }, on: { change: (event) => setRoomProperty('n', event.target.value) } }),
    button(expanded ? '▾ סגור' : '▴ הגדרות', toggleExpanded),
    button('🚶', walkIntoSelectedRoom),
    button('🗑', deleteSelectedRoom),
  ]);
  if (!expanded) {
    panel.replaceChildren(nameRow);
    panel.classList.add('on');
    return;
  }
  const swatches = WALL_COLORS.map((color) =>
    el('span', {
      className: 'sw' + (room.wall === color ? ' on' : ''),
      style: { background: color },
      on: { click: () => setRoomProperty('wall', color) },
    }),
  );
  panel.replaceChildren(
    nameRow,
    el('div', { className: 'row' }, [
      dimensionInput('רוחב', 'w', room.w, 0.5),
      dimensionInput('עומק', 'd', room.d, 0.5),
      dimensionInput('גובה', 'h', room.h, 0.5),
    ]),
    el('div', { className: 'row' }, [
      'גודל ',
      button('−10%', () => scaleSelectedRoom(0.9)),
      button('+10%', () => scaleSelectedRoom(1.1)),
      ' סיבוב ',
      button('⟲ 90°', () => rotateSelectedRoom(-1)),
      button('⟳ 90°', () => rotateSelectedRoom(1)),
    ]),
    el('div', { className: 'row' }, [
      'קירות ',
      ...swatches,
      el('input', {
        attrs: { type: 'color', value: room.wall },
        on: { change: (event) => setRoomProperty('wall', event.target.value) },
      }),
    ]),
    el('div', { className: 'row' }, [
      'רצפה ',
      selectInput(/** @type {Array<[string, string]>} */ (Object.entries(FLOOR_LABELS)), room.floor, (value) =>
        setRoomProperty('floor', value),
      ),
      ' תקרה ',
      selectInput(
        [
          ['wood', 'לייסטים מהגוני'],
          ['white', 'לבנה'],
        ],
        room.ceil === 'white' ? 'white' : 'wood',
        (value) => setRoomProperty('ceil', value),
      ),
    ]),
    el('div', { className: 'row' }, [
      el('label', {}, [
        el('input', {
          attrs: { type: 'checkbox', checked: !!room.pil.on },
          on: { change: (event) => setPillar(event.target.checked) },
        }),
        ' עמוד במרכז',
      ]),
      ' ',
      selectInput(
        PILLAR_SIZES_M.map((size) => [String(size), `${size}×${size}`]),
        String(room.pil.s),
        setPillarSize,
      ),
      ' ',
      button('⧉ שכפל', duplicateSelectedRoom),
    ]),
  );
  panel.classList.add('on');
}
