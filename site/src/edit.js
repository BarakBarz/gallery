// @ts-check
/**
 * @file PURE room editing: moving, stretching, scaling and rotating a room while its artworks,
 * pedestals and doors follow it; snapping; new door placement.
 *
 * Owns: the rules of docs/ARCHITECTURE.md section 4 ("art follows its room").
 * Must not: touch the DOM, Three.js or app state. Every function returns new data.
 * Depends on: util.js only. Unit tested in tests/unit/edit.test.js.
 */

import { clamp, deepCopy } from './util.js';

/** @typedef {import('./state.js').Room} Room */
/** @typedef {import('./state.js').Door} Door */
/** @typedef {import('./state.js').EditableData} EditableData */

/**
 * A room rectangle without its style.
 *
 * @typedef {object} Rect
 * @property {number} x Left, meters.
 * @property {number} z Top, meters.
 * @property {number} w Width along x, meters.
 * @property {number} d Depth along z, meters.
 */

/** Room size limits in the editor, meters. */
export const MIN_ROOM_SIZE_M = 1.5;
export const MAX_ROOM_SIZE_M = 80;
/** Points closer than this to an old edge keep their distance to the new edge, meters. */
const EDGE_KEEP_DISTANCE_M = 1;
/** Bit flags for which edges of a room are being dragged. */
export const EDGE_LEFT = 1;
export const EDGE_RIGHT = 2;
export const EDGE_TOP = 4;
export const EDGE_BOTTOM = 8;
/** Shortest wall that can take a door, meters. */
const MIN_DOOR_WALL_M = 1.6;

/**
 * Where each door side goes after one clockwise quarter turn, and whether the fraction t flips
 * (it flips when the edge direction reverses).
 *
 * @type {Record<string, ['T'|'B'|'L'|'R', boolean]>}
 */
const SIDE_AFTER_QUARTER_TURN = { T: ['R', false], R: ['B', true], B: ['L', false], L: ['T', true] };

/**
 * Map one coordinate from an old span to a new span. Near an edge (within 1 m) the distance to
 * that edge is kept, so art hung near a wall stays on the wall; elsewhere it scales.
 * A pure move (same length) just shifts.
 *
 * @param {number} value Coordinate in the old span, meters.
 * @param {number} oldStart Old span start, meters.
 * @param {number} oldEnd Old span end, meters.
 * @param {number} newStart New span start, meters.
 * @param {number} newEnd New span end, meters.
 * @returns {number} Coordinate in the new span, meters.
 */
export function mapAxis(value, oldStart, oldEnd, newStart, newEnd) {
  const oldLength = oldEnd - oldStart;
  const newLength = newEnd - newStart;
  if (Math.abs(oldLength - newLength) < 1e-9) return newStart + (value - oldStart);
  const fromStart = value - oldStart;
  const fromEnd = oldEnd - value;
  if (fromStart < EDGE_KEEP_DISTANCE_M) return newStart + fromStart;
  if (fromEnd < EDGE_KEEP_DISTANCE_M) return newEnd - fromEnd;
  return newStart + (fromStart / oldLength) * newLength;
}

/**
 * Change one room's rectangle and carry its artworks, pedestals and doors along.
 * Always start from the same "before" snapshot while dragging, so errors never accumulate.
 *
 * @param {EditableData} before Layout, artworks and pedestals before the edit. Not changed.
 * @param {string} roomId Room being edited.
 * @param {Rect} newRect The room's new rectangle (already rotated, if rotating).
 * @param {number} quarterTurns Clockwise 90-degree turns about the old center (negative = counter-clockwise).
 * @returns {EditableData} New layout, artworks and pedestals.
 */
