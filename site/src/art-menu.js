// @ts-check
/**
 * @file The 3D context menu: what happens after tapping a wall, floor, artwork or pedestal.
 * Hang a work at the nail, move or resize a hung work, add, lift, place or remove a pedestal,
 * choose its model and adjust the model's rotation, scale and the pedestal height.
 *
 * Owns: hanging and pedestal actions, the hint line (#h) while a pedestal or artwork is carried.
 * The placement math lives in hang.js (pure, unit tested).
 * Must not: edit rooms (room-panel.js) or know about pointer input (controls.js).
 * Depends on: state.js, app.js, panels.js, artworks.js, world.js, layout.js, hang.js, dom.js, util.js.
 */

import { cancelArtworkMove, finishGalleryEdit, recordHistory, save, snapshot } from './app.js';
import { DEFAULT_PEDESTAL_HEIGHT_M, applyModelTransform, rebuildArtworks, rebuildPedestal } from './artworks.js';
import { button, byId, el } from './dom.js';
import { placeOnWall, resizedPosition } from './hang.js';
import { DEFAULT_CEILING_M, roomIdAt } from './layout.js';
import { closePanels, showPanel, thumbnailImage } from './panels.js';
import { session, state } from './state.js';
import { makeId } from './util.js';
import { canStand, nailMarker } from './world.js';

/** @typedef {import('./state.js').Artwork} Artwork */
/** @typedef {import('./state.js').Pedestal} Pedestal */
/** @typedef {import('./state.js').PickHit} PickHit */

/** Image heights offered in the wall menu: [meters, Hebrew label]. */
const HANG_SIZES = /** @type {Array<[number, string]>} */ ([
  [0.6, 'קטן'],
  [1, 'בינוני'],
  [1.6, 'גדול'],
]);
/** Help line while an artwork is carried. */
const MOVE_HINT = 'הקש על קיר כדי לתלות כאן. ↩ לביטול';
/** Which slider changed: rotation axes 0-2 are indexes into Pedestal.r. */
const SLIDER_SCALE = 3;
const SLIDER_PEDESTAL_HEIGHT = 4;

/**
 * The cursor (nail) as a non-null value. Menu actions only run while one is set.
 *
 * @returns {PickHit} The current pick hit.
 */
function cursor() {
  return /** @type {PickHit} */ (session.cursor);
}

/**
 * A grid of library works of one kind, each clickable. Shows a hint when there are none.
 *
 * @param {'i'|'g'} kind Images or models.
 * @param {(workId: string) => void} onPick Called with the chosen work id.
 * @returns {HTMLElement} Grid or hint paragraph.
 */
function worksGrid(kind, onPick) {
  const works = state.w.filter((work) => work.t === kind);
  if (!works.length) return el('p', { text: 'אין עדיין. אפשר להעלות דרך ⚙️ הגדרות.' });
  return el(
    'div',
    { className: 'grid' },
    works.map((work) =>
      kind === 'i'
        ? thumbnailImage(work, () => onPick(work.id))
        : el('div', { className: 't', on: { click: () => onPick(work.id) } }, ['📦', el('br'), work.n]),
    ),
  );
}

/**
 * Sliders for the model on a pedestal: rotation on three axes (degrees), scale, pedestal height.
 * The history snapshot is taken on the first move and recorded on release.
 *
 * @param {Pedestal} pedestal The pedestal.
 * @returns {HTMLElement[]} Panel content.
 */
