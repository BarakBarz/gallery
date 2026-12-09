// @ts-check
/**
 * @file Artworks and pedestals in 3D: framed images with a mat and a wall label, the fake
 * shadow and light glow around frames, pedestals with their contact shadow, and GLB models.
 *
 * Owns: everything in world.dynamicGroup, the image texture cache and the parsed-model cache,
 * and what is loaded where the visitor walks (`updateStreaming`).
 * Must not: change saved state (except reading it) or build walls.
 * Depends on: global THREE, THREE.GLTFLoader, THREE.DRACOLoader and MeshoptDecoder (optional), state.js, world.js, textures.js, layout.js, hang.js, media.js.
 *
 * Loading by distance: sculptures (GLB scans, about 5 MB each) are downloaded and parsed only
 * for rooms within LOAD_DISTANCE_M of the visitor, and freed again beyond KEEP_DISTANCE_M. Images
 * show their 400 px thumbnail everywhere and switch to the full image the same way (in local-only
 * mode there is no separate thumbnail, so they are always full). This saves the monthly download
 * budget and keeps phone memory low; files already downloaded come back from the device cache.
 */

import { frameOuterSize, matWidth as matWidthFor } from './hang.js';
import { roomIdsWithin } from './layout.js';
import { fullImageUrl, hasThumbnail, modelBytes, thumbnailUrl } from './media.js';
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
/** Load sculptures and full-size images for rooms this close to the visitor, meters (0 = inside). */
export const LOAD_DISTANCE_M = 5;
/** Free them only beyond this distance. The gap stops reloading when walking along a boundary. */
export const KEEP_DISTANCE_M = 15;
/** Wait before trying a failed download again, milliseconds. */
const RETRY_AFTER_MS = 30000;

const frameMaterial = new THREE.MeshStandardMaterial({ color: '#2a1a10', roughness: 0.55, envMapIntensity: 0.5 });
const matMaterial = new THREE.MeshStandardMaterial({ color: '#f2eee6', roughness: 0.9 });
/** Opacity of an artwork lifted for moving (Phase 6): visible, but clearly not hanging. */
const LIFTED_OPACITY = 0.45;
/** See-through versions of the shared frame and mat materials, made once and reused. */
const liftedFrameMaterial = seeThrough(frameMaterial.clone());
const liftedMatMaterial = seeThrough(matMaterial.clone());
const pedestalMaterial = new THREE.MeshStandardMaterial({ color: '#ece7dd', roughness: 0.7, envMapIntensity: 0.4 });

/**
 * Make a material see-through for a lifted artwork.
 *
 * @param {any} material THREE.Material owned by one artwork (or a clone of a shared one).
 * @returns {any} The same material.
 */
function seeThrough(material) {
  material.transparent = true;
  material.opacity = LIFTED_OPACITY;
  material.depthWrite = false;
  return material;
}

/**
 * Textures of one image work. `full` is the thumbnail itself when there is no separate thumbnail.
 *
 * @typedef {object} ImageEntry
 * @property {any} thumb THREE.Texture of the thumbnail.
 * @property {any} full THREE.Texture of the full image, or null while not loaded.
 * @property {boolean} loadingFull A full-image download is running.
 * @property {number} retryAt Do not try the full image again before this time (performance.now ms).
 * @property {Set<any>} materials Image materials showing this work, to swap their map.
 */

/** @type {Map<string, ImageEntry>} Image textures by work id. Kept across rebuilds. */
const imageEntries = new Map();
/** @type {Record<string, any>} Parsed and normalized GLB models by work id; cloned for each pedestal. */
const modelCache = {};
/** @type {Map<string, Promise<void>>} Model downloads and parses in progress, by work id. */
const modelLoads = new Map();
/** @type {Record<string, number>} Do not try a failed model again before this time, by work id. */
const modelRetryAt = {};
/** @type {Record<string, any>} Pedestal groups in the scene by pedestal id. */
const pedestalGroups = {};

/**
 * An empty texture set up for artwork images; its picture arrives later.
 *
 * @returns {any} THREE.Texture.
 */
