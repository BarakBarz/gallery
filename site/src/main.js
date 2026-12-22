// @ts-check
/**
 * @file Entry point: wires the modules together, boots the app and runs the frame loop.
 *
 * Owns: boot order, the top toolbar buttons, window resize, the requestAnimationFrame loop.
 * Must not: contain feature logic. If something here grows, it belongs in a module.
 * Depends on: every other module (it is the only one that should).
 *
 * Boot: without a backend in site/config.js (local-only mode), start at once as before. With a
 * backend, the access gate (gate.js) runs first and the gallery starts for an admin (full app) or
 * an approved viewer (viewer mode: `session.readOnly`, the `viewer` class on the body hides every
 * editing control, and the plan button opens a read-only map).
 * Either way the gallery starts with the default layout so something shows at once. Local-only
 * mode then loads the save from IndexedDB and rebuilds with it; cloud mode (cloud-sync.js) shows
 * this device's copy, then the cloud's gallery.
 */

import { redo, undo, updateHistoryButtons } from './app.js';
import { rebuildArtworks } from './artworks.js';
import { initControls, updateGalleryFrame } from './controls.js';
import { readBackendConfig } from './auth-rules.js';
import { startCloud } from './cloud-sync.js';
import { IS_COARSE_POINTER, byId, onClick } from './dom.js';
import { runGate, showAccount } from './gate.js';
import { showExport, showTemplates } from './layout-io.js';
import { MAX_FRAME_SECONDS } from './layout.js';
import { initAddScreen } from './add-screen.js';
import { initSettingsPanel, openSettings } from './panels.js';
import { drawPlan, initPlan, openPlan, resizePlanCanvas } from './plan.js';
import { createDefaultState, migrateSavedState, replaceState, session } from './state.js';
import { loadState } from './storage/local.js';
import { renderSculptureFrame } from './sculpture-view.js';
import { installTestHooks } from './test-hooks.js';
import { initWorkView } from './work-view.js';
import { applyQuality, buildWorld, camera, fixPlayerPosition, renderer, resizeRenderer, scene } from './world.js';

let lastFrameTime = performance.now();

/**
 * One animation frame: draw the closer look at a sculpture, the plan, or move and render the 3D gallery.
 *
 * @param {number} time Frame timestamp from requestAnimationFrame, milliseconds.
 * @returns {void}
 */
function tick(time) {
  requestAnimationFrame(tick);
  const dt = Math.min(MAX_FRAME_SECONDS, (time - lastFrameTime) / 1e3);
  lastFrameTime = time;
  // A sculpture's closer look borrows the renderer and the canvas (sculpture-view.js): the gallery
  // neither moves nor draws meanwhile, which also keeps a phone cool.
  if (renderSculptureFrame()) return;
  if (session.mode === 'plan') {
    drawPlan();
    return;
  }
  updateGalleryFrame(dt);
  renderer.render(scene, camera);
}

/**
 * Resize both the 3D view and the plan canvas to the window.
 *
 * @returns {void}
 */
function resizeAll() {
  resizeRenderer();
  resizePlanCanvas();
}

/**
 * Start the app.
 *
 * @param {{email: string, role: 'admin'|'viewer'}|null} account Signed-in user in cloud mode, or null for local-only mode.
 * @returns {void}
 */
function boot(account) {
  replaceState(createDefaultState(IS_COARSE_POINTER));
  if (account && account.role === 'viewer') {
    // Before the controls are wired: they pick their help line and tap behavior from this.
    session.readOnly = true;
    session.editEnabled = false;
    document.body.classList.add('viewer');
    byId('plan-open').textContent = '🗺 מפה';
    byId('ph').textContent = 'הקשה על יצירה = מעבר אליה · גרירה = הזזה · צביטה = זום';
  }
  const historyActions = { undo, redo };
  initControls(historyActions);
  initPlan(historyActions);
  initSettingsPanel();
  initAddScreen();
  initWorkView();
  onClick('settings-open', openSettings);
  onClick('plan-open', openPlan);
  onClick('templates-open', showTemplates);
  onClick('export-open', showExport);
  addEventListener('resize', resizeAll);
  installTestHooks();

  resizeAll();
  applyQuality();
  buildWorld();
  updateHistoryButtons();
  requestAnimationFrame(tick);

  if (account) {
    startCloud(account);
    return;
  }
  loadState().then((saved) => {
    if (saved) {
      replaceState(migrateSavedState(saved, IS_COARSE_POINTER));
      applyQuality();
      buildWorld();
      fixPlayerPosition();
      rebuildArtworks();
      updateHistoryButtons();
    } else {
      rebuildArtworks();
    }
  });
}

const backendConfig = readBackendConfig(window.GALLERY_CONFIG);
if (!backendConfig) {
  boot(null);
} else {
  runGate(backendConfig).then((account) => {
    boot(account);
    showAccount(account);
  });
}
