// Unit tests for site/src/state.js (defaults and the upgrade of old saves).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDefaultState, migrateSavedState } from '../../site/src/state.js';

test('a new gallery starts with the two-room template', () => {
  const fresh = createDefaultState(false);
  assert.equal(fresh.L.rooms.length, 3);
  assert.equal(fresh.q, 2);
  assert.equal(createDefaultState(true).q, 1, 'touch devices start at medium quality');
});

test('a save without rooms gets the default template', () => {
  const next = migrateSavedState({ w: [], a: [], p: [], L: { rooms: [] } }, false);
  assert.equal(next.L.rooms.length, 3);
  assert.deepEqual(next.L.doors, []);
});

test('old rooms get default styles', () => {
  const next = migrateSavedState(
    { L: { rooms: [{ id: 'r', k: 'room', x: 0, z: 0, w: 5, d: 5, floor: 'lava' }] } },
    false,
  );
  const room = next.L.rooms[0];
  assert.deepEqual(room.pil, { on: 0, s: 2 });
  assert.equal(room.floor, 'parquet');
  assert.equal(room.ceil, 'wood');
  assert.equal(room.wall, '#f7f5f0');
  assert.equal(room.h, 4);
});

test('artworks and pedestals without a room get the nearest one', () => {
  const saved = {
    L: {
      rooms: [
        { id: 'A', x: 0, z: 0, w: 10, d: 10 },
        { id: 'B', x: 20, z: 0, w: 10, d: 10 },
      ],
    },
    a: [{ id: 'a', w: 'w', p: [25, 1.5, 5], n: [1, 0, 0], h: 1 }],
    p: [{ id: 'p', x: 1, z: 1, m: null, up: 1 }],
  };
  const next = migrateSavedState(saved, false);
  assert.equal(next.a[0].rid, 'B');
  assert.equal(next.p[0].rid, 'A');
  assert.equal('up' in next.p[0], false, 'legacy flag removed');
});

test('old image names lose their file extension, years default to empty', () => {
  const next = migrateSavedState(
    {
      w: [
        { id: 'w', n: 'cat.JPG', t: 'i' },
        { id: 'g', n: 'x.glb', t: 'g' },
      ],
    },
    false,
  );
  assert.equal(next.w[0].n, 'cat');
  assert.equal(next.w[0].y, '');
  assert.equal(next.w[1].n, 'x.glb', 'model names are left as they are');
});

test('quality from the save is kept', () => {
  assert.equal(migrateSavedState({ q: 0 }, false).q, 0);
});
