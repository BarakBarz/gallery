// @ts-check
/**
 * @file Pure rules for the cloud version (Phase 3): upload limits, image sizes, object paths,
 * how a database row maps to the app's state, the download budget, which saved copy to start
 * from, and the save queue (1.5 s debounce, retry on failure).
 *
 * Owns: numbers and decisions about storage and sync. No network, no DOM, no Three.js, so it is
 * unit tested (tests/unit/cloud-rules.test.js).
 * Must not: talk to Supabase (storage/cloud-data.js does) or touch shared state.
 * Depends on: nothing.
 */

/** @typedef {import('./state.js').Work} Work */
/** @typedef {import('./state.js').GalleryState} GalleryState */
/** @typedef {import('./state.js').EditableData} EditableData */

/** Version of the JSON shape stored in the gallery row (column `v`). See docs/DATA-MODEL.md. */
export const GALLERY_SHAPE_VERSION = 1;

/** Longest side of a stored image, pixels (SPEC.md section 5). */
export const IMAGE_MAX_SIDE_PX = 1600;
/** Longest side of a thumbnail, pixels. Used for lists, plan tooltips and far-away walls. */
export const THUMB_MAX_SIDE_PX = 400;
/** Size an encoded image should stay under, bytes. Lower quality steps are tried until it does. */
export const TARGET_IMAGE_BYTES = 300 * 1024;
/** Encoder quality steps for full images, best first. */
export const IMAGE_QUALITY_STEPS = [0.85, 0.78, 0.7, 0.62, 0.55, 0.48];
/** Encoder quality for thumbnails. */
export const THUMB_QUALITY = 0.8;

const MB = 1024 * 1024;
/** Original images above this are refused before decoding, bytes (SPEC.md section 5). */
export const MAX_IMAGE_ORIGINAL_BYTES = 25 * MB;
/** Models above this get a warning that suggests simplifying the scan, bytes. */
export const MODEL_WARN_BYTES = 8 * MB;
/** Models above this are refused; also the bucket's own limit, bytes. */
export const MODEL_MAX_BYTES = 30 * MB;

/** Lifetime of signed file URLs, seconds (SPEC.md: 30 minutes). Files are fetched at once anyway. */
export const SIGNED_URL_SECONDS = 30 * 60;
/** Cache-Control max-age for uploaded files, seconds. Names are content hashes, so they never change. */
export const FILE_CACHE_SECONDS = 365 * 24 * 60 * 60;
/** Wait after the last change before saving to the cloud, milliseconds (SPEC.md section 6). */
export const SAVE_DELAY_MS = 1500;
/** Waits before retrying a failed save, milliseconds. The last one repeats until it works. */
export const RETRY_DELAYS_MS = [3000, 10000, 30000, 60000];

/** Free plan limits shown to the owner, bytes (CLAUDE.md hard rule 4). */
export const STORAGE_LIMIT_BYTES = 1024 * MB;
export const MONTHLY_EGRESS_LIMIT_BYTES = 5 * 1024 * MB;

/**
 * Scale a size down so its longer side is at most `maxSide`. Never scales up.
 *
 * @param {number} width Pixels.
 * @param {number} height Pixels.
 * @param {number} maxSide Pixels.
 * @returns {{width: number, height: number}} Whole pixels, at least 1 each.
 */
