// @ts-check
/**
 * @file PURE layout logic: room templates, wall and opening geometry, collision boxes,
 * walkability, and validation of imported layout files.
 *
 * Owns: the rules of docs/ARCHITECTURE.md section 3 (how walls are derived from room rectangles).
 * Must not: touch the DOM, Three.js or app state. Everything comes in as arguments.
 * Depends on: util.js only. Unit tested in tests/unit/layout.test.js.
 *
 * Coordinates are meters. x is right, z is down on the plan (toward the viewer in 3D).
 */

import { clamp, makeId } from './util.js';

/** @typedef {import('./state.js').Room} Room */
/** @typedef {import('./state.js').Door} Door */
/** @typedef {import('./state.js').Layout} Layout */
/** @typedef {import('./state.js').Pedestal} Pedestal */

/**
 * A wall piece produced by {@link computeGeometry}.
 *
 * @typedef {object} WallSegment
 * @property {string} roomId Room that owns this wall.
 * @property {'h'|'v'} axis 'h' runs along x (a T or B edge), 'v' runs along z (an L or R edge).
 * @property {number} line Fixed coordinate of the wall line (z for 'h', x for 'v'), meters.
 * @property {number} from Start of the piece along the axis, meters.
 * @property {number} to End of the piece along the axis, meters.
 * @property {number} edgeFrom Start of the full room edge this piece came from, meters.
 * @property {number} edgeTo End of the full room edge this piece came from, meters.
 * @property {number} height Wall height (the room's ceiling height), meters.
 * @property {string} color Wall color, '#rrggbb'.
 */

/**
 * A gap in a wall: where a corridor meets a room, or a door.
 *
 * @typedef {object} Opening
 * @property {'h'|'v'} axis Same meaning as in WallSegment.
 * @property {number} line Fixed coordinate of the wall line, meters.
 * @property {number} from Start of the gap, meters.
 * @property {number} to End of the gap, meters.
 * @property {number} height Ceiling height used to size the lintel above the gap, meters.
 * @property {boolean} [door] True when the gap comes from a placed door.
 */

/**
 * @typedef {object} Geometry
 * @property {WallSegment[]} segments Wall pieces to build and draw.
 * @property {Opening[]} openings Gaps that get a lintel and door frame.
 */

/**
 * Axis-aligned box on the floor plan used for collision.
 *
 * @typedef {object} CollisionBox
 * @property {number} x0 Left, meters.
 * @property {number} x1 Right, meters.
 * @property {number} z0 Top, meters.
 * @property {number} z1 Bottom, meters.
 */

/** Wall colors offered as swatches in the room panel. */
export const WALL_COLORS = ['#f7f5f0', '#efe6d6', '#d9dde0', '#cfe0e4', '#d6dfcf', '#3b3b40'];
/** Default wall color for new rooms, imports and old saves. */
export const DEFAULT_WALL_COLOR = '#f7f5f0';
/** Floor styles a room may have. Labels live in room-panel.js, painters in textures.js. */
export const FLOOR_TYPES = ['parquet', 'planks', 'marble', 'concrete'];
/** Allowed center pillar side lengths, meters. */
export const PILLAR_SIZES_M = [1, 1.5, 2, 3];
/** Default pillar side length, meters. */
export const DEFAULT_PILLAR_SIZE_M = 2;
/** Ceiling height limits, meters. */
export const MIN_CEILING_M = 2.5;
export const MAX_CEILING_M = 8;
/** Default ceiling height, meters. */
export const DEFAULT_CEILING_M = 4;
/** Wall thickness, meters. Walls are centered on the room edge. */
export const WALL_THICKNESS_M = 0.2;
/** Extra length added at original room corners so two walls meet without a gap, meters. */
const CORNER_EXTENSION_M = 0.1;
/** Tolerance for "same line" and "overlaps enough" checks, meters. Hides float noise from dragging. */
const LINE_TOLERANCE_M = 0.03;
/** A door belongs to a wall if their lines are this close, meters. */
const DOOR_LINE_TOLERANCE_M = 0.06;
/** Wall pieces shorter than this are dropped, meters. */
const MIN_SEGMENT_M = 0.04;
/** Half the side of the square collision footprint of a pedestal, meters. */
const PEDESTAL_HALF_SIZE_M = 0.4;
/** A point this close outside a room rectangle still counts as inside, meters. Lets you stand in a doorway. */
const ROOM_EDGE_SLACK_M = 0.05;
/** Default walking margin of the player, meters. */
export const PLAYER_MARGIN_M = 0.3;
/** Most rooms an imported layout may have. */
const MAX_IMPORTED_ROOMS = 40;

