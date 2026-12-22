// @ts-check
/**
 * @file The room properties panel (#pp) in the plan editor: name, size, height, scale, rotation,
 * wall color, floor, ceiling, pillar, duplicate, delete, and "walk here". Also the row of room
 * chips under the top bar (#prooms), which selects a room by name (menus stage 6).
 *
 * Owns: rendering #pp and #prooms for the selected room and the room-level edits they offer.
 * Must not: handle pointer gestures on the plan (plan.js) or contain edit math (edit.js).
 * Depends on: state.js, edit.js, layout.js, app.js, plan.js, dom.js, util.js.
 */

import { commitPlanEdit, snapshot } from './app.js';
import { button, byId, el } from './dom.js';
import { applyRoomEdit, clampRoomSize, rotatedRect, scaledRect } from './edit.js';
import { DEFAULT_PILLAR_SIZE_M, MAX_CEILING_M, MIN_CEILING_M, PILLAR_SIZES_M, WALL_COLORS } from './layout.js';
import { closePlan, fitView, planHeight, planView, toScreenY } from './plan.js';
import { session, state } from './state.js';
import { clamp, deepCopy, makeId } from './util.js';

/** @typedef {import('./state.js').Room} Room */
/** @typedef {import('./edit.js').Rect} Rect */

/** Hebrew names of the floor styles, in menu order. */
export const FLOOR_LABELS = { parquet: 'פרקט', planks: 'קרשים', marble: 'שיש', concrete: 'בטון' };

/** Hebrew names of the ceiling styles. */
const CEILING_LABELS = { wood: 'מהגוני', white: 'לבנה' };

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
 * Set the center pillar from the segmented control: off, or on with a side length. One undo
 * step. Art hung on the pillar is removed when the pillar goes or changes size, because its
 * faces move.
 *
 * @param {string} value 'off', or the side length in meters as text.
 * @returns {void}
 */
function setPillarChoice(value) {
  const room = selectedRoom();
  if (!room) return;
  const before = snapshot();
  room.pil = room.pil || { on: 0, s: DEFAULT_PILLAR_SIZE_M };
  const wasOn = !!room.pil.on;
  const oldSize = room.pil.s;
  if (value === 'off') room.pil.on = 0;
  else {
    room.pil.on = 1;
    room.pil.s = +value;
  }
  const facesMoved = !room.pil.on || (wasOn && room.pil.s !== oldSize);
  if (facesMoved) state.a = state.a.filter((art) => !(art.rid === room.id && art.pl));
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
  const shown =
    state.a.filter((art) => art.rid === roomId).length + state.p.filter((pedestal) => pedestal.rid === roomId).length;
  // Undo brings it all back, but a room full of hung works deserves a question first.
  if (
    shown &&
    !confirm(`בחדר הזה ${shown === 1 ? 'יצירה אחת מוצגת' : `${shown} יצירות מוצגות`}. למחוק אותו? אפשר לבטל עם ↶.`)
  )
    return;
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
 * between the top bars (about 110 px with the room chips) and the panel.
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
  const top = 110;
  const bottom = planHeight() - 64 - panelHeight;
  if (roomCenterY > bottom - 20 || roomCenterY < top) {
    planView.z += (roomCenterY - (top + bottom) / 2) / planView.scale;
    session.planDirty = true;
  }
}

/**
 * A labeled number input for a dimension, label above the box so three fit on a phone.
 *
 * @param {string} label Hebrew label.
 * @param {'w'|'d'|'h'} key Dimension.
 * @param {number} value Current value, meters.
 * @param {number} step Input step, meters.
 * @returns {HTMLElement} Label with input.
 */
function dimensionInput(label, key, value, step) {
  return el('label', { className: 'pp-dim' }, [
    label,
    el('input', {
      attrs: { type: 'number', step, value: +(+value).toFixed(2), inputmode: 'decimal', 'data-dim': key },
      on: { change: (event) => setRoomDimension(key, event.target.value) },
    }),
  ]);
}

/**
 * A segmented control: one button per choice, the current one highlighted.
 *
 * @param {string} label Hebrew label of the row.
 * @param {Array<[string, string]>} options [value, label] pairs.
 * @param {string} selected Current value.
 * @param {(value: string) => void} onPick Called with the chosen value.
 * @returns {HTMLElement} Labeled row.
 */
function segmented(label, options, selected, onPick) {
  return el('div', { className: 'pp-line' }, [
    el('span', { className: 'pp-label', text: label }),
    el(
      'div',
      { className: 'seg', attrs: { role: 'group', 'aria-label': label } },
      options.map(([value, text]) => button(text, () => onPick(value), value === selected)),
    ),
  ]);
}

/**
 * The chips under the top bar: "כל המבנה" (fit the whole building, no room selected) and one
 * chip per room, the selected one highlighted. Tapping a room selects it and brings it to the
 * middle of the screen.
 *
 * @returns {void}
 * Side effects: replaces the children of #prooms, may move the plan view.
 */
