// @ts-check
/**
 * @file Local storage adapter: the whole gallery state in this browser's IndexedDB, and the
 * cloud version's offline copy.
 *
 * Owns: the IndexedDB database `gal`, object store `k`, key `s` (names kept from the first
 * version so existing users keep their data; see docs/DATA-MODEL.md), and the separate database
 * `gal-cloud` (same store and key) with the last cloud state seen on this device.
 * Must not: change the shape of what it stores. Upgrades of old saves happen in state.js.
 * Never writes `gal` in cloud mode: that is the owner's local gallery, read once by the
 * migration button and never deleted automatically (SPEC.md section 6).
 * Depends on: the browser only.
 */

/** @typedef {import('../state.js').GalleryState} GalleryState */

/** @typedef {import('../cloud-rules.js').OfflineCopy} OfflineCopy */

const DATABASE_NAME = 'gal';
/** Kept apart from `gal`, so the cloud copy can never overwrite the local-only gallery. */
const OFFLINE_DATABASE_NAME = 'gal-cloud';
const STORE_NAME = 'k';
const STATE_KEY = 's';

/**
 * Open (and on first use create) a database.
 *
 * @param {string} [name] Database name; the local-only gallery by default.
 * @returns {Promise<IDBDatabase>} Open database.
 */
function openDatabase(name = DATABASE_NAME) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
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

/**
 * Read one value from a database.
 *
 * @param {string} name Database name.
 * @returns {Promise<any>} The stored value, or undefined (also on any error).
 */
async function readValue(name) {
  try {
    const database = await openDatabase(name);
    return await new Promise((resolve) => {
      const request = database.transaction(STORE_NAME).objectStore(STORE_NAME).get(STATE_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
    });
  } catch {
    return undefined;
  }
}

/**
 * This device's copy of the cloud gallery for one account.
 *
 * @param {string} email Signed-in email; a copy saved by another account is ignored.
 * @returns {Promise<OfflineCopy|null>} The copy, or null.
 */
export async function loadOfflineCopy(email) {
  const copy = await readValue(OFFLINE_DATABASE_NAME);
  return copy && copy.email === email && copy.data ? copy : null;
}

/**
 * Store this device's copy of the cloud gallery. Errors are ignored as in saveState.
 *
 * @param {OfflineCopy} copy The copy (plain JSON; files are in the file cache).
 * @returns {Promise<void>} Resolves when the write finished.
 */
export async function saveOfflineCopy(copy) {
  try {
    const database = await openDatabase(OFFLINE_DATABASE_NAME);
    await new Promise((resolve) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put(copy, STATE_KEY);
      transaction.oncomplete = resolve;
      transaction.onerror = resolve;
      transaction.onabort = resolve;
    });
  } catch {
    // Ignored; see saveState.
  }
}

/**
 * Delete the offline copy (on sign-out). The local-only gallery `gal` is not touched.
 *
 * @returns {Promise<void>} Resolves when gone.
 */
export function clearOfflineCopy() {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.deleteDatabase(OFFLINE_DATABASE_NAME);
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}