/**
 * Create a room with the default look (white walls, parquet, wood ceiling, 4 m high, pillar off).
 *
 * @param {'room'|'cor'} kind Room or corridor.
 * @param {string} name Display name.
 * @param {number} x Left edge, meters.
 * @param {number} z Top edge, meters.
 * @param {number} width Size along x, meters.
 * @param {number} depth Size along z, meters.
 * @param {Partial<Room>} [overrides] Fields to replace in the default room.
 * @returns {Room} A new room with a fresh id.
 */
export function makeRoom(kind, name, x, z, width, depth, overrides) {
  return Object.assign(
    {
      id: makeId(),
      k: kind,
      n: name,
      x,
      z,
      w: width,
      d: depth,
      h: DEFAULT_CEILING_M,
      wall: DEFAULT_WALL_COLOR,
      floor: 'parquet',
      ceil: 'wood',
      pil: { on: 0, s: DEFAULT_PILLAR_SIZE_M },
    },
    overrides || {},
  );
}

/**
 * Ready-made layouts. `build` returns a fresh layout with new ids each call.
 *
 * @type {Record<string, {name: string, build: () => Layout}>}
 */
export const TEMPLATES = {
  two: {
    name: 'שני חדרים + מסדרון',
    build: () => ({
      rooms: [
        makeRoom('room', 'חדר 1', 0, -5, 20, 10, { pil: { on: 1, s: 2 } }),
        makeRoom('cor', 'מסדרון', 20, -1.25, 6, 2.5),
        makeRoom('room', 'חדר 2', 26, -5, 20, 10, { pil: { on: 1, s: 2 } }),
      ],
      doors: [],
    }),
  },
  line: {
    name: 'שלושה חדרים בשורה',
    build: () => ({
      rooms: [
        makeRoom('room', 'חדר 1', 0, -5, 16, 10),
        makeRoom('cor', 'מסדרון 1', 16, -1.25, 5, 2.5),
        makeRoom('room', 'חדר 2', 21, -5, 16, 10, { pil: { on: 1, s: 2 } }),
        makeRoom('cor', 'מסדרון 2', 37, -1.25, 5, 2.5),
        makeRoom('room', 'חדר 3', 42, -5, 16, 10),
      ],
      doors: [],
    }),
  },
  L: {
    name: 'צורת L',
    build: () => ({
      rooms: [
        makeRoom('room', 'חדר 1', 0, 0, 18, 10, { pil: { on: 1, s: 2 } }),
        makeRoom('cor', 'מסדרון', 7.75, 10, 2.5, 6),
        makeRoom('room', 'חדר 2', 2, 16, 14, 10),
      ],
      doors: [],
    }),
  },
  hall: {
    name: 'אולם גדול + חדר צדדי',
    build: () => ({
      rooms: [
        makeRoom('room', 'אולם', 0, -7, 30, 14, { h: 5 }),
        makeRoom('cor', 'מסדרון', 30, -1.25, 5, 2.5),
        makeRoom('room', 'חדר צדדי', 35, -5, 12, 10, { pil: { on: 1, s: 2 } }),
      ],
      doors: [],
    }),
  },
};

/** Template used for a brand-new gallery and when a save has no rooms. */
export const DEFAULT_TEMPLATE_KEY = 'two';

/**
 * True when two coordinates are on the same line within the tolerance.
 *
 * @param {number} a First coordinate, meters.
 * @param {number} b Second coordinate, meters.
 * @returns {boolean} Whether they match.
 */
function nearlyEqual(a, b) {
  return Math.abs(a - b) < LINE_TOLERANCE_M;
}

/**
 * Remove the range [lo, hi] from a list of disjoint intervals.
 *
 * @param {Array<[number, number]>} intervals Disjoint [start, end] pairs.
 * @param {number} lo Start of the range to cut out.
 * @param {number} hi End of the range to cut out.
 * @returns {Array<[number, number]>} New list; inputs are not changed.
 */
