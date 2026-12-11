// @ts-check
/**
 * @file The Three.js world: renderer, scene, camera, lights, environment reflections, and the
 * static building (walls, door frames, floors, ceilings, pillars) built from the layout.
 * Also the collision boxes and walkability checks that match those meshes.
 *
 * Owns: renderer, scene, camera, worldGroup (building), dynamicGroup (art and pedestals, filled by
 * artworks.js), the nail marker, the avatar, wallMeshes/floorMeshes (pick targets), collision boxes.
 * Must not: create UI or change saved state.
 * Depends on: global THREE (r128), state.js, layout.js, hang.js, textures.js, dom.js.
 */

import { byId } from './dom.js';
import { lintelFace, pillarFace, wallFace } from './hang.js';
import {
  DEFAULT_PILLAR_SIZE_M,
  PLAYER_MARGIN_M,
  WALL_THICKNESS_M,
  computeCollisionBoxes,
  computeGeometry,
  isWalkable,
  viewingSpot,
  wallExtent,
} from './layout.js';
import { session, state } from './state.js';
import { FLOOR_ROUGHNESS, FLOOR_TILE_SIZE_M, getFloorTexture } from './textures.js';

/** @typedef {import('./state.js').Room} Room */
/** @typedef {import('./layout.js').CollisionBox} CollisionBox */

/** Eye height in first person, meters. */
export const EYE_HEIGHT_M = 1.6;
/** Default wall color used for lintels above openings. */
const LINTEL_COLOR = '#f7f5f0';
/** Spacing between ceiling slats, meters. */
const SLAT_PITCH_M = 0.17;

export const renderer = new THREE.WebGLRenderer({ antialias: true, canvas: byId('c3') });
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

export const scene = new THREE.Scene();
scene.background = new THREE.Color('#1c1410');

// Far plane 120 m covers the largest layouts; near 0.1 m avoids clipping when close to a wall.
export const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 120);
camera.rotation.order = 'YXZ'; // yaw first, then pitch, so looking up never rolls the view

/**
 * Prefiltered environment map of a warm brown box with four bright ceiling panels. Gives walls,
 * floors and frames soft reflections at medium and high quality. Null if the GPU cannot make one.
 *
 * @type {any}
 */
const environmentTexture = (() => {
  try {
    const generator = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(30, 12, 30),
        new THREE.MeshBasicMaterial({ color: '#5b4636', side: THREE.BackSide }),
      ),
    );
    [
      [-8, 0],
      [8, 0],
      [0, 8],
      [0, -8],
    ].forEach(([x, z]) => {
      const panel = new THREE.Mesh(
        new THREE.PlaneGeometry(8, 2),
        // Color above 1 makes the panels emit HDR light into the reflections.
        new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 5.4, 4.6), side: THREE.DoubleSide }),
      );
      panel.rotation.x = Math.PI / 2;
      panel.position.set(x, 5.8, z);
      envScene.add(panel);
    });
    const texture = generator.fromScene(envScene, 0.03).texture;
    generator.dispose();
    return texture;
  } catch {
    return null;
  }
})();

scene.add(new THREE.HemisphereLight('#fff1de', '#7a5a3d', 0.55));

// A fixed pool of two spot lights and two fill lights, moved to the current and nearest room.
// Keeping the light count constant means shaders never recompile when walking between rooms.
const spotLights = [0, 1].map(() => {
  const spot = new THREE.SpotLight('#fff0dc', 1.2, 0, 1.2, 0.7, 1);
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.bias = -0.0005;
  spot.shadow.normalBias = 0.03;
  spot.shadow.camera.near = 0.3;
  spot.shadow.camera.far = 60;
  scene.add(spot, spot.target);
  return spot;
});
const fillLights = [0, 1].map(() => {
  const light = new THREE.PointLight('#ffe9cf', 0.5, 22, 1);
  scene.add(light);
  return light;
});

/** The building. Rebuilt from scratch by buildWorld. */
export const worldGroup = new THREE.Group();
/** Artworks and pedestals. Rebuilt by artworks.js. */
export const dynamicGroup = new THREE.Group();
scene.add(worldGroup, dynamicGroup);