function modelControls(pedestal) {
  const rotation = pedestal.r || [0, 0, 0];
  /**
   * One labeled range slider.
   *
   * @param {string} label Label text.
   * @param {number} min Minimum.
   * @param {number} max Maximum.
   * @param {number} step Step.
   * @param {number} value Current value.
   * @param {number} target Which value it changes (0-2 rotation, 3 scale, 4 height).
   * @returns {HTMLElement} Label wrapping the input.
   */
  const slider = (label, min, max, step, value, target) =>
    el('label', {}, [
      label,
      el('input', {
        attrs: { type: 'range', min, max, step, value },
        on: {
          input: (event) => adjustModel(target, event.target.value),
          change: endModelAdjust,
        },
      }),
    ]);
  return [
    el('p', { text: 'סיבוב וגודל:' }),
    ...['X', 'Y', 'Z'].map((axis, i) => slider(axis, -180, 180, 5, rotation[i], i)),
    slider('גודל', 0.3, 2, 0.05, pedestal.s || 1, SLIDER_SCALE),
    slider('גובה בסיס', 0.3, 1.6, 0.05, pedestal.ph || DEFAULT_PEDESTAL_HEIGHT_M, SLIDER_PEDESTAL_HEIGHT),
    el('p', {}, [button('איפוס', resetModel)]),
  ];
}

/**
 * A row of the three hang sizes, the current one highlighted.
 *
 * @param {number} current Height now chosen, meters.
 * @param {(height: number) => void} onPick Called with the chosen height.
 * @returns {HTMLElement} Paragraph with the buttons.
 */
function sizeButtons(current, onPick) {
  /** @type {Array<Node|string>} */
  const row = ['גודל: '];
  HANG_SIZES.forEach(([height, label], i) => {
    if (i) row.push(' ');
    row.push(button(label, () => onPick(height), current === height));
  });
  return el('p', {}, row);
}

/**
 * Open the context menu for whatever the nail is on.
 *
 * @returns {void}
 */
export function openMenu() {
  const kind = session.cursor && session.cursor.kind;
  /** @type {Array<Node|null|undefined|false>} */
  let content;
  if (session.carriedArtworkId) {
    content = [el('p', { text: 'יצירה בהרמה. ' + MOVE_HINT }), button('↩ החזר למקומו', cancelArtworkMove)];
  } else if (session.carriedPedestalId) {
    content = [el('p', { text: 'בסיס בהרמה. הקש על הרצפה כדי להניח.' }), button('↩ החזר למקומו', unliftPedestal)];
  } else if (!session.editEnabled) {
    content = [el('p', { text: 'מצב עריכה כבוי (⚙️ הגדרות).' })];
  } else if (!kind) {
    content = [el('p', { text: 'הקש על קיר או רצפה כדי לסמן מסמר. אחר כך לחיצה ימנית או לחיצה ארוכה לפתיחת תפריט.' })];
  } else if (kind === 'wall') {
    const sizeChoice = sizeButtons(session.hangHeightM, (height) => {
      session.hangHeightM = height;
      openMenu();
    });
    content = [sizeChoice, worksGrid('i', hangWork)];
  } else if (kind === 'floor') {
    content = [button('➕ הוסף בסיס לפסל כאן', addPedestalAtNail)];
  } else if (kind === 'ped') {
    const pedestal = state.p.find((candidate) => candidate.id === cursor().id);
    content = [
      ...(pedestal && pedestal.m ? modelControls(pedestal) : []),
      el('p', { text: 'בחר מודל לבסיס:' }),
      worksGrid('g', putModelOnPedestal),
      el('p', {}, [button('✋ הרם בסיס', liftPedestal), ' ', button('🗑 הסר בסיס', deletePedestal)]),
    ];
  } else {
    const art = state.a.find((candidate) => candidate.id === cursor().id);
    content = [
      ...(art ? [sizeButtons(art.h, resizeArtwork)] : []),
      el('p', {}, [button('✋ הזז יצירה', liftArtwork), ' ', button('🗑 הסר יצירה', deleteArtwork)]),
    ];
  }
  showPanel(content);
}

/**
 * Where a frame of this work and size goes for a wall tap, and the room it then belongs to.
 * The rules (inside the wall piece, floor and ceiling margins, 0.03 m off the wall) are in
 * hang.js; the room is the wall's own, or the room around the frame for a lintel.
 *
 * @param {PickHit} hit Wall or pillar pick.
 * @param {string} workId Image work id (for its width).
 * @param {number} imageHeightM Image height, meters.
 * @returns {Pick<Artwork, 'p'|'n'|'rid'|'pl'>} Position fields for the artwork.
 */