function subtractInterval(intervals, lo, hi) {
  /** @type {Array<[number, number]>} */
  const out = [];
  for (const [a, b] of intervals) {
    if (hi <= a || lo >= b) {
      out.push([a, b]);
      continue;
    }
    if (lo > a) out.push([a, lo]);
    if (hi < b) out.push([hi, b]);
  }
  return out;
}

/**
 * Where a door sits: which wall line, and the position of its center along that line.
 *
 * @param {Door} door The door (side and fraction t).
 * @param {Room} room The room it belongs to.
 * @returns {{axis: 'h'|'v', line: number, along: number}} Wall axis, wall line and center, meters.
 */
export function doorPosition(door, room) {
  const horizontal = door.side === 'T' || door.side === 'B';
  const length = horizontal ? room.w : room.d;
  const start = horizontal ? room.x : room.z;
  const along = start + door.t * length;
  if (door.side === 'T') return { axis: 'h', line: room.z, along };
  if (door.side === 'B') return { axis: 'h', line: room.z + room.d, along };
  if (door.side === 'L') return { axis: 'v', line: room.x, along };
  return { axis: 'v', line: room.x + room.w, along };
}

/**
 * Derive walls and openings from the room rectangles and doors.
 * Rules (docs/ARCHITECTURE.md section 3): an edge inside another room is removed; of two
 * same-side edges on one line the lower-index room keeps the wall; opposite edges touching a
 * corridor become an opening; otherwise one shared wall stays; doors cut gaps; tiny pieces go.
 * Both the 3D world and the plan drawing call this, so they always agree.
 *
 * @param {Layout} layout Rooms and doors.
 * @returns {Geometry} Wall segments and openings.
 */
export function computeGeometry(layout) {
  const rooms = layout.rooms;
  /** @type {WallSegment[]} */
  const segments = [];
  /** @type {Opening[]} */
  const openings = [];
  /** @type {Array<{axis: 'h'|'v', line: number, along: number, width: number, height: number, hit: boolean}>} */
  const doorCuts = [];

  (layout.doors || []).forEach((door) => {
    const room = rooms.find((candidate) => candidate.id === door.rid);
    if (!room) return;
    const pos = doorPosition(door, room);
    doorCuts.push({ ...pos, width: door.w, height: room.h, hit: false });
  });

  rooms.forEach((room, roomIndex) => {
    /** @type {Array<{axis: 'h'|'v', line: number, from: number, to: number, side: 'T'|'B'|'L'|'R'}>} */
    const edges = [
      { axis: 'h', line: room.z, from: room.x, to: room.x + room.w, side: 'T' },
      { axis: 'h', line: room.z + room.d, from: room.x, to: room.x + room.w, side: 'B' },
      { axis: 'v', line: room.x, from: room.z, to: room.z + room.d, side: 'L' },
      { axis: 'v', line: room.x + room.w, from: room.z, to: room.z + room.d, side: 'R' },
    ];
    edges.forEach((edge) => {
      let intervals = /** @type {Array<[number, number]>} */ ([[edge.from, edge.to]]);

      rooms.forEach((other, otherIndex) => {
        if (otherIndex === roomIndex) return;
        const horizontal = edge.axis === 'h';
        // Extent of the other room along this edge's axis, and across it.
        const otherFrom = horizontal ? other.x : other.z;
        const otherTo = horizontal ? other.x + other.w : other.z + other.d;
        const otherNear = horizontal ? other.z : other.x;
        const otherFar = horizontal ? other.z + other.d : other.x + other.w;
        const lo = Math.max(otherFrom, edge.from);
        const hi = Math.min(otherTo, edge.to);
        if (hi - lo < LINE_TOLERANCE_M) return;

        // Rule 1: the edge runs through the other room's interior, so the rooms merge there.
        if (edge.line > otherNear + LINE_TOLERANCE_M && edge.line < otherFar - LINE_TOLERANCE_M) {
          intervals = subtractInterval(intervals, lo, hi);
          return;
        }
        const startSide = edge.side === 'T' || edge.side === 'L';
        const sameSide = startSide ? nearlyEqual(edge.line, otherNear) : nearlyEqual(edge.line, otherFar);
        const oppositeSide = startSide ? nearlyEqual(edge.line, otherFar) : nearlyEqual(edge.line, otherNear);
        if (sameSide) {
          // Rule 2: keep only the lower-index room's wall.
          if (otherIndex < roomIndex) intervals = subtractInterval(intervals, lo, hi);
        } else if (oppositeSide) {
          if (other.k === 'cor' || room.k === 'cor') {
            // Rule 3a: corridor meets a room. Both edges vanish; record the opening once.
            intervals = subtractInterval(intervals, lo, hi);
            if (roomIndex < otherIndex) {
              openings.push({ axis: edge.axis, line: edge.line, from: lo, to: hi, height: Math.max(room.h, other.h) });
            }
          } else if (otherIndex < roomIndex) {
            // Rule 3b: two rooms back to back keep one shared wall.
            intervals = subtractInterval(intervals, lo, hi);
          }
        }
      });

      // Rule 4: doors cut gaps in whichever walls lie on their line.
      doorCuts.forEach((cut) => {
        if (cut.axis !== edge.axis || Math.abs(cut.line - edge.line) >= DOOR_LINE_TOLERANCE_M) return;
        const before = JSON.stringify(intervals);
        intervals = subtractInterval(intervals, cut.along - cut.width / 2, cut.along + cut.width / 2);
        if (JSON.stringify(intervals) !== before) cut.hit = true;
      });

      // Rule 5: drop slivers.
      intervals.forEach(([from, to]) => {
        if (to - from > MIN_SEGMENT_M) {
          segments.push({
            roomId: room.id,
            axis: edge.axis,
            line: edge.line,
            from,
            to,
            edgeFrom: edge.from,
            edgeTo: edge.to,
            height: room.h,
            color: room.wall,
          });
        }
      });
    });
  });

  doorCuts.forEach((cut) => {
    if (cut.hit) {
      openings.push({
        axis: cut.axis,
        line: cut.line,
        from: cut.along - cut.width / 2,
        to: cut.along + cut.width / 2,
        height: cut.height,
        door: true,
      });
    }
  });
  return { segments, openings };
}

