// @ts-check
/**
 * @file Panels and screens: the shared menu panel (#mp) used by the 3D menu, templates and
 * export, and the three screens of the main menu: add (#add), works (#lib) and settings (#sp).
 *
 * Owns: opening and closing these, the works list, uploads, the quality setting.
 * Must not: contain editing rules for rooms or art (see art-menu.js, room-panel.js).
 * Depends on: dom.js, state.js, app.js, artworks.js, world.js, media.js, cloud-sync.js, library.js,
 * storage/cloud-data.js (only to ask whether dates and descriptions reach the cloud).
 *
 * In cloud mode (session.cloud) uploads, renames and deletes go to cloud-sync.js, and the quality
 * setting stays on this device; in local-only mode everything works as before.
 */

import { cancelArtworkMove, save } from './app.js';
import { rebuildArtworks } from './artworks.js';
import {
  deleteCloudWork,
  renderCloudSection,
  saveCloudQuality,
  saveCloudWork,
  uploadCloudFiles,
} from './cloud-sync.js';
import { button, byId, el } from './dom.js';
import {
  DESCRIPTION_MAX_CHARS,
  WORK_FILTERS,
  cleanDate,
  cleanDescription,
  filterWorks,
  placementCount,
  plaqueAfterDate,
} from './library.js';
import { workDetailsInCloud } from './storage/cloud-data.js';
import { showThumbnail } from './media.js';
import { session, state } from './state.js';
import { makeId } from './util.js';
import { applyQuality } from './world.js';

/** @typedef {import('./state.js').Work} Work */
/** @typedef {import('./library.js').WorkFilter} WorkFilter */

/** Longest side of an uploaded image after resizing in local-only mode, pixels. Keeps saves small. */
const MAX_IMAGE_SIDE_PX = 1400;
/** JPEG quality of resized uploads. */
const JPEG_QUALITY = 0.85;

/** Every panel that closePanels hides. */
const PANEL_IDS = ['mp', 'add', 'lib', 'sp', 'share'];

/** What the works screen shows; kept while the app runs so reopening it keeps the search. */
const library = {
  query: '',
  /** @type {WorkFilter} */
  filter: 'all',
  /**
   * Work being edited, or null for the grid.
   *
   * @type {string|null}
   */
  editingId: null,
};

/**
 * Show content in the menu panel, followed by a close button. Closes the other panels.
 *
 * @param {Array<Node|string|null|undefined|false>} content Nodes to show.
 * @returns {void}
 */
export function showPanel(content) {
  closePanels();
  const panel = byId('mp');
  const nodes = /** @type {Array<Node|string>} */ (content.filter((node) => node));
  panel.replaceChildren(...nodes, el('p', {}, [button('סגור', closePanels)]));
  panel.classList.add('on');
}

/**
 * Close all panels and screens.
 *
 * @returns {void}
 */
export function closePanels() {
  for (const id of PANEL_IDS) byId(id).classList.remove('on');
}

/**
 * Open one panel, closing the others.
 *
 * @param {'add'|'lib'|'sp'} id Panel element id.
 * @returns {void}
 */
function openScreen(id) {
  closePanels();
  byId(id).classList.add('on');
}

/**
 * Open the works screen with a fresh list. Viewers have no button for it.
 *
 * @returns {void}
 */
export function openLibrary() {
  library.editingId = null;
  renderWorksList();
  openScreen('lib');
}

/**
 * Open the settings screen. A viewer sees only quality and sign-out (the rest is hidden by the
 * `viewer` class on the body).
 *
 * @returns {void}
 */
export function openSettings() {
  renderCloudSection();
  markQuality();
  openScreen('sp');
}

/**
 * Highlight the quality button in use.
 *
 * @returns {void}
 */
function markQuality() {
  for (const choice of byId('qs').querySelectorAll('button')) {
    const active = choice.dataset.q === String(state.q);
    choice.classList.toggle('on', active);
    choice.setAttribute('aria-pressed', String(active));
  }
}

/**
 * Change the graphics quality and rebuild what depends on it.
 *
 * @param {string|number} value 0, 1 or 2.
 * @returns {void}
 */