function wallPlacement(hit, workId, imageHeightM) {
  const work = state.w.find((candidate) => candidate.id === workId);
  const { p, n } = placeOnWall(
    [hit.point.x, hit.point.y, hit.point.z],
    [hit.normal.x, hit.normal.y, hit.normal.z],
    hit.face,
    imageHeightM,
    (work && work.r) || 1,
  );
  return {
    p,
    n,
    rid: hit.roomId || /** @type {string} */ (roomIdAt(state.L.rooms, p[0], p[2])),
    pl: hit.onPillar ? 1 : 0,
  };
}

/**
 * Hang an image at the nail (see wallPlacement for where exactly).
 *
 * @param {string} workId Image work id.
 * @returns {void}
 */
function hangWork(workId) {
  const before = snapshot();
  const size = session.hangHeightM;
  state.a.push({ id: makeId(), w: workId, h: size, ...wallPlacement(cursor(), workId, size) });
  recordHistory(before);
  finishGalleryEdit();
}

/**
 * Change the size of the artwork under the nail, keeping its place on the wall (only its height
 * is kept within the floor and ceiling margins). One undo step. The menu stays open.
 *
 * @param {number} imageHeightM New image height, meters.
 * @returns {void}
 */
function resizeArtwork(imageHeightM) {
  const art = state.a.find((candidate) => candidate.id === cursor().id);
  if (!art || art.h === imageHeightM) return;
  const before = snapshot();
  const room = state.L.rooms.find((candidate) => candidate.id === art.rid);
  art.h = imageHeightM;
  art.p = resizedPosition(art.p, imageHeightM, room ? room.h : DEFAULT_CEILING_M);
  recordHistory(before);
  rebuildArtworks();
  save();
  openMenu();
}

/**
 * Lift the artwork under the nail: it shows see-through where it hangs until a wall tap hangs it
 * there (placeCarriedArtwork) or the move is cancelled (cancelArtworkMove in app.js).
 * Works like lifting a pedestal, so it feels the same.
 *
 * @returns {void}
 */
function liftArtwork() {
  session.carriedArtworkId = cursor().id || null;
  session.cursor = null;
  nailMarker.visible = false;
  rebuildArtworks();
  closePanels();
  const hint = byId('h');
  hint.textContent = MOVE_HINT;
  hint.style.opacity = '1';
}

/**
 * Hang the carried artwork on the tapped wall or pillar, centered on the tap point, keeping its
 * id, work, size and label. One undo step.
 *
 * @param {PickHit} hit A wall or pillar pick.
 * @returns {void}
 */
export function placeCarriedArtwork(hit) {
  const art = state.a.find((candidate) => candidate.id === session.carriedArtworkId);
  if (!art) {
    cancelArtworkMove();
    return;
  }
  const before = snapshot();
  Object.assign(art, wallPlacement(hit, art.w, art.h));
  recordHistory(before);
  session.carriedArtworkId = null;
  byId('h').style.opacity = '0';
  rebuildArtworks();
  save();
}

/**
 * Add an empty pedestal at the nail on the floor.
 *
 * @returns {void}
 */
function addPedestalAtNail() {
  const before = snapshot();
  const hit = cursor();
  state.p.push({
    id: makeId(),
    x: hit.point.x,
    z: hit.point.z,
    m: null,
    rid: hit.roomId || /** @type {string} */ (roomIdAt(state.L.rooms, hit.point.x, hit.point.z)),
    ph: DEFAULT_PEDESTAL_HEIGHT_M,
  });
  recordHistory(before);
  finishGalleryEdit();
}

/**
 * Put a model on the selected pedestal, with rotation and scale reset.
 *
 * @param {string} workId Model work id.
 * @returns {void}
 */
