// @ts-check
/**
 * @file A closer look at one work (SPEC.md section 6, viewer mode): the full image over the whole
 * screen with its name and year, or the name and year of a sculpture. Opened by tapping a work
 * in the gallery when editing is off (always, for a viewer).
 *
 * Owns: the `#work-view` overlay.
 * Must not: change the gallery. It only reads `state` and asks media.js for the file.
 * Depends on: media.js, state.js, dom.js.
 */

import { byId, el } from './dom.js';
import { fullImageUrl } from './media.js';
import { state } from './state.js';

/** @typedef {import('./state.js').Work} Work */

/** @type {(() => void)|null} Frees the open image's blob URL, if any. */
let releaseImage = null;

/**
 * Close the overlay and free the image.
 *
 * @returns {void}
 * Side effects: hides `#work-view`, revokes the blob URL.
 */
export function closeWorkView() {
  const view = byId('work-view');
  view.hidden = true;
  view.replaceChildren();
  if (releaseImage) releaseImage();
  releaseImage = null;
}

/**
 * The work shown by a picked artwork or pedestal.
 *
 * @param {'art'|'ped'} kind What was tapped.
 * @param {string} id Artwork or pedestal id.
 * @returns {Work|null} The work, or null (an empty pedestal, or a work no longer in the library).
 */
function workFor(kind, id) {
  const workId =
    kind === 'art' ? state.a.find((art) => art.id === id)?.w : state.p.find((pedestal) => pedestal.id === id)?.m;
  return (workId && state.w.find((work) => work.id === workId)) || null;
}

/**
 * Open the overlay for a tapped artwork or pedestal. Does nothing for an empty pedestal.
 *
 * @param {'art'|'ped'} kind What was tapped.
 * @param {string} id Artwork or pedestal id.
 * @returns {boolean} True when something was opened.
 * Side effects: shows `#work-view`; downloads the full image if this device does not have it yet.
 */
export function openWorkView(kind, id) {
  const work = workFor(kind, id);
  if (!work) return false;
  closeWorkView();
  const view = byId('work-view');
  // Name and year come from the owner's typing: inserted as text, never as HTML.
  const caption = el('div', { className: 'wv-caption' }, [
    el('b', { text: work.n || 'ללא שם' }),
    work.y && el('span', { text: work.y }),
  ]);
  /** @type {Array<Node>} */
  const content = [];
  if (work.t === 'i') {
    const image = /** @type {HTMLImageElement} */ (el('img', { attrs: { alt: work.n || '' } }));
    const status = el('p', { className: 'm', text: 'טוען…' });
    content.push(image, status);
    fullImageUrl(work).then(
      ({ url, release }) => {
        // The overlay may have been closed or moved to another work while downloading.
        if (view.hidden || !view.contains(image)) return release();
        releaseImage = release;
        image.onload = () => status.remove();
        image.src = url;
      },
      (err) => {
        console.warn('Full image not loaded', work.id, err);
        status.textContent = 'התמונה לא נטענה. בדקו את החיבור ונסו שוב.';
      },
    );
  } else {
    content.push(el('div', { className: 'wv-model', text: '🗿' }));
  }
  view.replaceChildren(
    el('button', { className: 'wv-close', text: '✕', attrs: { 'aria-label': 'סגירה' }, on: { click: closeWorkView } }),
    ...content,
    caption,
  );
  view.hidden = false;
  return true;
}

/**
 * Wire closing: a tap on the dark background or the Escape key.
 *
 * @returns {void}
 */
export function initWorkView() {
  const view = byId('work-view');
  view.addEventListener('click', (event) => {
    if (event.target === view) closeWorkView();
  });
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !view.hidden) closeWorkView();
  });
}