function newImageTexture() {
  const texture = new THREE.Texture();
  texture.encoding = THREE.sRGBEncoding;
  texture.anisotropy = 4;
  return texture;
}

/**
 * Load a picture into a texture.
 *
 * @param {any} texture THREE.Texture to fill.
 * @param {string} url data:, blob: or http(s) URL.
 * @param {(ok: boolean) => void} done Called once, after success or failure.
 * @returns {void}
 */
function loadInto(texture, url, done) {
  new THREE.ImageLoader().load(
    url,
    (/** @type {any} */ image) => {
      texture.image = image;
      texture.needsUpdate = true;
      done(true);
    },
    undefined,
    () => done(false),
  );
}

/**
 * The textures of an image work, created on first use with the thumbnail loading.
 *
 * @param {Work} work Image work.
 * @returns {ImageEntry} Its entry.
 */
function imageEntry(work) {
  let entry = imageEntries.get(work.id);
  if (!entry) {
    const thumb = newImageTexture();
    const created = {
      thumb,
      full: hasThumbnail(work) ? null : thumb,
      loadingFull: false,
      retryAt: 0,
      materials: new Set(),
    };
    entry = created;
    imageEntries.set(work.id, created);
    thumbnailUrl(work).then(
      (url) => loadInto(thumb, url, () => {}),
      (err) => {
        console.warn('Image not loaded', work.id, err);
        // Forget it, so the next rebuild tries again.
        if (imageEntries.get(work.id) === created) imageEntries.delete(work.id);
      },
    );
  }
  return entry;
}

/**
 * Start loading the full image of a work, then show it on every frame of that work.
 *
 * @param {Work} work Image work.
 * @param {ImageEntry} entry Its entry.
 * @returns {void}
 */
function loadFullImage(work, entry) {
  if (entry.full || entry.loadingFull || performance.now() < entry.retryAt) return;
  entry.loadingFull = true;
  const texture = newImageTexture();
  /**
   * Note a failure and allow a later retry.
   *
   * @param {any} err Why.
   * @returns {void}
   */
  const fail = (err) => {
    console.warn('Full image not loaded', work.id, err);
    entry.loadingFull = false;
    entry.retryAt = performance.now() + RETRY_AFTER_MS;
  };
  fullImageUrl(work).then(({ url, release }) => {
    loadInto(texture, url, (ok) => {
      release();
      if (!ok) return fail('decode');
      entry.loadingFull = false;
      if (imageEntries.get(work.id) !== entry) return texture.dispose();
      entry.full = texture;
      entry.materials.forEach((material) => (material.map = texture));
    });
  }, fail);
}

/**
 * Go back to the thumbnail and free the full image's memory.
 *
 * @param {ImageEntry} entry Entry of an image with a separate thumbnail.
 * @returns {void}
 */
function dropFullImage(entry) {
  if (!entry.full || entry.full === entry.thumb) return;
  entry.materials.forEach((material) => (material.map = entry.thumb));
  entry.full.dispose();
  entry.full = null;
}

/**
 * Free both textures of a work that is gone from the library.
 *
 * @param {ImageEntry} entry Entry to free.
 * @returns {void}
 */
function disposeImageEntry(entry) {
  if (entry.full && entry.full !== entry.thumb) entry.full.dispose();
  entry.thumb.dispose();
}

/**
 * A material showing a work's image: the full image if loaded, else the thumbnail. Unlit with
 * tone mapping off so colors stay true.
 *
 * @param {Work} work Image work.
 * @returns {any} THREE.MeshBasicMaterial, registered so its map can be swapped later.
 */
