// @ts-check
/**
 * @file Bottom sheet panels: the shared menu panel (#mp) used by the 3D menu, templates and
 * export, and the settings panel (#sp) with upload, edit mode, quality and the works list.
 *
 * Owns: opening and closing #mp and #sp, the works list, uploads, the quality setting.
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

/**
 * Show content in the menu panel, followed by a close button. Closes the settings panel.
 *
 * @param {Array<Node|string|null|undefined|false>} content Nodes to show.
 * @returns {void}
 */
export function showPanel(content) {
  byId('sp').classList.remove('on');
  const panel = byId('mp');
  const nodes = /** @type {Array<Node|string>} */ (content.filter((node) => node));
  panel.replaceChildren(...nodes, el('p', {}, [button('סגור', closePanels)]));
  panel.classList.add('on');
}

/**
 * Close the menu panel, the settings panel and the Share panel.
 *
 * @returns {void}
 */
export function closePanels() {
  byId('mp').classList.remove('on');
  byId('sp').classList.remove('on');
  byId('share').classList.remove('on');
}

/**
 * Open the settings panel with a fresh works list. A viewer sees only quality and sign-out (the
 * rest is hidden by the `viewer` class on the body, and the works list is not even built).
 *
 * @returns {void}
 */
export function openSettings() {
  if (!session.readOnly) renderWorksList();
  renderCloudSection();
  /** @type {HTMLSelectElement} */ (byId('qs')).value = String(state.q);
  byId('mp').classList.remove('on');
  byId('sp').classList.add('on');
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
    list.replaceChildren(el('p', { className: 'm', text: 'עדיין אין יצירות. העלה תמונות או מודל.' }));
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
 * Wire the static controls of the settings panel in index.html.
 *
 * @returns {void}
 */
export function initSettingsPanel() {
  const imageInput = /** @type {HTMLInputElement} */ (byId('up-images'));
  const modelInput = /** @type {HTMLInputElement} */ (byId('up-model'));
  imageInput.addEventListener('change', () => uploadFiles(imageInput, 'i'));
  modelInput.addEventListener('change', () => uploadFiles(modelInput, 'g'));
  const editToggle = /** @type {HTMLInputElement} */ (byId('ed'));
  editToggle.addEventListener('change', () => {
    session.editEnabled = editToggle.checked;
    if (!session.editEnabled) cancelArtworkMove();
  });
  const qualitySelect = /** @type {HTMLSelectElement} */ (byId('qs'));
  qualitySelect.addEventListener('change', () => setQuality(qualitySelect.value));
  byId('sp-close').addEventListener('click', closePanels);
}
