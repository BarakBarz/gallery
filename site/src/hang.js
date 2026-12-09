// @ts-check
/**
 * @file PURE placement rules for artworks hung on walls and pillars: where a frame goes for a tap
 * on a wall, how big its frame is, and where it stays when its size changes.
 *
 * Owns: the hanging rules of docs/ARCHITECTURE.md section 4 (0.03 m off the wall, inside the wall
 * piece, between 0.4 m above the floor and 0.3 m below the top). Used for a new work and for
 * moving a hung one, so both follow the same rules.
 * Must not: touch the DOM, Three.js or app state. Points come in as plain [x, y, z] arrays.
 * Depends on: layout.js (constants and wall pieces). Unit tested in tests/unit/hang.test.js.
 */

import { DEFAULT_CEILING_M, WALL_THICKNESS_M } from './layout.js';

/** @typedef {import('./layout.js').WallSegment} WallSegment */
/** @typedef {import('./layout.js').Opening} Opening */

/**
 * The flat face of a wall, lintel or pillar that a frame can hang on, as a box in world meters.
 * Only the extent across the face (x for a face looking along z, z for one looking along x) and
 * the heights are used; the thickness does not matter.
 *
 * @typedef {object} HangFace
 * @property {number} x0 Smallest x of the usable face, meters.
 * @property {number} x1 Largest x, meters.
 * @property {number} z0 Smallest z, meters.
 * @property {number} z1 Largest z, meters.
 * @property {number} y0 Bottom of the face, meters (0 for walls and pillars, the door top for a lintel).
 * @property {number} y1 Top of the face (the ceiling), meters.
 */

/**
 * @typedef {object} Placement
 * @property {number[]} p Frame center [x, y, z], meters, already 0.03 m off the wall.
 * @property {number[]} n Wall normal [x, y, z], one axis only, pointing into the room.
 */

/** Distance of a hung artwork from the wall surface, meters. Avoids z-fighting with the wall. */
export const ART_WALL_OFFSET_M = 0.03;
/** Lowest image bottom above the floor, meters. */
const MIN_ABOVE_FLOOR_M = 0.4;
/** Smallest gap between the image top and the ceiling, meters. */
const MIN_BELOW_CEILING_M = 0.3;
/** Frame molding width, meters. artworks.js builds frames with frameOuterSize, so both agree. */
export const FRAME_WIDTH_M = 0.035;
/**
 * Kept free at both ends of a wall piece, meters. At a corner the wall it meets covers half its
 * 0.2 m thickness; at an opening the 0.1 m door jamb stands there and its trim sticks out.
 */
const WALL_END_COVER_M = WALL_THICKNESS_M / 2;

/**
 * Width of the mat around an image, meters. 7% of the image height, at least 4 cm.
 *
 * @param {number} imageHeightM Image height, meters.
 * @returns {number} Mat width, meters.
 */
export function matWidth(imageHeightM) {
  return Math.max(0.04, imageHeightM * 0.07);
}

/**
 * Outer size of a framed image: image, mat and molding on every side.
 *
 * @param {number} imageHeightM Image height, meters.
 * @param {number} ratio Image width divided by height.
 * @returns {{width: number, height: number}} Outer frame size, meters.
 */
export function frameOuterSize(imageHeightM, ratio) {
  const border = 2 * (matWidth(imageHeightM) + FRAME_WIDTH_M);
  return { width: imageHeightM * ratio + border, height: imageHeightM + border };
}

/**
 * Keep a value inside [lo, hi]. When the range is empty (the thing is bigger than the room it
 * has), use the middle, so it is at least centered.
 *
 * @param {number} value Wanted value.
 * @param {number} lo Lowest allowed.
 * @param {number} hi Highest allowed.
 * @returns {number} Kept value.
 */
function keepInside(value, lo, hi) {
  if (lo > hi) return (lo + hi) / 2;
  return Math.min(Math.max(value, lo), hi);
}

/**
 * The height of an image's center, kept between 0.4 m above the floor (or the face bottom) and
 * 0.3 m below the top of the face. Same rule as before Phase 6, based on the image height.
 *
 * @param {number} wantedY Wanted center height, meters.
 * @param {number} imageHeightM Image height, meters.
 * @param {number} bottomM Bottom of the face, meters.
 * @param {number} topM Top of the face (ceiling), meters.
 * @returns {number} Center height, meters.
 */
export function clampHangHeight(wantedY, imageHeightM, bottomM, topM) {
  const half = imageHeightM / 2;
  const lo = Math.max(half + MIN_ABOVE_FLOOR_M, bottomM + half);
  return keepInside(wantedY, lo, topM - half - MIN_BELOW_CEILING_M);
}

