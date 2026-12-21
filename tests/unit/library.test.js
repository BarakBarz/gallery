// Unit tests for site/src/library.js (search and filters of the works screen, menus stage 2).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterWorks, normalizeSearch, placementCount } from '../../site/src/library.js';

const works = [
  { id: 'a', n: 'שֶׁמֶשׁ גדולה', y: '2024', t: 'i', r: 1, d: '' },
  { id: 'b', n: 'Dog', y: 'גיל 5', t: 'i', r: 1, d: '' },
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
