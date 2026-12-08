// @ts-check
/**
 * @file Artworks and pedestals in 3D: framed images with a mat and a wall label, the fake
 * shadow and light glow around frames, pedestals with their contact shadow, and GLB models.
 *
 * Owns: everything in world.dynamicGroup, the image texture cache and the parsed-model cache.
 * Must not: change saved state (except reading it) or build walls.
 * Depends on: global THREE and THREE.GLTFLoader, state.js, world.js, textures.js.
 */

import { session, state } from './state.js';
import { frameShadowTexture, makeCanvas, pedestalShadowTexture, wallGlowTexture } from './textures.js';
import { clearGroup, dynamicGroup } from './world.js';

/** @typedef {import('./state.js').Artwork} Artwork */
/** @typedef {import('./state.js').Pedestal} Pedestal */
/** @typedef {import('./state.js').Work} Work */

/** Default pedestal height, meters. */
export const DEFAULT_PEDESTAL_HEIGHT_M = 1.1;
/** Pedestal footprint side, meters. Collision uses the same 0.8 m (layout.js). */
const PEDESTAL_SIZE_M = 0.8;
/** Frame molding width, meters. */
const FRAME_WIDTH_M = 0.035;

const frameMaterial = new THREE.MeshStandardMaterial({ color: '#2a1a10', roughness: 0.55, envMapIntensity: 0.5 });
const matMaterial = new THREE.MeshStandardMaterial({ color: '#f2eee6', roughness: 0.9 });
const pedestalMaterial = new THREE.MeshStandardMaterial({ color: '#ece7dd', roughness: 0.7, envMapIntensity: 0.4 });

/** @type {Record<string, any>} Image textures by work id. Kept across rebuilds. */
const imageTextureCache = {};
/** @type {Record<string, any>} Parsed and normalized GLB models by work id; cloned for each pedestal. */
const modelCache = {};
/** @type {Record<string, any>} Pedestal groups in the scene by pedestal id. */
const pedestalGroups = {};

/**
 * The texture of an image work, loaded on first use.
 *
 * @param {Work} work Image work.
 * @returns {any} THREE.Texture.
 */
function getImageTexture(work) {
  if (!imageTextureCache[work.id]) {
    const texture = new THREE.TextureLoader().load(work.d);
    texture.encoding = THREE.sRGBEncoding;
    texture.anisotropy = 4;
    imageTextureCache[work.id] = texture;
  }
  return imageTextureCache[work.id];
}

/**
 * The small museum label beside a frame: name in bold, year below. Drawn as text on a canvas,
 * so names never reach the page as HTML.
 *
 * @param {Work} work The work.
 * @returns {any} THREE.Mesh, 30 x 11.2 cm.
 */
function makeLabel(work) {
  const canvas = makeCanvas(256, 96, (g, width, height) => {
    g.fillStyle = '#f3eee4';
    g.fillRect(0, 0, width, height);
    g.strokeStyle = '#00000030';
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, width - 3, height - 3);
    g.fillStyle = '#2a2018';
    g.direction = 'rtl';
    g.textAlign = 'center';
    g.font = 'bold 30px system-ui,Arial,sans-serif';
    g.fillText(String(work.n || '').slice(0, 30), width / 2, work.y ? 42 : 58, width - 24);
    if (work.y) {
      g.font = '22px system-ui,Arial,sans-serif';
      g.fillStyle = '#5a4a3a';
      g.fillText(String(work.y).slice(0, 26), width / 2, 78, width - 24);
    }
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.encoding = THREE.sRGBEncoding;
  texture.userData = { own: 1 };
  return new THREE.Mesh(
    new THREE.PlaneGeometry(0.3, 0.112),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }),
  );
}

/**
 * Build one hung artwork: frame, mat, image, label, and at medium quality or above a soft
 * shadow and a light glow on the wall. The image is unlit with tone mapping off so colors stay true.
 * Missing or non-image works are skipped.
 *
 * @param {Artwork} art Artwork to build.
 * @returns {void}
 */
