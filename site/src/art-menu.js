// @ts-check
/**
 * @file The 3D context menu: what happens after tapping a wall, floor, artwork or pedestal.
 * Hang a work at the nail, move or resize a hung work, add, lift, place or remove a pedestal,
 * choose its model and adjust the model's rotation, scale and the pedestal height. Since menus
 * stage 5 each menu opens with a header (picture, name, year) and big touch-sized controls.
 *
 * Owns: hanging and pedestal actions, the hint line (#h) while a pedestal or artwork is carried.
 * The placement math lives in hang.js (pure, unit tested).
 * Must not: edit rooms (room-panel.js) or know about pointer input (controls.js).
 * Depends on: state.js, app.js, panels.js, artworks.js, world.js, layout.js, hang.js, dom.js, util.js,
 *   library.js, work-view.js.
 */

import { cancelArtworkMove, finishGalleryEdit, recordHistory, save, snapshot } from './app.js';
import { DEFAULT_PEDESTAL_HEIGHT_M, applyModelTransform, rebuildArtworks, rebuildPedestal } from './artworks.js';
import { button, byId, el } from './dom.js';
import { placeOnWall, resizedPosition } from './hang.js';
import { DEFAULT_CEILING_M, roomIdAt } from './layout.js';
import { placementCount } from './library.js';
import { closePanels, openScreen, openWorkEditor, showPanel, thumbnailImage } from './panels.js';
import { session, state } from './state.js';
import { makeId } from './util.js';
import { openWorkView } from './work-view.js';
import { canStand, nailMarker } from './world.js';

/** @typedef {import('./state.js').Artwork} Artwork */
/** @typedef {import('./state.js').Pedestal} Pedestal */
/** @typedef {import('./state.js').PickHit} PickHit */
/** @typedef {import('./state.js').Work} Work */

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
 * A grid of library works of one kind to choose from. Works not yet in the gallery come first,
 * because those are usually the ones being looked for. A button under it adds new works.
 *
 * @param {'i'|'g'} kind Images or models.
 * @param {(workId: string) => void} onPick Called with the chosen work id.
 * @returns {HTMLElement[]} Grid (or a hint when there are none) and the add button.
 */
function worksGrid(kind, onPick) {
  const works = state.w.filter((work) => work.t === kind);
  /**
   * Whether a work is already on a wall or a pedestal.
   *
   * @param {Work} work Work.
   * @returns {boolean} True when it is shown somewhere.
   */
  const shown = (work) => placementCount(work.id, state.a, state.p) > 0;
  const ordered = [...works.filter((work) => !shown(work)), ...works.filter(shown)];
  const addButton = el('button', {
    className: 'mp-add',
    text: kind === 'i' ? '＋ העלאת תמונה חדשה' : '＋ העלאת מודל חדש',
    on: { click: () => openScreen('add') },
  });
  if (!works.length) {
    return [el('p', { className: 'm', text: kind === 'i' ? 'עדיין אין תמונות.' : 'עדיין אין פסלים.' }), addButton];
  }
  const cards = ordered.map((work) =>
    // Names are the owner's typing: always set as text, never as HTML.
    el('button', { className: 'wc', attrs: { 'data-id': work.id }, on: { click: () => onPick(work.id) } }, [
      el('div', { className: 'wc-pic' }, [
        kind === 'i' ? thumbnailImage(work) : '🗿',
        shown(work) ? el('span', { className: 'wc-badge', text: 'בגלריה' }) : null,
      ]),
      el('span', { className: 'wc-name', text: work.n || 'ללא שם' }),
    ]),
  );
  return [el('div', { className: 'mp-grid' }, cards), addButton];
}

/**
 * The top of a menu: a small picture, a title and a line under it.
 *
 * @param {Work|undefined} work Work shown, if any.
 * @param {string} title Title (used when there is no work, or above its name).
 * @returns {HTMLElement} Header.
 */
function menuHeader(work, title) {
  const picture = work && work.t === 'i' ? thumbnailImage(work) : el('span', { text: work ? '🗿' : '🖼' });
  const line = work ? [work.y, title].filter(Boolean).join(' · ') : '';
  return el('div', { className: 'mp-head' }, [
    work ? el('div', { className: 'mp-pic' }, [picture]) : null,
    el('div', {}, [
      el('b', { text: work ? work.n || 'ללא שם' : title }),
      line ? el('div', { className: 'm', text: line }) : null,
    ]),
  ]);
}

/**
 * A big row of buttons, for the actions of a menu.
 *
 * @param {Array<[string, () => void]>} actions [label, handler] pairs.
 * @returns {HTMLElement} The row.
 */
function actionRow(actions) {
  return el(
    'div',
    { className: 'mp-actions' },
    actions.map(([label, onClick]) => button(label, onClick)),
  );
}

