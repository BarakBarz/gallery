// @ts-check
/**
 * @file The one state shape of the app: typedefs, defaults, the shared state objects, and the
 * upgrade of old saves.
 *
 * Owns: `state` (saved gallery data, the `S` of docs/DATA-MODEL.md), `session` (runtime-only UI
 * and player state, never saved) and `history` (undo/redo stacks).
 * Must not: touch the DOM or Three.js. Other modules change these objects in place; never
 * replace them, because every module holds a reference.
 * Depends on: layout.js, history.js. migrateSavedState is unit tested in tests/unit/state.test.js.
 *
 * Saved field names are short on purpose (w, a, p, L, q, k, n...): they are what existing users
 * already have in IndexedDB. Do not rename them without a migration (docs/DATA-MODEL.md).
 */

import { createHistory } from './history.js';
import { DEFAULT_TEMPLATE_KEY, DEFAULT_WALL_COLOR, FLOOR_TYPES, TEMPLATES, roomIdAt } from './layout.js';

/**
 * @typedef {object} Pillar
 * @property {0|1} on Whether the room has a center pillar.
 * @property {number} s Pillar side length, meters (1, 1.5, 2 or 3).
 */

/**
 * @typedef {object} Room
 * @property {string} id Unique; referenced by `rid` elsewhere.
 * @property {'room'|'cor'} k Room or corridor. Corridors open automatically where they touch a room.
 * @property {string} n Display name.
 * @property {number} x Left edge on the plan, meters.
 * @property {number} z Top edge on the plan, meters.
 * @property {number} w Width along x, meters (1.5 to 80 in the editor).
 * @property {number} d Depth along z, meters (1.5 to 80 in the editor).
 * @property {number} h Ceiling height, meters (2.5 to 8).
 * @property {string} wall Wall color, '#rrggbb'.
 * @property {string} floor One of FLOOR_TYPES.
 * @property {'wood'|'white'} ceil Mahogany slats or plain white.
 * @property {Pillar} pil Optional center pillar.
 */

/**
 * @typedef {object} Door
 * @property {string} id Unique.
 * @property {string} rid Room it belongs to.
 * @property {'T'|'B'|'L'|'R'} side Edge of that room.
 * @property {number} t Center position along the edge, 0..1.
 * @property {number} w Opening width, meters.
 */

/**
 * @typedef {object} Layout
 * @property {Room[]} rooms Rooms and corridors.
 * @property {Door[]} doors Doors cut into walls.
 */

/**
 * A work in the library.
 *
 * @typedef {object} Work
 * @property {string} id Unique; referenced by Artwork.w and Pedestal.m.
 * @property {string} n Name.
 * @property {string} y Year or age, free text. Shown on the plaque.
 * @property {string} [dt] Day the work was made, 'YYYY-MM-DD', or empty (menus stage 3).
 * @property {string} [ds] Description, at most 1000 characters, or empty (menus stage 3).
 * @property {'i'|'g'} t Image or GLB model.
 * @property {number} [r] Width divided by height (images only).
 * @property {any} [d] Local mode only: data URL (image) or ArrayBuffer (GLB).
 * @property {string} [path] Cloud mode only: object path of the file in the private bucket.
 * @property {string} [thumb] Cloud mode only: object path of the 400 px thumbnail (images).
 * @property {number} [bytes] Cloud mode only: stored size of the file, bytes.
 * @property {number} [thumbBytes] Cloud mode only: stored size of the thumbnail, bytes.
 */

/**
 * A work hung on a wall.
 *
 * @typedef {object} Artwork
 * @property {string} id Unique.
 * @property {string} w Id of an image work.
 * @property {number[]} p Frame center [x, y, z] in world meters, already 0.03 m off the wall.
 * @property {number[]} n Wall normal [x, y, z], pointing into the room.
 * @property {number} h Image height, meters.
 * @property {string} rid Room it moves with.
 * @property {0|1} pl 1 when hung on the room's pillar.
 */

/**
 * @typedef {object} Pedestal
 * @property {string} id Unique.
 * @property {number} x Center, meters.
 * @property {number} z Center, meters.
 * @property {string|null} m Id of the model work on it, or null.
 * @property {string} rid Room it moves with.
 * @property {number} [ph] Pedestal height, meters (0.3 to 1.6, default 1.1).
 * @property {number[]} [r] Model rotation [x, y, z], degrees.
 * @property {number} [s] Model scale (0.3 to 2).
 */

/**
 * Everything that is saved.
 *
 * @typedef {object} GalleryState
 * @property {Work[]} w Library of works.
 * @property {Artwork[]} a Works hung on walls.
 * @property {Pedestal[]} p Pedestals.
 * @property {Layout} L Rooms and doors.
 * @property {0|1|2} q Graphics quality (per device).
 */

/**
 * The part of the state that undo/redo and room edits work on.
 *
 * @typedef {object} EditableData
 * @property {Layout} L Rooms and doors.
 * @property {Artwork[]} a Hung artworks.
 * @property {Pedestal[]} p Pedestals.
 */

/**
 * What a 3D pick hit.
 *
 * @typedef {object} PickHit
 * @property {'wall'|'floor'|'art'|'ped'} kind Kind of object.
 * @property {string} [id] Artwork or pedestal id.
 * @property {string} [roomId] Room of a wall or floor.
 * @property {boolean} [onPillar] True for a pillar face.
 * @property {import('./hang.js').HangFace} [face] Walls only: the face a frame can hang on.
 * @property {any} point Hit point (THREE.Vector3), world meters.
 * @property {any} normal Face normal in world space (THREE.Vector3).
 */