export function setQuality(value) {
  state.q = /** @type {0|1|2} */ (+value);
  applyQuality();
  rebuildArtworks();
  markQuality();
  // Per device: in cloud mode it stays in this browser and never triggers a gallery save.
  if (session.cloud) saveCloudQuality(state.q);
  else save();
}

/**
 * A clickable thumbnail of an image work.
 *
 * @param {Work} work Image work.
 * @param {() => void} [onClick] Click handler.
 * @returns {HTMLImageElement} The image; its picture arrives when loaded.
 */
export function thumbnailImage(work, onClick) {
  const image = /** @type {HTMLImageElement} */ (
    el('img', { attrs: { alt: '' }, on: onClick ? { click: onClick } : {} })
  );
  showThumbnail(image, work);
  return image;
}

/**
 * Fill the works screen: the grid of cards that match the search and the filter, or the editor of
 * one work. Called again after every upload, rename and delete.
 *
 * @returns {void}
 * Side effects: replaces the children of #wl and #we, toggles `editing` on #lib.
 */
export function renderWorksList() {
  const editing = library.editingId && state.w.find((work) => work.id === library.editingId);
  if (!editing) library.editingId = null;
  byId('lib').classList.toggle('editing', !!editing);
  if (editing) renderWorkEditor(editing);
  else byId('we').replaceChildren();
  for (const chip of byId('lib-f').querySelectorAll('button')) {
    const active = chip.dataset.f === library.filter;
    chip.classList.toggle('on', active);
    chip.setAttribute('aria-pressed', String(active));
  }
  const list = byId('wl');
  if (!state.w.length) {
    byId('lib-count').textContent = '';
    list.replaceChildren(el('p', { className: 'm', text: 'עדיין אין יצירות. לוחצים על "הוספה".' }));
    return;
  }
  const shown = filterWorks(state.w, state.a, state.p, library.query, library.filter);
  byId('lib-count').textContent =
    shown.length === state.w.length ? `${state.w.length} יצירות` : `${shown.length} מתוך ${state.w.length} יצירות`;
  if (!shown.length) {
    list.replaceChildren(el('p', { className: 'm', text: 'לא נמצאו יצירות. אפשר לנסות מילה אחרת או "הכול".' }));
    return;
  }
  list.replaceChildren(...shown.map(workCard));
}

/**
 * One card of the grid: picture, a badge saying whether it is in the gallery, name and year.
 * Tapping it opens the editor.
 *
 * @param {Work} work Work.
 * @returns {HTMLElement} The card (a button, so it works with the keyboard).
 */
function workCard(work) {
  const places = placementCount(work.id, state.a, state.p);
  // Name and year are the owner's typing: always set as text, never as HTML.
  return el('button', { className: 'wc', attrs: { 'data-id': work.id }, on: { click: () => editWork(work.id) } }, [
    el('div', { className: 'wc-pic' }, [
      work.t === 'i' ? thumbnailImage(work) : '🗿',
      el('span', {
        className: places ? 'wc-badge' : 'wc-badge free',
        text: places ? `בגלריה${places > 1 ? ` ×${places}` : ''}` : 'לא בגלריה',
      }),
    ]),
    el('span', { className: 'wc-name', text: work.n || 'ללא שם' }),
    el('span', { className: 'wc-year', text: work.y || '' }),
  ]);
}

/**
 * Open the editor of one work inside the works screen.
 *
 * @param {string|null} workId Work id, or null to go back to the grid.
 * @returns {void}
 */
function editWork(workId) {
  library.editingId = workId;
  renderWorksList();
  byId('lib').scrollTop = 0;
}

/**
 * The editor of one work: a large picture, name, year or age, date, description, where it is
 * shown, and delete.
 *
 * @param {Work} work Work being edited.
 * @returns {void}
 * Side effects: replaces the children of #we.
 */
