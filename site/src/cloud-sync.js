// @ts-check
/**
 * @file The cloud version for the admin (Phase 3): start from the cloud (or this device's copy),
 * save changes back after 1.5 s, show a saved/saving/error mark, upload, rename and delete works,
 * the download budget, and the one-time "upload what this device holds" migration. For a viewer
 * (Phase 4) only the read side: show the cloud's gallery (or this device's copy offline), never write.
 *
 * Owns: the save queue and the version (`updated_at`) the next save builds on, the `#sync`
 * mark, the cloud part of the settings panel (`#cloud`), the offline copy's content.
 * Must not: decide access (RLS does), or write the local-only database `gal` (read it only).
 * Depends on: cloud-rules.js, media.js, storage/cloud-data.js, storage/file-cache.js,
 * storage/local.js, storage/cloud-auth.js, error-rules.js, state.js, app.js, artworks.js, world.js,
 * panels.js, share.js, dom.js, util.js.
 * UI modules import this one and it imports them back; every call happens at runtime (ADR-011).
 */

import { updateHistoryButtons } from './app.js';
import { rebuildArtworks } from './artworks.js';
import {
  MONTHLY_EGRESS_LIMIT_BYTES,
  STORAGE_LIMIT_BYTES,
  checkUploadSize,
  chooseStart,
  createSaveQueue,
  firstVisitBytes,
  formatMegabytes,
  isGlbHeader,
  objectPath,
  savedShapeFromRow,
  workFromRow,
  workToRow,
} from './cloud-rules.js';
import { byId, el } from './dom.js';
import {
  checkStorageRoom,
  classifyCloudError,
  cloudErrorMessage,
  quotaWarnings,
  saveErrorText,
  viewerErrorText,
} from './error-rules.js';
import { contentHash, prepareImage } from './media.js';
import { renderWorksList } from './panels.js';
import { openShare } from './share.js';
import { history, migrateSavedState, replaceState, session, state } from './state.js';
import {
  deleteWorkRow,
  loadGalleryRow,
  loadGalleryVersion,
  loadWorkRows,
  removeObjects,
  saveGalleryRow,
  updateWorkRow,
  uploadObject,
  upsertWorkRow,
} from './storage/cloud-data.js';
import { fetchRole } from './storage/cloud-auth.js';
import { clearFileCache, downloadStats, onDownloadError, rememberFile } from './storage/file-cache.js';
import { clearOfflineCopy, loadOfflineCopy, loadState, saveOfflineCopy } from './storage/local.js';
import { makeId } from './util.js';
import { applyQuality, buildWorld, fixPlayerPosition } from './world.js';

/** @typedef {import('./state.js').Work} Work */
/** @typedef {import('./cloud-rules.js').SaveStatus} SaveStatus */

/** Per-device graphics quality in cloud mode (SPEC.md section 4: not in the database). */
const QUALITY_KEY = 'gallery-quality';
/** A viewer's open tab reads the cloud again when shown after this long away, milliseconds. */
const VIEWER_REFRESH_MS = 10 * 60 * 1000;
/** MIME type of GLB files; in the bucket's allow-list. */
const GLB_TYPE = 'model/gltf-binary';
/** Room an image upload is assumed to take before it is shrunk: full image plus thumbnail, bytes. */
const IMAGE_UPLOAD_ESTIMATE_BYTES = 400 * 1024;

/** Text of the `#sync` mark per status. Empty hides it. */
const STATUS_TEXT = /** @type {Record<Exclude<SaveStatus, 'error'>, string>} */ ({
  saved: '✓ נשמר',
  pending: '… שומר',
  saving: '… שומר',
  conflict: '⚠ הגלריה השתנתה ממכשיר אחר',
});

let email = '';
/** @type {string|null} The cloud row's `updated_at` the next save builds on; null: no row yet. */
let baseUpdatedAt = null;
let reachable = true;
/** @type {import('./error-rules.js').CloudErrorKind} Why the last save or read failed. */
let lastErrorKind = 'unknown';
/** @type {'admin'|'viewer'} */
let audience = 'admin';
/** Whether the viewer was already told that files could not be downloaded (once per visit). */
let downloadProblemShown = false;
/** @type {ReturnType<typeof createSaveQueue>|null} */
let queue = null;
let offlineWriteQueued = false;
let dirty = false;
let busyText = '';
/** True when the cloud could not be read at start; it is read again once the connection is back. */
let startedOffline = false;