function putModelOnPedestal(workId) {
  const before = snapshot();
  const pedestal = state.p.find((candidate) => candidate.id === cursor().id);
  if (!pedestal) return;
  pedestal.m = workId;
  pedestal.r = [0, 0, 0];
  pedestal.s = 1;
  recordHistory(before);
  rebuildArtworks();
  save();
  openMenu();
}

/**
 * Remove the selected pedestal (and its model placement).
 *
 * @returns {void}
 */
function deletePedestal() {
  const before = snapshot();
  state.p = state.p.filter((pedestal) => pedestal.id !== cursor().id);
  recordHistory(before);
  finishGalleryEdit();
}

/**
 * Take the selected artwork off the wall.
 *
 * @returns {void}
 */
function deleteArtwork() {
  const before = snapshot();
  state.a = state.a.filter((art) => art.id !== cursor().id);
  recordHistory(before);
  finishGalleryEdit();
}

/**
 * Live update from a slider. The first move of a drag takes the undo snapshot.
 *
 * @param {number} slider 0-2 rotation axis, 3 scale, 4 pedestal height.
 * @param {string} value Slider value.
 * @returns {void}
 */
function adjustModel(slider, value) {
  const pedestal = state.p.find((candidate) => candidate.id === cursor().id);
  if (!pedestal) return;
  if (!session.pendingSnapshot) session.pendingSnapshot = snapshot();
  if (slider === SLIDER_SCALE) {
    pedestal.s = +value;
  } else if (slider === SLIDER_PEDESTAL_HEIGHT) {
    pedestal.ph = +value;
    rebuildPedestal(pedestal); // the pedestal body itself changes size
    return;
  } else {
    pedestal.r = pedestal.r || [0, 0, 0];
    pedestal.r[slider] = +value;
  }
  applyModelTransform(pedestal);
}

/**
 * Reset rotation, scale and pedestal height of the selected pedestal.
 *
 * @returns {void}
 */
function resetModel() {
  const pedestal = state.p.find((candidate) => candidate.id === cursor().id);
  if (!pedestal) return;
  if (!session.pendingSnapshot) session.pendingSnapshot = snapshot();
  pedestal.r = [0, 0, 0];
  pedestal.s = 1;
  pedestal.ph = DEFAULT_PEDESTAL_HEIGHT_M;
  endModelAdjust();
  applyModelTransform(pedestal);
  rebuildPedestal(pedestal);
  openMenu();
}

/**
 * Slider released: record the change in history once, and save.
 *
 * @returns {void}
 */
function endModelAdjust() {
  if (session.pendingSnapshot) {
    recordHistory(session.pendingSnapshot);
    session.pendingSnapshot = null;
  }
  save();
}

/**
 * Pick up the selected pedestal; the next floor tap places it.
 *
 * @returns {void}
 */
function liftPedestal() {
  session.carriedPedestalId = cursor().id || null;
  session.cursor = null;
  nailMarker.visible = false;
  rebuildArtworks();
  closePanels();
  const hint = byId('h');
  hint.textContent = 'בסיס בהרמה: הקש על הרצפה כדי להניח';
  hint.style.opacity = '1';
}

/**
 * Cancel carrying: the pedestal returns to where it was.
 *
 * @returns {void}
 */
function unliftPedestal() {
  session.carriedPedestalId = null;
  byId('h').style.opacity = '0';
  finishGalleryEdit();
}

/**
 * Set the carried pedestal down at a floor point, if there is room for it.
 *
 * @param {number} x Floor position, meters.
 * @param {number} z Floor position, meters.
 * @returns {void}
 */
export function placeCarriedPedestal(x, z) {
  const pedestal = state.p.find((candidate) => candidate.id === session.carriedPedestalId);
  if (!pedestal || !canStand(x, z)) return;
  const before = snapshot();
  pedestal.x = x;
  pedestal.z = z;
  pedestal.rid = /** @type {string} */ (roomIdAt(state.L.rooms, x, z));
  recordHistory(before);
  session.carriedPedestalId = null;
  byId('h').style.opacity = '0';
  rebuildArtworks();
  save();
}
