// Unit tests for site/src/cloud-rules.js (upload limits, paths, row mapping, start choice, save queue).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MODEL_MAX_BYTES,
  MODEL_WARN_BYTES,
  checkUploadSize,
  chooseStart,
  createSaveQueue,
  firstVisitBytes,
  fitWithin,
  formatMegabytes,
  galleryColumns,
  isGlbHeader,
  objectPath,
  savedShapeFromRow,
  workFromRow,
  workToRow,
} from '../../site/src/cloud-rules.js';

const MB = 1024 * 1024;

test('fitWithin scales the long side down and never up', () => {
  assert.deepEqual(fitWithin(4000, 3000, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(3000, 4000, 400), { width: 300, height: 400 });
  assert.deepEqual(fitWithin(800, 600, 1600), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(5000, 2, 400), { width: 400, height: 1 });
});

test('upload size limits follow SPEC.md section 5', () => {
  assert.equal(checkUploadSize('i', 24 * MB).ok, true);
  assert.equal(checkUploadSize('i', 26 * MB).ok, false);
  const scan = checkUploadSize('g', 5 * MB);
  assert.deepEqual([scan.ok, scan.warn], [true, false]);
  const heavy = checkUploadSize('g', MODEL_WARN_BYTES + 1);
  assert.deepEqual([heavy.ok, heavy.warn], [true, true]);
  assert.match(heavy.message, /לפשט/);
  assert.equal(checkUploadSize('g', MODEL_MAX_BYTES + 1).ok, false);
});

test('GLB header is recognized by its magic bytes', () => {
  assert.equal(isGlbHeader(new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0])), true);
  assert.equal(isGlbHeader(new Uint8Array([0x7b, 0x22, 0x61, 0x73])), false); // '{"as' (a .gltf JSON)
  assert.equal(isGlbHeader(new Uint8Array([0x67])), false);
});

test('object paths are works/<id>/<hash>.<ext> and refuse unsafe parts', () => {
  assert.equal(
    objectPath('ab12cd34', '0123456789abcdef0123456789abcdef', 'webp'),
    'works/ab12cd34/0123456789abcdef0123456789abcdef.webp',
  );
  assert.throws(() => objectPath('../x', '0123456789abcdef', 'webp'));
  assert.throws(() => objectPath('ab', 'NOT-HEX-0123456789', 'webp'));
  assert.throws(() => objectPath('ab', '0123456789abcdef', 'we/bp'));
});

test('work rows map both ways, numbers parsed from text', () => {
  const row = {
    id: 'w1',
    name: 'חתול',
    year: '2024',
    kind: /** @type {'image'} */ ('image'),
    path: 'works/w1/aa.webp',
    thumb_path: 'works/w1/bb.webp',
    ratio: '1.5',
    bytes: '300000',
    thumb_bytes: 20000,
  };
  const work = workFromRow(row);
  assert.deepEqual(work, {
    id: 'w1',
    n: 'חתול',
    y: '2024',
    t: 'i',
    path: 'works/w1/aa.webp',
    thumb: 'works/w1/bb.webp',
    bytes: 300000,
    thumbBytes: 20000,
    r: 1.5,
  });
  assert.deepEqual(workToRow(work), { ...row, ratio: 1.5, bytes: 300000, made_on: null, description: '' });
  // Date and description (migration 0006) go both ways; a row without them adds no keys.
  const detailed = workFromRow({ ...row, made_on: '2024-03-05', description: 'בים' });
  assert.equal(detailed.dt, '2024-03-05');
  assert.equal(detailed.ds, 'בים');
  assert.equal(workToRow(detailed).made_on, '2024-03-05');
  assert.equal(workToRow(detailed).description, 'בים');
  const model = workFromRow({ id: 'g1', name: '', year: '', kind: 'model', path: 'works/g1/cc.glb', bytes: 5 * MB });
  assert.equal(model.t, 'g');
  assert.equal(model.r, undefined);
  assert.equal(workToRow(model).ratio, null);
});

test('gallery columns carry the shape version; a missing row gives an empty save', () => {
  const data = { L: { rooms: [], doors: [] }, a: [], p: [] };
  assert.deepEqual(galleryColumns(data), { v: 1, layout: data.L, artworks: [], pedestals: [] });
  const empty = savedShapeFromRow(null, [], 1);
  assert.deepEqual(empty, { w: [], a: [], p: [], L: null, q: 1 });
  const broken = savedShapeFromRow({ layout: { rooms: 'x' }, artworks: null, pedestals: {} }, [], 2);
  assert.equal(broken.L, null);
  assert.deepEqual([broken.a, broken.p], [[], []]);
});

test('first visit size adds thumbnails, images and models', () => {
  const estimate = firstVisitBytes([
    { id: 'a', n: '', y: '', t: 'i', bytes: 300, thumbBytes: 30 },
    { id: 'b', n: '', y: '', t: 'i', bytes: 200 },
    { id: 'c', n: '', y: '', t: 'g', bytes: 5000 },
  ]);
  assert.deepEqual(estimate, { thumbs: 30, images: 500, models: 5000, total: 5530 });
  assert.equal(formatMegabytes(5 * MB), '5 מ״ב');
  assert.equal(formatMegabytes(1000), '0.1 מ״ב');
  assert.equal(formatMegabytes(0), '0 מ״ב');
});