/**
 * Length of a wall piece as built: pieces that end at an original room corner are extended
 * by 0.1 m so the two walls meeting there overlap and the corner closes.
 *
 * @param {WallSegment} segment Wall piece from computeGeometry.
 * @returns {{from: number, to: number}} Built start and end along the axis, meters.
 */
export function wallExtent(segment) {
  const atStartCorner = segment.from - segment.edgeFrom < 0.001;
  const atEndCorner = segment.edgeTo - segment.to < 0.001;
  return {
    from: segment.from - (atStartCorner ? CORNER_EXTENSION_M : 0),
    to: segment.to + (atEndCorner ? CORNER_EXTENSION_M : 0),
  };
}

/**
 * Collision boxes for walls and pillars, matching the meshes built in world.js.
 * Order: wall pieces first, then pillars in room order.
 *
 * @param {Geometry} geometry Output of computeGeometry for the same rooms.
 * @param {Room[]} rooms Rooms (for pillars).
 * @returns {CollisionBox[]} Boxes on the floor plan.
 */
export function computeCollisionBoxes(geometry, rooms) {
  /** @type {CollisionBox[]} */
  const boxes = [];
  const half = WALL_THICKNESS_M / 2;
  geometry.segments.forEach((segment) => {
    const { from, to } = wallExtent(segment);
    boxes.push(
      segment.axis === 'h'
        ? { x0: from, x1: to, z0: segment.line - half, z1: segment.line + half }
        : { x0: segment.line - half, x1: segment.line + half, z0: from, z1: to },
    );
  });
  rooms.forEach((room) => {
    if (!(room.pil && room.pil.on)) return;
    const side = room.pil.s || DEFAULT_PILLAR_SIZE_M;
    const cx = room.x + room.w / 2;
    const cz = room.z + room.d / 2;
    boxes.push({ x0: cx - side / 2, x1: cx + side / 2, z0: cz - side / 2, z1: cz + side / 2 });
  });
  return boxes;
}

/**
 * Can something of the given radius stand at (x, z)? It must be inside some room and keep the
 * margin from every wall box, pillar and pedestal.
 *
 * @param {number} x Position, meters.
 * @param {number} z Position, meters.
 * @param {number} margin Required clearance, meters (player 0.3, third-person camera 0.2).
 * @param {object} world What to test against.
 * @param {Room[]} world.rooms Rooms.
 * @param {CollisionBox[]} world.boxes Wall and pillar boxes.
 * @param {Pedestal[]} world.pedestals Pedestals.
 * @param {string|null} world.ignorePedestalId A lifted pedestal, which does not block.
 * @returns {boolean} True if the spot is free.
 */
