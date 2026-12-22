// @ts-check
/**
 * @file Plan editor screen for whole layouts ("תבניות וגיבוי", menus stage 6): choose a template
 * from small drawings of it, and back up the layout as JSON (copy, load from a file or text).
 *
 * Owns: the templates and backup screen, shown in the menu panel (#mp).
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
 * Template chosen on the screen but not applied yet.
 *
 * @type {string|null}
 */
let chosenTemplate = null;

/** SVG namespace, for the template drawings. */
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * A small top-down drawing of a layout: one rectangle per room, corridors darker.
 *
 * @param {import('./state.js').Layout} layout Layout to draw.
 * @returns {SVGSVGElement} The drawing, scaled to fit its box.
 */
function layoutDrawing(layout) {
  const rooms = layout.rooms;
  const minX = Math.min(...rooms.map((room) => room.x));
  const minZ = Math.min(...rooms.map((room) => room.z));
  const maxX = Math.max(...rooms.map((room) => room.x + room.w));
  const maxZ = Math.max(...rooms.map((room) => room.z + room.d));
  const svg = /** @type {SVGSVGElement} */ (document.createElementNS(SVG_NS, 'svg'));
  // A 1 m margin so the outline is not cut at the edges.
  svg.setAttribute('viewBox', `${minX - 1} ${minZ - 1} ${maxX - minX + 2} ${maxZ - minZ + 2}`);
  svg.setAttribute('aria-hidden', 'true');
  for (const room of rooms) {
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', String(room.x));
    rect.setAttribute('y', String(room.z));
    rect.setAttribute('width', String(room.w));
    rect.setAttribute('height', String(room.d));
    rect.setAttribute('fill', room.k === 'cor' ? '#4a5560' : '#6b5442');
    rect.setAttribute('stroke', '#f3e9dc');
    rect.setAttribute('stroke-width', String(Math.max(maxX - minX, maxZ - minZ) / 60));
    svg.appendChild(rect);
  }
  return svg;
}

/**
 * Show the templates and backup screen. With `openBackup`, the backup part is shown open.
 *
 * @param {boolean} [openBackup] Open the backup part (used by showExport).
 * @returns {void}
 * Side effects: fills #mp.
 */
export function showTemplates(openBackup = false) {
  const shown = state.a.length + state.p.length;
  const cards = Object.keys(TEMPLATES).map((key) => {
    const card = el('button', {
      className: 'tpl' + (key === chosenTemplate ? ' on' : ''),
      attrs: { 'data-tpl': key, 'aria-pressed': String(key === chosenTemplate) },
      on: {
        click: () => {
          chosenTemplate = key;
          showTemplates(openBackup);
        },
      },
    });
    card.append(layoutDrawing(TEMPLATES[key].build()), el('span', { text: TEMPLATES[key].name }));
    return card;
  });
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
    el('div', { className: 'panel-head' }, [el('h2', { text: 'תבניות וגיבוי' })]),
    el('div', { className: 'tpl-grid' }, cards),
    el('p', {
      className: 'm',
      text: shown
        ? 'החלפת תבנית מורידה את היצירות מהקירות ומהבסיסים. הן נשארות ביצירות, ואפשר לבטל עם ↶.'
        : 'החלפת תבנית מחליפה את כל החדרים. אפשר לבטל עם ↶.',
    }),
    el('button', {
      className: 'tpl-go',
      attrs: chosenTemplate ? {} : { disabled: true },
      text: chosenTemplate ? `החלפה ל"${TEMPLATES[chosenTemplate].name}"` : 'בוחרים תבנית למעלה',
      on: { click: () => chosenTemplate && applyTemplate(chosenTemplate) },
    }),
    el('details', { className: 'mp-more', props: { open: openBackup } }, [
      el('summary', { text: 'גיבוי המבנה' }),
      el('p', { className: 'm', text: 'חדרים, מידות, פתחים, צבעים וסגנונות. בלי תמונות ובלי יצירות.' }),
      el('div', { className: 'backup-buttons' }, [
        button('📋 העתקה', copyExport),
        el('label', { className: 'b' }, ['📂 טעינה מקובץ', fileInput]),
      ]),
      el('details', { className: 'mp-more' }, [
        el('summary', { text: 'טעינה מטקסט' }),
        el('textarea', { id: 'ex', attrs: { rows: 6, 'aria-label': 'טקסט המבנה' }, props: { value: json } }),
        el('p', {}, [button('⬆ טעינה מהטקסט', importFromText)]),
      ]),
      el('p', { id: 'exm', className: 'm', attrs: { role: 'status' } }),
    ]),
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
  chosenTemplate = null;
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
 * Show the backup part of the templates screen, with the current layout as JSON in a text box.
 * The text holds rooms and doors only, no images or artworks (docs/DATA-MODEL.md).
 *
 * @returns {void}
 */
export function showExport() {
  showTemplates(true);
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
