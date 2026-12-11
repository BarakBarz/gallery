// Unit tests for site/src/layout.js (walls, collision, walkability, import validation).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_FRAME_SECONDS,
  PLAYER_MARGIN_M,
  RUN_SPEED_MPS,
  TEMPLATES,
  THIRD_PERSON_RUN_SPEED_MPS,
  THIRD_PERSON_WALK_SPEED_MPS,
  WALK_SPEED_MPS,
  computeCollisionBoxes,
  computeGeometry,
  doorPosition,
  isWalkable,
  makeRoom,
  roomIdAt,
  roomIdsWithin,
  validateLayoutImport,
  viewingSpot,
  wallExtent,
} from '../../site/src/layout.js';

/**
 * Two 10 x 10 m rooms side by side at x = 0 and x = 10.
 *
 * @param {'room'|'cor'} [kindB] Kind of the second room.
 * @returns {import('../../site/src/state.js').Layout} Fresh layout.
 */
const pair = (kindB = 'room') => ({
  rooms: [makeRoom('room', 'A', 0, 0, 10, 10, { id: 'A' }), makeRoom(kindB, 'B', 10, 0, 10, 10, { id: 'B' })],
  doors: [],
});

test('default template: corridor opens into both rooms', () => {
  const geometry = computeGeometry(TEMPLATES.two.build());
  assert.equal(geometry.openings.length, 2);
  assert.equal(geometry.segments.length, 12);
  for (const opening of geometry.openings) {
    assert.equal(opening.to - opening.from, 2.5);
    assert.equal(opening.door, undefined);
  }
});

test('two rooms back to back keep one shared wall', () => {
  const geometry = computeGeometry(pair());
  const onShared = geometry.segments.filter((s) => s.axis === 'v' && s.line === 10);
  assert.equal(onShared.length, 1);
  assert.equal(onShared[0].roomId, 'A', 'the lower-index room keeps it');
  assert.equal(geometry.openings.length, 0);
});

test('a corridor touching a room removes both walls and records one opening', () => {
  const geometry = computeGeometry(pair('cor'));
  assert.equal(geometry.segments.filter((s) => s.axis === 'v' && s.line === 10).length, 0);
  assert.equal(geometry.openings.length, 1);
});

test('overlapping rooms merge: edges inside the other room are removed', () => {
  const layout = {
    rooms: [makeRoom('room', 'A', 0, 0, 10, 10, { id: 'A' }), makeRoom('room', 'B', 5, 5, 10, 10, { id: 'B' })],
    doors: [],
  };
  const geometry = computeGeometry(layout);
  // A's right edge (x = 10) only survives above z = 5, outside B.
  const aRight = geometry.segments.filter((s) => s.roomId === 'A' && s.axis === 'v' && s.line === 10);
  assert.deepEqual(
    aRight.map((s) => [s.from, s.to]),
    [[0, 5]],
  );
});

test('a door cuts a gap and becomes a door opening', () => {
  const layout = pair();
  layout.doors.push({ id: 'd', rid: 'A', side: 'R', t: 0.5, w: 2 });
  const geometry = computeGeometry(layout);
  const doors = geometry.openings.filter((o) => o.door);
  assert.equal(doors.length, 1);
  assert.deepEqual([doors[0].from, doors[0].to], [4, 6]);
  const shared = geometry.segments.filter((s) => s.axis === 'v' && s.line === 10);
  assert.deepEqual(
    shared.map((s) => [s.from, s.to]),
    [
      [0, 4],
      [6, 10],
    ],
  );
});

test('doorPosition for each side', () => {
  const room = makeRoom('room', 'r', 2, 3, 10, 6);
  assert.deepEqual(doorPosition({ id: 'd', rid: room.id, side: 'T', t: 0.5, w: 1 }, room), {
    axis: 'h',
    line: 3,
    along: 7,
  });
  assert.deepEqual(doorPosition({ id: 'd', rid: room.id, side: 'R', t: 0.5, w: 1 }, room), {
    axis: 'v',
    line: 12,
    along: 6,
  });
});

test('wall pieces at room corners are extended by 10 cm', () => {
  const geometry = computeGeometry({ rooms: [makeRoom('room', 'r', 0, 0, 4, 4)], doors: [] });
  for (const segment of geometry.segments) {
    const { from, to } = wallExtent(segment);
    assert.ok(Math.abs(from - -0.1) < 1e-9 && Math.abs(to - 4.1) < 1e-9);
  }
});