export function fitWithin(width, height, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * @typedef {object} UploadCheck
 * @property {boolean} ok False means refuse the file.
 * @property {boolean} warn True means ask the owner before going on.
 * @property {string} message Hebrew text for the owner; empty when ok and no warning.
 */

/**
 * Check a file's size before reading it (SPEC.md section 5).
 *
 * @param {'i'|'g'} kind Image or GLB model.
 * @param {number} bytes File size.
 * @returns {UploadCheck} Whether to go on, and what to tell the owner.
 */
export function checkUploadSize(kind, bytes) {
  const size = formatMegabytes(bytes);
  if (kind === 'i') {
    if (bytes > MAX_IMAGE_ORIGINAL_BYTES) {
      return { ok: false, warn: false, message: `התמונה גדולה מדי (${size}). אפשר עד 25 מ״ב.` };
    }
    return { ok: true, warn: false, message: '' };
  }
  if (bytes > MODEL_MAX_BYTES) {
    return { ok: false, warn: false, message: `המודל גדול מדי (${size}). אפשר עד 30 מ״ב. כדאי לפשט את הסריקה.` };
  }
  if (bytes > MODEL_WARN_BYTES) {
    return {
      ok: true,
      warn: true,
      message: `המודל שוקל ${size}. כל צופה יוריד אותו פעם אחת, וזה נספר במכסת ההורדות החודשית. כדאי לפשט את הסריקה. להעלות בכל זאת?`,
    };
  }
  return { ok: true, warn: false, message: '' };
}

/**
 * True when the first bytes are a binary glTF header (the ASCII magic "glTF").
 *
 * @param {Uint8Array} head At least the first 4 bytes of the file.
 * @returns {boolean} Whether it looks like a GLB.
 */
export function isGlbHeader(head) {
  return head.length >= 4 && head[0] === 0x67 && head[1] === 0x6c && head[2] === 0x54 && head[3] === 0x46;
}

/**
 * Object path of a file inside the bucket: `works/<id>/<contenthash>.<ext>` (SPEC.md section 5).
 * The name is the content hash, so a path never points at different bytes, and caches keyed by
 * path never go stale.
 *
 * @param {string} workId Work id (letters, digits, '-' and '_' only).
 * @param {string} hashHex Lower-case hex content hash.
 * @param {string} ext File extension without the dot.
 * @returns {string} The path.
 * @throws {Error} On characters that could escape the folder.
 */
export function objectPath(workId, hashHex, ext) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(workId) || !/^[0-9a-f]{16,64}$/.test(hashHex) || !/^[a-z0-9]{2,5}$/.test(ext)) {
    throw new Error('Unsafe object path parts');
  }
  return `works/${workId}/${hashHex}.${ext}`;
}

/**
 * @typedef {object} WorkRow
 * @property {string} id Same as Work.id.
 * @property {string} name Same as Work.n.
 * @property {string} year Same as Work.y.
 * @property {string|null} [made_on] Same as Work.dt ('YYYY-MM-DD'); null when not set.
 * @property {string} [description] Same as Work.ds.
 * @property {'image'|'model'} kind Work.t 'i' or 'g'.
 * @property {string} path Object path of the file.
 * @property {string|null} [thumb_path] Object path of the thumbnail (images only).
 * @property {number|string|null} [ratio] Width / height (images only). PostgREST may send numeric as text.
 * @property {number|string|null} [bytes] Size of the file.
 * @property {number|string|null} [thumb_bytes] Size of the thumbnail.
 */

/**
 * A `works` row as the app's Work. Numbers are parsed because Postgres numeric can arrive as text.
 *
 * @param {WorkRow} row Row from the database.
 * @returns {Work} The work (no `d`; files are fetched by path).
 */
export function workFromRow(row) {
  /** @type {Work} */
  const work = {
    id: String(row.id),
    n: String(row.name || ''),
    y: String(row.year || ''),
    t: row.kind === 'model' ? 'g' : 'i',
    path: String(row.path),
    bytes: Number(row.bytes) || 0,
  };
  if (row.thumb_path) work.thumb = String(row.thumb_path);
  // Rows from before migration 0006 have neither column; the work then simply has no date or text.
  if (row.made_on) work.dt = String(row.made_on).slice(0, 10);
  if (row.description) work.ds = String(row.description);
  if (row.thumb_bytes) work.thumbBytes = Number(row.thumb_bytes) || 0;
  if (row.ratio !== null && row.ratio !== undefined && Number(row.ratio) > 0) work.r = Number(row.ratio);
  return work;
}

/**
 * The app's Work as a `works` row.
 *
 * @param {Work} work A cloud work (has `path`).
 * @returns {WorkRow} Row to insert.
 */
export function workToRow(work) {
  return {
    id: work.id,
    name: work.n || '',
    year: work.y || '',
    made_on: work.dt || null,
    description: work.ds || '',
    kind: work.t === 'g' ? 'model' : 'image',
    path: String(work.path),
    thumb_path: work.thumb || null,
    ratio: work.t === 'i' && work.r ? work.r : null,
    bytes: work.bytes || 0,
    thumb_bytes: work.thumbBytes || null,
  };
}

/**
 * @typedef {object} GalleryRow
 * @property {any} layout State.L.
 * @property {any} artworks State.a.
 * @property {any} pedestals State.p.
 * @property {number} [v] Shape version.
 * @property {string} [updated_at] Set by the database on every write.
 */

