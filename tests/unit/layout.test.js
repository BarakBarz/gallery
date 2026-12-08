// Unit tests for site/src/layout.js (walls, collision, walkability, import validation).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  TEMPLATES,
  computeCollisionBoxes,
  computeGeometry,
  doorPosition,
  isWalkable,
  makeRoom,
  roomIdAt,
  roomIdsWithin,
  validateLayoutImport,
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
