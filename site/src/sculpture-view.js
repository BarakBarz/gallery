// @ts-check
/**
 * @file The closer look at a sculpture (Phase 7): the model alone on a neutral background, lit
 * evenly, turned with a drag, zoomed with a pinch or the wheel, rolled with a two-finger twist,
 * and reset with a double tap or "⟲ איפוס". Shown inside the `#work-view` overlay (work-view.js).
 *
 * Phones allow only a few WebGL contexts, so this draws with the gallery's own renderer into the
 * gallery's canvas: while it is open the canvas is raised above the gallery's buttons
 * (`body.sculpture-open` in index.html), the overlay turns see-through, and main.js stops drawing
 * the gallery and asks `renderSculptureFrame` instead, which draws only after something moved.
 *
 * The model is a clone of the one the gallery already parsed (geometry and materials shared, so
 * no extra memory), or, when the visitor is not near it yet, parsed here from media.js (device
 * cache first, so nothing is downloaded twice) and freed again on close.
 *
 * Owns: the small scene, its camera and lights, the gestures on the stage, render-on-demand.
 * Must not: change the gallery or saved state, or create a second WebGL renderer.
 * Depends on: global THREE, inspect-rules.js (all the math), artworks.js (parsed models),
 * media.js (model bytes), world.js (renderer, gallery environment map), dom.js.
 */

import { loadedModel, parseModel } from './artworks.js';
import { el } from './dom.js';
import {
  cameraDistance,
  dragRotation,
  fitDistance,
  isDoubleTap,
  pinchZoom,
  rollRotation,
  startView,
  twoFingerChange,
  wheelZoom,
} from './inspect-rules.js';
import { modelBytes } from './media.js';
import { renderer, scene as galleryScene } from './world.js';

/** @typedef {import('./state.js').Work} Work */
/** @typedef {import('./inspect-rules.js').Quat} Quat */

/** Vertical field of view, degrees. Narrow, like a portrait lens, so the sculpture is not distorted. */
const FOV_DEG = 35;
/** Neutral warm gray behind the sculpture; the white caption stays readable on it. */
const BACKGROUND_COLOR = '#2b2a28';
/** Pointer travel that turns a tap into a drag, pixels (same as the gallery, controls.js). */
const TAP_MOVE_PX = 8;

const inspectScene = new THREE.Scene();
inspectScene.background = new THREE.Color(BACKGROUND_COLOR);
const inspectCamera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.01, 100);
/** Turns the sculpture; the camera and the lights stay still. */
const pivot = new THREE.Group();
inspectScene.add(pivot);
// Even light from every side the camera sees: sky and ground fill, a key light, a soft fill from
// below left and a rim from behind, so the bottom is not black when it is turned to the front.
// Kept low enough that the tone mapping does not wash out the colors.
inspectScene.add(new THREE.HemisphereLight('#ffffff', '#77716a', 0.55));
for (const [x, y, z, intensity] of [
  [2, 3, 4, 0.7],
  [-3, -1.5, 2, 0.3],
  [0, 2, -4, 0.25],
]) {
  const light = new THREE.DirectionalLight('#ffffff', intensity);
  light.position.set(x, y, z);
  inspectScene.add(light);
}

/**
 * The open closer look.
 *
 * @typedef {object} Inspection
 * @property {Work} work The sculpture's work.
 * @property {number[]|undefined} rotationDeg The pedestal's model rotation, for the start view and reset.
 * @property {Quat} orientation Current turn.
 * @property {number} zoom Current zoom (1 = whole sculpture).
 * @property {number} radius Sculpture radius around its center, meters (0 until loaded).
 * @property {any} model The THREE object in the pivot, or null while loading.
 * @property {boolean} ownsModel True when parsed here (free it on close); false for a gallery clone.
 * @property {Map<number, {x: number, y: number}>} pointers Pointers down on the stage, by id.
 * @property {{x: number, y: number, moved: boolean}|null} press The press that may become a tap.
 * @property {{time: number, x: number, y: number}|null} lastTap The previous tap, for a double tap.
 * @property {() => void} detach Removes the window listeners.
 */

/** @type {Inspection|null} */
let current = null;
/** Something changed: draw once on the next frame. */
let needsRender = false;
/** Frames drawn since the page loaded (tests read it through `sculptureViewInfo`). */
let renderCount = 0;

/**
 * Free a model parsed here: geometry, materials and textures.
 *
 * @param {any} model THREE.Object3D.
 * @returns {void}
 */
function disposeModel(model) {
  model.traverse((/** @type {any} */ object) => {
    if (object.geometry) object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
    materials.forEach((/** @type {any} */ material) => {
      for (const value of Object.values(material)) if (value && value.isTexture) value.dispose();
      material.dispose();
    });
  });
}

