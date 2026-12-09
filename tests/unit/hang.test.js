// Unit tests for site/src/hang.js (where a frame goes on a wall or pillar, Phase 6).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ART_WALL_OFFSET_M,
  axisNormal,
  frameOuterSize,
  lintelFace,
  pillarFace,
  placeOnWall,
  resizedPosition,
  wallFace,
} from '../../site/src/hang.js';
import { TEMPLATES, computeGeometry, makeRoom, roomIdAt } from '../../site/src/layout.js';

const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual}`);

/**
 * Room 1 (x 0..20, z -5..5, pillar 2 m), a corridor, and room 2 (x 26..46), all 4 m high.
 *
 * @returns {{layout: import('../../site/src/state.js').Layout, segments: import('../../site/src/layout.js').WallSegment[]}} Layout and its wall pieces.
 */
function twoRooms() {
  const layout = TEMPLATES.two.build();
  layout.rooms[0].id = 'r1';
  layout.rooms[2].id = 'r2';
  return { layout, segments: computeGeometry(layout).segments };
}

test('frame outer size adds mat and molding on every side', () => {
  const size = frameOuterSize(1, 1.5);
  close(size.width, 1.5 + 2 * (0.07 + 0.035), 'width');
  close(size.height, 1 + 2 * (0.07 + 0.035), 'height');
  // Small images keep a 4 cm mat.
  close(frameOuterSize(0.4, 1).height, 0.4 + 2 * (0.04 + 0.035), 'small');
});

test('a tap in the middle of a wall hangs there, 0.03 m off the wall', () => {
  const { segments } = twoRooms();
  const top = segments.find((s) => s.roomId === 'r1' && s.axis === 'h' && s.line === -5);
  assert.ok(top, 'top wall of room 1');
  const placed = placeOnWall([7, 1.8, -4.9], [0, 0, 1], wallFace(top), 1, 1.3);
  assert.deepEqual(placed.n, [0, 0, 1]);
  close(placed.p[0], 7, 'x');
  close(placed.p[1], 1.8, 'y');
  close(placed.p[2], -4.9 + ART_WALL_OFFSET_M, 'z');
});

test('near a corner the frame is pushed along the wall until it fits', () => {
  const { segments } = twoRooms();
  const left = segments.find((s) => s.roomId === 'r1' && s.axis === 'v' && s.line === 0);
  assert.ok(left, 'left wall of room 1');
  const face = wallFace(left);
  close(face.z0, -4.9, 'face starts past the corner wall');
  close(face.z1, 4.9, 'face ends before the corner wall');
  const half = frameOuterSize(1, 1).width / 2;
  const nearTop = placeOnWall([0.1, 1.7, -4.95], [1, 0, 0], face, 1, 1);
  close(nearTop.p[2], -4.9 + half, 'z kept inside');
  close(nearTop.p[0], 0.1 + ART_WALL_OFFSET_M, 'x off the wall');
  const nearBottom = placeOnWall([0.1, 1.7, 4.99], [1, 0, 0], face, 1, 1);
  close(nearBottom.p[2], 4.9 - half, 'other end');
});

test('a wall piece next to an opening keeps the frame off the door jamb', () => {
  const { segments } = twoRooms();
  // Room 1's right wall is cut by the corridor (z -1.25..1.25): the piece above it ends there.
  const piece = segments.find((s) => s.roomId === 'r1' && s.axis === 'v' && s.line === 20 && s.to <= -1.2);
  assert.ok(piece, 'piece of the right wall above the corridor');
  const placed = placeOnWall([19.9, 1.7, -1.3], [-1, 0, 0], wallFace(piece), 1, 1);
  close(placed.p[2], -1.25 - 0.1 - frameOuterSize(1, 1).width / 2, 'z');
});

test('near the ceiling and the floor the height is kept inside the margins', () => {
  const face = { x0: 0, x1: 10, z0: -5, z1: -5, y0: 0, y1: 4 };
  close(placeOnWall([5, 3.9, -4.9], [0, 0, 1], face, 1.6, 1).p[1], 4 - 0.8 - 0.3, 'below ceiling');
  close(placeOnWall([5, 0.2, -4.9], [0, 0, 1], face, 1, 1).p[1], 0.5 + 0.4, 'above floor');
  // A higher room lets it go higher.
  close(placeOnWall([5, 3.9, -4.9], [0, 0, 1], { ...face, y1: 6 }, 1.6, 1).p[1], 3.9, 'tall room');
});

test('on a pillar the frame stays on the tapped face', () => {
  const face = pillarFace(10, 0, 2, 4);
  const half = frameOuterSize(1, 1).width / 2;
  // South face (normal +z): runs along x from 9 to 11.
  const south = placeOnWall([10.95, 1.7, 1], [0, 0, 1], face, 1, 1);
  close(south.p[0], 11 - half, 'x');
  close(south.p[2], 1 + ART_WALL_OFFSET_M, 'z');
  // West face (normal -x): runs along z.
  const west = placeOnWall([9, 1.7, -0.95], [-1, 0, 0], face, 1, 1);
  close(west.p[2], -1 + half, 'z');
  close(west.p[0], 9 - ART_WALL_OFFSET_M, 'x');
  assert.deepEqual(west.n, [-1, 0, 0]);
});

test('a frame wider than the face is centered on it', () => {
  // A 2 m wide lintel over a door: a large wide frame cannot fit, so it is centered.
  const face = lintelFace({ axis: 'h', line: -5, from: 4, to: 6, height: 4 }, 2.9);
  const placed = placeOnWall([4.2, 3.5, -4.9], [0, 0, 1], face, 1.6, 2);
  close(placed.p[0], 5, 'x centered');
});

test('a wall in another room gives a place inside that room', () => {
  const { layout, segments } = twoRooms();
  const right = segments.find((s) => s.roomId === 'r2' && s.axis === 'v' && s.line === 46);
  assert.ok(right, 'right wall of room 2');
  const placed = placeOnWall([45.9, 1.7, 3], [-1, 0, 0], wallFace(right), 1, 1);
  assert.equal(roomIdAt(layout.rooms, placed.p[0], placed.p[2]), 'r2');
  close(placed.p[0], 45.9 - ART_WALL_OFFSET_M, 'x');
});

test('without a face only the height is kept (default 4 m ceiling)', () => {
  const placed = placeOnWall([3, 3.9, 0.1], [0, 0, 1], null, 1, 1);
  assert.deepEqual([placed.p[0], placed.p[1]], [3, 4 - 0.5 - 0.3]);
});

test('normals are rounded to one axis', () => {
  assert.deepEqual(axisNormal([0.9999999, 1e-8, -2e-9]), [1, 0, 0]);
  assert.deepEqual(axisNormal([-1e-7, 0, -1]), [0, 0, -1]);
  assert.deepEqual(axisNormal([-1, 0, 0]), [-1, 0, 0]);
});

test('resizing keeps the place and only keeps the height inside the margins', () => {
  assert.deepEqual(resizedPosition([3, 1.7, 0.13], 0.6, 4), [3, 1.7, 0.13]);
  assert.deepEqual(resizedPosition([3, 3.2, 0.13], 1.6, 4), [3, 4 - 0.8 - 0.3, 0.13]);
  assert.deepEqual(resizedPosition([3, 0.8, 0.13], 1.6, 4), [3, 0.8 + 0.4, 0.13]);
});

test('a room made with makeRoom has wall faces at its inner edges', () => {
  const layout = { rooms: [makeRoom('room', 'r', 2, 3, 6, 4, { id: 'x', h: 3 })], doors: [] };
  const faces = computeGeometry(layout).segments.map(wallFace);
  assert.equal(faces.length, 4);
  for (const face of faces) {
    assert.equal(face.y1, 3);
    if (face.x0 !== face.x1) assert.deepEqual([face.x0, face.x1], [2.1, 7.9]);
    else assert.deepEqual([face.z0, face.z1], [3.1, 6.9]);
  }
});