export function isWalkable(x, z, margin, { rooms, boxes, pedestals, ignorePedestalId }) {
  const insideSomeRoom = rooms.some(
    (room) =>
      x > room.x - ROOM_EDGE_SLACK_M &&
      x < room.x + room.w + ROOM_EDGE_SLACK_M &&
      z > room.z - ROOM_EDGE_SLACK_M &&
      z < room.z + room.d + ROOM_EDGE_SLACK_M,
  );
  if (!insideSomeRoom) return false;
  for (const box of boxes) {
    const dx = Math.max(box.x0 - x, 0, x - box.x1);
    const dz = Math.max(box.z0 - z, 0, z - box.z1);
    if (dx * dx + dz * dz < margin * margin) return false;
  }
  for (const pedestal of pedestals) {
    if (pedestal.id === ignorePedestalId) continue;
    const dx = Math.max(Math.abs(x - pedestal.x) - PEDESTAL_HALF_SIZE_M, 0);
    const dz = Math.max(Math.abs(z - pedestal.z) - PEDESTAL_HALF_SIZE_M, 0);
    if (dx * dx + dz * dz < margin * margin) return false;
  }
  return true;
}

/** Walking speed, meters per second. */
export const WALK_SPEED_MPS = 3;
/** Running speed (Shift, or the 🏃 toggle on touch), meters per second. */
export const RUN_SPEED_MPS = 5.5;
/**
 * Walking and running speeds in third person, meters per second (Phase 9, owner's choice). The
 * figure has short legs: at 3 and 5.5 m/s its feet could only keep their grip by stepping about
 * four times faster than its own clips, which looks frantic. At these speeds it steps a little
 * under twice as fast as its clips (gait.js). First person keeps the faster speeds above.
 */
export const THIRD_PERSON_WALK_SPEED_MPS = 1.6;
export const THIRD_PERSON_RUN_SPEED_MPS = 3.2;
/**
 * Longest frame step used for movement, seconds. Stops a jump after the tab was in the background.
 * Keep RUN_SPEED_MPS * MAX_FRAME_SECONDS below PLAYER_MARGIN_M (now 0.275 < 0.3 m): collision is
 * checked only at the end of each step, so a longer step could carry the player through a 0.2 m
 * wall. tests/unit/layout.test.js fails if a speed change breaks this.
 */
export const MAX_FRAME_SECONDS = 0.05;

/** Preferred distance from an image to stand when jumping to it from the map, meters. */
const VIEW_DISTANCE_ART_M = 1.8;
/** Preferred distance from a pedestal to stand, toward its room's center, meters. */
const VIEW_DISTANCE_PEDESTAL_M = 2;
/** Closest an alternative standing point may be to the work, meters (nearer feels cramped). */
const VIEW_DISTANCE_MIN_M = 0.7;

/**
 * Where to jump to on the map: what the visitor wants to look at.
 *
 * @typedef {object} ViewTarget
 * @property {'art'|'ped'} kind Image on a wall, or pedestal.
 * @property {number} x Work center, meters.
 * @property {number} y Height to look at, meters.
 * @property {number} z Work center, meters.
 * @property {number} [nx] Images: wall normal x (into the room).
 * @property {number} [nz] Images: wall normal z.
 * @property {string} [roomId] The room the work belongs to (`rid`).
 */

/**
 * Where to stand to look at a work, and which way to face. An image: 1.8 m in front of it along
 * its wall normal. A pedestal: 2 m from it toward its room's center. If that point is not
 * walkable, nearer points on the same line are tried, then points around it (in the work's room
 * and, for an image, in front of its wall), and finally the room's center (spiraling out from it,
 * since a pillar may stand there). The result always faces the work.
 *
 * @param {ViewTarget} target The work.
 * @param {object} world What to test against (the same as for isWalkable).
 * @param {Room[]} world.rooms Rooms.
 * @param {CollisionBox[]} world.boxes Wall and pillar boxes.
 * @param {Pedestal[]} world.pedestals Pedestals.
 * @param {string|null} world.ignorePedestalId A lifted pedestal, which does not block.
 * @param {number} [eyeHeight] Eye height, meters, for the pitch toward the work.
 * @param {number} [margin] Player clearance, meters.
 * @returns {{x: number, z: number, yaw: number, pitch: number}} Standing point (meters) and
 *   facing (radians, in the camera convention of controls.js: forward is (-sin yaw, -cos yaw)).
 */
