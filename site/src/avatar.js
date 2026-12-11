// @ts-check
/**
 * @file The third-person figure (Phase 9): loads the chosen figure, plays its idle, walk and run
 * clips by the speed the player really moved, turns it toward where it walks, fades it when the
 * camera comes close, and the "🧍 דמות" picker.
 *
 * Owns: the figure list, the loaded figures (one parse each, kept for the session), the visitor's
 * choice in localStorage (`gal.avatar`), the picker panel.
 * Must not: change saved gallery state; the choice is this device's own and goes to no database.
 * Depends on: global THREE and THREE.GLTFLoader, gait.js, world.js (the avatar group), panels.js, dom.js.
 *
 * Until a figure is ready, and if its file fails to load, the simple figure built in world.js
 * shows; a failure only writes a console warning. First person never downloads a figure.
 */

import { byId, el } from './dom.js';
import { FIGURE_HEIGHT_M, figureOpacity, gaitWeights, playbackRates, turnToward } from './gait.js';
import { closePanels, showPanel } from './panels.js';
import { avatar } from './world.js';

/**
 * @typedef {object} FigureInfo
 * @property {string} id File name in site/assets/avatar without the extension; the stored choice.
 * @property {string} name Hebrew name shown in the picker.
 */

/** The figures a visitor can choose; the first is the default. Files: site/assets/avatar/<id>.glb and <id>.png. */
export const FIGURES = /** @type {FigureInfo[]} */ ([
  { id: 'knight', name: 'אביר' },
  { id: 'casual', name: 'יומיומי' },
  { id: 'worker', name: 'פועל' },
  { id: 'suit', name: 'בחליפה' },
  { id: 'doctor', name: 'רופא צעיר' },
]);
/** localStorage key of the visitor's choice. */
const CHOICE_KEY = 'gal.avatar';
/** Folder of the figure files, relative to index.html. */
const ASSET_DIR = 'assets/avatar/';
/** The highest bone is the neck of these big-headed figures; the head adds about 55% to its height. */
const HEAD_ABOVE_TOP_BONE = 1.55;
/** Clip names inside every figure file. */
const CLIPS = /** @type {const} */ (['Idle', 'Walk', 'Run']);

/**
 * @typedef {object} LoadedFigure
 * @property {any} root Scaled scene of the figure (THREE.Group).
 * @property {any} mixer THREE.AnimationMixer.
 * @property {{idle: any, walk: any, run: any}} actions The three clip actions, all playing, weighted.
 * @property {any[]} materials The figure's materials, for fading.
 * @property {number} opacity Opacity currently applied.
 */

/** @type {Map<string, LoadedFigure>} Figures parsed this session, by id. */
const loaded = new Map();
/** @type {Set<string>} Figures being downloaded, by id. */
const loading = new Set();
/** @type {string} Figure in use. */
let currentId = readChoice();
/** @type {any[]} The simple figure's meshes from world.js, hidden once a real figure shows. */
const fallbackParts = [...avatar.children];
/** The figure's heading, radians (it turns toward its walking direction, not with the camera). */
let heading = 0;
/** @type {any} Shared loader, made on first use. */
let loader = null;
/** Last values, for tests and the picker (see avatarInfo). */
const last = { weights: { idle: 1, walk: 0, run: 0 }, rates: { idle: 1, walk: 1, run: 1 }, opacity: 1 };

/**
 * The stored choice, or the default if missing, unknown or unreadable.
 *
 * @returns {string} A figure id from FIGURES.
 */
function readChoice() {
  try {
    const stored = localStorage.getItem(CHOICE_KEY);
    if (FIGURES.some((figure) => figure.id === stored)) return /** @type {string} */ (stored);
  } catch {
    // Storage can be blocked (private mode); the default figure is fine then.
  }
  return FIGURES[0].id;
}

/**
 * Download and parse a figure once. Side effects: network, adds the figure to the avatar group
 * (hidden until it is the current one).
 *
 * @param {string} id Figure id.
 * @returns {void}
 */
function loadFigure(id) {
  if (loaded.has(id) || loading.has(id)) return;
  loading.add(id);
  if (!loader) loader = new THREE.GLTFLoader();
  loader.load(
    ASSET_DIR + id + '.glb',
    (/** @type {any} */ gltf) => {
      loading.delete(id);
      loaded.set(id, setUpFigure(gltf));
      showCurrent();
    },
    undefined,
    (/** @type {any} */ error) => {
      loading.delete(id);
      console.warn('Figure did not load; keeping the simple figure:', id, error);
    },
  );
}

/**
 * Scale a parsed figure to FIGURE_HEIGHT_M, start its three clips at zero weight and collect its
 * materials. The size comes from the bones: in a quantized skinned mesh the geometry's bounding
 * box is meaningless (positions are normalized to -1..1).
 *
 * @param {any} gltf Parsed glTF from THREE.GLTFLoader.
 * @returns {LoadedFigure} The figure, not yet visible.
 */