/**
 * Show the save status in the `#sync` mark. Retries run by themselves; a conflict asks the owner.
 *
 * @param {SaveStatus} status Queue status.
 * @returns {void}
 * Side effects: updates `#sync`.
 */
function showStatus(status) {
  const mark = byId('sync');
  if (status === 'error') {
    const kind = reachable ? lastErrorKind : 'offline';
    mark.textContent = saveErrorText(kind);
    mark.dataset.detail = cloudErrorMessage(kind, 'admin');
  } else {
    mark.textContent = STATUS_TEXT[status];
    delete mark.dataset.detail;
  }
  mark.dataset.status = status;
  mark.hidden = false;
  if (status === 'saved' && dirty) {
    dirty = false;
    writeOfflineCopySoon();
  }
  // After the queue finished its own step; the dialog blocks the page until the owner chooses.
  if (status === 'conflict') setTimeout(resolveConflict, 0);
}

/**
 * Save this device's copy (with the dirty flag) soon. Several changes in one moment write once.
 *
 * @returns {void}
 * Side effects: writes IndexedDB `gal-cloud` in a microtask.
 */
function writeOfflineCopySoon() {
  if (offlineWriteQueued) return;
  offlineWriteQueued = true;
  queueMicrotask(() => {
    offlineWriteQueued = false;
    saveOfflineCopy({
      email,
      role: 'admin',
      baseUpdatedAt,
      dirty,
      data: { L: state.L, a: state.a, p: state.p },
      works: state.w,
    });
  });
}

/**
 * Write the gallery row, building on the last version seen. Used by the save queue.
 *
 * @returns {Promise<void>} Resolves when stored.
 * @throws {Error} With `conflict: true` when another device saved meanwhile.
 */
async function writeGallery() {
  try {
    baseUpdatedAt = await saveGalleryRow({ L: state.L, a: state.a, p: state.p }, baseUpdatedAt);
    reachable = true;
    // Remember the new version on the device even if more edits are already waiting: a copy that
    // still named the old one would look like a conflict with this device's own save next time.
    writeOfflineCopySoon();
  } catch (err) {
    if (!(/** @type {any} */ (err).conflict)) {
      reachable = navigator.onLine !== false;
      lastErrorKind = classifyCloudError(err, reachable);
      console.warn('Gallery save failed, will retry', err);
    }
    throw err;
  }
}

/**
 * The cloud changed from another device while this one has unsaved edits: let the owner choose.
 *
 * @returns {Promise<void>} Resolves when the choice was carried out.
 */
async function resolveConflict() {
  const keepThis = confirm(
    'הגלריה נשמרה בינתיים ממכשיר אחר.\n\nאישור: לשמור את הגרסה שבמכשיר הזה (הגרסה מהמכשיר האחר תוחלף).\nביטול: לטעון את הגרסה מהענן (השינויים האחרונים במכשיר הזה יבוטלו).',
  );
  const saveQueue = /** @type {NonNullable<typeof queue>} */ (queue);
  try {
    if (keepThis) {
      baseUpdatedAt = await loadGalleryVersion();
      saveQueue.resume();
      saveQueue.request();
      await saveQueue.flush();
    } else {
      saveQueue.resume();
      dirty = false;
      await loadFromCloud(null);
    }
  } catch (err) {
    console.warn('Conflict not resolved, will ask again', err);
    saveQueue.resume();
    saveQueue.request();
  }
}

/**
 * Put a loaded state on screen.
 *
 * @param {any} saved Object in the shape of a local save (see savedShapeFromRow).
 * @returns {void}
 * Side effects: replaces state, rebuilds the world and art, refreshes history buttons.
 */
function showState(saved) {
  replaceState(migrateSavedState(saved, false));
  applyQuality();
  buildWorld();
  fixPlayerPosition();
  rebuildArtworks();
  session.planDirty = true;
  updateHistoryButtons();
}

/**
 * The per-device quality for cloud mode.
 *
 * @returns {0|1|2} Stored quality, or the current one.
 */
function storedQuality() {
  // Number(null) is 0, so check for "never set" first; otherwise a new device would start on low.
  const stored = localStorage.getItem(QUALITY_KEY);
  const value = Number(stored);
  return stored !== null && (value === 0 || value === 1 || value === 2) ? value : state.q;
}