export function viewingSpot(target, world, eyeHeight = 1.6, margin = PLAYER_MARGIN_M) {
  const room = world.rooms.find((candidate) => candidate.id === target.roomId) || null;
  /** @type {number} */
  let dirX;
  /** @type {number} */
  let dirZ;
  let distance;
  if (target.kind === 'art') {
    const length = Math.hypot(target.nx || 0, target.nz || 0) || 1;
    dirX = (target.nx || 0) / length;
    dirZ = (target.nz || (target.nx ? 0 : 1)) / length;
    distance = VIEW_DISTANCE_ART_M;
  } else {
    const towardX = room ? room.x + room.w / 2 - target.x : 0;
    const towardZ = room ? room.z + room.d / 2 - target.z : 0;
    const length = Math.hypot(towardX, towardZ);
    // A pedestal at the very center has no "toward the center": look at it from the south.
    dirX = length > 0.01 ? towardX / length : 0;
    dirZ = length > 0.01 ? towardZ / length : 1;
    distance = VIEW_DISTANCE_PEDESTAL_M;
  }
  /**
   * Is (x, z) a usable spot: walkable, in the work's room, and in front of an image's wall?
   *
   * @param {number} x Meters.
   * @param {number} z Meters.
   * @returns {boolean} True if usable.
   */
  const usable = (x, z) => {
    if (room && !(x > room.x && x < room.x + room.w && z > room.z && z < room.z + room.d)) return false;
    if (target.kind === 'art' && (x - target.x) * dirX + (z - target.z) * dirZ < VIEW_DISTANCE_MIN_M) return false;
    return isWalkable(x, z, margin, world);
  };
  /**
   * The answer for a standing point: face the work from there.
   *
   * @param {number} x Meters.
   * @param {number} z Meters.
   * @returns {{x: number, z: number, yaw: number, pitch: number}} Spot and facing.
   */
  const facing = (x, z) => {
    const dx = target.x - x;
    const dz = target.z - z;
    const pitch = clamp(Math.atan2(target.y - eyeHeight, Math.hypot(dx, dz) || 1), -1, 1);
    return { x, z, yaw: Math.atan2(-dx, -dz), pitch };
  };
  const preferredX = target.x + dirX * distance;
  const preferredZ = target.z + dirZ * distance;
  // 1. The preferred point, then nearer points on the same line (a narrow corridor).
  for (let along = distance; along >= VIEW_DISTANCE_MIN_M - 1e-9; along -= 0.1) {
    const x = target.x + dirX * along;
    const z = target.z + dirZ * along;
    if (usable(x, z)) return facing(x, z);
  }
  // 2. Rings around the preferred point (a pillar or pedestal in the way), nearest ring first.
  for (let radius = 0.25; radius <= 4; radius += 0.25) {
    const steps = Math.max(8, Math.round(radius * 8));
    for (let step = 0; step < steps; step++) {
      const angle = (step / steps) * 2 * Math.PI;
      const x = preferredX + Math.cos(angle) * radius;
      const z = preferredZ + Math.sin(angle) * radius;
      if (usable(x, z)) return facing(x, z);
    }
  }
  // 3. The room's center, or the nearest free spot spiraling out from it (a center pillar).
  const home = room || world.rooms[0];
  if (!home) return facing(preferredX, preferredZ);
  const cx = home.x + home.w / 2;
  const cz = home.z + home.d / 2;
  for (let radius = 0; radius < 14; radius += 0.5) {
    for (let step = 0; step < 12; step++) {
      const angle = (step / 12) * 2 * Math.PI;
      const x = cx + Math.cos(angle) * radius;
      const z = cz + Math.sin(angle) * radius;
      if (isWalkable(x, z, margin, world)) return facing(x, z);
    }
  }
  return facing(cx, cz);
}

/**
 * The room a point belongs to: the room containing it, or else the nearest one.
 *
 * @param {Room[]} rooms Rooms to search.
 * @param {number} x Position, meters.
 * @param {number} z Position, meters.
 * @returns {string|null} Room id, or null when there are no rooms.
 */
export function roomIdAt(rooms, x, z) {
  /** @type {Room|null} */
  let best = null;
  let bestDistance = 1e9;
  rooms.forEach((room) => {
    const dx = Math.max(room.x - x, 0, x - room.x - room.w);
    const dz = Math.max(room.z - z, 0, z - room.z - room.d);
    const distance = dx * dx + dz * dz;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = room;
    }
  });
  return best ? /** @type {Room} */ (best).id : null;
}

