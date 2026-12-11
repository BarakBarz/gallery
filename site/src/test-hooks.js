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
 * Depends on: state.js, app.js, plan.js, room-panel.js, layout-io.js, panels.js, artworks.js,
 * work-view.js, sculpture-view.js, world.js, avatar.js.
 * Phase 7 adds `openWV`, `WV` (the closer look at a sculpture) and `R3` (frames the renderer drew)
 * for tests/sculpture.py. Phase 8 adds `pitch` and `mode` ('gallery' or 'plan') for tests/getaround.py.
 * Phase 9 adds `AV` (the figure: which, loaded, clip weights and rates, opacity) and `CAM` (camera
 * position) for tests/avatar.py.
 * Exposing these is not a security concern: the browser already holds all of this data, and
 * access control lives in the database (docs/SECURITY.md).
 */

import { recordHistory, redo, snapshot, undo } from './app.js';
import { rebuildArtworks } from './artworks.js';
import { avatarInfo } from './avatar.js';
import { applyTemplate, importFromText, showExport } from './layout-io.js';
import { setQuality } from './panels.js';
import { closePlan, openPlan, setTool, toScreenX, toScreenY } from './plan.js';
import { renderRoomPanel, rotateSelectedRoom, scaleSelectedRoom } from './room-panel.js';
import { sculptureViewInfo } from './sculpture-view.js';
import { history, session, state } from './state.js';
import { openWorkView } from './work-view.js';
import { camera, renderer } from './world.js';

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
    pitch: { get: () => session.player.pitch, set: (value) => (session.player.pitch = value) },
    mode: { get: () => session.mode },
    sel: { get: () => session.selectedRoomId, set: (value) => (session.selectedRoomId = value) },
    R3: { get: () => renderer.info.render.frame },
    CAM: { get: () => camera.position.toArray() },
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
    openWV: openWorkView,
    WV: sculptureViewInfo,
    AV: avatarInfo,
  };
  for (const [name, descriptor] of Object.entries(properties)) {
    Object.defineProperty(window, name, { ...descriptor, configurable: true });
  }
  for (const [name, fn] of Object.entries(functions)) {
    Object.defineProperty(window, name, { value: fn, configurable: true, writable: true });
  }
}