export function applyRoomEdit(before, roomId, newRect, quarterTurns) {
  const artworks = deepCopy(before.a);
  const pedestals = deepCopy(before.p);
  const layout = deepCopy(before.L);
  const oldRoom = /** @type {Room} */ (before.L.rooms.find((room) => room.id === roomId));
  const room = /** @type {Room} */ (layout.rooms.find((candidate) => candidate.id === roomId));
  const oldCenterX = oldRoom.x + oldRoom.w / 2;
  const oldCenterZ = oldRoom.z + oldRoom.d / 2;
  const turns = ((quarterTurns % 4) + 4) % 4;
  // The old room after rotation but before stretching; positions are mapped from here.
  const rotatedWidth = turns % 2 ? oldRoom.d : oldRoom.w;
  const rotatedDepth = turns % 2 ? oldRoom.w : oldRoom.d;
  const rotated = {
    x: oldCenterX - rotatedWidth / 2,
    z: oldCenterZ - rotatedDepth / 2,
    w: rotatedWidth,
    d: rotatedDepth,
  };
  /**
   * Rotate a point clockwise (on the plan) about the old center by the requested quarter turns.
   *
   * @param {number} x Position, meters.
   * @param {number} z Position, meters.
   * @returns {[number, number]} Rotated position, meters.
   */
  const rotatePoint = (x, z) => {
    let dx = x - oldCenterX;
    let dz = z - oldCenterZ;
    for (let i = 0; i < turns; i++) {
      const t = dx;
      dx = -dz;
      dz = t;
    }
    return [oldCenterX + dx, oldCenterZ + dz];
  };
  const newCenterX = newRect.x + newRect.w / 2;
  const newCenterZ = newRect.z + newRect.d / 2;

  artworks.forEach((art) => {
    if (art.rid !== roomId) return;
    const [x, z] = rotatePoint(art.p[0], art.p[2]);
    let nx = art.n[0];
    let nz = art.n[2];
    for (let i = 0; i < turns; i++) {
      const t = nx;
      nx = -nz;
      nz = t;
    }
    art.n[0] = nx;
    art.n[2] = nz;
    if (art.pl) {
      // Art on the pillar moves with the room center and is never scaled.
      art.p[0] = x + (newCenterX - oldCenterX);
      art.p[2] = z + (newCenterZ - oldCenterZ);
    } else {
      art.p[0] = mapAxis(x, rotated.x, rotated.x + rotated.w, newRect.x, newRect.x + newRect.w);
      art.p[2] = mapAxis(z, rotated.z, rotated.z + rotated.d, newRect.z, newRect.z + newRect.d);
    }
  });
  pedestals.forEach((pedestal) => {
    if (pedestal.rid !== roomId) return;
    const [x, z] = rotatePoint(pedestal.x, pedestal.z);
    pedestal.x = mapAxis(x, rotated.x, rotated.x + rotated.w, newRect.x, newRect.x + newRect.w);
    pedestal.z = mapAxis(z, rotated.z, rotated.z + rotated.d, newRect.z, newRect.z + newRect.d);
  });
  (layout.doors || []).forEach((door) => {
    if (door.rid !== roomId) return;
    for (let i = 0; i < turns; i++) {
      const [side, flips] = SIDE_AFTER_QUARTER_TURN[door.side];
      door.side = side;
      if (flips) door.t = 1 - door.t;
    }
  });
  room.x = newRect.x;
  room.z = newRect.z;
  room.w = newRect.w;
  room.d = newRect.d;
  return { L: layout, a: artworks, p: pedestals };
}

/**
 * Snap a coordinate to the grid, or to a nearby edge of another room if one is within tolerance.
 * Precise mode (Shift or the magnet button) uses a coarser grid, a wider pull and also room centers.
 *
 * @param {number} value Coordinate, meters.
 * @param {'x'|'z'} axis Which axis the value is on.
 * @param {Room[]} rooms All rooms.
 * @param {string} ignoreRoomId The room being dragged (does not snap to itself).
 * @param {boolean} precise Precise mode.
 * @returns {number} Snapped value, rounded to millimeters.
 */
export function snapValue(value, axis, rooms, ignoreRoomId, precise) {
  const grid = precise ? 0.5 : 0.1;
  const onGrid = Math.round(value / grid) * grid;
  const tolerance = precise ? 0.4 : 0.15;
  /** @type {number|null} */
  let best = null;
  let bestDistance = tolerance;
  rooms.forEach((room) => {
    if (room.id === ignoreRoomId) return;
    const candidates =
      axis === 'x'
        ? [room.x, room.x + room.w, ...(precise ? [room.x + room.w / 2] : [])]
        : [room.z, room.z + room.d, ...(precise ? [room.z + room.d / 2] : [])];
    candidates.forEach((candidate) => {
      const distance = Math.abs(value - candidate);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = candidate;
      }
    });
  });
  return Math.round((best !== null ? best : onGrid) * 1000) / 1000;
}

/**
 * Snap a moving span by whichever end snaps with the smaller shift.
 *
 * @param {number} start Span start, meters.
 * @param {number} length Span length, meters (kept).
 * @param {'x'|'z'} axis Axis.
 * @param {Room[]} rooms All rooms.
 * @param {string} ignoreRoomId The room being moved.
 * @param {boolean} precise Precise mode.
 * @returns {number} New span start, meters.
 */