/**
 * Ids of the rooms whose rectangle is within a distance of a point (0 when the point is inside).
 * Used to load sculptures and full-size images only for rooms the visitor is in or close to.
 *
 * @param {Room[]} rooms Rooms.
 * @param {number} x Point, meters.
 * @param {number} z Point, meters.
 * @param {number} radiusM Largest distance from the point to the room's rectangle, meters.
 * @returns {Set<string>} Room ids.
 */
export function roomIdsWithin(rooms, x, z, radiusM) {
  const ids = new Set();
  for (const room of rooms) {
    const dx = Math.max(room.x - x, 0, x - room.x - room.w);
    const dz = Math.max(room.z - z, 0, z - room.z - room.d);
    if (dx * dx + dz * dz <= radiusM * radiusM) ids.add(room.id);
  }
  return ids;
}

/** Hebrew messages shown for a rejected layout import. */
export const IMPORT_ERRORS = {
  noRooms: 'אין חדרים במבנה',
  badSize: 'מידות לא תקינות באחד החדרים',
};

/**
 * Check and clean a layout file before it replaces the current layout. Untrusted input:
 * numbers are parsed and limited, strings are shortened, unknown styles fall back to defaults,
 * doors pointing at missing rooms are dropped.
 *
 * @param {any} data Parsed JSON from the export format `{type, v, rooms, doors}`.
 * @returns {{ok: true, layout: Layout} | {ok: false, error: string}} Clean layout, or a Hebrew error.
 */
export function validateLayoutImport(data) {
  if (!data || !Array.isArray(data.rooms) || !data.rooms.length || data.rooms.length > MAX_IMPORTED_ROOMS) {
    return { ok: false, error: IMPORT_ERRORS.noRooms };
  }
  /**
   * Parse a number, rejecting anything that is not finite.
   *
   * @param {any} value Raw value from the file.
   * @returns {number} The number, or NaN.
   */
  const toNumber = (value) => (isFinite(+value) ? +value : NaN);
  const ids = new Set();
  /** @type {Room[]} */
  const rooms = [];
  for (const raw of data.rooms) {
    const source = raw || {};
    const x = toNumber(source.x);
    const z = toNumber(source.z);
    const w = toNumber(source.w);
    const d = toNumber(source.d);
    if ([x, z, w, d].some(isNaN) || w < 1 || d < 1 || w > 200 || d > 200) {
      return { ok: false, error: IMPORT_ERRORS.badSize };
    }
    // Keep the file's id when usable, so its doors still point at it.
    const id = typeof source.id === 'string' && source.id && !ids.has(source.id) ? source.id.slice(0, 20) : makeId();
    ids.add(id);
    const pillarSize = +(source.pil && source.pil.s);
    rooms.push({
      id,
      k: source.k === 'cor' ? 'cor' : 'room',
      n: String(source.n || 'חדר').slice(0, 40),
      x,
      z,
      w,
      d,
      h: clamp(toNumber(source.h) || DEFAULT_CEILING_M, MIN_CEILING_M, MAX_CEILING_M),
      wall: /^#[0-9a-f]{6}$/i.test(source.wall) ? source.wall : DEFAULT_WALL_COLOR,
      floor: FLOOR_TYPES.includes(source.floor) ? source.floor : 'parquet',
      ceil: source.ceil === 'white' ? 'white' : 'wood',
      pil: {
        on: source.pil && source.pil.on ? 1 : 0,
        s: PILLAR_SIZES_M.includes(pillarSize) ? pillarSize : DEFAULT_PILLAR_SIZE_M,
      },
    });
  }
  const doors = (Array.isArray(data.doors) ? data.doors : [])
    .filter(
      (/** @type {any} */ door) =>
        door && ids.has(door.rid) && ['T', 'B', 'L', 'R'].includes(door.side) && isFinite(+door.t) && isFinite(+door.w),
    )
    .map((/** @type {any} */ door) => ({
      id: makeId(),
      rid: door.rid,
      side: door.side,
      t: clamp(+door.t, 0, 1),
      w: clamp(+door.w, 0.8, 6),
    }));
  return { ok: true, layout: { rooms, doors } };
}