/**
 * The farthest vertex from the pivot's center, so the fit holds however the sculpture is turned.
 * The parsed model is already centered on its bounding box (artworks.js `parseModel`).
 *
 * @param {any} model THREE.Object3D inside the pivot, pivot not turned.
 * @returns {number} Radius, meters (at least 1 cm).
 */
function boundingRadius(model) {
  pivot.quaternion.set(0, 0, 0, 1);
  pivot.updateMatrixWorld(true);
  const point = new THREE.Vector3();
  let radiusSquared = 0;
  model.traverse((/** @type {any} */ object) => {
    const positions = object.isMesh && object.geometry && object.geometry.attributes.position;
    if (!positions) return;
    for (let index = 0; index < positions.count; index++) {
      point.fromBufferAttribute(positions, index).applyMatrix4(object.matrixWorld);
      radiusSquared = Math.max(radiusSquared, point.lengthSq());
    }
  });
  return Math.max(Math.sqrt(radiusSquared), 0.01);
}

/**
 * Apply the current turn and zoom to the pivot and the camera, and ask for a frame.
 *
 * @returns {void}
 */
function updateView() {
  if (!current) return;
  pivot.quaternion.set(...current.orientation);
  inspectCamera.aspect = innerWidth / Math.max(innerHeight, 1);
  const radius = current.radius || 0.5;
  const distance = cameraDistance(fitDistance(radius, FOV_DEG, inspectCamera.aspect), current.zoom);
  inspectCamera.position.set(0, 0, distance);
  inspectCamera.near = Math.max(0.005, distance / 200);
  inspectCamera.far = distance + radius * 4;
  inspectCamera.lookAt(0, 0, 0);
  inspectCamera.updateProjectionMatrix();
  needsRender = true;
}

/**
 * Back to the start view: turned as on the pedestal, the whole sculpture in view.
 *
 * @returns {void}
 */
function resetView() {
  if (!current) return;
  const start = startView(current.rotationDeg);
  current.orientation = start.orientation;
  current.zoom = start.zoom;
  updateView();
}

/**
 * Put the model in the pivot once it is ready.
 *
 * @param {Inspection} inspection The view it was loaded for.
 * @param {any} model THREE.Object3D, normalized and centered.
 * @param {boolean} owned Parsed here, so freed on close.
 * @param {HTMLElement} status The loading line, hidden now.
 * @returns {void}
 */
function showModel(inspection, model, owned, status) {
  if (current !== inspection) {
    // Closed (or another work opened) while loading.
    if (owned) disposeModel(model);
    return;
  }
  inspection.model = model;
  inspection.ownsModel = owned;
  pivot.add(model);
  inspection.radius = boundingRadius(model);
  // Hidden, not removed: a clone arrives before the overlay has even inserted the line.
  status.hidden = true;
  updateView();
}

/**
 * Wire the gestures on the stage: one pointer turns, two pinch and twist, the wheel zooms, and a
 * double tap resets.
 *
 * @param {HTMLElement} stage The element over the canvas that takes the gestures.
 * @param {Inspection} inspection The view the gestures belong to.
 * @returns {void}
 */
function wireGestures(stage, inspection) {
  const pointers = inspection.pointers;
  stage.addEventListener('pointerdown', (event) => {
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    inspection.press = pointers.size === 1 ? { x: event.clientX, y: event.clientY, moved: false } : null;
  });
  stage.addEventListener('pointermove', (event) => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY };
    if (pointers.size === 1) {
      const press = inspection.press;
      if (press && Math.hypot(now.x - press.x, now.y - press.y) > TAP_MOVE_PX) press.moved = true;
      if (press && !press.moved) return; // still a tap; do not wobble the sculpture
      inspection.orientation = dragRotation(inspection.orientation, now.x - before.x, now.y - before.y);
    } else {
      // Two fingers: the first two down. Only the moving one changed since the last event.
      const [firstId, secondId] = [...pointers.keys()];
      const otherId = event.pointerId === firstId ? secondId : firstId;
      const other = /** @type {{x: number, y: number}} */ (pointers.get(otherId));
      if (event.pointerId !== firstId && event.pointerId !== secondId) return;
      // Measured from the still finger to the moving one. Which finger moves does not change the
      // sign: a line and its reverse turn by the same angle.
      const change = twoFingerChange(other, before, other, now);
      inspection.zoom = pinchZoom(inspection.zoom, change.scale);
      inspection.orientation = rollRotation(inspection.orientation, change.twist);
    }
    pointers.set(event.pointerId, now);
    updateView();
  });
  /**
   * A pointer left the stage: a short press without movement is a tap (two make a reset).
   *
   * @param {PointerEvent} event Pointer event.
   * @returns {void}
   */
  const release = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    const press = inspection.press;
    if (event.type === 'pointerup' && press && !press.moved && pointers.size === 0) {
      const tap = { time: event.timeStamp, x: event.clientX, y: event.clientY };
      if (isDoubleTap(inspection.lastTap, tap)) {
        inspection.lastTap = null;
        resetView();
      } else {
        inspection.lastTap = tap;
      }
    }
    inspection.press = null;
  };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      inspection.zoom = wheelZoom(inspection.zoom, event.deltaY);
      updateView();
    },
    { passive: false },
  );
}