/**
 * The editable part of the state as the columns of the single gallery row.
 *
 * @param {EditableData} data Layout, artworks, pedestals.
 * @returns {{v: number, layout: any, artworks: any, pedestals: any}} Columns to write.
 */
export function galleryColumns(data) {
  return { v: GALLERY_SHAPE_VERSION, layout: data.L, artworks: data.a, pedestals: data.p };
}

/**
 * A saved gallery row as the input of migrateSavedState (state.js), which fills defaults.
 *
 * @param {GalleryRow|null} row Row, or null when the gallery was never saved to the cloud.
 * @param {Work[]} works Works from the works table.
 * @param {0|1|2} quality Per-device quality (kept in this browser, not in the database).
 * @returns {any} Object shaped like an old local save.
 */
export function savedShapeFromRow(row, works, quality) {
  return {
    w: works,
    a: row && Array.isArray(row.artworks) ? row.artworks : [],
    p: row && Array.isArray(row.pedestals) ? row.pedestals : [],
    L: row && row.layout && Array.isArray(row.layout.rooms) ? row.layout : null,
    q: quality,
  };
}

/**
 * @typedef {object} DownloadEstimate
 * @property {number} thumbs Bytes of all thumbnails.
 * @property {number} images Bytes of all full-size images.
 * @property {number} models Bytes of all models.
 * @property {number} total Sum: what one visitor downloads to see everything once.
 */

/**
 * What a first visit that walks through every room downloads. Later visits download only what
 * changed, because files are cached on the device.
 *
 * @param {Work[]} works Cloud works.
 * @returns {DownloadEstimate} Sizes in bytes.
 */
export function firstVisitBytes(works) {
  let thumbs = 0;
  let images = 0;
  let models = 0;
  for (const work of works) {
    if (work.t === 'g') models += work.bytes || 0;
    else {
      images += work.bytes || 0;
      thumbs += work.thumbBytes || 0;
    }
  }
  return { thumbs, images, models, total: thumbs + images + models };
}

/**
 * A size in megabytes, Hebrew, one decimal.
 *
 * @param {number} bytes Size.
 * @returns {string} E.g. "3.2 מ״ב".
 */
export function formatMegabytes(bytes) {
  const megabytes = bytes / MB;
  const shown = megabytes > 0 && megabytes < 0.1 ? 0.1 : Math.round(megabytes * 10) / 10;
  return `${shown} מ״ב`;
}

/**
 * @typedef {object} OfflineCopy
 * @property {string} email Who saved it. A copy is only used for the same account.
 * @property {'admin'|'viewer'} [role] Role when it was saved. Only decides whether the gate may offer it offline.
 * @property {string|null} baseUpdatedAt The cloud row's updated_at this copy started from.
 * @property {boolean} dirty True when it holds edits that have not reached the cloud yet.
 * @property {EditableData} data Layout, artworks, pedestals.
 * @property {Work[]} works Works list (file bytes are in the file cache, not here).
 */

/**
 * @typedef {object} StartChoice
 * @property {'cloud'|'offline'|'default'} layoutFrom Where the layout, artworks and pedestals come from.
 * @property {'cloud'|'offline'|'none'} worksFrom Where the works list comes from.
 * @property {string|null} baseUpdatedAt The cloud version the next save builds on (null: no row yet).
 * @property {boolean} pushLocal True when this device has edits the cloud has not seen: save soon.
 * @property {boolean} unreachable True when the cloud could not be read.
 */

/**
 * Decide what to show at start, from the cloud and from this device's copy.
 * Unsaved edits on this device win and are pushed; if the cloud changed meanwhile, the save
 * meets a conflict and the owner chooses (see createSaveQueue). Otherwise the cloud wins.
 *
 * @param {{gallery: GalleryRow|null, works: Work[]}|null} cloud What the cloud holds, or null when it could not be read.
 * @param {OfflineCopy|null} offline This device's copy for the signed-in account, if any.
 * @returns {StartChoice} The choice.
 */
export function chooseStart(cloud, offline) {
  if (!cloud) {
    return {
      layoutFrom: offline ? 'offline' : 'default',
      worksFrom: offline ? 'offline' : 'none',
      baseUpdatedAt: offline ? offline.baseUpdatedAt : null,
      pushLocal: !!offline && offline.dirty,
      unreachable: true,
    };
  }
  const cloudBase = cloud.gallery ? cloud.gallery.updated_at || null : null;
  if (offline && offline.dirty) {
    return {
      layoutFrom: 'offline',
      worksFrom: 'cloud',
      baseUpdatedAt: offline.baseUpdatedAt,
      pushLocal: true,
      unreachable: false,
    };
  }
  return {
    layoutFrom: cloud.gallery ? 'cloud' : 'default',
    worksFrom: 'cloud',
    baseUpdatedAt: cloudBase,
    pushLocal: false,
    unreachable: false,
  };
}

