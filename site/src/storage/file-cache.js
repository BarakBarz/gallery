// @ts-check
/**
 * @file Files from the private bucket, downloaded once per device: a cache keyed by object path
 * (Cache Storage), signed URLs requested in batches, and a count of what was downloaded.
 *
 * Why: signed URLs change on every request, so the browser's own HTTP cache never hits. Object
 * names are content hashes and never change, so a file cached by path is valid forever. This is
 * what keeps the 5 GB monthly download budget (docs/DECISIONS.md ADR-009).
 *
 * Owns: the Cache Storage cache `gallery-files-v1`, in-flight downloads, object URLs of thumbnails,
 * the download counter.
 * Must not: decide access (a revoked viewer's signed URL request fails in the database) or know
 * about works and state.
 * Depends on: storage/cloud-data.js (signUrls), the browser.
 */

import { signUrls } from './cloud-data.js';

/** Cache Storage name. Change the suffix only if the stored format ever changes. */
const CACHE_NAME = 'gallery-files-v1';
/** Cache keys need an http(s) URL; this host can never exist (.invalid), so nothing is fetched from it. */
const CACHE_KEY_PREFIX = 'https://gallery-files.invalid/';

/** @type {Map<string, Promise<Blob>>} Downloads in progress or done this visit, by path. */
const blobRequests = new Map();
/** @type {Map<string, Promise<string>>} Object URLs of small files (thumbnails), by path. Kept for the visit. */
const objectUrls = new Map();
/** @type {Map<string, {resolve: (url: string) => void, reject: (error: any) => void}[]>} Paths waiting to be signed. */
let pendingSigns = new Map();
let signTimer = 0;

/** Bytes downloaded from the cloud during this visit (cache hits not counted). */
let downloadedBytes = 0;
/** Files downloaded from the cloud during this visit. */
let downloadedFiles = 0;

/** @type {((err: unknown) => void)|null} Told about every failed download (see onDownloadError). */
let downloadErrorHandler = null;

/**
 * Be told when a file cannot be downloaded, so the screen can say why pictures are missing
 * (quota used up, server asleep). Callers of getFile still get the error too.
 *
 * @param {(err: unknown) => void} handler Called with the error; replaces any earlier handler.
 * @returns {void}
 */
export function onDownloadError(handler) {
  downloadErrorHandler = handler;
}

/**
 * The cache, or null where Cache Storage is unavailable (old browsers, http pages other than
 * localhost). The app then still works; it only downloads again on the next visit.
 *
 * @returns {Promise<Cache|null>} The cache.
 */
async function openCache() {
  try {
    return 'caches' in window ? await caches.open(CACHE_NAME) : null;
  } catch {
    return null;
  }
}

/**
 * Ask for a signed URL; requests made in the same moment go out as one batch.
 *
 * @param {string} path Object path.
 * @returns {Promise<string>} Signed URL.
 */
function signedUrl(path) {
  return new Promise((resolve, reject) => {
    const waiting = pendingSigns.get(path) || [];
    waiting.push({ resolve, reject });
    pendingSigns.set(path, waiting);
    if (!signTimer) signTimer = window.setTimeout(flushSigns, 0);
  });
}

/**
 * Send the waiting paths in one createSignedUrls call and answer every caller.
 *
 * @returns {Promise<void>} Resolves when every caller was answered.
 */
async function flushSigns() {
  const batch = pendingSigns;
  pendingSigns = new Map();
  signTimer = 0;
  try {
    const urls = await signUrls([...batch.keys()]);
    for (const [path, waiting] of batch) {
      const url = urls.get(path);
      for (const caller of waiting) {
        if (url) caller.resolve(url);
        else caller.reject(new Error('No signed URL for ' + path));
      }
    }
  } catch (err) {
    for (const waiting of batch.values()) waiting.forEach((caller) => caller.reject(err));
  }
}

/**
 * Download a file through a fresh signed URL and store it in the cache.
 *
 * @param {string} path Object path.
 * @returns {Promise<Blob>} The file.
 * @throws {Error} When signing or downloading fails (the handler set by onDownloadError hears of it first).
 */
async function download(path) {
  let blob;
  try {
    const url = await signedUrl(path);
    const response = await fetch(url);
    if (!response.ok) {
      // The status lets error-rules.js tell a used-up quota (402) from a server problem.
      throw Object.assign(new Error(`Download failed (${response.status}) for ${path}`), { status: response.status });
    }
    blob = await response.blob();
  } catch (err) {
    if (downloadErrorHandler) downloadErrorHandler(err);
    throw err;
  }
  downloadedBytes += blob.size;
  downloadedFiles++;
  const cache = await openCache();
  if (cache) {
    // A full disk must not break viewing; the file is simply downloaded again next time.
    await cache.put(CACHE_KEY_PREFIX + path, new Response(blob)).catch(() => {});
  }
  return blob;
}

/**
 * A file's content: from this device's cache, else downloaded once and cached.
 * A failed download is forgotten, so the next call tries again.
 *
 * @param {string} path Object path.
 * @returns {Promise<Blob>} The file.
 * @throws {Error} When it is not cached and cannot be downloaded.
 */
export function getFile(path) {
  let request = blobRequests.get(path);
  if (!request) {
    request = (async () => {
      const cache = await openCache();
      const hit = cache ? await cache.match(CACHE_KEY_PREFIX + path).catch(() => undefined) : undefined;
      return hit ? hit.blob() : download(path);
    })();
    // Keep the promise only while it can still succeed; the blob itself lives in Cache Storage.
    request.then(
      () => blobRequests.delete(path),
      () => blobRequests.delete(path),
    );
    blobRequests.set(path, request);
  }
  return request;
}

/**
 * An object URL for a small file, made once per visit and kept (thumbnails in lists and tooltips).
 *
 * @param {string} path Object path.
 * @returns {Promise<string>} A blob: URL.
 * @throws {Error} When the file cannot be had.
 */
export function getKeptObjectUrl(path) {
  let url = objectUrls.get(path);
  if (!url) {
    url = getFile(path).then((blob) => URL.createObjectURL(blob));
    url.catch(() => objectUrls.delete(path));
    objectUrls.set(path, url);
  }
  return url;
}

/**
 * Put a just-uploaded file into the cache, so the owner's own device never downloads it back.
 *
 * @param {string} path Object path.
 * @param {Blob} blob Its content.
 * @returns {Promise<void>} Resolves when stored (or when there is no cache).
 */
export async function rememberFile(path, blob) {
  const cache = await openCache();
  if (cache) await cache.put(CACHE_KEY_PREFIX + path, new Response(blob)).catch(() => {});
}

/**
 * What this visit downloaded from the cloud.
 *
 * @returns {{bytes: number, files: number}} Totals since the page loaded.
 */
export function downloadStats() {
  return { bytes: downloadedBytes, files: downloadedFiles };
}

/**
 * Delete every cached file from this device (on sign-out, so a shared device keeps nothing).
 *
 * @returns {Promise<void>} Resolves when gone.
 */
export async function clearFileCache() {
  objectUrls.forEach((url) => url.then((value) => URL.revokeObjectURL(value)).catch(() => {}));
  objectUrls.clear();
  blobRequests.clear();
  try {
    if ('caches' in window) await caches.delete(CACHE_NAME);
  } catch {
    // Nothing to clear.
  }
}