function imageMaterial(work) {
  const entry = imageEntry(work);
  const material = new THREE.MeshBasicMaterial({ map: entry.full || entry.thumb, toneMapped: false });
  entry.materials.add(material);
  return material;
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
  const matWidth = matWidthFor(imageHeight);
  const { width: outerWidth, height: outerHeight } = frameOuterSize(imageHeight, work.r || 1);
  const group = new THREE.Group();
  // A lifted artwork (being moved) is see-through, casts no shadow and cannot be picked, so a tap
  // on it reaches the wall behind and can hang it a little to the side.
  const lifted = art.id === session.carriedArtworkId;
  const pickData = lifted ? {} : { k: 'art', id: art.id };

  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(outerWidth, outerHeight, 0.05),
    lifted ? liftedFrameMaterial : frameMaterial,
  );
  frame.userData = pickData;
  frame.castShadow = true;
  const mat = new THREE.Mesh(
    new THREE.PlaneGeometry(imageWidth + 2 * matWidth, imageHeight + 2 * matWidth),
    lifted ? liftedMatMaterial : matMaterial,
  );
  mat.position.z = 0.027;
  mat.userData = pickData;
  const image = new THREE.Mesh(new THREE.PlaneGeometry(imageWidth, imageHeight), imageMaterial(work));
  if (lifted) seeThrough(image.material); // its own material, made for this frame
  image.position.z = 0.029;
  image.userData = pickData;
  group.add(frame, mat, image);

  const label = makeLabel(work);
  label.position.set(outerWidth / 2 + 0.22, -outerHeight / 2 + 0.08, 0.004);
  group.add(label);
  if (lifted) seeThrough(label.material);

  if (state.q >= 1 && !lifted) {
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

/** Where the Draco decoder (JS and WASM) is fetched from; same three.js version as the loader. */
const DRACO_DECODER_PATH = 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/libs/draco/';

/** @type {any} Shared GLTFLoader, made on first use. */
let sharedGltfLoader = null;

/**
 * The GLTFLoader, set up for compressed files. Scans and AI-made models (photo to 3D) are often
 * Draco or Meshopt compressed; without a decoder r128 rejects them and the pedestal stays empty.
 * One loader is shared so the Draco worker and its WASM download are made only once.
 *
 * @returns {any} THREE.GLTFLoader instance.
 */
function gltfLoader() {
  if (sharedGltfLoader) return sharedGltfLoader;
  sharedGltfLoader = new THREE.GLTFLoader();
  // The decoder scripts are optional: if the CDN failed, plain files still load.
  if (THREE.DRACOLoader) {
    const draco = new THREE.DRACOLoader();
    draco.setDecoderPath(DRACO_DECODER_PATH);
    sharedGltfLoader.setDRACOLoader(draco);
  }
  const meshopt = /** @type {any} */ (window).MeshoptDecoder;
  if (meshopt) sharedGltfLoader.setMeshoptDecoder(meshopt);
  return sharedGltfLoader;
}

/**
 * Parse GLB bytes. The model is scaled to fit a 1 m cube and centered in a wrapper group.
 * Also used by the closer look (sculpture-view.js) for a model not loaded in the gallery.
 *
 * @param {ArrayBuffer} bytes GLB file.
 * @returns {Promise<any>} THREE.Group holding the model.
 */
export function parseModel(bytes) {
  return new Promise((resolve, reject) => {
    gltfLoader().parse(
      bytes,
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
        resolve(wrapper);
      },
      reject,
    );
  });
}

/**
 * Download (or read from the device cache) and parse a model, then put it on every pedestal
 * that carries it. Errors leave the pedestals empty and allow a retry later.
 *
 * @param {Work} work Model work.
 * @returns {void}
 */
function loadModel(work) {
  if (modelCache[work.id] || modelLoads.has(work.id) || performance.now() < (modelRetryAt[work.id] || 0)) return;
  const load = modelBytes(work)
    .then(parseModel)
    .then((wrapper) => {
      modelCache[work.id] = wrapper;
      state.p.forEach((pedestal) => {
        const group = pedestalGroups[pedestal.id];
        if (pedestal.m === work.id && group && !group.userData.model) attachModel(pedestal, group);
      });
    })
    .catch((err) => {
      console.warn('Model not loaded', work.id, err);
      modelRetryAt[work.id] = performance.now() + RETRY_AFTER_MS;
    })
    .finally(() => modelLoads.delete(work.id));
  modelLoads.set(work.id, load);
}

/**
 * The parsed model of a work, if the gallery has it in memory now (loaded by distance).
 * Callers clone it and must not change or free it: the gallery owns it.
 *
 * @param {string} workId Model work id.
 * @returns {any} THREE.Group wrapper (normalized to a 1 m cube, centered), or null.
 */