/**
 * Read the cloud and show it, combining it with this device's copy (see chooseStart).
 *
 * @param {import('./cloud-rules.js').OfflineCopy|null} offline This device's copy, if any.
 * @returns {Promise<void>} Resolves when shown.
 */
async function loadFromCloud(offline) {
  /** @type {{gallery: import('./cloud-rules.js').GalleryRow|null, works: Work[]}|null} */
  let cloud = null;
  try {
    const [gallery, rows] = await Promise.all([loadGalleryRow(), loadWorkRows()]);
    cloud = { gallery, works: rows.map(workFromRow) };
  } catch (err) {
    console.warn('Cloud gallery not loaded; using this device', err);
    lastErrorKind = classifyCloudError(err, navigator.onLine !== false);
  }
  const choice = chooseStart(cloud, offline);
  // "Unreachable" covers every failed read; only a device that is itself offline shows "no connection".
  reachable = !choice.unreachable || lastErrorKind !== 'offline';
  baseUpdatedAt = choice.baseUpdatedAt;
  const works = choice.worksFrom === 'cloud' && cloud ? cloud.works : offline ? offline.works : [];
  const quality = storedQuality();
  if (choice.layoutFrom === 'offline' && offline) {
    showState({ w: works, a: offline.data.a, p: offline.data.p, L: offline.data.L, q: quality });
  } else if (choice.layoutFrom === 'cloud' && cloud) {
    showState(savedShapeFromRow(cloud.gallery, works, quality));
  } else {
    showState(savedShapeFromRow(null, works, quality));
  }
  dirty = choice.pushLocal;
  startedOffline = choice.unreachable;
  writeOfflineCopySoon();
  if (choice.unreachable) {
    showStatus('error');
    if (choice.pushLocal) /** @type {NonNullable<typeof queue>} */ (queue).request();
  } else if (choice.pushLocal) {
    /** @type {NonNullable<typeof queue>} */ (queue).request();
  } else {
    showStatus('saved');
  }
  logDownloadBudget();
}

/**
 * Start the gallery from the cloud for a signed-in admin or viewer. Shows this device's copy at
 * once if there is one, then the cloud's.
 *
 * @param {{email: string, role: 'admin'|'viewer'}} account Signed-in user.
 * @returns {Promise<void>} Resolves when the cloud state is on screen (or the device copy, offline).
 * Side effects: sets `session.cloud`; for an admin, adds a leave-page warning while a save is waiting.
 */
export async function startCloud(account) {
  session.cloud = true;
  email = account.email;
  audience = account.role;
  byId('sync').addEventListener('click', showSyncDetail);
  onDownloadError(showDownloadProblem);
  if (account.role === 'viewer') return startViewer();
  queue = createSaveQueue({ write: writeGallery, onStatus: showStatus });
  addEventListener('beforeunload', (event) => {
    const status = queue ? queue.status() : 'saved';
    if (status === 'pending' || status === 'saving') {
      // The edits are safe in this device's copy, but another device would not see them yet: try
      // to send them now, and let the browser ask before leaving. Offline ('error') it does not
      // ask on every reload; the copy is pushed on the next visit.
      /** @type {NonNullable<typeof queue>} */ (queue).flush();
      event.preventDefault();
    }
  });
  addEventListener('online', () => {
    reachable = true;
    if (queue && queue.status() === 'error') queue.flush();
    else if (startedOffline && !dirty) loadFromCloud(null);
  });
  const offline = await loadOfflineCopy(email);
  if (offline) {
    showState({ w: offline.works, a: offline.data.a, p: offline.data.p, L: offline.data.L, q: storedQuality() });
  }
  await loadFromCloud(offline);
}

/**
 * Viewer mode (SPEC.md section 6): show this device's copy at once, then the cloud's gallery, and
 * read it again when the tab comes back after a while or the connection returns. Never writes to
 * the cloud; `session.readOnly` makes `save()` a no-op.
 *
 * @returns {Promise<void>} Resolves when the first cloud read finished (or failed).
 */
async function startViewer() {
  session.readOnly = true;
  session.editEnabled = false;
  const offline = await loadOfflineCopy(email);
  if (offline) {
    showState({ w: offline.works, a: offline.data.a, p: offline.data.p, L: offline.data.L, q: storedQuality() });
  }
  let lastRead = Date.now();
  /**
   * Read the cloud now and show it.
   *
   * @returns {Promise<void>} Resolves when done.
   */
  const refresh = async () => {
    lastRead = Date.now();
    await loadViewerGallery(!!offline);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastRead > VIEWER_REFRESH_MS) refresh();
  });
  addEventListener('online', () => refresh());
  await refresh();
}