test('start choice: cloud wins unless this device has unsaved edits', () => {
  const data = { L: { rooms: [], doors: [] }, a: [], p: [] };
  const cloud = { gallery: { layout: data.L, artworks: [], pedestals: [], updated_at: 'T2' }, works: [] };
  const clean = { email: 'a@b.c', baseUpdatedAt: 'T1', dirty: false, data, works: [] };
  const dirty = { ...clean, dirty: true };

  assert.deepEqual(chooseStart(cloud, null), {
    layoutFrom: 'cloud',
    worksFrom: 'cloud',
    baseUpdatedAt: 'T2',
    pushLocal: false,
    unreachable: false,
  });
  assert.equal(chooseStart(cloud, clean).layoutFrom, 'cloud');
  // Unsaved edits are pushed, building on the version they started from (a conflict shows if the cloud moved on).
  assert.deepEqual(chooseStart(cloud, dirty), {
    layoutFrom: 'offline',
    worksFrom: 'cloud',
    baseUpdatedAt: 'T1',
    pushLocal: true,
    unreachable: false,
  });
  assert.deepEqual(chooseStart({ gallery: null, works: [] }, null), {
    layoutFrom: 'default',
    worksFrom: 'cloud',
    baseUpdatedAt: null,
    pushLocal: false,
    unreachable: false,
  });
  assert.deepEqual(chooseStart(null, clean), {
    layoutFrom: 'offline',
    worksFrom: 'offline',
    baseUpdatedAt: 'T1',
    pushLocal: false,
    unreachable: true,
  });
  assert.equal(chooseStart(null, null).layoutFrom, 'default');
});

/**
 * Fake timers for the save queue: fire() runs the earliest timer and lets promises settle.
 *
 * @returns {{timers: any, pendingDelays: () => number[], fire: () => Promise<boolean>}} Controls.
 */
function fakeTimers() {
  /** @type {{id: number, at: number, fn: () => void}[]} */
  let list = [];
  let now = 0;
  let next = 1;
  return {
    timers: {
      set: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
        list.push({ id: next, at: now + ms, fn });
        return next++;
      },
      clear: (/** @type {number} */ id) => (list = list.filter((timer) => timer.id !== id)),
    },
    pendingDelays: () => list.map((timer) => timer.at - now),
    async fire() {
      list.sort((a, b) => a.at - b.at);
      const timer = list.shift();
      if (!timer) return false;
      now = timer.at;
      timer.fn();
      await new Promise((resolve) => setImmediate(resolve));
      return true;
    },
  };
}

test('save queue: debounces, saves once, reports status', async () => {
  const clock = fakeTimers();
  const statuses = [];
  let writes = 0;
  const queue = createSaveQueue({
    write: async () => {
      writes++;
    },
    onStatus: (status) => statuses.push(status),
    delayMs: 1500,
    timers: clock.timers,
  });
  queue.request();
  queue.request();
  queue.request();
  assert.deepEqual(clock.pendingDelays(), [1500]);
  assert.equal(queue.status(), 'pending');
  await clock.fire();
  assert.equal(writes, 1);
  assert.equal(queue.status(), 'saved');
  assert.deepEqual(statuses, ['pending', 'saving', 'saved']);
});

test('save queue: a change during a write leads to one more write', async () => {
  const clock = fakeTimers();
  let writes = 0;
  /**
   * Resolves the write in progress.
   *
   * @type {() => void}
   */
  let finish = () => {};
  const queue = createSaveQueue({
    write: () => {
      writes++;
      return new Promise((resolve) => (finish = resolve));
    },
    timers: clock.timers,
  });
  queue.request();
  await clock.fire();
  assert.equal(queue.status(), 'saving');
  queue.request();
  queue.request();
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queue.status(), 'pending');
  await clock.fire();
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(writes, 2);
  assert.equal(queue.status(), 'saved');
});

test('save queue: failures are retried with growing waits and never dropped', async () => {
  const clock = fakeTimers();
  let failuresLeft = 3;
  let saved = false;
  const queue = createSaveQueue({
    write: async () => {
      if (failuresLeft-- > 0) throw new Error('offline');
      saved = true;
    },
    retryDelaysMs: [100, 200],
    delayMs: 10,
    timers: clock.timers,
  });
  queue.request();
  await clock.fire();
  assert.equal(queue.status(), 'error');
  assert.deepEqual(clock.pendingDelays(), [100]);
  await clock.fire();
  assert.deepEqual(clock.pendingDelays(), [200]);
  await clock.fire();
  assert.deepEqual(clock.pendingDelays(), [200], 'the last wait repeats');
  await clock.fire();
  assert.equal(saved, true);
  assert.equal(queue.status(), 'saved');
});

test('save queue: a conflict stops until resume, then saves on request', async () => {
  const clock = fakeTimers();
  let conflict = true;
  let writes = 0;
  const queue = createSaveQueue({
    write: async () => {
      writes++;
      if (conflict) throw Object.assign(new Error('changed elsewhere'), { conflict: true });
    },
    timers: clock.timers,
  });
  queue.request();
  await clock.fire();
  assert.equal(queue.status(), 'conflict');
  assert.deepEqual(clock.pendingDelays(), [], 'no retry on a conflict');
  queue.request();
  assert.deepEqual(clock.pendingDelays(), [], 'changes wait for the owner to choose');
  conflict = false;
  queue.resume();
  queue.request();
  await queue.flush();
  assert.equal(writes, 2);
  assert.equal(queue.status(), 'saved');
});

test('save queue: flush saves at once (before leaving the page)', async () => {
  const clock = fakeTimers();
  let writes = 0;
  const queue = createSaveQueue({
    write: async () => {
      writes++;
    },
    timers: clock.timers,
  });
  await queue.flush();
  assert.equal(writes, 0, 'nothing waiting, nothing written');
  queue.request();
  await queue.flush();
  assert.equal(writes, 1);
  assert.deepEqual(clock.pendingDelays(), []);
});