export function loadedModel(workId) {
  return modelCache[workId] || null;
}

/**
 * Take a model off its pedestals and free its memory. The file stays in the device cache.
 *
 * @param {string} workId Model work id.
 * @returns {void}
 */
function unloadModel(workId) {
  const wrapper = modelCache[workId];
  delete modelCache[workId];
  Object.values(pedestalGroups).forEach((group) => {
    const model = group.userData.model;
    if (model && model.userData.workId === workId) {
      group.remove(model);
      group.userData.model = null;
    }
  });
  wrapper.traverse((/** @type {any} */ object) => {
    if (object.geometry) object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
    materials.forEach((/** @type {any} */ material) => {
      for (const value of Object.values(material)) if (value && value.isTexture) value.dispose();
      material.dispose();
    });
  });
}

/**
 * Put a clone of a loaded model on a pedestal.
 *
 * @param {Pedestal} pedestal The pedestal (its model must be in the cache).
 * @param {any} group The pedestal's THREE.Group.
 * @returns {void}
 */
function attachModel(pedestal, group) {
  const model = modelCache[/** @type {string} */ (pedestal.m)].clone(true);
  model.userData.workId = pedestal.m;
  model.traverse((/** @type {any} */ child) => {
    if (!child.isMesh) return;
    child.castShadow = child.receiveShadow = true;
    // A tap on the sculpture itself counts as a tap on its pedestal (closer look, menu).
    child.userData = { k: 'ped', id: pedestal.id };
  });
  group.userData.model = model;
  group.add(model);
  applyModelTransform(pedestal);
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
  // Models already in memory go on at once; others load when the visitor comes near (updateStreaming).
  if (pedestal.m && modelCache[pedestal.m]) attachModel(pedestal, group);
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
  updateStreaming();
}

/**
 * Rebuild all artworks and pedestals from state. Pedestals first, then artworks.
 *
 * @returns {void}
 */
export function rebuildArtworks() {
  clearGroup(dynamicGroup);
  for (const id of Object.keys(pedestalGroups)) delete pedestalGroups[id];
  const workIds = new Set(state.w.map((work) => work.id));
  for (const [id, entry] of imageEntries) {
    entry.materials.clear();
    if (!workIds.has(id)) {
      disposeImageEntry(entry);
      imageEntries.delete(id);
    }
  }
  state.p.forEach(addPedestal);
  state.a.forEach(addArtwork);
  updateStreaming();
}

/**
 * Load what is near the visitor and free what is far (see the file header). Cheap: call it
 * every half second or so, and after any rebuild.
 *
 * @returns {void}
 * Side effects: starts downloads, swaps image textures, adds or removes models.
 */
export function updateStreaming() {
  const { x, z } = session.player;
  const near = roomIdsWithin(state.L.rooms, x, z, LOAD_DISTANCE_M);
  const keep = roomIdsWithin(state.L.rooms, x, z, KEEP_DISTANCE_M);
  /** @type {Map<string, Work>} */
  const worksById = new Map(state.w.map((work) => [work.id, work]));

  const imagesNear = new Set();
  const imagesKept = new Set();
  for (const art of state.a) {
    if (near.has(art.rid)) imagesNear.add(art.w);
    if (keep.has(art.rid)) imagesKept.add(art.w);
  }
  for (const [id, entry] of imageEntries) {
    const work = worksById.get(id);
    if (work && imagesNear.has(id)) loadFullImage(work, entry);
    else if (!imagesKept.has(id)) dropFullImage(entry);
  }

  const modelsKept = new Set();
  for (const pedestal of state.p) {
    if (!pedestal.m) continue;
    if (keep.has(pedestal.rid)) modelsKept.add(pedestal.m);
    const work = worksById.get(pedestal.m);
    if (work && work.t === 'g' && near.has(pedestal.rid)) loadModel(work);
  }
  for (const id of Object.keys(modelCache)) if (!modelsKept.has(id)) unloadModel(id);
}