/**
 * One read of the cloud for a viewer. An empty answer can mean the owner removed this viewer
 * (RLS then returns no rows): the role is asked again, and without access the page reloads to the
 * gate, after deleting this device's copies.
 *
 * @param {boolean} hasDeviceCopy Whether a device copy is already on screen (keeps it when offline).
 * @returns {Promise<void>} Resolves when shown.
 */
async function loadViewerGallery(hasDeviceCopy) {
  let gallery;
  let works;
  try {
    const [row, rows] = await Promise.all([loadGalleryRow(), loadWorkRows()]);
    gallery = row;
    works = rows.map(workFromRow);
    if (!gallery && !works.length && (await fetchRole()) !== 'viewer') {
      await clearCloudCopies();
      location.reload();
      return;
    }
  } catch (err) {
    console.warn('Cloud gallery not loaded; showing this device', err);
    reachable = false;
    const kind = classifyCloudError(err, navigator.onLine !== false);
    const mark = byId('sync');
    mark.textContent = viewerErrorText(kind, hasDeviceCopy);
    mark.dataset.detail = cloudErrorMessage(kind, 'viewer');
    mark.dataset.status = 'error';
    mark.hidden = false;
    return;
  }
  reachable = true;
  byId('sync').hidden = true;
  showState(savedShapeFromRow(gallery, works, storedQuality()));
  saveOfflineCopy({
    email,
    role: 'viewer',
    baseUpdatedAt: (gallery && gallery.updated_at) || null,
    dirty: false,
    data: { L: state.L, a: state.a, p: state.p },
    works: state.w,
  });
}

/**
 * Note a change: copy it to this device now and save it to the cloud after the delay.
 *
 * @returns {void}
 */
export function requestCloudSave() {
  dirty = true;
  writeOfflineCopySoon();
  if (queue) queue.request();
}

/**
 * Store the per-device graphics quality (cloud mode keeps it out of the database).
 *
 * @param {0|1|2} quality New quality.
 * @returns {void}
 */
export function saveCloudQuality(quality) {
  try {
    localStorage.setItem(QUALITY_KEY, String(quality));
  } catch {
    // Private browsing may refuse; the setting then lasts for this visit only.
  }
}

/**
 * Remove this device's cloud copies (files and gallery). Called before signing out.
 *
 * @returns {Promise<void>} Resolves when cleared.
 */
export async function clearCloudCopies() {
  await Promise.all([clearFileCache(), clearOfflineCopy()]);
}

/**
 * Upload one file as a new work (SPEC.md section 5) and return it. The files are also put in
 * this device's cache, so the owner never downloads them back.
 *
 * @param {Blob} source The file, or a blob made from a local save.
 * @param {'i'|'g'} kind Image or GLB model.
 * @param {{n: string, y: string, dt?: string, ds?: string}} fields Name, year or age, and the
 *   optional date and description.
 * @param {string} [id] Keep this id (migration); a new one otherwise.
 * @returns {Promise<Work>} The stored work.
 * @throws {Error} With a Hebrew `message` for the owner when the file is refused or the upload fails.
 */
async function uploadWork(source, kind, fields, id = makeId()) {
  const { n: name, y: year } = fields;
  /** @type {Work} */
  let work;
  if (kind === 'g') {
    if (!isGlbHeader(new Uint8Array(await source.slice(0, 4).arrayBuffer()))) {
      throw new Error('זה לא קובץ GLB תקין.');
    }
    const path = objectPath(id, await contentHash(source), 'glb');
    await uploadObject(path, source, GLB_TYPE);
    await rememberFile(path, source);
    work = { id, n: name, y: year, t: 'g', path, bytes: source.size };
  } else {
    const { full, thumb } = await prepareImage(source);
    const path = objectPath(id, await contentHash(full.blob), full.ext);
    const thumbPath = objectPath(id, await contentHash(thumb.blob), thumb.ext);
    await uploadObject(path, full.blob, full.type);
    await uploadObject(thumbPath, thumb.blob, thumb.type);
    await Promise.all([rememberFile(path, full.blob), rememberFile(thumbPath, thumb.blob)]);
    work = {
      id,
      n: name,
      y: year,
      t: 'i',
      r: full.width / full.height,
      path,
      thumb: thumbPath,
      bytes: full.blob.size,
      thumbBytes: thumb.blob.size,
    };
  }
  // Only set when there is a value, like works loaded from rows (workFromRow).
  if (fields.dt) work.dt = fields.dt;
  if (fields.ds) work.ds = fields.ds;
  await upsertWorkRow(workToRow(work));
  return work;
}