export function snapSpan(start, length, axis, rooms, ignoreRoomId, precise) {
  const byStart = snapValue(start, axis, rooms, ignoreRoomId, precise);
  const byEnd = snapValue(start + length, axis, rooms, ignoreRoomId, precise) - length;
  return Math.abs(byStart - start) <= Math.abs(byEnd - start) ? byStart : byEnd;
}

/**
 * The rectangle a room gets while being dragged on the plan.
 *
 * @param {'move'|'edge'} kind Move the whole room, or drag one or two edges.
 * @param {number} edgeMask EDGE_* flags for an edge drag (0 for a move).
 * @param {Rect} original The room at drag start.
 * @param {number} dx Pointer travel since drag start along x, meters.
 * @param {number} dz Pointer travel since drag start along z, meters.
 * @param {Room[]} rooms All rooms (for snapping).
 * @param {string} roomId The dragged room.
 * @param {boolean} precise Precise snapping.
 * @returns {Rect} New rectangle, never smaller than 1.5 m on a side.
 */
export function draggedRect(kind, edgeMask, original, dx, dz, rooms, roomId, precise) {
  if (kind === 'move') {
    return {
      x: snapSpan(original.x + dx, original.w, 'x', rooms, roomId, precise),
      z: snapSpan(original.z + dz, original.d, 'z', rooms, roomId, precise),
      w: original.w,
      d: original.d,
    };
  }
  let x0 = original.x;
  let x1 = original.x + original.w;
  let z0 = original.z;
  let z1 = original.z + original.d;
  if (edgeMask & EDGE_LEFT) x0 = snapValue(original.x + dx, 'x', rooms, roomId, precise);
  if (edgeMask & EDGE_RIGHT) x1 = snapValue(original.x + original.w + dx, 'x', rooms, roomId, precise);
  if (edgeMask & EDGE_TOP) z0 = snapValue(original.z + dz, 'z', rooms, roomId, precise);
  if (edgeMask & EDGE_BOTTOM) z1 = snapValue(original.z + original.d + dz, 'z', rooms, roomId, precise);
  if (x1 - x0 < MIN_ROOM_SIZE_M) {
    if (edgeMask & EDGE_LEFT) x0 = x1 - MIN_ROOM_SIZE_M;
    else x1 = x0 + MIN_ROOM_SIZE_M;
  }
  if (z1 - z0 < MIN_ROOM_SIZE_M) {
    if (edgeMask & EDGE_TOP) z0 = z1 - MIN_ROOM_SIZE_M;
    else z1 = z0 + MIN_ROOM_SIZE_M;
  }
  return { x: x0, z: z0, w: x1 - x0, d: z1 - z0 };
}

/**
 * Limit a room side length to the editor range.
 *
 * @param {number} size Side length, meters.
 * @returns {number} Side length in [1.5, 80], meters.
 */
export function clampRoomSize(size) {
  return clamp(size, MIN_ROOM_SIZE_M, MAX_ROOM_SIZE_M);
}

/**
 * The room scaled about its center, rounded to 10 cm and kept within the size limits.
 *
 * @param {Rect} room Current rectangle.
 * @param {number} factor Scale factor (0.9 or 1.1 from the panel).
 * @returns {Rect} New rectangle.
 */
export function scaledRect(room, factor) {
  const w = clampRoomSize(Math.round(room.w * factor * 10) / 10);
  const d = clampRoomSize(Math.round(room.d * factor * 10) / 10);
  const cx = room.x + room.w / 2;
  const cz = room.z + room.d / 2;
  return { x: cx - w / 2, z: cz - d / 2, w, d };
}

/**
 * The room turned by 90 degrees about its center: width and depth swap.
 *
 * @param {Rect} room Current rectangle.
 * @returns {Rect} New rectangle.
 */
export function rotatedRect(room) {
  const cx = room.x + room.w / 2;
  const cz = room.z + room.d / 2;
  return { x: cx - room.d / 2, z: cz - room.w / 2, w: room.d, d: room.w };
}

/**
 * A new door on a room edge, as wide as fits (up to 2 m) and kept clear of the corners.
 *
 * @param {Room} room Room that owns the door.
 * @param {'T'|'B'|'L'|'R'} side Edge.
 * @param {number} t Requested position along the edge, 0..1.
 * @param {string} id New door id.
 * @returns {Door|null} The door, or null when the wall is too short for one.
 */
export function makeDoor(room, side, t, id) {
  const length = side === 'T' || side === 'B' ? room.w : room.d;
  if (length < MIN_DOOR_WALL_M) return null;
  const width = Math.min(2, length - 0.6);
  const margin = (width / 2 + 0.1) / length;
  return { id, rid: room.id, side, t: clamp(t, margin, 1 - margin), w: width };
}
