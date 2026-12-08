// @ts-check
/**
 * @file Plan editor menus for whole layouts: choose a template, export the layout as JSON
 * (copy or view), import a layout from a file or pasted text.
 *
 * Owns: the templates menu and the export/import menu, both shown in the menu panel (#mp).
 * Must not: validate layouts itself (layout.validateLayoutImport does).
 * Depends on: state.js, layout.js, app.js, panels.js, plan.js, dom.js.
 */

import { commitPlanEdit, snapshot } from './app.js';
import { button, byId, el } from './dom.js';
import { TEMPLATES, validateLayoutImport } from './layout.js';
import { closePanels, showPanel } from './panels.js';
import { fitView } from './plan.js';
import { session, state } from './state.js';

/**
 * Show the templates menu.
 *
 * @returns {void}
 */
export function showTemplates() {
  showPanel([
    el('b', { text: 'תבניות' }),
    el('p', { className: 'm', text: 'החלפת תבנית מסירה את היצירות התלויות. אפשר לבטל עם ↶.' }),
    ...Object.keys(TEMPLATES).map((key) => el('p', {}, [button(TEMPLATES[key].name, () => applyTemplate(key))])),
  ]);
}

/**
 * Replace the layout with a template. Hung art and pedestals are removed; undo brings them back.
 *
 * @param {string} key Template key in TEMPLATES.
 * @returns {void}
 */
export function applyTemplate(key) {
  const before = snapshot();
  state.L = TEMPLATES[key].build();
  state.a = [];
  state.p = [];
  session.selectedRoomId = null;
  commitPlanEdit(before);
  fitView();
  closePanels();
}

/**
 * Show a status line under the export box.
 *
 * @param {string} text Hebrew message.
 * @returns {void}
 */
function showImportMessage(text) {
  const line = document.getElementById('exm');
  if (line) line.textContent = text;
}

/**
 * Show the export/import menu with the current layout as JSON in a text box.
 * The file holds rooms and doors only, no images or artworks (docs/DATA-MODEL.md).
 *
 * @returns {void}
 */
export function showExport() {
  const json = JSON.stringify(
    { type: 'gallery-layout', v: 1, rooms: state.L.rooms, doors: state.L.doors || [] },
    null,
    1,
  );
  const fileInput = el('input', {
    attrs: { type: 'file', accept: '.json,application/json', hidden: true },
    on: { change: (event) => importFromFile(event.target) },
  });
  showPanel([
    el('b', { text: 'ייצוא וייבוא של המבנה' }),
    el('p', { className: 'm', text: 'חדרים, מידות, פתחים, צבעים וסגנונות. בלי תמונות ובלי יצירות.' }),
    el('textarea', { id: 'ex', attrs: { rows: 8 }, props: { value: json } }),
    el('p', {}, [
      button('📋 העתק', copyExport),
      ' ',
      el('label', { className: 'b' }, ['📂 טען מקובץ', fileInput]),
      ' ',
      button('⬆ טען מהטקסט', importFromText),
    ]),
    el('p', { id: 'exm', className: 'm' }),
  ]);
}

/**
 * Copy the export text, with a fallback for browsers without the async clipboard.
 *
 * @returns {void}
 */
function copyExport() {
  const box = /** @type {HTMLTextAreaElement} */ (byId('ex'));
  box.select();
  /**
   * Copy with the old selection-based command, for browsers or pages without clipboard access.
   *
   * @returns {void}
   */
  const legacyCopy = () => {
    try {
      document.execCommand('copy');
      showImportMessage('הועתק');
    } catch {
      showImportMessage('סמן והעתק ידנית');
    }
  };
  try {
    navigator.clipboard.writeText(box.value).then(() => showImportMessage('הועתק'), legacyCopy);
  } catch {
    legacyCopy();
  }
}

/**
 * Import from a chosen file.
 *
 * @param {HTMLInputElement} input File input (cleared afterwards).
 * @returns {Promise<void>} Resolves when done.
 */
async function importFromFile(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    importLayout(JSON.parse(await file.text()));
  } catch {
    showImportMessage('הקובץ לא תקין');
  }
  input.value = '';
}

/**
 * Import from the text box.
 *
 * @returns {void}
 */
export function importFromText() {
  try {
    importLayout(JSON.parse(/** @type {HTMLTextAreaElement} */ (byId('ex')).value));
  } catch {
    showImportMessage('הטקסט אינו JSON תקין');
  }
}

/**
 * Validate and apply an imported layout as one undo step. Artworks and pedestals whose room id
 * still exists are kept; the rest are dropped.
 *
 * @param {any} data Parsed JSON.
 * @returns {void}
 */
function importLayout(data) {
  const result = validateLayoutImport(data);
  if (!result.ok) {
    showImportMessage(result.error);
    return;
  }
  const roomIds = new Set(result.layout.rooms.map((room) => room.id));
  const before = snapshot();
  state.L = result.layout;
  state.a = state.a.filter((art) => roomIds.has(art.rid));
  state.p = state.p.filter((pedestal) => roomIds.has(pedestal.rid));
  session.selectedRoomId = null;
  commitPlanEdit(before);
  fitView();
  showImportMessage('נטען. אפשר לבטל עם ↶');
}
