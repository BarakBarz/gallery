// @ts-check
/**
 * @file Rules of the works screen: which works match a search and a filter, and where each work is
 * shown in the gallery.
 *
 * Owns: search and filter matching, counting where a work is placed.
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
 * the year (or age).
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
    return normalizeSearch(`${work.n} ${work.y || ''}`).includes(needle);
  });
}
