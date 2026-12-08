// @ts-check
/**
 * @file Tiny DOM helpers used by every UI module.
 *
 * Owns: element lookup, element creation with safe text, the touch-device flag.
 * Must not: hold app state or know about the gallery.
 * Depends on: the browser only.
 *
 * Text always goes in through `textContent` (the `text` option or string children), never as
 * HTML, so names typed by users or loaded from a database can never inject markup.
 */

/** True on phones and tablets (finger instead of mouse). Decides joystick, hit sizes and default quality. */
export const IS_COARSE_POINTER = matchMedia('(pointer:coarse)').matches;

/**
 * Find an element by id.
 *
 * @template {HTMLElement} [E=HTMLElement]
 * @param {string} id Element id.
 * @returns {E} The element. Callers only ask for ids that exist in index.html or a panel they built.
 */
export function byId(id) {
  return /** @type {E} */ (/** @type {unknown} */ (document.getElementById(id)));
}

/**
 * @typedef {object} ElementOptions
 * @property {string} [className] CSS class list.
 * @property {string} [id] Element id.
 * @property {string} [text] Text content (set as text, never parsed as HTML).
 * @property {Record<string, string|number|boolean>} [attrs] Attributes; `false` leaves one out.
 * @property {Record<string, any>} [props] DOM properties such as value or checked.
 * @property {Record<string, string>} [style] Inline style properties.
 * @property {Record<string, (event: any) => void>} [on] Event listeners by event name.
 */

/**
 * Create an element.
 *
 * @param {string} tag Tag name.
 * @param {ElementOptions} [options] Classes, attributes, properties, listeners.
 * @param {Array<Node|string|null|undefined|false>} [children] Child nodes; strings become text nodes, empty values are skipped.
 * @returns {HTMLElement} The new element.
 */
export function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.id) node.id = options.id;
  if (options.text !== undefined) node.textContent = options.text;
  for (const [name, value] of Object.entries(options.attrs || {})) {
    if (value !== false) node.setAttribute(name, value === true ? '' : String(value));
  }
  Object.assign(node, options.props || {});
  Object.assign(node.style, options.style || {});
  for (const [name, listener] of Object.entries(options.on || {})) node.addEventListener(name, listener);
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

/**
 * Create a button.
 *
 * @param {string} label Button text.
 * @param {(event: Event) => void} onClick Click handler.
 * @param {boolean} [active] Adds the `on` class (highlighted).
 * @returns {HTMLElement} The button.
 */
export function button(label, onClick, active = false) {
  return el('button', { text: label, className: active ? 'on' : undefined, on: { click: onClick } });
}

/**
 * Wire a click handler to an element from index.html.
 *
 * @param {string} id Element id.
 * @param {(event: Event) => void} handler Handler.
 * @returns {void}
 */
export function onClick(id, handler) {
  byId(id).addEventListener('click', handler);
}