/** Yellow dot showing where the next artwork or pedestal will go. */
export const nailMarker = new THREE.Mesh(
  new THREE.SphereGeometry(0.045),
  new THREE.MeshBasicMaterial({ color: '#ffcf5a' }),
);
nailMarker.visible = false;
scene.add(nailMarker);

/**
 * Third-person figure group. Holds the simple figure below (body, head, nose; the nose shows which
 * way it faces), shown until the chosen figure of avatar.js has loaded, or if it fails to load.
 */
export const avatar = new THREE.Group();
{
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.26, 0.9, 16),
    new THREE.MeshStandardMaterial({ color: '#c9873b' }),
  );
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 16, 12),
    new THREE.MeshStandardMaterial({ color: '#f1c9a5' }),
  );
  const nose = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.06, 0.1),
    new THREE.MeshStandardMaterial({ color: '#8a5a3a' }),
  );
  body.position.y = 0.55;
  head.position.y = 1.2;
  nose.position.set(0, 1.2, 0.19);
  avatar.add(body, head, nose);
}
avatar.visible = false;
scene.add(avatar);

/** @type {any[]} Wall, lintel and pillar meshes; targets for 3D picking. */
export const wallMeshes = [];
/** @type {any[]} Floor meshes; targets for 3D picking. */
export const floorMeshes = [];
/** @type {CollisionBox[]} Wall and pillar footprints, rebuilt with the walls. */
let collisionBoxes = [];

/** @type {Record<string, any>} One wall material per color. */
const wallMaterialCache = {};
const trimMaterial = new THREE.MeshStandardMaterial({ color: '#ece6da', roughness: 0.7, envMapIntensity: 0.3 });

/**
 * Shared matte material for a wall color.
 *
 * @param {string} color '#rrggbb'.
 * @returns {any} THREE.MeshStandardMaterial.
 */
function wallMaterial(color) {
  return (
    wallMaterialCache[color] ||
    (wallMaterialCache[color] = new THREE.MeshStandardMaterial({ color, roughness: 0.92, envMapIntensity: 0.25 }))
  );
}

/**
 * Add a box mesh to the building.
 *
 * @param {number} width Size along x, meters.
 * @param {number} height Size along y, meters.
 * @param {number} depth Size along z, meters.
 * @param {number} x Center, meters.
 * @param {number} y Center, meters.
 * @param {number} z Center, meters.
 * @param {any} material THREE material.
 * @param {boolean} [castShadow] Whether it casts shadows (walls do, trim does not).
 * @returns {any} The mesh, already added to worldGroup.
 */
function addBox(width, height, depth, x, y, z, material, castShadow = false) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  worldGroup.add(mesh);
  return mesh;
}

/**
 * Remove and free everything in a group. Textures are disposed only when marked `userData.own`,
 * because shared textures (floor bases, image textures) are reused across rebuilds.
 *
 * @param {any} group THREE.Group or Object3D.
 * @returns {void}
 */
export function clearGroup(group) {
  for (let i = group.children.length - 1; i >= 0; i--) {
    const child = group.children[i];
    child.traverse((/** @type {any} */ object) => {
      if (object.geometry) object.geometry.dispose();
      const material = object.material;
      if (material && material.map && material.map.userData && material.map.userData.own) material.map.dispose();
    });
    group.remove(child);
  }
}

/**
 * Move the pooled lights to the room the player is in and the next nearest room.
 * Called on rebuild and every 20 frames from the main loop.
 *
 * @returns {void}
 */
