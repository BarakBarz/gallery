// Unit tests for site/src/library.js (search and filters of the works screen, menus stage 2).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  batchFields,
  cleanDate,
  cleanDescription,
  fileKind,
  filterWorks,
  formatDate,
  galleryOrder,
  nameFromFile,
  normalizeSearch,
  placementCount,
  plaqueAfterDate,
  stepPlacement,
} from '../../site/src/library.js';

const works = [
  { id: 'a', n: 'שֶׁמֶשׁ גדולה', y: '2024', t: 'i', r: 1, d: '' },
  { id: 'b', n: 'Dog', y: 'גיל 5', t: 'i', r: 1, d: '', ds: 'צויר אחרי טיול בים' },
  { id: 'c', n: 'פסל חימר', y: '', t: 'g', d: '' },
];
const artworks = [
  { id: 'x', w: 'a' },
  { id: 'y', w: 'a' },
];
const pedestals = [
  { id: 'p', m: 'c' },
  { id: 'q', m: null },
];
const ids = (list) => list.map((work) => work.id).join(',');

test('placement count adds hung copies and pedestals', () => {
  assert.equal(placementCount('a', artworks, pedestals), 2);
  assert.equal(placementCount('b', artworks, pedestals), 0);
  assert.equal(placementCount('c', artworks, pedestals), 1);
});

test('search ignores case, vowel marks and extra spaces', () => {
  assert.equal(normalizeSearch('  שֶׁמֶשׁ   Big '), 'שמש big');
  assert.equal(ids(filterWorks(works, artworks, pedestals, 'שמש', 'all')), 'a');
  assert.equal(ids(filterWorks(works, artworks, pedestals, 'dog', 'all')), 'b');
});

test('search looks in the year or age too', () => {
  assert.equal(ids(filterWorks(works, artworks, pedestals, 'גיל 5', 'all')), 'b');
  assert.equal(ids(filterWorks(works, artworks, pedestals, '2024', 'all')), 'a');
});

test('empty search with "all" keeps every work in order', () => {
  assert.equal(ids(filterWorks(works, artworks, pedestals, '', 'all')), 'a,b,c');
});

test('filters by kind and by being in the gallery', () => {
  assert.equal(ids(filterWorks(works, artworks, pedestals, '', 'i')), 'a,b');
  assert.equal(ids(filterWorks(works, artworks, pedestals, '', 'g')), 'c');
  assert.equal(ids(filterWorks(works, artworks, pedestals, '', 'shown')), 'a,c');
  assert.equal(ids(filterWorks(works, artworks, pedestals, '', 'free')), 'b');
});

test('search and filter combine', () => {
  assert.equal(ids(filterWorks(works, artworks, pedestals, 'פסל', 'i')), '');
  assert.equal(ids(filterWorks(works, artworks, pedestals, 'פסל', 'g')), 'c');
});

test('search looks in the description', () => {
  assert.equal(ids(filterWorks(works, artworks, pedestals, 'טיול', 'all')), 'b');
});

test('dates: only real days are kept, shown the Israeli way', () => {
  assert.equal(cleanDate('2024-03-05'), '2024-03-05');
  assert.equal(cleanDate('2024-02-30'), '');
  assert.equal(cleanDate('2024-3-5'), '');
  assert.equal(cleanDate(''), '');
  assert.equal(formatDate('2024-03-05'), '5.3.2024');
  assert.equal(formatDate(''), '');
});

test('a picked date fills an empty plaque with its year, never overwrites one', () => {
  assert.equal(plaqueAfterDate('', '2024-03-05'), '2024');
  assert.equal(plaqueAfterDate('גיל 6', '2024-03-05'), 'גיל 6');
  assert.equal(plaqueAfterDate('', ''), '');
});

test('descriptions are trimmed and capped at 1000 characters', () => {
  assert.equal(cleanDescription('  שלום  '), 'שלום');
  assert.equal(cleanDescription('א'.repeat(1200)).length, 1000);
});

test('which files can become works', () => {
  assert.equal(fileKind('a.jpg', 'image/jpeg'), 'i');
  assert.equal(fileKind('a.HEIC', ''), 'i');
  assert.equal(fileKind('statue.GLB', ''), 'g');
  assert.equal(fileKind('statue.glb', 'application/octet-stream'), 'g');
  assert.equal(fileKind('notes.pdf', 'application/pdf'), null);
  assert.equal(fileKind('notes.txt', ''), null);
});

test('a work is named after its file', () => {
  assert.equal(nameFromFile('sun_in-garden.jpg'), 'sun in garden');
  assert.equal(nameFromFile('שמש.png'), 'שמש');
  assert.equal(nameFromFile('no-extension'), 'no extension');
});

test('batch details are cleaned, and a date fills an empty plaque', () => {
  assert.deepEqual(batchFields({ y: '', dt: '2024-03-05', ds: '  ים ' }), { y: '2024', dt: '2024-03-05', ds: 'ים' });
  assert.deepEqual(batchFields({ y: ' גיל 6 ', dt: '', ds: '' }), { y: 'גיל 6', dt: '', ds: '' });
  assert.deepEqual(batchFields({ y: '', dt: '2024-02-30', ds: '' }), { y: '', dt: '', ds: '' });
});

test('closer look order: room by room, works before sculptures, deleted works skipped', () => {
  const rooms = [{ id: 'r1' }, { id: 'r2' }];
  const arts = [
    { id: 'a1', w: 'a', rid: 'r2' },
    { id: 'a2', w: 'b', rid: 'r1' },
    { id: 'a3', w: 'gone', rid: 'r1' },
  ];
  const peds = [
    { id: 'p1', m: 'c', rid: 'r1' },
    { id: 'p2', m: null, rid: 'r1' },
  ];
  const order = galleryOrder(rooms, arts, peds, works);
  assert.deepEqual(order, [
    { kind: 'art', id: 'a2' },
    { kind: 'ped', id: 'p1' },
    { kind: 'art', id: 'a1' },
  ]);
  assert.deepEqual(stepPlacement(order, 'art', 'a2', 1), { placement: { kind: 'ped', id: 'p1' }, position: 2 });
  assert.deepEqual(stepPlacement(order, 'art', 'a2', -1), { placement: { kind: 'art', id: 'a1' }, position: 3 });
  assert.deepEqual(stepPlacement(order, 'art', 'a1', 1), { placement: { kind: 'art', id: 'a2' }, position: 1 });
  assert.equal(stepPlacement(order, 'art', 'nope', 1), null);
  assert.equal(stepPlacement([{ kind: 'art', id: 'x' }], 'art', 'x', 1), null);
});
