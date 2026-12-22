// @ts-check
/**
 * @file A closer look at one work (SPEC.md section 6, viewer mode): the full image over the whole
 * screen with its name and year, or a sculpture to turn and zoom (sculpture-view.js, Phase 7).
 * Opened by tapping a work in the gallery when editing is off (always, for a viewer).
 *
 * Closing: ✕, Escape, a tap on the dark background around an image, or the phone's back gesture
 * (opening adds a browser history entry, so "back" closes the overlay instead of leaving the page).
 *
 * Owns: the `#work-view` overlay and its history entry.
 * Must not: change the gallery. It only reads `state` and asks media.js for the file.
 * Depends on: media.js, state.js, dom.js, sculpture-view.js, library.js.
 */

import { byId, el } from './dom.js';
import { formatDate } from './library.js';
import { fullImageUrl } from './media.js';
import { closeSculptureView, openSculptureView } from './sculpture-view.js';
import { state } from './state.js';

/** @typedef {import('./state.js').Work} Work */

/** @type {(() => void)|null} Frees the open image's blob URL, if any. */
let releaseImage = null;
/** True while the overlay's own history entry is the current one (see the file header). */
let historyEntryAdded = false;

/**
 * Empty the overlay and free the image or the sculpture. Leaves the history entry alone.
 *
 * @returns {void}
 * Side effects: hides `#work-view`, revokes the blob URL, frees the sculpture view.
 */
function clearOverlay() {
  const view = byId('work-view');
  view.hidden = true;
  view.classList.remove('wv-3d');
  view.replaceChildren();
  if (releaseImage) releaseImage();
  releaseImage = null;
  closeSculptureView();
}

/**
 * Close the overlay and free the image or the sculpture.
 *
 * @param {boolean} [fromBackGesture] True when the browser already left the overlay's history entry.
 * @returns {void}
 * Side effects: as clearOverlay, and steps the browser history back over the overlay's entry.
 */
export function closeWorkView(fromBackGesture = false) {
  clearOverlay();
  if (historyEntryAdded) {
    historyEntryAdded = false;
    // Leave the entry we added, so the next "back" goes where the visitor expects.
    if (!fromBackGesture) history.back();
  }
}

/**
 * The work shown by a picked artwork or pedestal, and the pedestal's model rotation.
 *
 * @param {'art'|'ped'} kind What was tapped.
 * @param {string} id Artwork or pedestal id.
 * @returns {{work: Work, rotationDeg?: number[]}|null} The work, or null (an empty pedestal, or a
 *   work no longer in the library).
 */
function workFor(kind, id) {
  const pedestal = kind === 'ped' ? state.p.find((candidate) => candidate.id === id) : undefined;
  const workId = kind === 'art' ? state.a.find((art) => art.id === id)?.w : pedestal?.m;
  const work = workId && state.w.find((candidate) => candidate.id === workId);
  return work ? { work, rotationDeg: pedestal?.r } : null;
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
  const found = workFor(kind, id);
  if (!found) return false;
  const work = found.work;
  const view = byId('work-view');
  clearOverlay();
  // Name, year, date and description come from the owner's typing: inserted as text, never as HTML.
  const caption = el('div', { className: 'wv-caption' }, [
    el('b', { text: work.n || 'ללא שם' }),
    work.y && el('span', { text: work.y }),
    work.dt && el('span', { className: 'wv-date', text: formatDate(work.dt) }),
    work.ds && el('p', { className: 'wv-desc', text: work.ds }),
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
    view.classList.add('wv-3d');
    content.push(...openSculptureView(work, found.rotationDeg));
  }
  view.replaceChildren(
    el('button', {
      className: 'wv-close',
      text: '✕',
      attrs: { 'aria-label': 'סגירה' },
      on: { click: () => closeWorkView() },
    }),
    ...content,
    caption,
  );
  view.hidden = false;
  if (!historyEntryAdded) {
    // Same address, one more history step: the back gesture then closes the overlay.
    history.pushState({ workView: true }, '');
    historyEntryAdded = true;
  }
  return true;
}

/**
 * Wire closing: a tap on the dark background, the Escape key, or the back gesture.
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
  addEventListener('popstate', () => {
    if (historyEntryAdded) closeWorkView(true);
  });
}