test('collision boxes: one per wall piece plus pillars', () => {
  const layout = TEMPLATES.two.build();
  const geometry = computeGeometry(layout);
  const boxes = computeCollisionBoxes(geometry, layout.rooms);
  assert.equal(boxes.length, geometry.segments.length + 2);
});

test('isWalkable respects rooms, walls, pillars and pedestals', () => {
  const layout = { rooms: [makeRoom('room', 'r', 0, 0, 10, 10, { pil: { on: 1, s: 2 } })], doors: [] };
  const boxes = computeCollisionBoxes(computeGeometry(layout), layout.rooms);
  const world = { rooms: layout.rooms, boxes, pedestals: [], ignorePedestalId: null };
  assert.equal(isWalkable(2, 2, 0.3, world), true);
  assert.equal(isWalkable(5, 5, 0.3, world), false, 'pillar');
  assert.equal(isWalkable(0.2, 5, 0.3, world), false, 'too close to the wall');
  assert.equal(isWalkable(-3, 5, 0.3, world), false, 'outside every room');
  const pedestal = { id: 'p', x: 2, z: 2, m: null, rid: layout.rooms[0].id };
  assert.equal(isWalkable(2, 2, 0.3, { ...world, pedestals: [pedestal] }), false);
  assert.equal(isWalkable(2, 2, 0.3, { ...world, pedestals: [pedestal], ignorePedestalId: 'p' }), true);
});

test('roomIdAt finds the containing or nearest room', () => {
  const layout = pair();
  assert.equal(roomIdAt(layout.rooms, 15, 5), 'B');
  assert.equal(roomIdAt(layout.rooms, -4, 5), 'A');
  assert.equal(roomIdAt([], 0, 0), null);
});

test('roomIdsWithin: the room you stand in, plus rooms within the distance', () => {
  const rooms = [...pair().rooms, makeRoom('room', 'C', 30, 0, 10, 10, { id: 'C' })];
  assert.deepEqual([...roomIdsWithin(rooms, 5, 5, 0)], ['A']);
  assert.deepEqual([...roomIdsWithin(rooms, 5, 5, 5)].sort(), ['A', 'B']);
  // 7 m from C's left edge: outside a 5 m radius, inside a 15 m one.
  assert.deepEqual([...roomIdsWithin(rooms, 23, 5, 5)].sort(), ['B']);
  assert.deepEqual([...roomIdsWithin(rooms, 23, 5, 15)].sort(), ['A', 'B', 'C']);
  // Distance is to the nearest point of the rectangle, corners included (3-4-5 triangle).
  assert.deepEqual([...roomIdsWithin(rooms, 43, 14, 5)], ['C']);
  assert.deepEqual([...roomIdsWithin(rooms, 43, 14, 4.9)], []);
});

test('validateLayoutImport accepts a clean export and keeps ids', () => {
  const layout = pair();
  layout.doors.push({ id: 'd', rid: 'A', side: 'R', t: 0.5, w: 2 });
  const result = validateLayoutImport({ type: 'gallery-layout', v: 1, ...layout });
  assert.ok(result.ok);
  assert.deepEqual(
    result.layout.rooms.map((r) => r.id),
    ['A', 'B'],
  );
  assert.equal(result.layout.doors.length, 1);
});

test('validateLayoutImport limits and cleans values', () => {
  const result = validateLayoutImport({
    rooms: [
      { id: 'A', x: '1', z: 0, w: 5, d: 5, h: 99, wall: 'red', floor: 'lava', ceil: 'gold', pil: { on: 1, s: 7 } },
      { id: 'A', x: 6, z: 0, w: 5, d: 5, n: 'x'.repeat(100) },
    ],
    doors: [
      { rid: 'A', side: 'X', t: 0.5, w: 1 },
      { rid: 'A', side: 'T', t: 5, w: 100 },
      { rid: 'missing', side: 'T', t: 0.5, w: 1 },
    ],
  });
  assert.ok(result.ok);
  const [first, second] = result.layout.rooms;
  assert.equal(first.x, 1);
  assert.equal(first.h, 8);
  assert.equal(first.wall, '#f7f5f0');
  assert.equal(first.floor, 'parquet');
  assert.equal(first.ceil, 'wood');
  assert.deepEqual(first.pil, { on: 1, s: 2 });
  assert.notEqual(second.id, 'A', 'duplicate id replaced');
  assert.equal(second.n.length, 40);
  assert.equal(result.layout.doors.length, 1);
  assert.deepEqual([result.layout.doors[0].t, result.layout.doors[0].w], [1, 6]);
});

