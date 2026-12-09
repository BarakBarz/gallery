// @ts-check
/**
 * @file Cross-cutting actions that keep the screen, history and storage in step after a change:
 * save, record history, commit a plan edit, finish a 3D edit, cancel moving an artwork, undo and redo.
 *
 * Owns: the order of "after a change" steps. Every module that changes state calls one of these
 * instead of repeating the steps.
 * Must not: contain editing rules (those are in edit.js) or build UI.
 * Depends on: state.js, history.js, storage/local.js, cloud-sync.js, world.js, artworks.js, panels.js, room-panel.js.
 * UI modules import this one and it imports them back; that is safe because every call happens
 * at runtime, never while modules are loading.
 */

import { rebuildArtworks } from './artworks.js';
import { requestCloudSave } from './cloud-sync.js';
import { parseSnapshot, recordChange, redoStep, takeSnapshot, undoStep } from './history.js';
import { closePanels } from './panels.js';
import { renderRoomPanel } from './room-panel.js';
import { history, session, state } from './state.js';
import { saveState } from './storage/local.js';
import { buildWorld, fixPlayerPosition, nailMarker } from './world.js';

/**
 * Save after a change. Local-only mode: the whole state to this browser at once. Cloud mode:
 * to this device's copy at once and to the cloud 1.5 s after the last change. Viewer mode: nothing
 * (some views, like leaving the map, call this out of habit; the database would refuse anyway).
 * Fire and forget.
 *
 * @returns {void}
 */
export function save() {
  if (session.readOnly) return;
  if (session.cloud) requestCloudSave();
  else saveState(state);
}

/**
 * Snapshot of the editable state, for history.
 *
 * @returns {string} JSON snapshot.
 */
export function snapshot() {
  return takeSnapshot(state);
}

/**
 * Show the undo/redo step counts on both toolbars (3D: #u1/#r1, plan: #u2/#r2) and disable empty ones.
 *
 * @returns {void}
 */
export function updateHistoryButtons() {
  ['1', '2'].forEach((suffix) => {
    const undoButton = /** @type {HTMLButtonElement|null} */ (document.getElementById('u' + suffix));
    const redoButton = /** @type {HTMLButtonElement|null} */ (document.getElementById('r' + suffix));
    if (undoButton) {
      undoButton.disabled = !history.undoStack.length;
      undoButton.textContent = '↶' + (history.undoStack.length ? ' ' + history.undoStack.length : '');
    }
    if (redoButton) {
      redoButton.disabled = !history.redoStack.length;
      redoButton.textContent = '↷' + (history.redoStack.length ? ' ' + history.redoStack.length : '');
    }
  });
}

/**
 * Remember the state before a change so it can be undone.
 *
 * @param {string} before Snapshot taken before the change.
 * @returns {void}
 */
export function recordHistory(before) {
  recordChange(history, before);
  updateHistoryButtons();
}

/**
 * Refresh everything after the state was replaced wholesale (undo, redo): rebuild 3D if the
 * gallery is showing, redraw the plan, save, close menus.
 *
 * @returns {void}
 */
export function afterChange() {
  if (session.mode === 'gallery') {
    if (session.worldDirty) {
      buildWorld();
      fixPlayerPosition();
      session.worldDirty = false;
    }
    rebuildArtworks();
  }
  session.planDirty = true;
  renderRoomPanel();
  save();
  updateHistoryButtons();
  closePanels();
}

/**
 * Finish a plan edit: record history, mark the 3D walls for rebuild when leaving the plan, save,
 * redraw the plan and its panel.
 *
 * @param {string} before Snapshot taken before the edit.
 * @returns {void}
 */
export function commitPlanEdit(before) {
  recordHistory(before);
  session.worldDirty = true;
  save();
  session.planDirty = true;
  renderRoomPanel();
  updateHistoryButtons();
}

/**
 * Finish a 3D edit (hang, add or remove art or pedestals): clear the nail, rebuild art, save, close the menu.
 *
 * @returns {void}
 */
export function finishGalleryEdit() {
  session.cursor = null;
  nailMarker.visible = false;
  rebuildArtworks();
  save();
  closePanels();
  updateHistoryButtons();
}

/**
 * Hide the help line (#h) used while a pedestal or artwork is carried.
 *
 * @returns {void}
 */
function hideCarryHint() {
  const hint = document.getElementById('h');
  if (hint) hint.style.opacity = '0';
}

/**
 * Cancel moving an artwork (Phase 6): it was never taken out of `state.a`, so it just shows
 * fully again where it hung. Nothing is saved and no undo step is made. Called on "↩", Escape,
 * a floor tap, opening the plan and turning edit mode off.
 *
 * @returns {boolean} True when an artwork was being moved.
 * Side effects: rebuilds the artworks in the scene, hides the help line.
 */
export function cancelArtworkMove() {
  if (!session.carriedArtworkId) return false;
  session.carriedArtworkId = null;
  hideCarryHint();
  rebuildArtworks();
  return true;
}

/**
 * Put a snapshot back into the state and refresh.
 *
 * @param {string} snap JSON snapshot.
 * @returns {void}
 */
function restoreSnapshot(snap) {
  const data = parseSnapshot(snap);
  state.L = data.L;
  state.a = data.a;
  state.p = data.p;
  session.carriedPedestalId = null;
  session.carriedArtworkId = null;
  hideCarryHint();
  session.cursor = null;
  nailMarker.visible = false;
  if (session.selectedRoomId && !state.L.rooms.some((room) => room.id === session.selectedRoomId)) {
    session.selectedRoomId = null;
  }
  session.worldDirty = true;
  afterChange();
}

/**
 * Undo the last change, if any.
 *
 * @returns {void}
 */
export function undo() {
  if (session.readOnly) return;
  const snap = undoStep(history, snapshot());
  if (snap !== null) restoreSnapshot(snap);
}

/**
 * Redo the last undone change, if any.
 *
 * @returns {void}
 */
export function redo() {
  if (session.readOnly) return;
  const snap = redoStep(history, snapshot());
  if (snap !== null) restoreSnapshot(snap);
}