/**
 * Runtime state that is never saved.
 *
 * @typedef {object} Session
 * @property {'gallery'|'plan'} mode Which view is showing.
 * @property {boolean} editEnabled "Edit mode" checkbox: nails and hanging.
 * @property {boolean} thirdPerson Third-person avatar camera instead of first person.
 * @property {{x: number, z: number, yaw: number, pitch: number}} player Position (meters) and look angles (radians).
 * @property {number} hangHeightM Image height chosen in the wall menu, meters.
 * @property {PickHit|null} cursor The nail: what the last tap in 3D hit.
 * @property {string|null} carriedPedestalId A lifted pedestal waiting to be placed.
 * @property {string|null} carriedArtworkId A lifted artwork waiting for a wall tap (Phase 6). It stays in
 *   `state.a` at its old place until then, so cancelling needs no undo.
 * @property {boolean} worldDirty The 3D walls need rebuilding before the gallery is shown.
 * @property {string|null} pendingSnapshot Snapshot taken at the first slider move, pushed on release.
 * @property {string|null} spawnRoomId Room to walk into when leaving the plan ("go here").
 * @property {string|null} selectedRoomId Room selected in the plan editor.
 * @property {boolean} planDirty The plan canvas needs redrawing.
 * @property {boolean} cloud True when the gallery lives in the cloud (admin or viewer signed in); false in local-only mode.
 * @property {boolean} readOnly Viewer mode: nothing may change the gallery, and `save()` does nothing.
 */

/** Saved gallery data. Filled by main.js at boot; never replaced, only changed in place. */
export const state = /** @type {GalleryState} */ ({ w: [], a: [], p: [], L: { rooms: [], doors: [] }, q: 2 });

/** Runtime state. Starting position and yaw match the default template's first room. */
export const session = /** @type {Session} */ ({
  mode: 'gallery',
  editEnabled: true,
  thirdPerson: false,
  player: { x: 2, z: 0, yaw: -Math.PI / 2, pitch: 0 },
  hangHeightM: 1,
  cursor: null,
  carriedPedestalId: null,
  carriedArtworkId: null,
  worldDirty: false,
  pendingSnapshot: null,
  spawnRoomId: null,
  selectedRoomId: null,
  planDirty: true,
  cloud: false,
  readOnly: false,
});

/** Undo and redo stacks, 10 steps each. */
export const history = createHistory();

/**
 * A brand-new gallery: the two-room template, no works.
 *
 * @param {boolean} isCoarsePointer Touch device; picks medium quality instead of high.
 * @returns {GalleryState} Fresh state.
 */
export function createDefaultState(isCoarsePointer) {
  return { w: [], a: [], p: [], L: TEMPLATES[DEFAULT_TEMPLATE_KEY].build(), q: isCoarsePointer ? 1 : 2 };
}

/**
 * Replace the contents of the shared state object, keeping its identity.
 *
 * @param {GalleryState} next New contents.
 * @returns {void}
 */
export function replaceState(next) {
  for (const key of Object.keys(state)) delete (/** @type {any} */ (state)[key]);
  Object.assign(state, next);
}

/**
 * Upgrade a save from IndexedDB to the current shape. Fills defaults for fields added over time,
 * gives old artworks and pedestals the room nearest to them, and cleans legacy fields.
 * Changes the saved object in place and returns the result.
 *
 * @param {any} saved Object read from IndexedDB.
 * @param {boolean} isCoarsePointer Touch device (default quality when the save has none).
 * @returns {GalleryState} Upgraded state.
 */
export function migrateSavedState(saved, isCoarsePointer) {
  const next = Object.assign({ w: [], a: [], p: [], L: null, q: isCoarsePointer ? 1 : 2 }, saved);
  if (!next.L || !Array.isArray(next.L.rooms) || !next.L.rooms.length) {
    next.L = TEMPLATES[DEFAULT_TEMPLATE_KEY].build();
  }
  next.L.doors = next.L.doors || [];
  next.L.rooms.forEach((/** @type {Room} */ room) => {
    room.pil = room.pil || { on: 0, s: 2 };
    room.floor = FLOOR_TYPES.includes(room.floor) ? room.floor : 'parquet';
    room.ceil = room.ceil || 'wood';
    room.wall = room.wall || DEFAULT_WALL_COLOR;
    room.h = room.h || 4;
  });
  next.a.forEach((/** @type {Artwork} */ art) => {
    // Saves from before rooms existed: attach to the room nearest the artwork.
    if (!art.rid) art.rid = /** @type {string} */ (roomIdAt(next.L.rooms, art.p[0], art.p[2]));
  });
  next.p.forEach((/** @type {any} */ pedestal) => {
    if (!pedestal.rid) pedestal.rid = roomIdAt(next.L.rooms, pedestal.x, pedestal.z);
    delete pedestal.up; // legacy "lifted" flag; lifting is runtime-only now
  });
  next.w.forEach((/** @type {Work} */ work) => {
    if (work.y === undefined || work.y === null) work.y = '';
    // Old uploads kept the file extension in the name.
    if (work.t === 'i' && /\.[a-z0-9]{2,4}$/i.test(work.n || '')) work.n = work.n.replace(/\.[^.]+$/, '');
  });
  return next;
}