test('validateLayoutImport rejects empty, oversized and broken layouts', () => {
  assert.equal(validateLayoutImport(null).ok, false);
  assert.equal(validateLayoutImport({ rooms: [] }).ok, false);
  const many = Array.from({ length: 41 }, (_, i) => ({ x: i * 5, z: 0, w: 4, d: 4 }));
  assert.equal(validateLayoutImport({ rooms: many }).ok, false);
  assert.equal(validateLayoutImport({ rooms: [{ x: 0, z: 0, w: 0.5, d: 4 }] }).ok, false);
  assert.equal(validateLayoutImport({ rooms: [{ x: 'a', z: 0, w: 4, d: 4 }] }).ok, false);
  assert.equal(validateLayoutImport({ rooms: [null] }).ok, false);
});

// Phase 8: where to stand when jumping to a work from the map, and the running speed limit.

/**
 * The world argument of isWalkable and viewingSpot for a layout.
 *
 * @param {import('../../site/src/state.js').Layout} layout Rooms and doors.
 * @param {import('../../site/src/state.js').Pedestal[]} [pedestals] Pedestals.
 * @returns {Parameters<typeof isWalkable>[3]} World.
 */
const worldOf = (layout, pedestals = []) => ({
  rooms: layout.rooms,
  boxes: computeCollisionBoxes(computeGeometry(layout), layout.rooms),
  pedestals,
  ignorePedestalId: null,
});

/**
 * Does the player at (spot.x, spot.z) face the point (x, z)? Forward is (-sin yaw, -cos yaw).
 *
 * @param {{x: number, z: number, yaw: number}} spot Standing point and yaw.
 * @param {number} x Target, meters.
 * @param {number} z Target, meters.
 * @returns {boolean} True when the forward direction points at the target.
 */
const faces = (spot, x, z) => {
  const length = Math.hypot(x - spot.x, z - spot.z);
  const dot = (-Math.sin(spot.yaw) * (x - spot.x) - Math.cos(spot.yaw) * (z - spot.z)) / length;
  return dot > 0.9999;
};

test('viewing spot: 1.8 m in front of an image, facing it', () => {
  const layout = TEMPLATES.two.build();
  const world = worldOf(layout);
  const art = { kind: /** @type {const} */ ('art'), x: 0.13, y: 1.6, z: 2, nx: 1, nz: 0, roomId: layout.rooms[0].id };
  const spot = viewingSpot(art, world);
  assert.ok(Math.abs(spot.x - 1.93) < 1e-9 && Math.abs(spot.z - 2) < 1e-9, JSON.stringify(spot));
  assert.ok(faces(spot, art.x, art.z));
  assert.ok(Math.abs(spot.pitch) < 1e-9, 'image at eye height: level look');
  assert.ok(isWalkable(spot.x, spot.z, 0.3, world));
});

test('viewing spot: an image hung high makes the player look up', () => {
  const layout = TEMPLATES.two.build();
  const spot = viewingSpot(
    { kind: 'art', x: 10, y: 3, z: -4.87, nx: 0, nz: 1, roomId: layout.rooms[0].id },
    worldOf(layout),
  );
  assert.ok(Math.abs(spot.x - 10) < 1e-9 && Math.abs(spot.z - -3.07) < 1e-9);
  assert.ok(faces(spot, 10, -4.87));
  assert.ok(spot.pitch > 0.5 && spot.pitch <= 1);
});

test('viewing spot: 2 m from a pedestal toward its room center, facing it', () => {
  const layout = TEMPLATES.two.build();
  const room = layout.rooms[2]; // x 26..46, z -5..5, center (36, 0)
  const pedestal = { id: 'p1', x: 30, z: 0, m: null, rid: room.id };
  const spot = viewingSpot({ kind: 'ped', x: 30, y: 1.4, z: 0, roomId: room.id }, worldOf(layout, [pedestal]));
  assert.ok(Math.abs(spot.x - 32) < 1e-9 && Math.abs(spot.z) < 1e-9, JSON.stringify(spot));
  assert.ok(faces(spot, 30, 0));
});

