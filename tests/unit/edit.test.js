// Unit tests for site/src/edit.js (art follows its room, snapping, doors).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EDGE_LEFT,
  EDGE_RIGHT,
  applyRoomEdit,
  draggedRect,
  makeDoor,
  mapAxis,
  rotatedRect,
  scaledRect,
  snapSpan,
  snapValue,
} from '../../site/src/edit.js';
import { makeRoom } from '../../site/src/layout.js';

/**
 * One 20 x 10 m room with art on its left and right walls, on the pillar, and a pedestal.
 *
 * @returns {import('../../site/src/state.js').EditableData} Fresh test data.
 */
function sample() {
  const room = makeRoom('room', 'r', 0, -5, 20, 10, { id: 'r', pil: { on: 1, s: 2 } });
  return {
    L: { rooms: [room], doors: [{ id: 'd', rid: 'r', side: 'T', t: 0.25, w: 2 }] },
    a: [
      { id: 'left', w: 'w', p: [0.13, 1.7, 0], n: [1, 0, 0], h: 1, rid: 'r', pl: 0 },
      { id: 'right', w: 'w', p: [19.87, 1.7, 2], n: [-1, 0, 0], h: 1, rid: 'r', pl: 0 },
      { id: 'pillar', w: 'w', p: [11, 1.7, 0], n: [1, 0, 0], h: 1, rid: 'r', pl: 1 },
    ],
    p: [{ id: 'p', x: 5, z: 0, m: null, rid: 'r' }],
  };
}

test('mapAxis keeps distance to the near edge and scales the middle', () => {
  assert.equal(mapAxis(0.5, 0, 10, 0, 20), 0.5);
  assert.equal(mapAxis(9.5, 0, 10, 0, 20), 19.5);
  assert.equal(mapAxis(5, 0, 10, 0, 20), 10);
  assert.equal(mapAxis(5, 0, 10, 3, 13), 8, 'a move just shifts');
});

test('stretching a room keeps art on the moved wall (same as the smoke test)', () => {
  const before = sample();
  const after = applyRoomEdit(before, 'r', { x: 0, z: -5, w: 25.8, d: 10 }, 0);
  const right = after.a.find((art) => art.id === 'right');
  assert.ok(Math.abs(right.p[0] - (25.8 - 0.13)) < 1e-9);
  assert.ok(Math.abs(after.a.find((art) => art.id === 'left').p[0] - 0.13) < 1e-9);
  assert.equal(before.L.rooms[0].w, 20, 'input is not changed');
});

test('art on the pillar follows the room center and is not scaled', () => {
  const after = applyRoomEdit(sample(), 'r', { x: 0, z: -5, w: 30, d: 10 }, 0);
  assert.equal(after.a.find((art) => art.id === 'pillar').p[0], 16);
});

test('a quarter turn rotates positions, normals and door sides', () => {
  const before = sample();
  const after = applyRoomEdit(before, 'r', rotatedRect(before.L.rooms[0]), 1);
  const room = after.L.rooms[0];
  assert.deepEqual([room.w, room.d], [10, 20]);
  const left = after.a.find((art) => art.id === 'left');
  assert.ok(Math.abs(left.n[2] - 1) < 1e-9 && Math.abs(left.n[0]) < 1e-9);
  assert.equal(after.L.doors[0].side, 'R');
  assert.equal(after.L.doors[0].t, 0.25);
  const back = applyRoomEdit(after, 'r', rotatedRect(room), -1);
  assert.equal(back.L.doors[0].side, 'T');
});

test('turning a door from R to B flips its position along the edge', () => {
  const before = sample();
  before.L.doors[0].side = 'R';
  const after = applyRoomEdit(before, 'r', rotatedRect(before.L.rooms[0]), 1);
  assert.equal(after.L.doors[0].side, 'B');
  assert.equal(after.L.doors[0].t, 0.75);
});

test('snapValue: grid in normal and precise mode, and pull to other rooms', () => {
  const rooms = [makeRoom('room', 'a', 0, 0, 10, 10, { id: 'a' }), makeRoom('room', 'b', 12, 0, 6, 6, { id: 'b' })];
  assert.equal(snapValue(3.04, 'x', rooms, 'a', false), 3);
  assert.equal(snapValue(3.3, 'x', rooms, 'a', true), 3.5);
  assert.equal(snapValue(11.9, 'x', rooms, 'a', false), 12, 'pulled to room b');
  assert.equal(snapValue(15.2, 'x', rooms, 'a', true), 15, 'precise mode also snaps to centers');
  // The span snaps by whichever end needs the smaller shift: here the end, onto c's edge at 12.32.
  const offGrid = [...rooms, makeRoom('room', 'c', 12.32, 20, 4, 4, { id: 'c' })];
  assert.equal(snapSpan(6.35, 6, 'x', offGrid, 'a', false), 6.32);
});

test('draggedRect: edge drag never makes a room smaller than 1.5 m', () => {
  const room = makeRoom('room', 'r', 0, 0, 10, 10, { id: 'r' });
  const shrunk = draggedRect('edge', EDGE_RIGHT, room, -20, 0, [room], 'r', false);
  assert.deepEqual([shrunk.x, shrunk.w], [0, 1.5]);
  const fromLeft = draggedRect('edge', EDGE_LEFT, room, 20, 0, [room], 'r', false);
  assert.deepEqual([fromLeft.x, fromLeft.w], [8.5, 1.5]);
  const moved = draggedRect('move', 0, room, 2.02, 0, [room], 'r', false);
  assert.deepEqual([moved.x, moved.w], [2, 10]);
});

test('scaledRect rounds to 10 cm and stays centered', () => {
  const result = scaledRect({ x: 0, z: 0, w: 20, d: 10 }, 1.1);
  assert.deepEqual(result, { x: -1, z: -0.5, w: 22, d: 11 });
  assert.equal(scaledRect({ x: 0, z: 0, w: 1.5, d: 1.5 }, 0.9).w, 1.5, 'minimum size');
});

test('makeDoor fits the wall and keeps clear of corners', () => {
  const room = makeRoom('room', 'r', 0, 0, 3, 1.5, { id: 'r' });
  const door = makeDoor(room, 'T', 0, 'd');
  assert.ok(door);
  assert.equal(door.w, 2);
  assert.ok(Math.abs(door.t - 1.1 / 3) < 1e-9);
  assert.equal(makeDoor(room, 'L', 0.5, 'd'), null, 'a 1.5 m wall is too short');
});