export function updateRoomLights() {
  const { x: playerX, z: playerZ } = session.player;
  const ranked = state.L.rooms
    .map((room) => ({
      room,
      inside:
        playerX >= room.x && playerX <= room.x + room.w && playerZ >= room.z && playerZ <= room.z + room.d ? 1 : 0,
      distance: Math.hypot(playerX - (room.x + room.w / 2), playerZ - (room.z + room.d / 2)),
    }))
    .sort((a, b) => b.inside - a.inside || a.distance - b.distance);
  [0, 1].forEach((i) => {
    const entry = ranked[i];
    const spot = spotLights[i];
    const fill = fillLights[i];
    if (!entry) {
      spot.intensity = 0;
      fill.intensity = 0;
      return;
    }
    const room = entry.room;
    const cx = room.x + room.w / 2;
    const cz = room.z + room.d / 2;
    const top = room.h - 0.3;
    spot.position.set(cx, top, cz);
    spot.target.position.set(cx, 0, cz);
    spot.target.updateMatrixWorld();
    // Cone wide enough to reach the room corners, capped below 90 degrees.
    spot.angle = Math.min(1.45, Math.atan2(Math.hypot(room.w, room.d) / 2, top) + 0.12);
    spot.intensity = room.k === 'cor' ? 0.9 : 1.2;
    fill.position.set(cx, room.h * 0.6, cz);
    fill.intensity = 0.5;
    fill.distance = Math.max(room.w, room.d) * 0.9 + 6;
  });
}

/**
 * Size the renderer and camera to the window.
 *
 * @returns {void}
 */
export function resizeRenderer() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}

/**
 * Apply the graphics quality: 0 low (pixel ratio 1, no reflections, no shadows),
 * 1 medium (reflections), 2 high (adds shadow maps). Forces material recompiles only when the
 * shadow or environment setting actually changed.
 *
 * @returns {void}
 */
export function applyQuality() {
  const quality = state.q;
  const shadows = quality >= 2;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, quality === 0 ? 1 : 2));
  const changed =
    renderer.shadowMap.enabled !== shadows || (scene.environment !== null) !== (quality >= 1 && !!environmentTexture);
  renderer.shadowMap.enabled = shadows;
  spotLights.forEach((spot) => (spot.castShadow = shadows));
  scene.environment = quality >= 1 ? environmentTexture : null;
  if (changed) {
    scene.traverse((/** @type {any} */ object) => {
      if (object.material) [].concat(object.material).forEach((/** @type {any} */ m) => (m.needsUpdate = true));
    });
  }
  resizeRenderer();
  const qualitySelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('qs'));
  if (qualitySelect) qualitySelect.value = String(quality);
}

/**
 * Build the mahogany slat ceiling of a room: a dark backing plane and instanced slats running
 * along the room's long side, each with a slightly different color.
 *
 * @param {Room} room The room.
 * @param {number} cx Room center x, meters.
 * @param {number} cz Room center z, meters.
 * @returns {void}
 */
function addSlatCeiling(room, cx, cz) {
  const backing = new THREE.Mesh(
    new THREE.PlaneGeometry(room.w, room.d),
    new THREE.MeshBasicMaterial({ color: '#120704' }),
  );
  backing.rotation.x = Math.PI / 2;
  backing.position.set(cx, room.h - 0.005, cz);
  worldGroup.add(backing);
  const alongX = room.w >= room.d;
  const length = alongX ? room.w : room.d;
  const span = alongX ? room.d : room.w;
  const count = Math.max(1, Math.floor(span / SLAT_PITCH_M));
  const slats = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.45, envMapIntensity: 0.6 }),
    count,
  );
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const rotation = new THREE.Quaternion();
  for (let k = 0; k < count; k++) {
    // Center the set of slats across the span.
    const offset = -span / 2 + (span - count * SLAT_PITCH_M) / 2 + SLAT_PITCH_M * (k + 0.5);
    matrix.compose(
      new THREE.Vector3(alongX ? cx : cx + offset, room.h - 0.04, alongX ? cz + offset : cz),
      rotation,
      new THREE.Vector3(alongX ? length : 0.12, 0.08, alongX ? 0.12 : length),
    );
    slats.setMatrixAt(k, matrix);
    color.setHSL(0.025 + Math.random() * 0.012, 0.62, 0.095 + Math.random() * 0.05);
    slats.setColorAt(k, color);
  }
  slats.instanceMatrix.needsUpdate = true;
  if (slats.instanceColor) slats.instanceColor.needsUpdate = true;
  worldGroup.add(slats);
}

