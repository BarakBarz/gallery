// @ts-check
/**
 * @file Cloud storage adapter: the gallery row, the works table and the files in the private
 * bucket, through the one Supabase client.
 *
 * Owns: every Supabase call about gallery data (tables `gallery` and `works`, bucket `gallery`).
 * Must not: build UI, keep state, or decide access. RLS and the storage policies decide every
 * request (docs/SECURITY.md); a viewer calling a write here simply gets an error.
 * Depends on: storage/cloud-auth.js (the client), cloud-rules.js, the network.
 */

import { FILE_CACHE_SECONDS, SIGNED_URL_SECONDS, galleryColumns } from '../cloud-rules.js';
import { getClient, requestError } from './cloud-auth.js';

/** @typedef {import('../cloud-rules.js').GalleryRow} GalleryRow */
/** @typedef {import('../cloud-rules.js').WorkRow} WorkRow */
/** @typedef {import('../state.js').EditableData} EditableData */

/** Name of the private bucket (supabase/migrations/0001_init.sql). */
const BUCKET = 'gallery';
/** Most paths per createSignedUrls request; keeps each request small. */
const SIGN_BATCH = 100;

/** Columns of `works` the app reads, before migration 0006. */
const WORK_COLUMNS = 'id, name, year, kind, path, thumb_path, ratio, bytes, thumb_bytes';
/** Columns added by migration 0006 (date and description). */
const DETAIL_COLUMNS = ['made_on', 'description'];
/**
 * False when the database has not run migration 0006 yet. The app then reads and writes without
 * the date and the description instead of failing, so publishing the site before the owner runs
 * the migration breaks nothing.
 */
let hasDetailColumns = true;

/**
 * Whether dates and descriptions are saved in the cloud (migration 0006 ran).
 *
 * @returns {boolean} False after the database said the columns do not exist.
 */
export function workDetailsInCloud() {
  return hasDetailColumns;
}

/**
 * Whether an error means "a column of migration 0006 is missing" (Postgres 42703, or PostgREST
 * PGRST204 "column not in the schema cache").
 *
 * @param {any} error Error from the Supabase client.
 * @returns {boolean} True for a missing date or description column.
 */
function isMissingDetailColumn(error) {
  if (!error) return false;
  const text = `${error.code || ''} ${error.message || ''}`;
  return /42703|PGRST204/.test(text) && DETAIL_COLUMNS.some((name) => text.includes(name));
}

/**
 * A row without the columns of migration 0006, for a database that does not have them.
 *
 * @param {Record<string, any>} row Row or changed fields.
 * @returns {Record<string, any>} The same fields without `made_on` and `description`.
 */
function withoutDetails(row) {
  const copy = { ...row };
  for (const name of DETAIL_COLUMNS) delete copy[name];
  return copy;
}

/**
 * An error that means "the cloud changed since this device last loaded it".
 *
 * @returns {Error & {conflict: true}} The error; the save queue stops retrying on it.
 */
function conflictError() {
  return Object.assign(new Error('The gallery was changed from another device'), {
    conflict: /** @type {true} */ (true),
  });
}

/**
 * Read the single gallery row.
 *
 * @returns {Promise<GalleryRow|null>} The row, or null when nothing was saved to the cloud yet.
 * @throws {Error} On a network or permission error.
 */
export async function loadGalleryRow() {
  const { data, error, status } = await getClient()
    .from('gallery')
    .select('layout, artworks, pedestals, v, updated_at')
    .eq('id', 1)
    .maybeSingle();
  if (error) throw requestError(error, status);
  return /** @type {GalleryRow|null} */ (data);
}

/**
 * Read every work.
 *
 * @returns {Promise<WorkRow[]>} Rows, oldest first (the order the owner uploaded them).
 * @throws {Error} On a network or permission error.
 */
export async function loadWorkRows() {
  /**
   * One read of the works list.
   *
   * @param {string} columns Columns to select.
   * @returns {any} The request (a promise of the result).
   */
  const query = (columns) => getClient().from('works').select(columns).order('created_at', { ascending: true });
  let { data, error, status } = await query(
    hasDetailColumns ? `${WORK_COLUMNS}, ${DETAIL_COLUMNS.join(', ')}` : WORK_COLUMNS,
  );
  if (isMissingDetailColumn(error)) {
    hasDetailColumns = false;
    ({ data, error, status } = await query(WORK_COLUMNS));
  }
  if (error) throw requestError(error, status);
  return /** @type {WorkRow[]} */ (/** @type {unknown} */ (data || []));
}

/**
 * Write the gallery row, but only over the version this device built on. The database stamps
 * `updated_at` itself (0003_storage_sync.sql), so a match means nobody else wrote in between.
 *
 * @param {EditableData} data Layout, artworks, pedestals.
 * @param {string|null} baseUpdatedAt The `updated_at` this device last saw; null when no row existed.
 * @returns {Promise<string>} The new `updated_at`.
 * @throws {Error} With `conflict: true` when the cloud changed meanwhile; other errors on network or permission problems.
 */