/**
 * Start the closer look at a sculpture. Builds the stage and starts loading the model.
 *
 * @param {Work} work Model work.
 * @param {number[]|undefined} rotationDeg The pedestal's model rotation `r`, degrees.
 * @returns {Node[]} Elements for the overlay: the gesture stage, the loading line, the reset button.
 * Side effects: adds `sculpture-open` to <body> (raises the canvas), may read the model file.
 */
export function openSculptureView(work, rotationDeg) {
  closeSculptureView();
  const stage = el('div', { className: 'wv-stage', attrs: { 'aria-label': 'גררו לסיבוב, צבטו להגדלה' } });
  const status = el('p', { className: 'm wv-status', text: 'טוען…' });
  const resetButton = el('button', { className: 'wv-reset', text: '⟲ איפוס', on: { click: resetView } });
  /**
   * The window changed size: new aspect and fit, and the cleared canvas needs drawing again.
   *
   * @returns {void}
   */
  const onResize = () => updateView();
  addEventListener('resize', onResize);
  /** @type {Inspection} */
  const inspection = {
    work,
    rotationDeg,
    ...startView(rotationDeg),
    radius: 0,
    model: null,
    ownsModel: false,
    pointers: new Map(),
    press: null,
    lastTap: null,
    detach: () => removeEventListener('resize', onResize),
  };
  current = inspection;
  // Same reflections as in the gallery (medium and high quality), so the model looks the same.
  inspectScene.environment = galleryScene.environment;
  document.body.classList.add('sculpture-open');
  wireGestures(stage, inspection);
  updateView();

  const parsed = loadedModel(work.id);
  if (parsed) {
    // A clone shares geometry and materials with the gallery's copy: no extra memory.
    showModel(inspection, parsed.clone(true), false, status);
  } else {
    modelBytes(work)
      .then(parseModel)
      .then(
        (model) => showModel(inspection, model, true, status),
        (err) => {
          console.warn('Sculpture not loaded for the closer look', work.id, err);
          if (current === inspection) status.textContent = 'הפסל לא נטען. בדקו את החיבור ונסו שוב.';
        },
      );
  }
  return [stage, status, resetButton];
}

/**
 * End the closer look and free what it made. Safe to call when nothing is open.
 *
 * @returns {void}
 * Side effects: removes `sculpture-open` from <body>; the gallery starts drawing again.
 */
export function closeSculptureView() {
  if (!current) return;
  const { model, ownsModel, detach } = current;
  current = null;
  detach();
  if (model) {
    pivot.remove(model);
    // A clone's geometry and materials belong to the gallery; only a model parsed here is freed.
    if (ownsModel) disposeModel(model);
  }
  inspectScene.environment = null;
  needsRender = false;
  document.body.classList.remove('sculpture-open');
}

/**
 * Called every animation frame by main.js instead of drawing the gallery while a sculpture is open.
 *
 * @returns {boolean} True when the closer look is open (the gallery must not draw or move).
 * Side effects: draws into the gallery's canvas when something changed.
 */
export function renderSculptureFrame() {
  if (!current) return false;
  if (needsRender) {
    needsRender = false;
    renderCount++;
    renderer.render(inspectScene, inspectCamera);
  }
  return true;
}

/**
 * The state of the closer look, for the browser tests (tests/sculpture.py through test-hooks.js).
 *
 * @returns {{open: boolean, loaded: boolean, orientation: number[]|null, zoom: number, distance: number, fitDistance: number, renders: number}}
 *   Copy of the current view.
 */
export function sculptureViewInfo() {
  const radius = current ? current.radius || 0.5 : 0;
  return {
    open: !!current,
    loaded: !!(current && current.model),
    orientation: current ? [...current.orientation] : null,
    zoom: current ? current.zoom : 0,
    distance: current ? inspectCamera.position.z : 0,
    fitDistance: current ? fitDistance(radius, FOV_DEG, inspectCamera.aspect) : 0,
    renders: renderCount,
  };
}