/**
 * Round a face normal to the one axis it points along, so float noise never tilts a frame.
 * Walls and pillars are axis-aligned (rooms rotate in 90-degree steps only).
 *
 * @param {number[]} normal Normal [x, y, z].
 * @returns {number[]} [±1, 0, 0] or [0, 0, ±1].
 */
export function axisNormal(normal) {
  if (Math.abs(normal[0]) >= Math.abs(normal[2])) return [normal[0] < 0 ? -1 : 1, 0, 0];
  return [0, 0, normal[2] < 0 ? -1 : 1];
}

/**
 * Where a frame goes for a tap on a wall or pillar: centered on the tap, then moved the least
 * needed so the whole frame stays on the face (away from corners and door jambs) and the image
 * stays between the floor and ceiling margins, and 0.03 m off the face along its normal.
 *
 * @param {number[]} point Tap point on the face [x, y, z], meters.
 * @param {number[]} normal Face normal [x, y, z], pointing into the room.
 * @param {HangFace|null|undefined} face The face that was tapped; without it only the height is kept
 *   (against a default 4 m ceiling).
 * @param {number} imageHeightM Image height, meters (0.6, 1 or 1.6 in the menu).
 * @param {number} ratio Image width divided by height.
 * @returns {Placement} Frame center and normal.
 */
export function placeOnWall(point, normal, face, imageHeightM, ratio) {
  const n = axisNormal(normal);
  const outer = frameOuterSize(imageHeightM, ratio);
  let x = point[0];
  let z = point[2];
  let y;
  if (face) {
    const half = outer.width / 2;
    // A face looking along x runs along z, and the other way round.
    if (n[0] !== 0) z = keepInside(z, face.z0 + half, face.z1 - half);
    else x = keepInside(x, face.x0 + half, face.x1 - half);
    y = clampHangHeight(point[1], imageHeightM, face.y0, face.y1);
  } else {
    y = clampHangHeight(point[1], imageHeightM, 0, DEFAULT_CEILING_M);
  }
  return {
    p: [x + n[0] * ART_WALL_OFFSET_M, y, z + n[2] * ART_WALL_OFFSET_M],
    n,
  };
}

/**
 * The usable face of a wall piece: its length without the 0.1 m at each end that a corner wall or
 * a door jamb covers, from the floor to the wall top.
 *
 * @param {WallSegment} segment Wall piece from computeGeometry.
 * @returns {HangFace} The face.
 */
export function wallFace(segment) {
  // Measure from the room edge (from, to), not from the built ends: pieces at a corner are built
  // 0.1 m longer (wallExtent) only to close the corner, inside the wall they meet.
  const from = segment.from + WALL_END_COVER_M;
  const to = segment.to - WALL_END_COVER_M;
  return segment.axis === 'h'
    ? { x0: from, x1: to, z0: segment.line, z1: segment.line, y0: 0, y1: segment.height }
    : { x0: segment.line, x1: segment.line, z0: from, z1: to, y0: 0, y1: segment.height };
}

/**
 * The face of the wall above a door or corridor opening (the lintel).
 *
 * @param {Opening} opening Opening from computeGeometry.
 * @param {number} doorHeightM Height of the opening, meters (the lintel starts there).
 * @returns {HangFace} The face.
 */
export function lintelFace(opening, doorHeightM) {
  const from = opening.from + WALL_END_COVER_M;
  const to = opening.to - WALL_END_COVER_M;
  return opening.axis === 'h'
    ? { x0: from, x1: to, z0: opening.line, z1: opening.line, y0: doorHeightM, y1: opening.height }
    : { x0: opening.line, x1: opening.line, z0: from, z1: to, y0: doorHeightM, y1: opening.height };
}

/**
 * The faces of a square center pillar (all four share one box).
 *
 * @param {number} centerX Pillar center, meters.
 * @param {number} centerZ Pillar center, meters.
 * @param {number} sideM Pillar side length, meters.
 * @param {number} heightM Room ceiling height, meters.
 * @returns {HangFace} The face box.
 */
export function pillarFace(centerX, centerZ, sideM, heightM) {
  const half = sideM / 2;
  return { x0: centerX - half, x1: centerX + half, z0: centerZ - half, z1: centerZ + half, y0: 0, y1: heightM };
}

/**
 * Where a hung frame's center goes when only its size changes: same place on the wall, but kept
 * between the floor and ceiling margins for the new size.
 *
 * @param {number[]} position Current frame center [x, y, z], meters.
 * @param {number} imageHeightM New image height, meters.
 * @param {number} ceilingM Ceiling height of the artwork's room, meters.
 * @returns {number[]} New frame center [x, y, z], meters.
 */
export function resizedPosition(position, imageHeightM, ceilingM) {
  return [position[0], clampHangHeight(position[1], imageHeightM, 0, ceilingM), position[2]];
}
