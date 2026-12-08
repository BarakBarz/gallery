// @ts-check
/**
 * @file Small pure helpers shared by every module.
 *
 * Owns: id generation, deep copies, clamping.
 * Must not: touch the DOM, Three.js or app state. Safe to import from pure modules and from Node tests.
 * Depends on: nothing.
 */

/**
 * Make a short random id for rooms, doors, works, artworks and pedestals.
 * Not cryptographically secure; only needs to be unique within one gallery.
 *
 * @returns {string} 8 characters of base-36 text.
 */
export function makeId() {
  return Math.random().toString(36).slice(2, 10);
}

/**
 * Deep copy plain JSON data (no functions, no ArrayBuffers).
 *
 * @template T
 * @param {T} value Data to copy.
 * @returns {T} An independent copy.
 */
export function deepCopy(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Limit a number to a range. NaN stays NaN, as with the Math.max/Math.min chain it replaces.
 *
 * @param {number} value Number to limit.
 * @param {number} min Lowest allowed value.
 * @param {number} max Highest allowed value.
 * @returns {number} The value, moved into [min, max].
 */
export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