/**
 * Sliders for the model on a pedestal: size, pedestal height and turning around (the usual
 * three), and tipping forward or sideways under "מתקדם" (rarely needed, easy to get wrong).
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
    el('label', { className: 'mp-slider' }, [
      label,
      el('input', {
        attrs: { type: 'range', min, max, step, value, 'data-target': target },
        on: {
          input: (event) => adjustModel(target, event.target.value),
          change: endModelAdjust,
        },
      }),
    ]);
  const tipped = rotation[0] !== 0 || rotation[2] !== 0;
  return [
    slider('גודל', 0.3, 2, 0.05, pedestal.s || 1, SLIDER_SCALE),
    slider('גובה בסיס', 0.3, 1.6, 0.05, pedestal.ph || DEFAULT_PEDESTAL_HEIGHT_M, SLIDER_PEDESTAL_HEIGHT),
    slider('סיבוב', -180, 180, 5, rotation[1], 1),
    el('details', { className: 'mp-more', props: { open: tipped } }, [
      el('summary', { text: 'הטיה (מתקדם)' }),
      slider('קדימה', -180, 180, 5, rotation[0], 0),
      slider('לצד', -180, 180, 5, rotation[2], 2),
    ]),
    actionRow([['⟲ איפוס', resetModel]]),
  ];
}

/**
 * The three hang sizes as one segmented control, the current one highlighted.
 *
 * @param {number} current Height now chosen, meters.
 * @param {(height: number) => void} onPick Called with the chosen height.
 * @returns {HTMLElement} The control.
 */
function sizeButtons(current, onPick) {
  return el(
    'div',
    { className: 'seg mp-sizes', attrs: { role: 'group', 'aria-label': 'גודל' } },
    HANG_SIZES.map(([height, label]) => button(label, () => onPick(height), current === height)),
  );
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
    content = [el('p', { text: 'יצירה בהרמה. ' + MOVE_HINT }), actionRow([['↩ החזר למקומו', cancelArtworkMove]])];
  } else if (session.carriedPedestalId) {
    content = [
      el('p', { text: 'בסיס בהרמה. הקש על הרצפה כדי להניח.' }),
      actionRow([['↩ החזר למקומו', unliftPedestal]]),
    ];
  } else if (!session.editEnabled) {
    content = [el('p', { text: 'מצב עריכה כבוי (⚙️ הגדרות).' })];
  } else if (!kind) {
    content = [el('p', { text: 'הקש על קיר או רצפה כדי לסמן מסמר. אחר כך לחיצה ימנית או לחיצה ארוכה לפתיחת תפריט.' })];
  } else if (kind === 'wall') {
    const sizeChoice = sizeButtons(session.hangHeightM, (height) => {
      session.hangHeightM = height;
      openMenu();
    });
    content = [menuHeader(undefined, 'מה לתלות כאן?'), sizeChoice, ...worksGrid('i', hangWork)];
  } else if (kind === 'floor') {
    content = [menuHeader(undefined, 'רצפה'), actionRow([['➕ הוספת בסיס לפסל כאן', addPedestalAtNail]])];
  } else if (kind === 'ped') {
    const pedestal = state.p.find((candidate) => candidate.id === cursor().id);
    const model = pedestal && pedestal.m ? state.w.find((work) => work.id === pedestal.m) : undefined;
    content = [
      menuHeader(model, model ? 'פסל על בסיס' : 'בסיס ריק'),
      ...(pedestal && model ? modelControls(pedestal) : []),
      el('details', { className: 'mp-more', props: { open: !model } }, [
        el('summary', { text: model ? 'החלפת הפסל' : 'בחירת פסל לבסיס' }),
        ...worksGrid('g', putModelOnPedestal),
      ]),
      actionRow([
        ...(model ? /** @type {Array<[string, () => void]>} */ ([['🔍 צפייה', () => viewOnMenu('ped')]]) : []),
        ['✋ הזזת בסיס', liftPedestal],
        ['🗑 הסרה', deletePedestal],
      ]),
    ];
  } else {
    const art = state.a.find((candidate) => candidate.id === cursor().id);
    const work = art && state.w.find((candidate) => candidate.id === art.w);
    content = [
      menuHeader(work, 'על הקיר'),
      ...(art ? [sizeButtons(art.h, resizeArtwork)] : []),
      actionRow([
        ['✋ הזזה', liftArtwork],
        ['🔍 צפייה', () => viewOnMenu('art')],
        ...(work ? /** @type {Array<[string, () => void]>} */ ([['✏️ פרטים', () => editDetails(work.id)]]) : []),
      ]),
      el('button', { className: 'mp-remove', text: 'הורדה מהקיר (נשארת ביצירות)', on: { click: deleteArtwork } }),
    ];
  }
  showPanel(content);
}

/**
 * Open the closer look at the work or sculpture under the nail, as a visitor would see it.
 *
 * @param {'art'|'ped'} kind Hung work or pedestal.
 * @returns {void}
 */
function viewOnMenu(kind) {
  const id = cursor().id;
  closePanels();
  if (id) openWorkView(kind, id);
}

/**
 * Open the works screen on this work's details (name, year, date, description).
 *
 * @param {string} workId Work id.
 * @returns {void}
 */
function editDetails(workId) {
  closePanels();
  openWorkEditor(workId);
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
