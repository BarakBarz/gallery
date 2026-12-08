// @ts-check
/**
 * @file Local storage adapter: the whole gallery state in this browser's IndexedDB.
 *
 * Owns: the IndexedDB database `gal`, object store `k`, key `s` (names kept from the first
 * version so existing users keep their data; see docs/DATA-MODEL.md).
 * Must not: change the shape of what it stores. Upgrades of old saves happen in state.js.
 * Depends on: the browser only. The cloud adapter (Phase 3) will offer the same load/save calls.
 */

/** @typedef {import('../state.js').GalleryState} GalleryState */

const DATABASE_NAME = 'gal';
const STORE_NAME = 'k';
const STATE_KEY = 's';

/**
 * Open (and on first use create) the database.
 *
 * @returns {Promise<IDBDatabase>} Open database.
 */
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = reject;
  });
}

/**
 * Save the whole state. Failures are ignored on purpose: private browsing or a full disk must
 * not break the app; the data stays in memory for this visit.
 *
 * @param {GalleryState} data State to store (structured clone, so GLB ArrayBuffers are kept).
 * @returns {Promise<void>} Resolves when the write was queued.
 */
export async function saveState(data) {
  try {
    (await openDatabase()).transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(data, STATE_KEY);
  } catch {
    // Ignored; see above.
  }
}

/**
 * Load the saved state.
 *
 * @returns {Promise<any>} The stored object (shape may be old; pass it to migrateSavedState), or undefined.
 */
export async function loadState() {
  try {
    const database = await openDatabase();
    return await new Promise((resolve) => {
      const request = database.transaction(STORE_NAME).objectStore(STORE_NAME).get(STATE_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
    });
  } catch {
    return undefined;
  }
}
