// @ts-check
/**
 * @file Where the pixels and bytes of a work come from, in both modes, and how an uploaded image
 * is prepared: resized, encoded (WebP, else JPEG), thumbnailed and content-hashed.
 *
 * Local-only mode: a work carries its data (`d`: a data URL or GLB bytes), as before.
 * Cloud mode: a work carries object paths (`path`, `thumb`); files come from storage/file-cache.js.
 *
 * Owns: the choice between the two sources, image encoding for upload.
 * Must not: talk to Supabase directly, change state, or build UI.
 * Depends on: cloud-rules.js, storage/file-cache.js, the browser (canvas, crypto.subtle).
 */

import {
  IMAGE_MAX_SIDE_PX,
  IMAGE_QUALITY_STEPS,
  TARGET_IMAGE_BYTES,
  THUMB_MAX_SIDE_PX,
  THUMB_QUALITY,
  fitWithin,
} from './cloud-rules.js';
import { getFile, getKeptObjectUrl } from './storage/file-cache.js';

/** @typedef {import('./state.js').Work} Work */

/**
 * True when the work has a separate thumbnail (cloud images). Local works use one image for both.
 *
 * @param {Work} work Image work.
 * @returns {boolean} Whether `thumb` differs from the full image.
 */
export function hasThumbnail(work) {
  return !work.d && !!work.thumb;
}

/**
 * A URL for the thumbnail of an image work, kept for the whole visit (lists, tooltips, far walls).
 *
 * @param {Work} work Image work.
 * @returns {Promise<string>} A data: or blob: URL.
 * @throws {Error} When a cloud file cannot be had.
 */
export function thumbnailUrl(work) {
  if (work.d) return Promise.resolve(String(work.d));
  return getKeptObjectUrl(/** @type {string} */ (work.thumb || work.path));
}

/**
 * A URL for the full image. In cloud mode it is a fresh blob: URL; call the returned `release`
 * once the image has loaded, so the memory can be freed.
 *
 * @param {Work} work Image work.
 * @returns {Promise<{url: string, release: () => void}>} URL and its release function.
 * @throws {Error} When a cloud file cannot be had.
 */
export async function fullImageUrl(work) {
  if (work.d) return { url: String(work.d), release: () => {} };
  const url = URL.createObjectURL(await getFile(/** @type {string} */ (work.path)));
  return { url, release: () => URL.revokeObjectURL(url) };
}

/**
 * The GLB bytes of a model work, as a buffer the loader may consume.
 *
 * @param {Work} work Model work.
 * @returns {Promise<ArrayBuffer>} A copy the caller owns.
 * @throws {Error} When a cloud file cannot be had.
 */
export async function modelBytes(work) {
  // slice(0): the loader may detach the buffer; the saved copy must stay intact.
  if (work.d) return work.d.slice(0);
  return (await getFile(/** @type {string} */ (work.path))).arrayBuffer();
}

/**
 * Show a work's thumbnail in an <img> when it is ready. Failures leave the image empty.
 *
 * @param {HTMLImageElement} image Target element.
 * @param {Work} work Image work.
 * @returns {void}
 * Side effects: sets `image.src` later.
 */
export function showThumbnail(image, work) {
  thumbnailUrl(work).then(
    (url) => (image.src = url),
    (err) => console.warn('Thumbnail not loaded', work.id, err),
  );
}

/**
 * @typedef {object} EncodedImage
 * @property {Blob} blob Encoded bytes.
 * @property {string} type MIME type.
 * @property {string} ext File extension.
 * @property {number} width Pixels.
 * @property {number} height Pixels.
 */

/**
 * Draw a bitmap into a canvas of the given size.
 *
 * @param {ImageBitmap} bitmap Source.
 * @param {number} maxSide Longest side, pixels.
 * @returns {HTMLCanvasElement} The canvas.
 */
function drawScaled(bitmap, maxSide) {
  const size = fitWithin(bitmap.width, bitmap.height, maxSide);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, size.width, size.height);
  return canvas;
}

/**
 * Encode a canvas.
 *
 * @param {HTMLCanvasElement} canvas Source.
 * @param {string} type MIME type to ask for.
 * @param {number} quality 0..1.
 * @returns {Promise<Blob|null>} The blob, or null when the browser cannot encode.
 */
function encode(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Encode as WebP when the browser can (Safari before 14 cannot; it returns PNG instead), else JPEG.
 * For full images, lower the quality step by step until the file is under the target size.
 *
 * @param {HTMLCanvasElement} canvas Source.
 * @param {number[]} qualities Quality steps, best first.
 * @param {number} targetBytes Stop at the first step under this size.
 * @returns {Promise<EncodedImage>} The smallest good-enough encoding found.
 * @throws {Error} When the browser cannot encode at all.
 */
async function encodeWithin(canvas, qualities, targetBytes) {
  /** @type {Blob|null} */
  let best = null;
  let type = 'image/webp';
  for (const quality of qualities) {
    let blob = await encode(canvas, type, quality);
    if (!blob || blob.type !== type) {
      type = 'image/jpeg';
      blob = await encode(canvas, type, quality);
    }
    if (!blob) break;
    best = blob;
    if (blob.size <= targetBytes) break;
  }
  if (!best) throw new Error('This browser cannot encode images');
  return {
    blob: best,
    type,
    ext: type === 'image/webp' ? 'webp' : 'jpg',
    width: canvas.width,
    height: canvas.height,
  };
}

/**
 * Prepare an image for upload (SPEC.md section 5): at most 1600 px on the long side, WebP or
 * JPEG around 300 KB, plus a 400 px thumbnail.
 *
 * @param {Blob} source The original file (or a blob made from a local data URL).
 * @returns {Promise<{full: EncodedImage, thumb: EncodedImage}>} Both encodings.
 * @throws {Error} When the browser cannot decode or encode the image.
 */
export async function prepareImage(source) {
  const bitmap = await createImageBitmap(source);
  try {
    const full = await encodeWithin(drawScaled(bitmap, IMAGE_MAX_SIDE_PX), IMAGE_QUALITY_STEPS, TARGET_IMAGE_BYTES);
    const thumb = await encodeWithin(drawScaled(bitmap, THUMB_MAX_SIDE_PX), [THUMB_QUALITY], Infinity);
    return { full, thumb };
  } finally {
    bitmap.close();
  }
}

/**
 * Content hash used as the file name: the first 128 bits of SHA-256, hex.
 *
 * @param {Blob} blob Content.
 * @returns {Promise<string>} 32 hex characters.
 */
export async function contentHash(blob) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