function renderWorkEditor(work) {
  const places = placementCount(work.id, state.a, state.p);
  const where = places
    ? `מוצגת בגלריה ${places === 1 ? 'במקום אחד' : `ב-${places} מקומות`}.`
    : work.t === 'i'
      ? 'עוד לא בגלריה. כדי לתלות: "מצב עריכה", ואז לוחצים על קיר.'
      : 'עוד לא בגלריה. כדי להציג: "מצב עריכה", לוחצים על הרצפה ובוחרים מעמד.';
  /** @type {Array<HTMLElement|null>} */
  const parts = [
    el('p', {}, [button('→ חזרה ליצירות', () => editWork(null))]),
    el('div', { className: 'we-pic' }, [work.t === 'i' ? thumbnailImage(work) : '🗿']),
    el('label', {}, [
      'שם היצירה',
      el('input', {
        attrs: { id: 'we-name' },
        props: { value: work.n, placeholder: 'למשל: שמש בגינה' },
        on: { change: (event) => renameWork(work.id, 'n', event.target.value) },
      }),
    ]),
    el('label', {}, [
      'שנה או גיל',
      el('input', {
        attrs: { id: 'we-year' },
        props: { value: work.y || '', placeholder: 'למשל: 2024 או גיל 6' },
        on: { change: (event) => renameWork(work.id, 'y', event.target.value) },
      }),
    ]),
    el('label', {}, [
      'תאריך (לא חובה)',
      el('input', {
        attrs: { id: 'we-date', type: 'date', max: '2200-12-31' },
        props: { value: work.dt || '' },
        on: { change: (event) => setWorkDate(work.id, event.target.value) },
      }),
    ]),
    el('label', {}, [
      'תיאור (לא חובה)',
      el('textarea', {
        attrs: { id: 'we-desc', rows: '3', maxlength: String(DESCRIPTION_MAX_CHARS) },
        props: { value: work.ds || '', placeholder: 'למשל: צייר אחרי טיול בים, עם צבעי גואש' },
        on: { change: (event) => renameWork(work.id, 'ds', cleanDescription(event.target.value)) },
      }),
    ]),
    session.cloud && !workDetailsInCloud()
      ? el('p', {
          className: 'm',
          text: 'תאריך ותיאור נשמרים עכשיו רק במכשיר הזה. כדי לשמור אותם בענן צריך להריץ את עדכון מסד הנתונים 0006.',
        })
      : null,
    el('p', { className: 'm', text: where }),
    el('button', {
      className: 'we-delete',
      attrs: { id: 'we-delete' },
      text: '🗑 מחיקת היצירה',
      on: { click: () => deleteWork(work.id) },
    }),
  ];
  byId('we').replaceChildren(.../** @type {HTMLElement[]} */ (parts.filter(Boolean)));
}

/**
 * Change a work's name, year, date or description. Not recorded in undo history (the library is
 * outside it).
 *
 * @param {string} workId Work id.
 * @param {'n'|'y'|'dt'|'ds'} field Name, year or age, date, description.
 * @param {string} value New text.
 * @returns {void}
 */
function renameWork(workId, field, value) {
  const work = state.w.find((candidate) => candidate.id === workId);
  if (!work) return;
  work[field] = value;
  if (session.cloud) saveCloudWork(work);
  else save();
  rebuildArtworks();
  // Keep the grid's card in step without rebuilding the editor under the owner's fingers.
  const card = byId('wl').querySelector(`[data-id="${CSS.escape(workId)}"]`);
  if (card) card.replaceWith(workCard(work));
}

/**
 * Set a work's date. An empty plaque gets the date's year (`plaqueAfterDate`), and the year field
 * on screen shows it at once.
 *
 * @param {string} workId Work id.
 * @param {string} value Value of the date input.
 * @returns {void}
 */
function setWorkDate(workId, value) {
  const work = state.w.find((candidate) => candidate.id === workId);
  if (!work) return;
  const date = cleanDate(value);
  const plaque = plaqueAfterDate(work.y, date);
  if (plaque !== work.y) {
    work.y = plaque;
    const yearInput = /** @type {HTMLInputElement|null} */ (document.getElementById('we-year'));
    if (yearInput) yearInput.value = plaque;
  }
  renameWork(workId, 'dt', date);
}

/**
 * Delete a work from the library, with every hung copy; pedestals carrying it become empty.
 * Cannot be undone (docs/DECISIONS.md ADR-004).
 *
 * @param {string} workId Work id.
 * @returns {void}
 */