function setUpFigure(gltf) {
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  let topBone = 0;
  const point = new THREE.Vector3();
  /** @type {any[]} */
  const materials = [];
  root.traverse((/** @type {any} */ node) => {
    if (node.isBone) topBone = Math.max(topBone, node.getWorldPosition(point).y);
    if (node.isMesh) {
      // Skinned meshes move away from their bind-pose bounds; never cull them by those bounds.
      node.frustumCulled = false;
      node.castShadow = true;
      for (const material of [].concat(node.material)) if (!materials.includes(material)) materials.push(material);
    }
  });
  root.scale.setScalar(FIGURE_HEIGHT_M / (topBone * HEAD_ABOVE_TOP_BONE || 1));
  root.visible = false;
  avatar.add(root);
  const mixer = new THREE.AnimationMixer(root);
  const [idle, walk, run] = CLIPS.map((name) => {
    const clip = gltf.animations.find((/** @type {any} */ candidate) => candidate.name === name);
    const action = mixer.clipAction(clip);
    action.setEffectiveWeight(0);
    action.play();
    return action;
  });
  idle.setEffectiveWeight(1);
  return { root, mixer, actions: { idle, walk, run }, materials, opacity: 1 };
}

/**
 * Show the current figure if it is loaded, else the simple one.
 *
 * @returns {void}
 */
function showCurrent() {
  const figure = loaded.get(currentId);
  for (const [id, other] of loaded) other.root.visible = id === currentId;
  for (const part of fallbackParts) part.visible = !figure;
}

/**
 * Called when the view switches to third person: start loading the chosen figure.
 *
 * @returns {void}
 */
export function prepareAvatar() {
  loadFigure(currentId);
  showCurrent();
}

/**
 * Swap to another figure at once, keeping place, heading and motion, and remember the choice.
 * Side effects: localStorage, network if the figure is new.
 *
 * @param {string} id Figure id from FIGURES.
 * @returns {void}
 */
export function chooseAvatar(id) {
  if (!FIGURES.some((figure) => figure.id === id)) return;
  currentId = id;
  try {
    localStorage.setItem(CHOICE_KEY, id);
  } catch {
    // Not remembered on this device; the figure still changes for this visit.
  }
  loadFigure(id);
  showCurrent();
}

/**
 * Advance the figure one frame. Call only in third person, after the player moved.
 *
 * @param {number} dt Frame time, seconds.
 * @param {{x: number, z: number}} velocity Velocity the player really moved this frame, m/s.
 * @param {{walk: number, run: number}} speeds Walking and running speeds of this view, m/s.
 * @param {number} cameraDistance Horizontal camera to figure distance, meters.
 * @returns {void}
 */
export function updateAvatar(dt, velocity, speeds, cameraDistance) {
  const speed = Math.hypot(velocity.x, velocity.z);
  // Heading 0 faces +z; atan2(x, z) turns a velocity into that heading.
  if (speed > 0.05) heading = turnToward(heading, Math.atan2(velocity.x, velocity.z), dt);
  avatar.rotation.y = heading;
  const figure = loaded.get(currentId);
  if (!figure) return;
  const weights = gaitWeights(speed, speeds.walk, speeds.run);
  const rates = playbackRates(speed);
  for (const key of /** @type {const} */ (['idle', 'walk', 'run'])) {
    figure.actions[key].setEffectiveWeight(weights[key]);
    figure.actions[key].setEffectiveTimeScale(rates[key]);
  }
  figure.mixer.update(dt);
  const opacity = figureOpacity(cameraDistance);
  if (opacity !== figure.opacity) {
    figure.opacity = opacity;
    for (const material of figure.materials) {
      material.transparent = opacity < 1;
      material.opacity = opacity;
      material.depthWrite = opacity === 1;
      material.needsUpdate = true;
    }
  }
  last.weights = weights;
  last.rates = rates;
  last.opacity = opacity;
}

/**
 * Open the figure picker in the menu panel: a preview picture and a Hebrew name per figure.
 * Escape or a tap on the 3D view closes it.
 *
 * @returns {void}
 */
export function openAvatarPicker() {
  const choices = FIGURES.map((figure) =>
    el(
      'button',
      {
        className: figure.id === currentId ? 'fig on' : 'fig',
        attrs: { 'aria-pressed': String(figure.id === currentId), 'data-figure': figure.id },
        on: {
          click: () => {
            chooseAvatar(figure.id);
            closePanels();
          },
        },
      },
      [el('img', { attrs: { src: ASSET_DIR + figure.id + '.png', alt: '', width: 100, height: 130 } }), figure.name],
    ),
  );
  showPanel([el('b', { text: '🧍 בחירת דמות' }), el('div', { className: 'figs' }, choices)]);
  /**
   * Close on Escape or a tap on the 3D view, once.
   *
   * @param {Event} event Key or pointer event.
   * @returns {void}
   */
  const close = (event) => {
    if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
    closePanels();
    removeEventListener('keydown', close);
    byId('c3').removeEventListener('pointerdown', close);
  };
  addEventListener('keydown', close);
  byId('c3').addEventListener('pointerdown', close);
}

/**
 * State of the figure for tests (test-hooks.js `AV`).
 *
 * @returns {{id: string, ready: boolean, fallback: boolean, loaded: string[], weights: object, rates: object, opacity: number, heading: number}}
 *   Current figure, whether the simple figure shows, what is loaded, last clip weights and rates, opacity.
 */
export function avatarInfo() {
  return {
    id: currentId,
    ready: loaded.has(currentId),
    fallback: fallbackParts.some((part) => part.visible),
    loaded: [...loaded.keys()],
    weights: last.weights,
    rates: last.rates,
    opacity: last.opacity,
    heading,
  };
}