/**
 * Rebuild the whole building from state.L: walls with skirting, lintels and door frames over
 * openings, floors, ceilings, pillars. Also recomputes collision boxes and moves the lights.
 * Keep in sync with computeCollisionBoxes (layout.js), which mirrors the wall and pillar sizes.
 *
 * @returns {void}
 */
export function buildWorld() {
  clearGroup(worldGroup);
  wallMeshes.length = 0;
  floorMeshes.length = 0;
  const geometry = computeGeometry(state.L);

  geometry.segments.forEach((segment) => {
    const { from, to } = wallExtent(segment);
    const length = to - from;
    const mid = (from + to) / 2;
    const horizontal = segment.axis === 'h';
    const wall = addBox(
      horizontal ? length : WALL_THICKNESS_M,
      segment.height,
      horizontal ? WALL_THICKNESS_M : length,
      horizontal ? mid : segment.line,
      segment.height / 2,
      horizontal ? segment.line : mid,
      wallMaterial(segment.color),
      true,
    );
    // face: where a frame may hang on this piece (hang.js), read back by picking in controls.js.
    wall.userData = { k: 'wall', rid: segment.roomId, face: wallFace(segment) };
    wallMeshes.push(wall);
    // Skirting board, a little thicker than the wall.
    addBox(
      horizontal ? length : 0.24,
      0.14,
      horizontal ? 0.24 : length,
      horizontal ? mid : segment.line,
      0.07,
      horizontal ? segment.line : mid,
      trimMaterial,
    );
  });

  geometry.openings.forEach((opening) => {
    // Openings are at most 2.9 m tall and leave at least 0.7 m of wall above them.
    const doorHeight = Math.min(2.9, opening.height - 0.7);
    const lintelHeight = opening.height - doorHeight;
    const length = opening.to - opening.from;
    const mid = (opening.from + opening.to) / 2;
    const horizontal = opening.axis === 'h';
    const lintel = addBox(
      horizontal ? length : WALL_THICKNESS_M,
      lintelHeight,
      horizontal ? WALL_THICKNESS_M : length,
      horizontal ? mid : opening.line,
      doorHeight + lintelHeight / 2,
      horizontal ? opening.line : mid,
      wallMaterial(LINTEL_COLOR),
      true,
    );
    lintel.userData = { k: 'wall', face: lintelFace(opening, doorHeight) };
    wallMeshes.push(lintel);
    // Jambs on both sides and a header trim.
    [opening.from + 0.05, opening.to - 0.05].forEach((at) =>
      addBox(
        horizontal ? 0.1 : 0.28,
        doorHeight,
        horizontal ? 0.28 : 0.1,
        horizontal ? at : opening.line,
        doorHeight / 2,
        horizontal ? opening.line : at,
        trimMaterial,
      ),
    );
    addBox(
      horizontal ? length : 0.28,
      0.08,
      horizontal ? 0.28 : length,
      horizontal ? mid : opening.line,
      doorHeight + 0.04,
      horizontal ? opening.line : mid,
      trimMaterial,
    );
  });

  state.L.rooms.forEach((room, index) => {
    const cx = room.x + room.w / 2;
    const cz = room.z + room.d / 2;
    const floorType = room.floor || 'parquet';
    const texture = getFloorTexture(floorType).clone();
    texture.needsUpdate = true;
    texture.userData = { own: 1 }; // the clone is ours to dispose; the base is shared
    const tileSize = /** @type {Record<string, number>} */ (FLOOR_TILE_SIZE_M)[room.floor] || 2;
    texture.repeat.set(room.w / tileSize, room.d / tileSize);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(room.w, room.d),
      new THREE.MeshStandardMaterial({
        map: texture,
        roughness: /** @type {Record<string, number>} */ (FLOOR_ROUGHNESS)[room.floor] || 0.4,
        envMapIntensity: 0.6,
        // Overlapping rooms have coplanar floors; a per-room offset stops them flickering.
        polygonOffset: true,
        polygonOffsetFactor: -(index + 1),
        polygonOffsetUnits: -(index + 1),
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(cx, 0, cz);
    floor.receiveShadow = true;
    floor.userData = { k: 'floor', rid: room.id };
    worldGroup.add(floor);
    floorMeshes.push(floor);

    if (room.ceil === 'white') {
      const ceiling = new THREE.Mesh(
        new THREE.PlaneGeometry(room.w, room.d),
        new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.95, envMapIntensity: 0.2 }),
      );
      ceiling.rotation.x = Math.PI / 2;
      ceiling.position.set(cx, room.h, cz);
      worldGroup.add(ceiling);
    } else {
      addSlatCeiling(room, cx, cz);
    }

    if (room.pil && room.pil.on) {
      const side = room.pil.s || DEFAULT_PILLAR_SIZE_M;
      const pillar = addBox(side, room.h, side, cx, room.h / 2, cz, wallMaterial(room.wall), true);
      pillar.userData = { k: 'wall', rid: room.id, pl: 1, face: pillarFace(cx, cz, side, room.h) };
      wallMeshes.push(pillar);
      addBox(side + 0.08, 0.14, side + 0.08, cx, 0.07, cz, trimMaterial);
    }
  });
  collisionBoxes = computeCollisionBoxes(geometry, state.L.rooms);
  updateRoomLights();
}