function deleteWork(workId) {
  const deleted = state.w.find((work) => work.id === workId);
  if (!deleted) return;
  // Cloud files are gone for every viewer and cannot be restored, so ask first.
  const places = placementCount(workId, state.a, state.p);
  const shownNote = places ? ' היא תוסר גם מהקירות ומהמעמדות.' : '';
  if (!confirm(`למחוק את "${deleted.n || 'ללא שם'}"?${shownNote} אי אפשר לבטל.`)) return;
  state.w = state.w.filter((work) => work.id !== workId);
  state.a = state.a.filter((art) => art.w !== workId);
  state.p.forEach((pedestal) => {
    if (pedestal.m === workId) pedestal.m = null;
  });
  rebuildArtworks();
  if (session.cloud) deleteCloudWork(deleted);
  else save();
  library.editingId = null;
  renderWorksList();
  session.planDirty = true;
}

/**
 * Add uploaded files to the library. Cloud mode: see uploadCloudFiles. Local-only mode: images
 * are resized to 1400 px on the long side and stored as JPEG data URLs; GLB models are stored as
 * raw bytes. Unreadable files are skipped.
 *
 * @param {HTMLInputElement} input File input (cleared afterwards so the same file can be picked again).
 * @param {'i'|'g'} kind Image or GLB model.
 * @returns {Promise<void>} Resolves when all files were read and the state was saved.
 */
async function uploadFiles(input, kind) {
  if (session.cloud) {
    const files = Array.from(input.files || []);
    input.value = '';
    return uploadCloudFiles(files, kind);
  }
  for (const file of Array.from(input.files || [])) {
    try {
      const id = makeId();
      const name = file.name.replace(/\.[^.]+$/, '');
      if (kind === 'g') {
        state.w.push({ id, n: name, y: '', t: 'g', d: await file.arrayBuffer() });
      } else {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, MAX_IMAGE_SIDE_PX / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = (bitmap.width * scale) | 0;
        canvas.height = (bitmap.height * scale) | 0;
        /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')).drawImage(
          bitmap,
          0,
          0,
          canvas.width,
          canvas.height,
        );
        state.w.push({
          id,
          n: name,
          y: '',
          t: 'i',
          r: canvas.width / canvas.height,
          d: canvas.toDataURL('image/jpeg', JPEG_QUALITY),
        });
      }
    } catch {
      // Skip files the browser cannot decode.
    }
  }
  input.value = '';
  save();
  renderWorksList();
}

/**
 * Upload what was picked and show the works screen, where progress and the new works appear.
 *
 * @param {HTMLInputElement} input File input.
 * @param {'i'|'g'} kind Image or GLB model.
 * @returns {void}
 */
function pickedFiles(input, kind) {
  if (!input.files || !input.files.length) return;
  openScreen('lib');
  renderWorksList();
  uploadFiles(input, kind);
}

/**
 * Wire the static controls of the add, works and settings screens in index.html.
 *
 * @returns {void}
 */
export function initSettingsPanel() {
  const imageInput = /** @type {HTMLInputElement} */ (byId('up-images'));
  const modelInput = /** @type {HTMLInputElement} */ (byId('up-model'));
  imageInput.addEventListener('change', () => pickedFiles(imageInput, 'i'));
  modelInput.addEventListener('change', () => pickedFiles(modelInput, 'g'));
  const editToggle = /** @type {HTMLInputElement} */ (byId('ed'));
  editToggle.addEventListener('change', () => {
    session.editEnabled = editToggle.checked;
    if (!session.editEnabled) cancelArtworkMove();
  });
  for (const choice of byId('qs').querySelectorAll('button')) {
    choice.addEventListener('click', () => setQuality(String(choice.dataset.q)));
  }
  byId('lib-open').addEventListener('click', openLibrary);
  const search = /** @type {HTMLInputElement} */ (byId('lib-q'));
  search.addEventListener('input', () => {
    library.query = search.value;
    renderWorksList();
  });
  for (const chip of byId('lib-f').querySelectorAll('button')) {
    chip.addEventListener('click', () => {
      const filter = /** @type {WorkFilter} */ (chip.dataset.f);
      if (WORK_FILTERS.includes(filter)) library.filter = filter;
      renderWorksList();
    });
  }
  byId('add-open').addEventListener('click', () => openScreen('add'));
  for (const id of ['add-close', 'lib-close', 'sp-close']) byId(id).addEventListener('click', closePanels);
}
