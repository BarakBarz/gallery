// @ts-check
/**
 * @file Legacy global names for the browser smoke test (tests/smoke.py).
 *
 * The smoke test was written against the single-file app, where everything was a global with a
 * short name (`S`, `px`, `sel`, `undo`...). Modules have no globals, so this file maps those
 * names onto the real state and functions. The test can then stay unchanged, which is how the
 * Phase 1b refactor proves it changed no behavior (docs/DECISIONS.md ADR-010).
 *
 * Owns: nothing; it only exposes. Must not: be used by app code.
 * Depends on: state.js, app.js, plan.js, room-panel.js, layout-io.js, panels.js, artworks.js.
 * Exposing these is not a security concern: the browser already holds all of this data, and
 * access control lives in the database (docs/SECURITY.md).
 */

import { recordHistory, redo, snapshot, undo } from './app.js';
import { rebuildArtworks } from './artworks.js';
import { applyTemplate, importFromText, showExport } from './layout-io.js';
import { setQuality } from './panels.js';
import { closePlan, openPlan, setTool, toScreenX, toScreenY } from './plan.js';
import { renderRoomPanel, rotateSelectedRoom, scaleSelectedRoom } from './room-panel.js';
import { history, session, state } from './state.js';

/**
 * Define the legacy globals on window.
 *
 * @returns {void}
 */
export function installTestHooks() {
  /** @type {Record<string, PropertyDescriptor>} */
  const properties = {
    S: { get: () => state },
    HU: { get: () => history.undoStack },
    px: { get: () => session.player.x, set: (value) => (session.player.x = value) },
    pz: { get: () => session.player.z, set: (value) => (session.player.z = value) },
    yaw: { get: () => session.player.yaw, set: (value) => (session.player.yaw = value) },
    sel: { get: () => session.selectedRoomId, set: (value) => (session.selectedRoomId = value) },
  };
  /** @type {Record<string, (...args: any[]) => any>} */
  const functions = {
    rebuild: rebuildArtworks,
    openPlan,
    closePlan,
    SX: toScreenX,
    SY: toScreenY,
    undo,
    redo,
    rotR: rotateSelectedRoom,
    scaleR: scaleSelectedRoom,
    pp: renderRoomPanel,
    setTool,
    showExp: showExport,
    impT: importFromText,
    applyTpl: applyTemplate,
    snap: snapshot,
    push: recordHistory,
    setQ: setQuality,
  };
  for (const [name, descriptor] of Object.entries(properties)) {
    Object.defineProperty(window, name, { ...descriptor, configurable: true });
  }
  for (const [name, fn] of Object.entries(functions)) {
    Object.defineProperty(window, name, { value: fn, configurable: true, writable: true });
  }
}
