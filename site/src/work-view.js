// @ts-check
/**
 * @file A closer look at one work (SPEC.md section 6, viewer mode): the full image over the whole
 * screen with its name and year, or a sculpture to turn and zoom (sculpture-view.js, Phase 7).
 * Opened by tapping a work in the gallery when editing is off (always, for a viewer).
 *
 * Closing: ✕, Escape, a tap on the dark background around an image, or the phone's back gesture
 * (opening adds a browser history entry, so "back" closes the overlay instead of leaving the page).
 *
 * Moving on (menus stage 7): "הקודמת" and "הבאה" go through everything on display, room by room
 * (library.galleryOrder); also the arrow keys, and a sideways swipe on a picture. Right to left,
 * like a Hebrew book: "הבאה" is on the left, ArrowLeft goes forward, and a swipe to the right
 * brings the next one. A sculpture takes swipes for turning, so there only the buttons and keys.
 *
 * Owns: the `#work-view` overlay and its history entry.
 * Must not: change the gallery. It only reads `state` and asks media.js for the file.
 * Depends on: media.js, state.js, dom.js, sculpture-view.js, library.js.
 */

import { byId, el } from './dom.js';
import { formatDate, galleryOrder, stepPlacement } from './library.js';
import { fullImageUrl } from './media.js';
import { closeSculptureView, openSculptureView } from './sculpture-view.js';
import { state } from './state.js';

/** @typedef {import('./state.js').Work} Work */

/** @type {(() => void)|null} Frees the open image's blob URL, if any. */
let releaseImage = null;
/** True while the overlay's own history entry is the current one (see the file header). */
let historyEntryAdded = false;
/**
 * What the overlay shows now, for "הקודמת" and "הבאה"; null when closed.
 *
 * @type {{kind: 'art'|'ped', id: string}|null}
 */
let current = null;

/** Shortest sideways swipe that moves on, CSS px; shorter ones are taps or small slips. */
const SWIPE_MIN_PX = 60;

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
  current = null;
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
    // Not draggable: a drag of the picture would cancel the swipe that moves to the next one.
    const image = /** @type {HTMLImageElement} */ (el('img', { attrs: { alt: work.n || '', draggable: 'false' } }));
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
  current = { kind, id };
  const order = galleryOrder(state.L.rooms, state.a, state.p, state.w);
  const here = order.findIndex((placement) => placement.kind === kind && placement.id === id);
  const nav =
    order.length > 1 && here >= 0
      ? el('div', { className: 'wv-nav' }, [
          el('button', { className: 'wv-prev', text: '→ הקודמת', on: { click: () => stepWorkView(-1) } }),
          el('span', { className: 'wv-count', text: `${here + 1} מתוך ${order.length}` }),
          el('button', { className: 'wv-next', text: 'הבאה ←', on: { click: () => stepWorkView(1) } }),
        ])
      : null;
  view.replaceChildren(
    el('button', {
      className: 'wv-close',
      text: '✕',
      attrs: { 'aria-label': 'סגירה' },
      on: { click: () => closeWorkView() },
    }),
    ...content,
    caption,
    ...(nav ? [nav] : []),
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
 * Show the work before or after the one in the overlay, keeping the overlay's history entry.
 *
 * @param {1|-1} step 1 for the next, -1 for the previous.
 * @returns {boolean} True when another work is now shown.
 */
export function stepWorkView(step) {
  if (!current) return false;
  const order = galleryOrder(state.L.rooms, state.a, state.p, state.w);
  const neighbor = stepPlacement(order, current.kind, current.id, step);
  return neighbor ? openWorkView(neighbor.placement.kind, neighbor.placement.id) : false;
}

/**
 * Wire closing: a tap on the dark background, the Escape key, or the back gesture; and moving
 * on with the arrow keys or a sideways swipe on a picture.
 *
 * @returns {void}
 */
export function initWorkView() {
  const view = byId('work-view');
  /** When the last swipe ended, ms; the click a swipe may leave behind must not close. */
  let lastSwipeAt = 0;
  view.addEventListener('click', (event) => {
    if (event.target === view && Date.now() - lastSwipeAt > 400) closeWorkView();
  });
  addEventListener('keydown', (event) => {
    if (view.hidden) return;
    if (event.key === 'Escape') closeWorkView();
    // Right to left: the next one is on the left.
    else if (event.key === 'ArrowLeft') stepWorkView(1);
    else if (event.key === 'ArrowRight') stepWorkView(-1);
  });
  /**
   * Where a swipe on a picture started, or null.
   *
   * @type {{x: number, y: number}|null}
   */
  let swipeStart = null;
  view.addEventListener('pointerdown', (event) => {
    swipeStart = view.classList.contains('wv-3d') ? null : { x: event.clientX, y: event.clientY };
  });
  view.addEventListener('pointerup', (event) => {
    if (!swipeStart) return;
    const dx = event.clientX - swipeStart.x;
    const dy = event.clientY - swipeStart.y;
    swipeStart = null;
    if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    lastSwipeAt = Date.now();
    stepWorkView(dx > 0 ? 1 : -1);
  });
  addEventListener('popstate', () => {
    if (historyEntryAdded) closeWorkView(true);
  });
}