export function renderRoomChips() {
  const chips = byId('prooms');
  if (session.mode !== 'plan') return;
  const all = button(
    'כל המבנה',
    () => {
      session.selectedRoomId = null;
      expanded = false;
      fitView();
      renderRoomPanel();
    },
    !session.selectedRoomId,
  );
  // Room names are the owner's typing: set as text by button(), never as HTML.
  const rooms = state.L.rooms.map((room) => {
    const chip = button(room.n || 'חדר', () => selectRoom(room.id), room.id === session.selectedRoomId);
    chip.dataset.rid = room.id;
    return chip;
  });
  chips.replaceChildren(all, ...rooms);
  const current = chips.querySelector('button.on');
  if (current) current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/**
 * Select a room from its chip and center the plan on it.
 *
 * @param {string} roomId Room id.
 * @returns {void}
 */
function selectRoom(roomId) {
  const room = state.L.rooms.find((candidate) => candidate.id === roomId);
  if (!room) return;
  session.selectedRoomId = roomId;
  planView.x = room.x + room.w / 2;
  planView.z = room.z + room.d / 2;
  session.planDirty = true;
  renderRoomPanel();
}

/**
 * Show the panel for the selected room, or hide it when no room is selected or the plan is closed.
 *
 * @returns {void}
 */
export function renderRoomPanel() {
  renderRoomChips();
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

  const size = `${+room.w.toFixed(2)} × ${+room.d.toFixed(2)} מ׳, גובה ${+(+room.h).toFixed(2)}`;
  panel.classList.toggle('expanded', expanded);
  if (!expanded) {
    // Collapsed: a card that names the room and offers the two common actions.
    panel.replaceChildren(
      el('div', { className: 'pp-card' }, [
        el('div', {}, [el('b', { text: room.n || 'חדר' }), el('div', { className: 'm', text: size })]),
        el('div', { className: 'pp-card-actions' }, [
          el('button', { attrs: { id: 'pp-edit' }, text: '✏️ עריכת החדר', on: { click: toggleExpanded } }),
          button('🚶 כניסה', walkIntoSelectedRoom),
        ]),
      ]),
    );
    panel.classList.add('on');
    return;
  }
  const swatches = WALL_COLORS.map((color) =>
    el('button', {
      className: 'sw' + (room.wall === color ? ' on' : ''),
      style: { background: color },
      attrs: { 'aria-label': `צבע קיר ${color}`, 'aria-pressed': String(room.wall === color) },
      on: { click: () => setRoomProperty('wall', color) },
    }),
  );
  const pillarValue = room.pil.on ? String(room.pil.s) : 'off';
  panel.replaceChildren(
    el('div', { className: 'panel-head' }, [
      el('h2', { text: 'עריכת חדר' }),
      el('button', { attrs: { id: 'pp-done' }, text: '✓ סיום', on: { click: toggleExpanded } }),
    ]),
    el('label', { className: 'pp-name' }, [
      'שם החדר',
      el('input', { props: { value: room.n }, on: { change: (event) => setRoomProperty('n', event.target.value) } }),
    ]),
    el('div', { className: 'pp-dims' }, [
      dimensionInput('רוחב', 'w', room.w, 0.5),
      dimensionInput('עומק', 'd', room.d, 0.5),
      dimensionInput('גובה', 'h', room.h, 0.5),
    ]),
    el('div', { className: 'pp-line' }, [
      el('span', { className: 'pp-label', text: 'גודל וסיבוב' }),
      el('div', { className: 'pp-buttons' }, [
        el('button', { attrs: { dir: 'ltr' }, text: '−10%', on: { click: () => scaleSelectedRoom(0.9) } }),
        el('button', { attrs: { dir: 'ltr' }, text: '+10%', on: { click: () => scaleSelectedRoom(1.1) } }),
        button('⟲ 90°', () => rotateSelectedRoom(-1)),
        button('⟳ 90°', () => rotateSelectedRoom(1)),
      ]),
    ]),
    el('div', { className: 'pp-line' }, [
      el('span', { className: 'pp-label', text: 'קירות' }),
      el('div', { className: 'pp-buttons' }, [
        ...swatches,
        el('input', {
          attrs: { type: 'color', value: room.wall, 'aria-label': 'צבע אחר' },
          on: { change: (event) => setRoomProperty('wall', event.target.value) },
        }),
      ]),
    ]),
    segmented('רצפה', /** @type {Array<[string, string]>} */ (Object.entries(FLOOR_LABELS)), room.floor, (value) =>
      setRoomProperty('floor', value),
    ),
    segmented(
      'תקרה',
      /** @type {Array<[string, string]>} */ (Object.entries(CEILING_LABELS)),
      room.ceil === 'white' ? 'white' : 'wood',
      (value) => setRoomProperty('ceil', value),
    ),
    segmented(
      'עמוד במרכז',
      [
        ['off', 'בלי'],
        ...PILLAR_SIZES_M.map((size) => /** @type {[string, string]} */ ([String(size), `${size}×${size}`])),
      ],
      pillarValue,
      setPillarChoice,
    ),
    el('div', { className: 'pp-actions' }, [
      button('🚶 כניסה לחדר', walkIntoSelectedRoom),
      button('⧉ שכפול', duplicateSelectedRoom),
      el('button', {
        className: 'pp-delete',
        text: '🗑 מחיקה',
        attrs: state.L.rooms.length < 2 ? { disabled: true, title: 'חייב להישאר חדר אחד' } : {},
        on: { click: deleteSelectedRoom },
      }),
    ]),
  );
  panel.classList.add('on');
}