/**
 * Can the player (or camera) stand here, given the current walls, pillars and pedestals?
 *
 * @param {number} x Position, meters.
 * @param {number} z Position, meters.
 * @param {number} [margin] Clearance, meters. Default: the player's 0.3 m.
 * @returns {boolean} True if free.
 */
export function canStand(x, z, margin = PLAYER_MARGIN_M) {
  return isWalkable(x, z, margin, {
    rooms: state.L.rooms,
    boxes: collisionBoxes,
    pedestals: state.p,
    ignorePedestalId: session.carriedPedestalId,
  });
}

/**
 * Put the player at the first free spot spiraling out from a room's center.
 *
 * @param {Room} room Target room.
 * @returns {void}
 */
export function spawnInRoom(room) {
  const cx = room.x + room.w / 2;
  const cz = room.z + room.d / 2;
  for (let radius = 0; radius < 14; radius += 0.5) {
    for (let step = 0; step < 12; step++) {
      const angle = (step / 12) * 6.283;
      const x = cx + Math.cos(angle) * radius;
      const z = cz + Math.sin(angle) * radius;
      if (canStand(x, z)) {
        session.player.x = x;
        session.player.z = z;
        return;
      }
    }
  }
}

/**
 * Stand in front of a work and face it (the map's "jump to a work"). The spot comes from
 * viewingSpot in layout.js, tested against the same collision boxes as walking.
 *
 * @param {'art'|'ped'} kind Image on a wall, or pedestal.
 * @param {string} id Artwork or pedestal id.
 * @returns {boolean} True if the work exists and the player was moved (session.player changes).
 */
export function standBeforeWork(kind, id) {
  /** @type {import('./layout.js').ViewTarget|null} */
  let target = null;
  if (kind === 'art') {
    const art = state.a.find((candidate) => candidate.id === id);
    if (art) target = { kind, x: art.p[0], y: art.p[1], z: art.p[2], nx: art.n[0], nz: art.n[2], roomId: art.rid };
  } else {
    const pedestal = state.p.find((candidate) => candidate.id === id);
    // Look at the top of the pedestal, where the sculpture stands (1.1 m is the default height).
    if (pedestal) target = { kind, x: pedestal.x, y: (pedestal.ph || 1.1) + 0.3, z: pedestal.z, roomId: pedestal.rid };
  }
  if (!target) return false;
  const spot = viewingSpot(
    target,
    { rooms: state.L.rooms, boxes: collisionBoxes, pedestals: state.p, ignorePedestalId: session.carriedPedestalId },
    EYE_HEIGHT_M,
  );
  Object.assign(session.player, spot);
  return true;
}

/**
 * If the player ended up inside a wall or outside every room (after an edit), move them into the first room.
 *
 * @returns {void}
 */
export function fixPlayerPosition() {
  if (!canStand(session.player.x, session.player.z, 0.1) && state.L.rooms.length) spawnInRoom(state.L.rooms[0]);
}
