// @ts-check
/**
 * @file PURE undo and redo over whole-state JSON snapshots (docs/DECISIONS.md ADR-004).
 *
 * Owns: the two stacks and their 10-step cap.
 * Must not: touch the DOM, Three.js or app state. app.js applies the snapshots.
 * Depends on: nothing. Unit tested in tests/unit/history.test.js.
 */

/** @typedef {import('./state.js').EditableData} EditableData */

/** Most steps kept on each stack. */
export const HISTORY_LIMIT = 10;

/**
 * @typedef {object} History
 * @property {string[]} undoStack Snapshots to go back to, newest last.
 * @property {string[]} redoStack Snapshots to go forward to, newest last.
 * @property {number} limit Cap for each stack.
 */

/**
 * Create empty undo and redo stacks.
 *
 * @param {number} [limit] Cap for each stack.
 * @returns {History} Empty history.
 */
export function createHistory(limit = HISTORY_LIMIT) {
  return { undoStack: [], redoStack: [], limit };
}

/**
 * Freeze the editable part of the state (layout, artworks, pedestals). The works library is
 * left out on purpose: it is large and deleting a work is not undoable.
 *
 * @param {EditableData} data Current state.
 * @returns {string} JSON snapshot.
 */
export function takeSnapshot(data) {
  return JSON.stringify({ L: data.L, a: data.a, p: data.p });
}

/**
 * Read a snapshot back.
 *
 * @param {string} snapshot JSON from takeSnapshot.
 * @returns {EditableData} Layout, artworks and pedestals.
 */
export function parseSnapshot(snapshot) {
  return JSON.parse(snapshot);
}

/**
 * Push a value onto a stack, dropping the oldest entry beyond the cap.
 *
 * @param {string[]} stack Stack to change.
 * @param {string} snapshot Value to push.
 * @param {number} limit Cap.
 * @returns {void}
 */
function pushCapped(stack, snapshot, limit) {
  stack.push(snapshot);
  if (stack.length > limit) stack.shift();
}

/**
 * Record a change: remember the state before it, and forget everything that could be redone.
 *
 * @param {History} history Stacks (changed in place).
 * @param {string} before Snapshot taken before the change.
 * @returns {void}
 */
export function recordChange(history, before) {
  pushCapped(history.undoStack, before, history.limit);
  history.redoStack.length = 0;
}

/**
 * Step back.
 *
 * @param {History} history Stacks (changed in place).
 * @param {string} current Snapshot of the state now, kept for redo.
 * @returns {string|null} Snapshot to restore, or null when there is nothing to undo.
 */
export function undoStep(history, current) {
  if (!history.undoStack.length) return null;
  pushCapped(history.redoStack, current, history.limit);
  return /** @type {string} */ (history.undoStack.pop());
}

/**
 * Step forward again.
 *
 * @param {History} history Stacks (changed in place).
 * @param {string} current Snapshot of the state now, kept for undo.
 * @returns {string|null} Snapshot to restore, or null when there is nothing to redo.
 */
export function redoStep(history, current) {
  if (!history.redoStack.length) return null;
  pushCapped(history.undoStack, current, history.limit);
  return /** @type {string} */ (history.redoStack.pop());
}