/**
 * Show a progress or result line in the cloud section of the settings panel.
 *
 * @param {string} text Message ('' clears it).
 * @returns {void}
 */
function showProgress(text) {
  busyText = text;
  // Shown both on the works screen (uploads) and in settings (migration).
  for (const line of document.querySelectorAll('.cloud-progress')) line.textContent = text;
}

/**
 * Upload picked files as new works, one by one, with progress. Files that are refused or fail
 * are listed at the end; the others are kept.
 *
 * @param {Array<{file: File, kind: 'i'|'g', name: string}>} items Files with their kind and the
 *   name the owner gave each.
 * @param {{y: string, dt: string, ds: string}} shared Year or age, date and description for all
 *   of them (already cleaned, see `batchFields`).
 * @returns {Promise<void>} Resolves when all were tried.
 */
export async function uploadCloudFiles(items, shared) {
  /** @type {string[]} */
  const problems = [];
  // Ask about a nearly full storage once per batch, not once per file.
  let storageWarned = false;
  for (let i = 0; i < items.length; i++) {
    const { file, kind, name } = items[i];
    const check = checkUploadSize(kind, file.size);
    if (!check.ok || (check.warn && !confirm(`${name}: ${check.message}`))) {
      if (!check.ok) problems.push(`${name}: ${check.message}`);
      continue;
    }
    const room = checkStorageRoom(
      firstVisitBytes(state.w).total,
      kind === 'g' ? file.size : Math.min(file.size, IMAGE_UPLOAD_ESTIMATE_BYTES),
      STORAGE_LIMIT_BYTES,
    );
    if (!room.ok) {
      problems.push(`${name}: ${room.message}`);
      continue;
    }
    if (room.message && !storageWarned) {
      storageWarned = true;
      if (!confirm(`${room.message} להמשיך?`)) break;
    }
    showProgress(`מעלה ${i + 1} מתוך ${items.length}: ${name}`);
    try {
      state.w.push(await uploadWork(file, kind, { ...shared, n: name }));
      writeOfflineCopySoon();
      renderWorksList();
    } catch (err) {
      console.warn('Upload failed', name, err);
      problems.push(`${name}: ${uploadErrorText(err)}`);
    }
  }
  showProgress(problems.length ? 'לא הועלו: ' + problems.join(' · ') : items.length ? 'ההעלאה הסתיימה.' : '');
  renderCloudSection();
}

/**
 * A short Hebrew reason for a failed upload.
 *
 * @param {any} err The error.
 * @returns {string} Message.
 */
function uploadErrorText(err) {
  const message = String((err && err.message) || '');
  if (/[֐-׿]/.test(message)) return message;
  if (/decode|source image/i.test(message)) return 'הדפדפן לא הצליח לקרוא את התמונה.';
  const kind = classifyCloudError(err, navigator.onLine !== false);
  return kind === 'unknown' ? 'ההעלאה נכשלה. בדקו את החיבור ונסו שוב.' : cloudErrorMessage(kind, 'admin');
}

/**
 * The owner's message for a failed rename or delete: what was not done, and why.
 *
 * @param {string} what What did not happen, e.g. "המחיקה לא הושלמה בענן."
 * @param {any} err The error.
 * @returns {string} Message.
 */
function actionErrorText(what, err) {
  return `${what} ${cloudErrorMessage(classifyCloudError(err, navigator.onLine !== false), 'admin')}`;
}

/**
 * Tapping a warning in the `#sync` mark shows the full explanation.
 *
 * @returns {void}
 */
function showSyncDetail() {
  const detail = byId('sync').dataset.detail;
  if (detail) alert(detail);
}

/**
 * A file could not be downloaded. Missing pictures alone would be a mystery, so the first such
 * failure in a visit that is not a plain network blip explains itself in the `#sync` mark.
 * The owner also sees it, because the cause (quota, paused project) is theirs to fix.
 *
 * @param {unknown} err The download error.
 * @returns {void}
 */
