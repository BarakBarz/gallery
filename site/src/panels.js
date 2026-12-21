// @ts-check
/**
 * @file Panels and screens: the shared menu panel (#mp) used by the 3D menu, templates and
 * export, and the three screens of the main menu: add (#add), works (#lib) and settings (#sp).
 *
 * Owns: opening and closing these, the works list, uploads, the quality setting.
 * Must not: contain editing rules for rooms or art (see art-menu.js, room-panel.js).
 * Depends on: dom.js, state.js, app.js, artworks.js, world.js, media.js, cloud-sync.js.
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
import { showThumbnail } from './media.js';
import { session, state } from './state.js';
import { makeId } from './util.js';
import { applyQuality } from './world.js';

/** @typedef {import('./state.js').Work} Work */

/** Longest side of an uploaded image after resizing in local-only mode, pixels. Keeps saves small. */
const MAX_IMAGE_SIDE_PX = 1400;
/** JPEG quality of resized uploads. */
const JPEG_QUALITY = 0.85;

/** Every panel that closePanels hides. */
const PANEL_IDS = ['mp', 'add', 'lib', 'sp', 'share'];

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
 * Fill the works list in the settings panel: thumbnail, editable name and year, delete button.
 *
 * @returns {void}
 */
export function renderWorksList() {
  const list = byId('wl');
  if (!state.w.length) {
    list.replaceChildren(el('p', { className: 'm', text: 'עדיין אין יצירות. לוחצים על "הוספה".' }));
    return;
  }
  list.replaceChildren(
    ...state.w.map((work) =>
      el('div', { className: 'wr' }, [
        work.t === 'i' ? thumbnailImage(work) : el('div', { className: 't', text: '📦' }),
        el('div', { className: 'wf' }, [
          el('input', {
            props: { value: work.n, placeholder: 'שם היצירה' },
            on: { change: (event) => renameWork(work.id, 'n', event.target.value) },
          }),
          el('input', {
            props: { value: work.y || '', placeholder: 'שנה / גיל' },
            on: { change: (event) => renameWork(work.id, 'y', event.target.value) },
          }),
        ]),
        el('b', { text: '✕', on: { click: () => deleteWork(work.id) } }),
      ]),
    ),
  );
}

/**
 * Change a work's name or year. Not recorded in undo history (the library is outside it).
 *
 * @param {string} workId Work id.
 * @param {'n'|'y'} field Name or year.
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
  if (session.cloud && !confirm(`למחוק את "${deleted.n}" מהגלריה? אי אפשר לבטל.`)) return;
  state.w = state.w.filter((work) => work.id !== workId);
  state.a = state.a.filter((art) => art.w !== workId);
  state.p.forEach((pedestal) => {
    if (pedestal.m === workId) pedestal.m = null;
  });
  rebuildArtworks();
  if (session.cloud) deleteCloudWork(deleted);
  else save();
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
  byId('add-open').addEventListener('click', () => openScreen('add'));
  for (const id of ['add-close', 'lib-close', 'sp-close']) byId(id).addEventListener('click', closePanels);
}