/** @typedef {'saved'|'pending'|'saving'|'error'|'conflict'} SaveStatus */

/**
 * @typedef {object} SaveQueue
 * @property {() => void} request Note a change; saves after the debounce delay.
 * @property {() => Promise<void>} flush Save now if a save is waiting (e.g. before leaving).
 * @property {() => SaveStatus} status Current status.
 * @property {() => void} resume Leave the conflict state (after the owner chose). Does not save by itself.
 */

/**
 * @typedef {object} SaveQueueOptions
 * @property {() => Promise<void>} write Saves the current state. Rejects on failure; an error with `conflict: true` stops retries until resume().
 * @property {(status: SaveStatus) => void} [onStatus] Called whenever the status changes.
 * @property {number} [delayMs] Debounce delay.
 * @property {number[]} [retryDelaysMs] Waits between retries.
 * @property {{set: (fn: () => void, ms: number) => any, clear: (handle: any) => void}} [timers] For tests.
 */

/**
 * A save queue: changes are collected for `delayMs`, then saved in one write. Only one write runs
 * at a time; a change during a write leads to one more write after it. A failed write is retried
 * with growing waits and never dropped, so edits are not lost while offline.
 *
 * @param {SaveQueueOptions} options What to call and when.
 * @returns {SaveQueue} The queue.
 */
export function createSaveQueue(options) {
  const write = options.write;
  const onStatus = options.onStatus || (() => {});
  const delayMs = options.delayMs ?? SAVE_DELAY_MS;
  const retryDelaysMs = options.retryDelaysMs || RETRY_DELAYS_MS;
  const timers = options.timers || {
    set: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
    clear: (/** @type {any} */ handle) => clearTimeout(handle),
  };
  /** @type {SaveStatus} */
  let status = 'saved';
  /** @type {any} */
  let timer = null;
  /** @type {Promise<void>|null} */
  let inFlight = null;
  let changedDuringWrite = false;
  let failures = 0;

  /**
   * Set and announce the status.
   *
   * @param {SaveStatus} next New status.
   * @returns {void}
   */
  const setStatus = (next) => {
    if (next === status) return;
    status = next;
    onStatus(next);
  };

  /**
   * Start (or restart) the timer.
   *
   * @param {number} ms Wait.
   * @returns {void}
   */
  const schedule = (ms) => {
    if (timer !== null) timers.clear(timer);
    timer = timers.set(run, ms);
  };

  /**
   * Run one write and decide what comes next.
   *
   * @returns {Promise<void>} Resolves when this write and its follow-up decision are done.
   */
  async function run() {
    timer = null;
    if (inFlight) {
      changedDuringWrite = true;
      return inFlight;
    }
    changedDuringWrite = false;
    setStatus('saving');
    const attempt = (async () => {
      try {
        await write();
        failures = 0;
        if (changedDuringWrite) {
          setStatus('pending');
          schedule(delayMs);
        } else {
          setStatus('saved');
        }
      } catch (err) {
        if (err && /** @type {any} */ (err).conflict) {
          setStatus('conflict');
          return;
        }
        const wait = retryDelaysMs[Math.min(failures, retryDelaysMs.length - 1)];
        failures++;
        setStatus('error');
        schedule(wait);
      }
    })();
    inFlight = attempt;
    try {
      await attempt;
    } finally {
      inFlight = null;
    }
  }

  return {
    request() {
      if (status === 'conflict') return; // the owner must choose first; the change is in memory and in the offline copy
      if (inFlight) {
        changedDuringWrite = true;
        return;
      }
      failures = 0;
      setStatus('pending');
      schedule(delayMs);
    },
    flush() {
      if (timer !== null && status !== 'conflict') {
        timers.clear(timer);
        return run();
      }
      return inFlight || Promise.resolve();
    },
    status: () => status,
    resume() {
      if (timer !== null) timers.clear(timer);
      timer = null;
      failures = 0;
      setStatus('saved');
    },
  };
}
