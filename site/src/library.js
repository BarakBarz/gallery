// @ts-check
/**
 * @file Rules of the works screen: which works match a search and a filter, and where each work is
 * shown in the gallery.
 *
 * Owns: search and filter matching, counting where a work is placed, cleaning and showing a work's
 * date and description.
 * Must not: touch the DOM, Three.js, storage or the network (pure, unit tested with node --test).
 * Depends on: the state typedefs only.
 */

/** @typedef {import('./state.js').Work} Work */
/** @typedef {import('./state.js').Artwork} Artwork */
/** @typedef {import('./state.js').Pedestal} Pedestal */

/**
 * The filter chips of the works screen: everything, pictures, sculptures, shown in the gallery,
 * not shown yet.
 *
 * @typedef {'all'|'i'|'g'|'shown'|'free'} WorkFilter
 */

/** Every filter, in the order of the chips. */
export const WORK_FILTERS = /** @type {const} */ (['all', 'i', 'g', 'shown', 'free']);

/**
 * How many places show a work: hung copies for a picture, pedestals for a sculpture.
 *
 * @param {string} workId Work id.
 * @param {Artwork[]} artworks Hung artworks.
 * @param {Pedestal[]} pedestals Pedestals.
 * @returns {number} Count, 0 when the work is not in the gallery.
 */
export function placementCount(workId, artworks, pedestals) {
  return (
    artworks.filter((art) => art.w === workId).length + pedestals.filter((pedestal) => pedestal.m === workId).length
  );
}

/**
 * Text used for search: lower case, without Hebrew vowel marks, spaces collapsed, so "שמש"
 * finds "שֶׁמֶשׁ" and "Sun" finds "sun".
 *
 * @param {string} text Any text.
 * @returns {string} Normalized text.
 */