function showDownloadProblem(err) {
  const kind = classifyCloudError(err, navigator.onLine !== false);
  if (downloadProblemShown || kind === 'unknown') return;
  downloadProblemShown = true;
  const mark = byId('sync');
  mark.textContent = kind === 'quota' ? '⚠ חלק מהיצירות לא נטענו: נגמרה המכסה' : '⚠ חלק מהיצירות לא נטענו';
  mark.dataset.detail = cloudErrorMessage(kind, audience);
  mark.dataset.status = 'error';
  mark.hidden = false;
}

/**
 * Change a work's name, year, date or description in the cloud. The new text is already in state.
 *
 * @param {Work} work The changed work.
 * @returns {void}
 */
export function saveCloudWork(work) {
  writeOfflineCopySoon();
  updateWorkRow(work.id, {
    name: work.n,
    year: work.y,
    made_on: work.dt || null,
    description: work.ds || '',
  }).catch((err) => {
    console.warn('Rename not saved', err);
    alert(actionErrorText('השינוי בשם לא נשמר בענן.', err));
  });
}

/**
 * Delete a work from the cloud: first the gallery (so nothing points at it), then its row and
 * files. The work is already removed from state.
 *
 * @param {Work} work The deleted work.
 * @returns {Promise<void>} Resolves when done.
 */
export async function deleteCloudWork(work) {
  requestCloudSave();
  try {
    if (queue) await queue.flush();
    await deleteWorkRow(work.id);
    await removeObjects([work.path, work.thumb].filter((path) => !!path).map(String));
  } catch (err) {
    console.warn('Delete not finished in the cloud', err);
    alert(actionErrorText('המחיקה לא הושלמה בענן.', err));
  }
  renderCloudSection();
}

/**
 * Write the download budget to the console, so it shows in any debugging session too.
 *
 * @returns {void}
 */
function logDownloadBudget() {
  const estimate = firstVisitBytes(state.w);
  console.info(
    `Gallery: a first full visit downloads about ${(estimate.total / 1048576).toFixed(1)} MB ` +
      `(thumbnails ${(estimate.thumbs / 1048576).toFixed(1)}, images ${(estimate.images / 1048576).toFixed(1)}, ` +
      `sculptures ${(estimate.models / 1048576).toFixed(1)}).`,
  );
}

/**
 * Fill the cloud section of the settings panel (admin only): the Share button, storage used, what
 * a visit downloads, and the migration button when this device holds a local gallery.
 *
 * @returns {void}
 * Side effects: replaces the children of `#cloud`.
 */
export function renderCloudSection() {
  const section = byId('cloud');
  if (!session.cloud || session.readOnly) {
    section.replaceChildren();
    return;
  }
  const estimate = firstVisitBytes(state.w);
  const visitsPerMonth = estimate.total ? Math.floor(MONTHLY_EGRESS_LIMIT_BYTES / estimate.total) : 0;
  const downloaded = downloadStats();
  const migrateButton = el('button', { id: 'migrate', text: 'העלה את מה ששמור במכשיר לענן' });
  migrateButton.hidden = true;
  migrateButton.addEventListener('click', () => migrateLocalToCloud());
  section.replaceChildren(
    el('button', { id: 'share-open', text: '🔗 שיתוף וצופים', on: { click: () => openShare() } }),
    el('h3', { text: 'אחסון בענן' }),
    el('progress', { attrs: { max: STORAGE_LIMIT_BYTES, value: estimate.total, 'aria-label': 'אחסון בשימוש' } }),
    el('p', { className: 'm' }, [
      `בענן: ${state.w.length} יצירות, ${formatMegabytes(estimate.total)} מתוך ${STORAGE_LIMIT_BYTES / 1073741824} ג״ב בחינם.`,
    ]),
    el('p', { className: 'm' }, [
      `צופה חדש שעובר בכל החדרים מוריד בערך ${formatMegabytes(estimate.total)}` +
        ` (פסלים: ${formatMegabytes(estimate.models)}, תמונות: ${formatMegabytes(estimate.images + estimate.thumbs)}).` +
        (visitsPerMonth
          ? ` המכסה החודשית מספיקה לכ-${visitsPerMonth.toLocaleString('he-IL')} ביקורים ראשונים כאלה.`
          : '') +
        ' בביקורים הבאים יורד רק מה שהשתנה, ופסלים יורדים רק כשמתקרבים לחדר שלהם.',
    ]),
    el('p', { className: 'm', text: `בביקור הזה הורדו מהענן ${formatMegabytes(downloaded.bytes)}.` }),
    ...quotaWarnings(estimate.total, estimate.total, STORAGE_LIMIT_BYTES).map((text) =>
      el('p', { className: 'm quota-warning', text }),
    ),
    migrateButton,
    el('p', { id: 'cloud-progress', className: 'm cloud-progress', text: busyText }),
  );
  loadState().then((local) => {
    migrateButton.hidden = !(local && ((local.w && local.w.length) || (local.a && local.a.length)));
  });
}