test('viewing spot: in a narrow corridor the player steps closer instead of into the far wall', () => {
  // A 1.5 m corridor: 1.8 m in front of an image on its top wall is inside the bottom wall.
  const layout = { rooms: [makeRoom('cor', 'C', 0, 0, 8, 1.5, { id: 'C' })], doors: [] };
  const world = worldOf(layout);
  const art = { kind: /** @type {const} */ ('art'), x: 4, y: 1.6, z: 0.13, nx: 0, nz: 1, roomId: 'C' };
  assert.ok(!isWalkable(4, 1.93, 0.3, world), 'preferred point is blocked');
  const spot = viewingSpot(art, world);
  assert.ok(Math.abs(spot.x - 4) < 1e-9, 'stays on the line in front of the image');
  assert.ok(spot.z > 0.13 + 0.69 && spot.z < 1.93, JSON.stringify(spot));
  assert.ok(isWalkable(spot.x, spot.z, 0.3, world));
  assert.ok(faces(spot, art.x, art.z));
});

test('viewing spot: an image behind a pillar is seen from beside the pillar, in its room', () => {
  // Room x 0..5, z 0..10 with a 3 m pillar (x 1..4, z 3.5..6.5). The image on the left wall at
  // z = 5 has the pillar right where the player would stand.
  const layout = { rooms: [makeRoom('room', 'R', 0, 0, 5, 10, { id: 'R', pil: { on: 1, s: 3 } })], doors: [] };
  const world = worldOf(layout);
  const art = { kind: /** @type {const} */ ('art'), x: 0.13, y: 1.6, z: 5, nx: 1, nz: 0, roomId: 'R' };
  const spot = viewingSpot(art, world);
  assert.ok(isWalkable(spot.x, spot.z, 0.3, world), JSON.stringify(spot));
  assert.ok(spot.z < 3.5 || spot.z > 6.5, 'beside the pillar');
  assert.ok(spot.x > 0.13 + 0.69 && spot.x < 5, 'in front of the wall, inside the room');
  assert.ok(faces(spot, art.x, art.z));
});

test('viewing spot: a work in another room is reached in that room, not through the wall', () => {
  // An image on room A's right wall (the wall shared with room B) faces into A. The spot must be
  // in A, even though B is just behind that wall.
  const layout = pair();
  const spot = viewingSpot({ kind: 'art', x: 9.87, y: 1.6, z: 5, nx: -1, nz: 0, roomId: 'A' }, worldOf(layout));
  assert.ok(Math.abs(spot.x - 8.07) < 1e-9 && Math.abs(spot.z - 5) < 1e-9, JSON.stringify(spot));
});

test('viewing spot: with no free spot at all it still answers, at the room center', () => {
  // Pedestals fill the whole room (and the center has a pillar): nothing is walkable.
  const layout = { rooms: [makeRoom('room', 'R', 0, 0, 4, 4, { id: 'R', pil: { on: 1, s: 1 } })], doors: [] };
  const crowd = [];
  for (let x = 0.5; x < 4; x += 0.8)
    for (let z = 0.5; z < 4; z += 0.8) crowd.push({ id: `${x},${z}`, x, z, m: null, rid: 'R' });
  const world = worldOf(layout, crowd);
  const spot = viewingSpot({ kind: 'ped', x: 0.5, y: 1.4, z: 0.5, roomId: 'R' }, world);
  assert.ok(Math.abs(spot.x - 2) < 1e-9 && Math.abs(spot.z - 2) < 1e-9, JSON.stringify(spot));
  assert.ok(faces(spot, 0.5, 0.5));
});

test('running: one capped frame step stays shorter than the player margin', () => {
  // Collision is checked at the end of each step; a longer step could pass through a 0.2 m wall.
  assert.ok(RUN_SPEED_MPS * MAX_FRAME_SECONDS < PLAYER_MARGIN_M);
  assert.ok(WALK_SPEED_MPS * MAX_FRAME_SECONDS < PLAYER_MARGIN_M);
  assert.ok(Math.abs(RUN_SPEED_MPS / WALK_SPEED_MPS - 1.83) < 0.01);
  // Third person is slower, so it is inside the same limit.
  assert.ok(THIRD_PERSON_RUN_SPEED_MPS < RUN_SPEED_MPS && THIRD_PERSON_WALK_SPEED_MPS < WALK_SPEED_MPS);
});