function addArtwork(art) {
  const work = state.w.find((candidate) => candidate.id === art.w);
  if (!work || work.t !== 'i') return;
  const imageHeight = art.h;
  const imageWidth = imageHeight * (work.r || 1);
  const matWidth = Math.max(0.04, imageHeight * 0.07);
  const outerWidth = imageWidth + 2 * (matWidth + FRAME_WIDTH_M);
  const outerHeight = imageHeight + 2 * (matWidth + FRAME_WIDTH_M);
  const group = new THREE.Group();
  const pickData = { k: 'art', id: art.id };

  const frame = new THREE.Mesh(new THREE.BoxGeometry(outerWidth, outerHeight, 0.05), frameMaterial);
  frame.userData = pickData;
  frame.castShadow = true;
  const mat = new THREE.Mesh(
    new THREE.PlaneGeometry(imageWidth + 2 * matWidth, imageHeight + 2 * matWidth),
    matMaterial,
  );
  mat.position.z = 0.027;
  mat.userData = pickData;
  const image = new THREE.Mesh(
    new THREE.PlaneGeometry(imageWidth, imageHeight),
    new THREE.MeshBasicMaterial({ map: getImageTexture(work), toneMapped: false }),
  );
  image.position.z = 0.029;
  image.userData = pickData;
  group.add(frame, mat, image);

  const label = makeLabel(work);
  label.position.set(outerWidth / 2 + 0.22, -outerHeight / 2 + 0.08, 0.004);
  group.add(label);

  if (state.q >= 1) {
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(outerWidth * 1.16, outerHeight * 1.16),
      new THREE.MeshBasicMaterial({
        map: frameShadowTexture,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    shadow.position.set(0, -0.045, -0.026);
    group.add(shadow);
    const glowWidth = outerWidth * 2.3;
    const glowHeight = outerHeight * 1.5 + 0.6;
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(glowWidth, glowHeight),
      new THREE.MeshBasicMaterial({
        map: wallGlowTexture,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.55,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    );
    glow.position.set(0, outerHeight / 2 - 0.05, -0.025);
    group.add(glow);
  }
  // The group's +z faces the wall normal, so it looks into the room.
  group.position.set(art.p[0], art.p[1], art.p[2]);
  group.lookAt(art.p[0] + art.n[0], art.p[1] + art.n[1], art.p[2] + art.n[2]);
  dynamicGroup.add(group);
}

/**
 * Get a model, parsing the GLB on first use. The model is scaled to fit a 1 m cube and centered.
 * Parsing is async; errors are ignored (the pedestal just stays empty).
 *
 * @param {Work} work Model work (d is an ArrayBuffer).
 * @param {(model: any) => void} onReady Receives a fresh clone of the model.
 * @returns {void}
 */
function loadModel(work, onReady) {
  if (modelCache[work.id]) {
    onReady(modelCache[work.id].clone(true));
    return;
  }
  // slice(0): the loader may detach the buffer; the saved copy must stay intact.
  new THREE.GLTFLoader().parse(
    work.d.slice(0),
    '',
    (/** @type {any} */ gltf) => {
      const model = gltf.scene;
      const bounds = new THREE.Box3().setFromObject(model);
      const size = bounds.getSize(new THREE.Vector3());
      const scale = 1 / Math.max(size.x, size.y, size.z, 0.001);
      const center = bounds.getCenter(new THREE.Vector3());
      model.scale.setScalar(scale);
      model.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
      const wrapper = new THREE.Group();
      wrapper.add(model);
      modelCache[work.id] = wrapper;
      onReady(wrapper.clone(true));
    },
    () => {},
  );
}

/**
 * Build one pedestal and, if it carries a model, load and place the model on top.
 * A lifted pedestal is not drawn.
 *
 * @param {Pedestal} pedestal Pedestal to build.
 * @returns {void}
 */
function addPedestal(pedestal) {
  if (pedestal.id === session.carriedPedestalId) return;
  const group = new THREE.Group();
  const height = pedestal.ph || DEFAULT_PEDESTAL_HEIGHT_M;
  const pickData = { k: 'ped', id: pedestal.id };
  const body = new THREE.Mesh(new THREE.BoxGeometry(PEDESTAL_SIZE_M, height, PEDESTAL_SIZE_M), pedestalMaterial);
  body.position.y = height / 2;
  body.castShadow = body.receiveShadow = true;
  body.userData = pickData;
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.04, 0.86), pedestalMaterial);
  cap.position.y = height + 0.02;
  cap.castShadow = cap.receiveShadow = true;
  cap.userData = pickData;
  group.add(body, cap);
  if (state.q >= 1) {
    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.8, 2.8),
      new THREE.MeshBasicMaterial({
        map: pedestalShadowTexture,
        transparent: true,
        depthWrite: false,
        opacity: 0.75,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.006;
    group.add(contactShadow);
  }
  group.position.set(pedestal.x, 0, pedestal.z);
  dynamicGroup.add(group);
  pedestalGroups[pedestal.id] = group;
  const work = pedestal.m && state.w.find((candidate) => candidate.id === pedestal.m);
  if (work) {
    loadModel(work, (model) => {
      model.traverse((/** @type {any} */ child) => {
        if (child.isMesh) child.castShadow = child.receiveShadow = true;
      });
      group.userData.model = model;
      group.add(model);
      applyModelTransform(pedestal);
    });
  }
}

/**
 * Apply a pedestal's model rotation (degrees) and scale, then set it down on the pedestal top.
 *
 * @param {Pedestal} pedestal The pedestal.
 * @returns {void}
 */
export function applyModelTransform(pedestal) {
  const group = pedestalGroups[pedestal.id];
  const model = group && group.userData.model;
  if (!model) return;
  const [rx, ry, rz] = (pedestal.r || [0, 0, 0]).map((degrees) => (degrees * Math.PI) / 180);
  model.rotation.set(rx, ry, rz);
  model.scale.setScalar(pedestal.s || 1);
  model.position.set(0, 0, 0);
  group.updateMatrixWorld(true);
  // Rest the lowest point of the rotated model on the cap (4 cm above the body).
  const bounds = new THREE.Box3().setFromObject(model);
  model.position.y = (pedestal.ph || DEFAULT_PEDESTAL_HEIGHT_M) + 0.04 - bounds.min.y;
}

/**
 * Rebuild one pedestal (after its height changed).
 *
 * @param {Pedestal} pedestal The pedestal.
 * @returns {void}
 */
export function rebuildPedestal(pedestal) {
  const group = pedestalGroups[pedestal.id];
  if (group) {
    clearGroup(group);
    dynamicGroup.remove(group);
    delete pedestalGroups[pedestal.id];
  }
  addPedestal(pedestal);
}

/**
 * Rebuild all artworks and pedestals from state. Pedestals first, then artworks.
 *
 * @returns {void}
 */
export function rebuildArtworks() {
  clearGroup(dynamicGroup);
  for (const id of Object.keys(pedestalGroups)) delete pedestalGroups[id];
  state.p.forEach(addPedestal);
  state.a.forEach(addArtwork);
}