/**
 * Turn a local work's data into a file.
 *
 * @param {Work} work Local work (`d` is a data URL or GLB bytes).
 * @returns {Promise<Blob>} The file content.
 */
async function localWorkBlob(work) {
  if (work.t === 'g') return new Blob([work.d], { type: GLB_TYPE });
  return (await fetch(String(work.d))).blob();
}

/**
 * One-time migration (SPEC.md section 6): upload every work saved in this browser's local
 * gallery (`gal`), then replace the cloud's layout, hung works and pedestals with the local
 * ones. Works already in the cloud (same id) are skipped, so an interrupted run can simply be
 * started again. The local copy is never deleted.
 *
 * @returns {Promise<void>} Resolves when done or stopped.
 * Side effects: uploads files, writes `works` and `gallery`, replaces the state on screen.
 */
export async function migrateLocalToCloud() {
  const saved = await loadState();
  if (!saved) return;
  const local = migrateSavedState(saved, false);
  const existing = new Set(state.w.map((work) => work.id));
  const toUpload = local.w.filter((work) => !existing.has(work.id) && work.d);
  const question =
    `במכשיר הזה שמורות ${local.w.length} יצירות, ${local.a.length} תלויות ו-${local.p.length} כנים.` +
    (toUpload.length < local.w.length ? ` ${local.w.length - toUpload.length} כבר בענן ולא יועלו שוב.` : '') +
    '\n\nהחדרים, היצירות התלויות והכנים בענן יוחלפו במה שבמכשיר. העותק במכשיר לא יימחק. להמשיך?';
  if (!confirm(question)) return;

  const button = /** @type {HTMLButtonElement|null} */ (document.getElementById('migrate'));
  if (button) button.disabled = true;
  /** @type {string[]} */
  const problems = [];
  let uploadedBytes = 0;
  for (let i = 0; i < toUpload.length; i++) {
    const work = toUpload[i];
    showProgress(`מעלה ${i + 1} מתוך ${toUpload.length}: ${work.n}`);
    try {
      const stored = await uploadWork(
        await localWorkBlob(work),
        work.t,
        { n: work.n, y: work.y || '', dt: work.dt, ds: work.ds },
        work.id,
      );
      uploadedBytes += (stored.bytes || 0) + (stored.thumbBytes || 0);
      state.w.push(stored);
      writeOfflineCopySoon();
    } catch (err) {
      console.warn('Migration upload failed', work.id, err);
      problems.push(`${work.n || work.id}: ${uploadErrorText(err)}`);
    }
  }
  if (problems.length) {
    // Do not hang a layout that points at missing works; a second run uploads only what is missing.
    showProgress(
      `${problems.length} יצירות לא הועלו, והסידור בענן לא הוחלף. לחצו שוב כדי להשלים. ` + problems.join(' · '),
    );
    if (button) button.disabled = false;
    renderWorksList();
    return;
  }
  showProgress('שומר את סידור החדרים…');
  const before = state.q;
  showState({ w: state.w, a: local.a, p: local.p, L: local.L, q: before });
  // The migration is not an edit to undo: undoing it would put the empty starting layout back.
  history.undoStack.length = 0;
  history.redoStack.length = 0;
  updateHistoryButtons();
  requestCloudSave();
  await /** @type {NonNullable<typeof queue>} */ (queue).flush();
  const status = /** @type {NonNullable<typeof queue>} */ (queue).status();
  showProgress(
    status === 'saved'
      ? `ההעברה הסתיימה. הועלו ${toUpload.length} יצירות (${formatMegabytes(uploadedBytes)}).`
      : 'היצירות הועלו. הסידור עוד לא נשמר בענן; ננסה שוב אוטומטית.',
  );
  if (button) button.disabled = false;
  renderWorksList();
}
