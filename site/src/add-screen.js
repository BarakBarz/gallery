// @ts-check
/**
 * @file The add screen (menus stage 4): pick pictures, take a photo, pick GLB models, or drop
 * files on the window; then check the list, name each work, give shared details once and upload.
 *
 * Owns: #add and its review list, the #drop overlay, the object URLs of the previews.
 * Must not: read or write state.w or the cloud directly; the upload itself is `uploadNewWorks`
 *   in panels.js.
 * Depends on: dom.js, state.js (session), library.js, panels.js.
 */

import { byId, el } from './dom.js';
import { DESCRIPTION_MAX_CHARS, fileKind, nameFromFile } from './library.js';
import { closePanels, openScreen, uploadNewWorks } from './panels.js';
import { session } from './state.js';

/**
 * One file waiting to be uploaded.
 *
 * @typedef {object} PendingFile
 * @property {File} file The file.
 * @property {'i'|'g'} kind Picture or GLB model.
 * @property {string} name Name the work will get (the owner may change it).
 * @property {string} preview Object URL of a picture, '' for a model.
 */

/**
 * Files picked but not uploaded yet, in the order they were picked.
 *
 * @type {PendingFile[]}
 */
let pending = [];

/**
 * Add files to the waiting list and show the review step. Files that cannot be works (a PDF, a
 * text file) are left out, and a line says how many.
 *
 * @param {FileList|File[]|null} files Picked or dropped files.
 * @returns {void}
 * Side effects: opens #add in review mode, creates object URLs for previews.
 */
export function addPendingFiles(files) {
  const list = Array.from(files || []);
  if (!list.length || session.readOnly) return;
  let skipped = 0;
  for (const file of list) {
    const kind = fileKind(file.name, file.type);
    if (!kind) {
      skipped++;
      continue;
    }
    pending.push({
      file,
      kind,
      name: nameFromFile(file.name),
      preview: kind === 'i' ? URL.createObjectURL(file) : '',
    });
  }
  byId('add-skipped').textContent = skipped
    ? `${skipped === 1 ? 'קובץ אחד לא נוסף' : `${skipped} קבצים לא נוספו`}: אפשר להוסיף רק תמונות וקובצי GLB.`
    : '';
  openScreen('add');
  renderReview();
}

/**
 * Empty the waiting list and the shared fields, and go back to the pick buttons.
 *
 * @returns {void}
 * Side effects: revokes the preview URLs.
 */
function clearPending() {
  for (const item of pending) if (item.preview) URL.revokeObjectURL(item.preview);
  pending = [];
  for (const id of ['add-year', 'add-date', 'add-desc']) {
    /** @type {HTMLInputElement} */ (byId(id)).value = '';
  }
  byId('add-skipped').textContent = '';
  renderReview();
}

/**
 * Show either the pick buttons (nothing waiting) or the review list.
 *
 * @returns {void}
 * Side effects: toggles `reviewing` and `screen` on #add, replaces the children of #add-list.
 */
function renderReview() {
  const panel = byId('add');
  const reviewing = pending.length > 0;
  panel.classList.toggle('reviewing', reviewing);
  // A long list needs the whole screen on a phone; the pick buttons fit in a sheet.
  panel.classList.toggle('screen', reviewing);
  byId('add-count').textContent =
    pending.length === 1 ? 'יצירה אחת מוכנה להעלאה' : `${pending.length} יצירות מוכנות להעלאה`;
  byId('add-go').textContent = pending.length === 1 ? 'העלאה' : `העלאה של ${pending.length}`;
  byId('add-list').replaceChildren(...pending.map(pendingRow));
}

/**
 * One row of the review list: preview, name field, remove button.
 *
 * @param {PendingFile} item Waiting file.
 * @returns {HTMLElement} The row.
 */
function pendingRow(item) {
  const picture = item.preview ? el('img', { attrs: { src: item.preview, alt: '' } }) : el('span', { text: '🗿' });
  return el('div', { className: 'add-row' }, [
    el('div', { className: 'add-pic' }, [picture]),
    el('input', {
      attrs: { 'aria-label': 'שם היצירה' },
      props: { value: item.name, placeholder: 'שם היצירה' },
      on: { input: (event) => (item.name = event.target.value) },
    }),
    el('button', {
      attrs: { 'aria-label': 'להוריד מהרשימה' },
      text: '✕',
      on: {
        click: () => {
          if (item.preview) URL.revokeObjectURL(item.preview);
          pending = pending.filter((other) => other !== item);
          renderReview();
        },
      },
    }),
  ]);
}

/**
 * Upload everything on the list with the shared details, then reset the add screen.
 *
 * @returns {void}
 */
function uploadPending() {
  if (!pending.length) return;
  const items = pending.map(({ file, kind, name }) => ({ file, kind, name: name.trim() || nameFromFile(file.name) }));
  const details = {
    y: /** @type {HTMLInputElement} */ (byId('add-year')).value,
    dt: /** @type {HTMLInputElement} */ (byId('add-date')).value,
    ds: /** @type {HTMLTextAreaElement} */ (byId('add-desc')).value,
  };
  clearPending();
  uploadNewWorks(items, details);
}

/**
 * Whether a drag carries files (not text or a link dragged from the page).
 *
 * @param {DragEvent} event Drag event.
 * @returns {boolean} True for files.
 */
function draggingFiles(event) {
  return !!event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files');
}

/**
 * Let the owner drop pictures and models anywhere on the window. Viewers cannot.
 *
 * @returns {void}
 * Side effects: listeners on window; toggles `dropping` on body.
 */
function wireDrop() {
  // dragenter and dragleave fire for every child element crossed; count them to know when the
  // drag really left the window.
  let depth = 0;
  window.addEventListener('dragenter', (event) => {
    if (session.readOnly || !draggingFiles(event)) return;
    depth++;
    document.body.classList.add('dropping');
  });
  window.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) document.body.classList.remove('dropping');
  });
  window.addEventListener('dragover', (event) => {
    if (session.readOnly || !draggingFiles(event)) return;
    // Without this the browser opens the file instead of dropping it here.
    event.preventDefault();
  });
  window.addEventListener('drop', (event) => {
    depth = 0;
    document.body.classList.remove('dropping');
    if (session.readOnly || !draggingFiles(event)) return;
    event.preventDefault();
    addPendingFiles(event.dataTransfer ? event.dataTransfer.files : null);
  });
}

/**
 * Wire the add screen's controls in index.html.
 *
 * @returns {void}
 */
export function initAddScreen() {
  for (const id of ['up-images', 'up-camera', 'up-model', 'up-more']) {
    const input = /** @type {HTMLInputElement} */ (byId(id));
    input.addEventListener('change', () => {
      addPendingFiles(input.files);
      // Cleared so the same file can be picked again.
      input.value = '';
    });
  }
  byId('add-open').addEventListener('click', () => openScreen('add'));
  byId('add-go').addEventListener('click', uploadPending);
  byId('add-cancel').addEventListener('click', () => {
    clearPending();
    closePanels();
  });
  /** @type {HTMLTextAreaElement} */ (byId('add-desc')).maxLength = DESCRIPTION_MAX_CHARS;
  wireDrop();
  renderReview();
}