export async function saveGalleryRow(data, baseUpdatedAt) {
  const client = getClient();
  const columns = galleryColumns(data);
  if (baseUpdatedAt === null) {
    const {
      data: rows,
      error,
      status,
    } = await client
      .from('gallery')
      .insert({ id: 1, ...columns })
      .select('updated_at');
    // 23505: the row exists after all, created from another device.
    if (error && error.code === '23505') throw conflictError();
    if (error) throw requestError(error, status);
    return String(rows[0].updated_at);
  }
  const {
    data: rows,
    error,
    status,
  } = await client.from('gallery').update(columns).eq('id', 1).eq('updated_at', baseUpdatedAt).select('updated_at');
  if (error) throw requestError(error, status);
  if (!rows || !rows.length) throw conflictError();
  return String(rows[0].updated_at);
}

/**
 * Read only the row's `updated_at`, to overwrite after the owner chose "keep this device's version".
 *
 * @returns {Promise<string|null>} The current value, or null when there is no row.
 * @throws {Error} On a network or permission error.
 */
export async function loadGalleryVersion() {
  const { data, error, status } = await getClient().from('gallery').select('updated_at').eq('id', 1).maybeSingle();
  if (error) throw requestError(error, status);
  return data ? String(data.updated_at) : null;
}

/**
 * Add a work, or update it when the id exists (a re-run of an interrupted migration).
 *
 * @param {WorkRow} row The row.
 * @returns {Promise<void>} Resolves when stored.
 * @throws {Error} On a network or permission error.
 */
export async function upsertWorkRow(row) {
  /**
   * One write of the row.
   *
   * @param {Record<string, any>} fields Columns to write.
   * @returns {any} The request (a promise of the result).
   */
  const write = (fields) => getClient().from('works').upsert(fields, { onConflict: 'id' });
  let { error, status } = await write(hasDetailColumns ? row : withoutDetails(row));
  if (isMissingDetailColumn(error)) {
    hasDetailColumns = false;
    ({ error, status } = await write(withoutDetails(row)));
  }
  if (error) throw requestError(error, status);
}

/**
 * Change a work's name, year, date or description.
 *
 * @param {string} id Work id.
 * @param {{name?: string, year?: string, made_on?: string|null, description?: string}} fields New values.
 * @returns {Promise<void>} Resolves when stored.
 * @throws {Error} On a network or permission error.
 */
export async function updateWorkRow(id, fields) {
  /**
   * One write of the row.
   *
   * @param {Record<string, any>} fields Columns to write.
   * @returns {any} The request (a promise of the result).
   */
  const write = (fields) => getClient().from('works').update(fields).eq('id', id);
  let { error, status } = await write(hasDetailColumns ? fields : withoutDetails(fields));
  if (isMissingDetailColumn(error)) {
    hasDetailColumns = false;
    ({ error, status } = await write(withoutDetails(fields)));
  }
  if (error) throw requestError(error, status);
}

/**
 * Delete a work's row.
 *
 * @param {string} id Work id.
 * @returns {Promise<void>} Resolves when deleted.
 * @throws {Error} On a network or permission error.
 */
export async function deleteWorkRow(id) {
  const { error, status } = await getClient().from('works').delete().eq('id', id);
  if (error) throw requestError(error, status);
}

/**
 * Upload a file. Names are content hashes, so an existing object already holds these exact
 * bytes: "already exists" counts as success (e.g. a retried upload).
 *
 * @param {string} path Object path.
 * @param {Blob} blob File content.
 * @param {string} contentType MIME type (must be in the bucket's allow-list).
 * @returns {Promise<void>} Resolves when stored.
 * @throws {Error} On a network or permission error, or a file over the bucket limit.
 */
export async function uploadObject(path, blob, contentType) {
  // With a Blob the library sends a form and the server takes the type from the Blob itself, not
  // from `contentType`; a picked .glb often has no type at all. So give the Blob the right one.
  const typed = blob.type === contentType ? blob : new Blob([blob], { type: contentType });
  const { error } = await getClient()
    .storage.from(BUCKET)
    .upload(path, typed, { contentType, cacheControl: String(FILE_CACHE_SECONDS), upsert: false });
  if (error) {
    const status = String(/** @type {any} */ (error).statusCode || /** @type {any} */ (error).status || '');
    if (status === '409' || /already exists|duplicate/i.test(error.message)) return;
    throw error;
  }
}

/**
 * Delete files. Missing files are not an error.
 *
 * @param {string[]} paths Object paths.
 * @returns {Promise<void>} Resolves when done.
 * @throws {Error} On a network or permission error.
 */
export async function removeObjects(paths) {
  if (!paths.length) return;
  const { error } = await getClient().storage.from(BUCKET).remove(paths);
  if (error) throw error;
}

/**
 * Signed URLs for many files in as few requests as possible (SPEC.md section 5).
 *
 * @param {string[]} paths Object paths.
 * @returns {Promise<Map<string, string>>} URL by path; paths the server refused are missing.
 * @throws {Error} On a network or permission error.
 */
export async function signUrls(paths) {
  /** @type {Map<string, string>} */
  const urls = new Map();
  for (let start = 0; start < paths.length; start += SIGN_BATCH) {
    const batch = paths.slice(start, start + SIGN_BATCH);
    const { data, error } = await getClient().storage.from(BUCKET).createSignedUrls(batch, SIGNED_URL_SECONDS);
    if (error) throw error;
    for (const item of data || []) {
      if (item.signedUrl && item.path) urls.set(item.path, item.signedUrl);
    }
  }
  return urls;
}
