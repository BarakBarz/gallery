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
