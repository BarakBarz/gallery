// Unit tests for site/src/history.js (undo and redo stacks).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HISTORY_LIMIT,
  createHistory,
  parseSnapshot,
  recordChange,
  redoStep,
  takeSnapshot,
  undoStep,
} from '../../site/src/history.js';

test('undo then redo returns to the same states', () => {
  const history = createHistory();
  recordChange(history, 'A');
  assert.equal(undoStep(history, 'B'), 'A');
  assert.equal(redoStep(history, 'A'), 'B');
  assert.equal(undoStep(history, 'B'), 'A');
});

test('nothing to undo or redo returns null', () => {
  const history = createHistory();
  assert.equal(undoStep(history, 'X'), null);
  assert.equal(redoStep(history, 'X'), null);
  assert.equal(history.redoStack.length, 0, 'a failed undo does not touch redo');
});

test('a new change clears redo', () => {
  const history = createHistory();
  recordChange(history, 'A');
  undoStep(history, 'B');
  recordChange(history, 'C');
  assert.equal(history.redoStack.length, 0);
});

test('both stacks are capped at 10', () => {
  const history = createHistory();
  for (let i = 0; i < 14; i++) recordChange(history, String(i));
  assert.equal(history.undoStack.length, HISTORY_LIMIT);
  assert.equal(history.undoStack[0], '4', 'the oldest steps are dropped');
  for (let i = 0; i < 12; i++) undoStep(history, 'now');
  assert.equal(history.redoStack.length, HISTORY_LIMIT);
});

test('snapshots hold layout, artworks and pedestals but not the works library', () => {
  const data = { w: [{ id: 'w' }], a: [1], p: [2], L: { rooms: [], doors: [] }, q: 2 };
  const back = parseSnapshot(takeSnapshot(/** @type {any} */ (data)));
  assert.deepEqual(Object.keys(back), ['L', 'a', 'p']);
});