export function normalizeSearch(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The works that match a search and a filter, in library order. The search looks in the name and
 * the year (or age) and the description.
 *
 * @param {Work[]} works Library.
 * @param {Artwork[]} artworks Hung artworks (for the shown / not shown filters).
 * @param {Pedestal[]} pedestals Pedestals (same).
 * @param {string} query Search text; empty matches everything.
 * @param {WorkFilter} filter Chip in use.
 * @returns {Work[]} Matching works (a new array; the works themselves are not copied).
 */
export function filterWorks(works, artworks, pedestals, query, filter) {
  const needle = normalizeSearch(query);
  return works.filter((work) => {
    if (filter === 'i' || filter === 'g') {
      if (work.t !== filter) return false;
    } else if (filter === 'shown' || filter === 'free') {
      const shown = placementCount(work.id, artworks, pedestals) > 0;
      if (shown !== (filter === 'shown')) return false;
    }
    if (!needle) return true;
    return normalizeSearch(`${work.n} ${work.y || ''} ${work.ds || ''}`).includes(needle);
  });
}

/** Longest description, characters (also enforced by the database, migration 0006). */
export const DESCRIPTION_MAX_CHARS = 1000;

/**
 * A description as it is saved: spaces trimmed at both ends, cut at the limit.
 *
 * @param {string} text What the owner typed.
 * @returns {string} Text to save.
 */
export function cleanDescription(text) {
  return String(text || '')
    .trim()
    .slice(0, DESCRIPTION_MAX_CHARS);
}

/**
 * A date as it is saved: 'YYYY-MM-DD' of a real day, or '' for anything else (an empty or
 * half-typed date input gives '').
 *
 * @param {string} text Value of a date input.
 * @returns {string} 'YYYY-MM-DD' or ''.
 */
export function cleanDate(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
  if (!match) return '';
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  // Date.UTC rolls 2024-02-31 over to March; such a day is not real.
  const real = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real && year >= 1900 && year <= 2200 ? match[0] : '';
}

/**
 * A saved date the Israeli way, for showing: 'D.M.YYYY'.
 *
 * @param {string} [date] 'YYYY-MM-DD' or empty.
 * @returns {string} '5.3.2024', or '' when there is no valid date.
 */
export function formatDate(date) {
  const clean = cleanDate(date || '');
  if (!clean) return '';
  const [year, month, day] = clean.split('-').map(Number);
  return `${day}.${month}.${year}`;
}

/**
 * The plaque text after a date was picked: when the plaque is empty, it gets the date's year, so
 * the owner does not type the year twice. Text the owner wrote stays.
 *
 * @param {string} plaque Current year or age text.
 * @param {string} date New 'YYYY-MM-DD' or ''.
 * @returns {string} Plaque text to keep.
 */
export function plaqueAfterDate(plaque, date) {
  if (String(plaque || '').trim()) return plaque;
  const clean = cleanDate(date);
  return clean ? clean.slice(0, 4) : plaque || '';
}

/**
 * Details given once for a whole batch of new works (menus stage 4).
 *
 * @typedef {object} BatchDetails
 * @property {string} y Year or age for the plaque; may be empty.
 * @property {string} dt Date as typed in a date input; may be empty.
 * @property {string} ds Description; may be empty.
 */

/**
 * Whether a file can become a work, and which kind.
 *
 * @param {string} fileName File name, e.g. "sun.JPG".
 * @param {string} mimeType Type the browser gives, e.g. "image/jpeg" (often empty for GLB).
 * @returns {'i'|'g'|null} Picture, GLB model, or null for anything else.
 */
export function fileKind(fileName, mimeType) {
  if (/\.glb$/i.test(fileName) || mimeType === 'model/gltf-binary') return 'g';
  if (String(mimeType || '').startsWith('image/')) return 'i';
  // Some phones give no type for photos; trust the usual picture extensions then.
  if (!mimeType && /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(fileName)) return 'i';
  return null;
}

/**
 * The name a new work gets from its file: without the extension, with _ and - as spaces.
 *
 * @param {string} fileName File name, e.g. "sun_in-garden.jpg".
 * @returns {string} "sun in garden".
 */
export function nameFromFile(fileName) {
  return String(fileName || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The saved fields of a work made from a batch: the plaque, date and description, cleaned. An
 * empty plaque gets the date's year, as when a date is picked for one work.
 *
 * @param {BatchDetails} details What the owner typed once for the batch.
 * @returns {{y: string, dt: string, ds: string}} Fields to put on every new work.
 */
export function batchFields(details) {
  const dt = cleanDate(details.dt);
  return { y: plaqueAfterDate(String(details.y || '').trim(), dt), dt, ds: cleanDescription(details.ds) };
}

/**
 * One thing a visitor can open for a closer look: a hung work or a pedestal with a sculpture.
 *
 * @typedef {object} Placement
 * @property {'art'|'ped'} kind Hung artwork or pedestal.
 * @property {string} id Artwork or pedestal id.
 */

/**
 * The order of "הקודמת" and "הבאה" in the closer look: room by room in the plan's order, in
 * each room the hung works first and then the sculptures, each in the order they were added.
 * Pedestals without a sculpture and art whose work is gone are left out.
 *
 * @param {Array<{id: string}>} rooms Rooms, in plan order.
 * @param {Artwork[]} artworks Hung artworks.
 * @param {Pedestal[]} pedestals Pedestals.
 * @param {Work[]} works Library (to skip placements whose work was deleted).
 * @returns {Placement[]} Everything that can be opened, in order.
 */
export function galleryOrder(rooms, artworks, pedestals, works) {
  const exists = new Set(works.map((work) => work.id));
  const roomIndex = new Map(rooms.map((room, index) => [room.id, index]));
  /** @type {Array<Placement & {room: number, group: number, index: number}>} */
  const all = [
    ...artworks
      .filter((art) => exists.has(art.w))
      .map((art, index) => ({
        kind: /** @type {'art'} */ ('art'),
        id: art.id,
        room: roomIndex.get(art.rid) ?? rooms.length,
        group: 0,
        index,
      })),
    ...pedestals
      .filter((pedestal) => pedestal.m && exists.has(pedestal.m))
      .map((pedestal, index) => ({
        kind: /** @type {'ped'} */ ('ped'),
        id: pedestal.id,
        room: roomIndex.get(pedestal.rid) ?? rooms.length,
        group: 1,
        index,
      })),
  ];
  all.sort((a, b) => a.room - b.room || a.group - b.group || a.index - b.index);
  return all.map(({ kind, id }) => ({ kind, id }));
}

/**
 * The placement before or after the current one, going round at the ends.
 *
 * @param {Placement[]} order From `galleryOrder`.
 * @param {'art'|'ped'} kind Kind of the current one.
 * @param {string} id Id of the current one.
 * @param {1|-1} step 1 for the next, -1 for the previous.
 * @returns {{placement: Placement, position: number}|null} The neighbor and its 1-based position,
 *   or null when the current one is not in the order or is the only one.
 */
export function stepPlacement(order, kind, id, step) {
  const index = order.findIndex((placement) => placement.kind === kind && placement.id === id);
  if (index < 0 || order.length < 2) return null;
  const next = (index + step + order.length) % order.length;
  return { placement: order[next], position: next + 1 };
}
