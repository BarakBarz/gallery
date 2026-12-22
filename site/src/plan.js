// @ts-check
/**
 * @file The top-down plan editor: a 2D canvas showing rooms, walls, doors, artworks and the
 * player, with pointer editing (select, move, stretch, pan, pinch and wheel zoom, door tool).
 *
 * Owns: the plan canvas (#pv), its view (center and scale), drag and pinch gestures, the tool
 * choice, the snap toggle, entering and leaving plan mode.
 * Must not: contain editing rules (edit.js does the math) or the room properties panel (room-panel.js).
 * Depends on: state.js, edit.js, layout.js, app.js, panels.js, room-panel.js, world.js, artworks.js, media.js, dom.js.
 *
 * Plan and world axes match: x to the right, z downward, so no flip is needed.
 * In viewer mode (`session.readOnly`) it is a read-only map: pan, zoom, dots and tooltips only.
 * Jump to a work: a viewer taps its dot, the admin long-presses it (a tap there selects or drags
 * a room); the plan closes and the player stands in front of the work (world.js standBeforeWork).
 */

import { cancelArtworkMove, commitPlanEdit, recordHistory, save, snapshot } from './app.js';
import { rebuildArtworks } from './artworks.js';
import { IS_COARSE_POINTER, byId } from './dom.js';
import { EDGE_BOTTOM, EDGE_LEFT, EDGE_RIGHT, EDGE_TOP, applyRoomEdit, draggedRect, makeDoor } from './edit.js';
import { computeGeometry, doorPosition, makeRoom } from './layout.js';
import { showThumbnail } from './media.js';
import { closePanels } from './panels.js';
import { renderRoomPanel } from './room-panel.js';
import { session, state } from './state.js';
import { deepCopy, makeId } from './util.js';
import { buildWorld, fixPlayerPosition, spawnInRoom, standBeforeWork } from './world.js';

/** @typedef {import('./state.js').Room} Room */
/** @typedef {import('./state.js').Work} Work */

/** Zoom limits, pixels per meter. Wheel and pinch allow closer zoom than "fit". */
const MIN_SCALE = 3;
const MAX_SCALE = 120;
const MAX_FIT_SCALE = 60;
/** Tooltips appear for items within this distance of the pointer, pixels. */
const TOOLTIP_RADIUS_PX = 150;
/** A tap (viewer) or long press (admin) this close to a work's dot jumps to it, pixels. */
const JUMP_RADIUS_PX = 24;
/** Admin's long press on a dot, milliseconds. Shorter than the 3D view's 550 ms: no menu competes here. */
const JUMP_LONG_PRESS_MS = 500;
/** Pointer travel that makes a press a drag rather than a tap or long press, pixels. */
const TAP_SLOP_PX = 8;

const planCanvas = /** @type {HTMLCanvasElement} */ (byId('pv'));
const context = /** @type {CanvasRenderingContext2D} */ (planCanvas.getContext('2d'));

/** Plan camera: world point at the canvas center and pixels per meter. */
export const planView = { x: 10, z: 0, scale: 18 };
/** Canvas size in CSS pixels, and the device pixel ratio used for its backing store. */
const canvasSize = { width: 0, height: 0, pixelRatio: 1 };
/** @type {Map<number, {x: number, y: number}>} Active pointers, for pinch. */
const activePointers = new Map();
/**
 * Current drag: a pan of the view, or a move or edge drag of a room.
 *
 * @type {null | {kind: 'pan', x: number, y: number, viewX: number, viewZ: number}
 *   | {kind: 'move'|'edge', roomId: string, edgeMask: number, before: string, original: Room,
 *      worldX: number, worldZ: number, x: number, y: number, moved: boolean}}
 */
let drag = null;
/** @type {null | {distance: number, scale: number, worldX: number, worldZ: number}} Pinch start. */
let pinch = null;
/** @type {'sel'|'door'} Toolbar tool: select/drag, or add/remove doors. */
let tool = 'sel';
/** Snap toggle (the magnet button); Shift does the same while held. */
let snapEnabled = false;
/** @type {null | {x: number, y: number}} Last pointer position, for tooltips. Null when the mouse left. */
let hoverPointer = null;
/** The first opening fits the view to the building; later openings keep the user's view. */
let fittedOnce = false;
/** @type {Record<string, HTMLImageElement>} Thumbnails for tooltips by work id. */
const thumbnailCache = {};
/** @type {null | {x: number, y: number, timer: number}} Admin's pending long press on a work's dot. */
let jumpPress = null;

/**
 * World x to canvas x.
 *
 * @param {number} x World x, meters.
 * @returns {number} Canvas x, CSS pixels.
 */
export function toScreenX(x) {
  return (x - planView.x) * planView.scale + canvasSize.width / 2;
}

/**
 * World z to canvas y.
 *
 * @param {number} z World z, meters.
 * @returns {number} Canvas y, CSS pixels.
 */
export function toScreenY(z) {
  return (z - planView.z) * planView.scale + canvasSize.height / 2;
}

/**
 * Canvas x to world x.
 *
 * @param {number} x Canvas x, CSS pixels.
 * @returns {number} World x, meters.
 */
function toWorldX(x) {
  return (x - canvasSize.width / 2) / planView.scale + planView.x;
}

/**
 * Canvas y to world z.
 *
 * @param {number} y Canvas y, CSS pixels.
 * @returns {number} World z, meters.
 */
function toWorldZ(y) {
  return (y - canvasSize.height / 2) / planView.scale + planView.z;
}

/**
 * Height of the plan canvas, CSS pixels.
 *
 * @returns {number} Height.
 */
export function planHeight() {
  return canvasSize.height;
}

/**
 * Match the canvas backing store to the window and the screen's pixel density (at most 2x).
 *
 * @returns {void}
 */
export function resizePlanCanvas() {
  canvasSize.pixelRatio = Math.min(devicePixelRatio || 1, 2);
  canvasSize.width = innerWidth;
  canvasSize.height = innerHeight;
  planCanvas.width = canvasSize.width * canvasSize.pixelRatio;
  planCanvas.height = canvasSize.height * canvasSize.pixelRatio;
  planCanvas.style.width = canvasSize.width + 'px';
  planCanvas.style.height = canvasSize.height + 'px';
  session.planDirty = true;
}

/**
 * Center and zoom the view so all rooms fit, leaving room for the toolbars (160 px).
 *
 * @returns {void}
 */
export function fitView() {
  const rooms = state.L.rooms;
  if (!rooms.length) return;
  let x0 = 1e9;
  let x1 = -1e9;
  let z0 = 1e9;
  let z1 = -1e9;
  rooms.forEach((room) => {
    x0 = Math.min(x0, room.x);
    x1 = Math.max(x1, room.x + room.w);
    z0 = Math.min(z0, room.z);
    z1 = Math.max(z1, room.z + room.d);
  });
  planView.scale = Math.max(
    MIN_SCALE,
    Math.min(MAX_FIT_SCALE, Math.min(canvasSize.width / (x1 - x0 + 6), (canvasSize.height - 160) / (z1 - z0 + 6))),
  );
  planView.x = (x0 + x1) / 2;
  planView.z = (z0 + z1) / 2;
  session.planDirty = true;
}

/**
 * Switch to the plan editor. An artwork being moved is put back first.
 *
 * @returns {void}
 */
export function openPlan() {
  cancelArtworkMove(); // leaving the gallery view puts a lifted artwork back
  session.mode = 'plan';
  closePanels();
  document.body.classList.add('pm');
  resizePlanCanvas();
  if (!fittedOnce) {
    fitView();
    fittedOnce = true;
  }
  session.planDirty = true;
  renderRoomPanel();
}

/**
 * Leave the plan editor: rebuild the 3D world if the building changed, make sure the player
 * stands somewhere valid, walk into the "go here" room if one was chosen, and save.
 *
 * @returns {void}
 */
export function closePlan() {
  session.mode = 'gallery';
  document.body.classList.remove('pm');
  byId('pp').classList.remove('on');
  closePanels();
  if (session.worldDirty) {
    buildWorld();
    rebuildArtworks();
    session.worldDirty = false;
  }
  fixPlayerPosition();
  if (session.spawnRoomId) {
    const room = state.L.rooms.find((candidate) => candidate.id === session.spawnRoomId);
    if (room) spawnInRoom(room);
    session.spawnRoomId = null;
  }
  save();
}

/**
 * Choose the toolbar tool.
 *
 * @param {'sel'|'door'} next Select or door tool.
 * @returns {void}
 */
export function setTool(next) {
  tool = next;
  byId('t_sel').classList.toggle('on', next === 'sel');
  byId('t_door').classList.toggle('on', next === 'door');
  session.planDirty = true;
}

/**
 * Turn the magnet (snap) button on or off.
 *
 * @returns {void}
 */
function toggleSnap() {
  snapEnabled = !snapEnabled;
  byId('sn').classList.toggle('on', snapEnabled);
  byId('sn').setAttribute('aria-pressed', String(snapEnabled));
}

/**
 * The selected room, if any.
 *
 * @returns {Room|undefined} The room.
 */
function selectedRoom() {
  return session.selectedRoomId ? state.L.rooms.find((room) => room.id === session.selectedRoomId) : undefined;
}

/**
 * Which edges of a room are under the pointer. Touch gets a larger hit zone.
 *
 * @param {Room} room The room.
 * @param {number} px Pointer x, CSS pixels.
 * @param {number} py Pointer y, CSS pixels.
 * @returns {number} EDGE_* flags, 0 when none (two flags at a corner).
 */
function edgesAt(room, px, py) {
  const x0 = toScreenX(room.x);
  const x1 = toScreenX(room.x + room.w);
  const y0 = toScreenY(room.z);
  const y1 = toScreenY(room.z + room.d);
  const tolerance = IS_COARSE_POINTER ? 24 : 12;
  const withinX = px > x0 - tolerance && px < x1 + tolerance;
  const withinY = py > y0 - tolerance && py < y1 + tolerance;
  let mask = 0;
  if (withinY && Math.abs(px - x0) < tolerance) mask |= EDGE_LEFT;
  if (withinY && Math.abs(px - x1) < tolerance) mask |= EDGE_RIGHT;
  if (withinX && Math.abs(py - y0) < tolerance) mask |= EDGE_TOP;
  if (withinX && Math.abs(py - y1) < tolerance) mask |= EDGE_BOTTOM;
  return mask;
}

/**
 * Begin moving a room or dragging its edges. Takes the undo snapshot now; every pointer move
 * recomputes from it.
 *
 * @param {'move'|'edge'} kind Move or edge drag.
 * @param {Room} room The room.
 * @param {number} edgeMask EDGE_* flags (0 for move).
 * @param {number} px Pointer x, CSS pixels.
 * @param {number} py Pointer y, CSS pixels.
 * @returns {void}
 */
function startRoomDrag(kind, room, edgeMask, px, py) {
  drag = {
    kind,
    roomId: room.id,
    edgeMask,
    before: snapshot(),
    original: deepCopy(room),
    worldX: toWorldX(px),
    worldZ: toWorldZ(py),
    x: px,
    y: py,
    moved: false,
  };
}

/**
 * The work whose dot is nearest a screen point, within JUMP_RADIUS_PX.
 *
 * @param {number} px Pointer x, CSS pixels.
 * @param {number} py Pointer y, CSS pixels.
 * @returns {{kind: 'art'|'ped', id: string}|null} The work, or null.
 */
function workDotAt(px, py) {
  /** @type {{kind: 'art'|'ped', id: string}|null} */
  let best = null;
  let bestDistance = JUMP_RADIUS_PX;
  /**
   * Keep the candidate if it is the nearest so far.
   *
   * @param {'art'|'ped'} kind Kind.
   * @param {string} id Id.
   * @param {number} x World x, meters.
   * @param {number} z World z, meters.
   * @returns {void}
   */
  const consider = (kind, id, x, z) => {
    const distance = Math.hypot(toScreenX(x) - px, toScreenY(z) - py);
    if (distance <= bestDistance) {
      bestDistance = distance;
      best = { kind, id };
    }
  };
  state.a.forEach((art) => consider('art', art.id, art.p[0], art.p[2]));
  state.p.forEach((pedestal) => consider('ped', pedestal.id, pedestal.x, pedestal.z));
  return best;
}

/**
 * Leave the plan and stand in front of a work, facing it.
 *
 * @param {{kind: 'art'|'ped', id: string}} work The work picked on the map.
 * @returns {void}
 */
function jumpToWork(work) {
  // closePlan first: it rebuilds the world after edits (fresh collision boxes) and settles the
  // player, so the jump comes last and wins over a "go here" room.
  session.spawnRoomId = null;
  closePlan();
  standBeforeWork(work.kind, work.id);
}

/**
 * Forget the admin's pending long press on a dot.
 *
 * @returns {void}
 */
function cancelJumpPress() {
  if (jumpPress) clearTimeout(jumpPress.timer);
  jumpPress = null;
}

/**
 * One finger or mouse button down: door tool, edge of the selected room, the smallest room under
 * the pointer (select and move), or empty space (deselect and pan). In viewer mode always pan.
 *
 * @param {PointerEvent} event Pointer event.
 * @returns {void}
 */
function handlePointerDown(event) {
  const px = event.clientX;
  const py = event.clientY;
  if (session.readOnly) {
    // Viewer mode: the map only pans and zooms; rooms and doors cannot be picked or moved.
    drag = { kind: 'pan', x: px, y: py, viewX: planView.x, viewZ: planView.z };
    return;
  }
  if (tool === 'door') {
    toggleDoorAt(px, py);
    return;
  }
  const selected = selectedRoom();
  if (selected) {
    const mask = edgesAt(selected, px, py);
    if (mask) {
      startRoomDrag('edge', selected, mask, px, py);
      return;
    }
  }
  // The smallest room wins, so a corridor inside a hall can still be picked.
  /** @type {Room|null} */
  let hit = null;
  let hitArea = 1e9;
  const wx = toWorldX(px);
  const wz = toWorldZ(py);
  state.L.rooms.forEach((room) => {
    if (wx >= room.x && wx <= room.x + room.w && wz >= room.z && wz <= room.z + room.d && room.w * room.d < hitArea) {
      hit = room;
      hitArea = room.w * room.d;
    }
  });
  if (hit) {
    session.selectedRoomId = /** @type {Room} */ (hit).id;
    renderRoomPanel();
    startRoomDrag('move', hit, 0, px, py);
  } else {
    session.selectedRoomId = null;
    renderRoomPanel();
    drag = { kind: 'pan', x: px, y: py, viewX: planView.x, viewZ: planView.z };
  }
  session.planDirty = true;
}

/**
 * Apply the current room drag for a pointer position.
 *
 * @param {PointerEvent} event Pointer event (Shift = precise snapping).
 * @returns {void}
 */
function applyRoomDrag(event) {
  if (!drag || drag.kind === 'pan') return;
  const precise = event.shiftKey || snapEnabled;
  const newRect = draggedRect(
    drag.kind,
    drag.edgeMask,
    drag.original,
    toWorldX(event.clientX) - drag.worldX,
    toWorldZ(event.clientY) - drag.worldZ,
    state.L.rooms,
    drag.roomId,
    precise,
  );
  const result = applyRoomEdit(JSON.parse(drag.before), drag.roomId, newRect, 0);
  state.L = result.L;
  state.a = result.a;
  state.p = result.p;
  session.planDirty = true;
}

/**
 * Pointer released or cancelled: end a pinch, record a room drag that actually moved, and for a
 * viewer turn a tap on a work's dot into a jump to it.
 *
 * @param {PointerEvent} event Pointer event.
 * @returns {void}
 */
function handlePointerUp(event) {
  cancelJumpPress();
  if (
    session.readOnly &&
    event.type === 'pointerup' &&
    activePointers.size === 1 &&
    drag &&
    drag.kind === 'pan' &&
    Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < TAP_SLOP_PX
  ) {
    // Viewer: a tap (not a pan) on a work's dot jumps to it.
    const work = workDotAt(event.clientX, event.clientY);
    if (work) {
      activePointers.clear();
      drag = null;
      jumpToWork(work);
      return;
    }
  }
  activePointers.delete(event.pointerId);
  if (activePointers.size < 2) pinch = null;
  if (drag && drag.kind !== 'pan' && drag.moved) {
    recordHistory(drag.before);
    session.worldDirty = true;
    save();
    renderRoomPanel();
  }
  drag = null;
  session.planDirty = true;
}

/**
 * Door tool tap: remove a door within 20 px, or else add one on the nearest room edge within
 * 16 px (30 px on touch).
 *
 * @param {number} px Pointer x, CSS pixels.
 * @param {number} py Pointer y, CSS pixels.
 * @returns {void}
 */
function toggleDoorAt(px, py) {
  const doors = state.L.doors || [];
  for (const door of doors) {
    const room = state.L.rooms.find((candidate) => candidate.id === door.rid);
    if (!room) continue;
    const pos = doorPosition(door, room);
    const sx = pos.axis === 'h' ? toScreenX(pos.along) : toScreenX(pos.line);
    const sy = pos.axis === 'h' ? toScreenY(pos.line) : toScreenY(pos.along);
    if (Math.hypot(sx - px, sy - py) < 20) {
      const before = snapshot();
      state.L.doors = doors.filter((candidate) => candidate.id !== door.id);
      commitPlanEdit(before);
      return;
    }
  }
  /** @type {null | {distance: number, room: Room, side: 'T'|'B'|'L'|'R', t: number}} */
  let best = null;
  state.L.rooms.forEach((room) => {
    /** @type {Array<['T'|'B'|'L'|'R', number, number, number, number]>} */
    const edges = [
      ['T', room.x, room.z, room.x + room.w, room.z],
      ['B', room.x, room.z + room.d, room.x + room.w, room.z + room.d],
      ['L', room.x, room.z, room.x, room.z + room.d],
      ['R', room.x + room.w, room.z, room.x + room.w, room.z + room.d],
    ];
    edges.forEach(([side, ax, az, bx, bz]) => {
      // Closest point on the edge, in screen space.
      const x1 = toScreenX(ax);
      const y1 = toScreenY(az);
      const vx = toScreenX(bx) - x1;
      const vy = toScreenY(bz) - y1;
      const lengthSquared = vx * vx + vy * vy;
      const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / lengthSquared));
      const distance = Math.hypot(px - (x1 + vx * t), py - (y1 + vy * t));
      if (distance < (IS_COARSE_POINTER ? 30 : 16) && (!best || distance < best.distance)) {
        best = { distance, room, side, t };
      }
    });
  });
  if (!best) return;
  const target = /** @type {{room: Room, side: 'T'|'B'|'L'|'R', t: number}} */ (best);
  const door = makeDoor(target.room, target.side, target.t, makeId());
  if (!door) return;
  const before = snapshot();
  (state.L.doors = state.L.doors || []).push(door);
  commitPlanEdit(before);
}

/**
 * Add a room or corridor at the view center (rounded to 0.5 m) and select it.
 *
 * @param {'room'|'cor'} kind Room (10 x 8 m) or corridor (6 x 2.5 m).
 * @returns {void}
 */
function addRoom(kind) {
  const before = snapshot();
  const width = kind === 'cor' ? 6 : 10;
  const depth = kind === 'cor' ? 2.5 : 8;
  const cx = Math.round(planView.x * 2) / 2;
  const cz = Math.round(planView.z * 2) / 2;
  const number = state.L.rooms.filter((room) => room.k === kind).length + 1;
  const room = makeRoom(
    kind,
    (kind === 'cor' ? 'מסדרון ' : 'חדר ') + number,
    cx - width / 2,
    cz - depth / 2,
    width,
    depth,
  );
  state.L.rooms.push(room);
  session.selectedRoomId = room.id;
  setTool('sel');
  commitPlanEdit(before);
}

/**
 * Wire the plan canvas and its toolbars.
 *
 * @param {{undo: () => void, redo: () => void}} historyActions Undo and redo.
 * @returns {void}
 */
export function initPlan(historyActions) {
  planCanvas.addEventListener('pointerdown', (event) => {
    planCanvas.setPointerCapture(event.pointerId);
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    hoverPointer = { x: event.clientX, y: event.clientY };
    if (activePointers.size === 2) {
      // Second finger: cancel any drag and start a pinch zoom about the midpoint.
      drag = null;
      cancelJumpPress();
      const [a, b] = [...activePointers.values()];
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      pinch = {
        distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        scale: planView.scale,
        worldX: toWorldX(cx),
        worldZ: toWorldZ(cy),
      };
      return;
    }
    cancelJumpPress();
    if (!session.readOnly && tool === 'sel') {
      const work = workDotAt(event.clientX, event.clientY);
      if (work) {
        jumpPress = {
          x: event.clientX,
          y: event.clientY,
          timer: /** @type {any} */ (
            setTimeout(() => {
              jumpPress = null;
              // The press also selected a room and began a drag that has not moved: drop the drag.
              drag = null;
              activePointers.clear();
              jumpToWork(work);
            }, JUMP_LONG_PRESS_MS)
          ),
        };
      }
    }
    handlePointerDown(event);
  });
  planCanvas.addEventListener('pointermove', (event) => {
    hoverPointer = { x: event.clientX, y: event.clientY };
    if (activePointers.has(event.pointerId))
      activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    // A long press must stay put; 4 px is the room drag's dead zone, so the room has not moved yet.
    if (jumpPress && Math.hypot(event.clientX - jumpPress.x, event.clientY - jumpPress.y) >= 4) cancelJumpPress();
    if (pinch && activePointers.size >= 2) {
      const [a, b] = [...activePointers.values()];
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      planView.scale = Math.max(
        MIN_SCALE,
        Math.min(MAX_SCALE, (pinch.scale * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.distance),
      );
      planView.x = pinch.worldX - (cx - canvasSize.width / 2) / planView.scale;
      planView.z = pinch.worldZ - (cy - canvasSize.height / 2) / planView.scale;
      session.planDirty = true;
      return;
    }
    if (drag) {
      if (drag.kind === 'pan') {
        planView.x = drag.viewX - (event.clientX - drag.x) / planView.scale;
        planView.z = drag.viewZ - (event.clientY - drag.y) / planView.scale;
      } else {
        // A 4 px dead zone keeps a tap from nudging the room.
        if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
        drag.moved = true;
        applyRoomDrag(event);
      }
    }
    session.planDirty = true;
  });
  planCanvas.addEventListener('pointerup', handlePointerUp);
  planCanvas.addEventListener('pointercancel', handlePointerUp);
  planCanvas.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') {
      hoverPointer = null;
      session.planDirty = true;
    }
  });
  planCanvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      // Zoom about the pointer: keep the world point under it fixed.
      const wx = toWorldX(event.clientX);
      const wz = toWorldZ(event.clientY);
      planView.scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, planView.scale * Math.exp(-event.deltaY * 0.0012)));
      planView.x = wx - (event.clientX - canvasSize.width / 2) / planView.scale;
      planView.z = wz - (event.clientY - canvasSize.height / 2) / planView.scale;
      session.planDirty = true;
    },
    { passive: false },
  );
  planCanvas.addEventListener('contextmenu', (event) => event.preventDefault());

  byId('plan-close').addEventListener('click', closePlan);
  byId('u2').addEventListener('click', historyActions.undo);
  byId('r2').addEventListener('click', historyActions.redo);
  byId('sn').addEventListener('click', toggleSnap);
  byId('plan-fit').addEventListener('click', fitView);
  byId('t_sel').addEventListener('click', () => setTool('sel'));
  byId('t_door').addEventListener('click', () => setTool('door'));
  byId('add-room').addEventListener('click', () => addRoom('room'));
  byId('add-corridor').addEventListener('click', () => addRoom('cor'));
}

/**
 * Thumbnail image of a work for tooltips, loaded once. Redraws the plan when it arrives.
 *
 * @param {Work} work Image work.
 * @returns {HTMLImageElement} Image (may still be loading).
 */
function thumbnail(work) {
  let image = thumbnailCache[work.id];
  if (!image) {
    image = new Image();
    image.onload = () => (session.planDirty = true);
    showThumbnail(image, work);
    thumbnailCache[work.id] = image;
  }
  return image;
}

/**
 * Trace a rounded rectangle path.
 *
 * @param {CanvasRenderingContext2D} g Context.
 * @param {number} x Left, pixels.
 * @param {number} y Top, pixels.
 * @param {number} width Pixels.
 * @param {number} height Pixels.
 * @param {number} radius Corner radius, pixels.
 * @returns {void}
 */
function roundedRect(g, x, y, width, height, radius) {
  g.beginPath();
  g.moveTo(x + radius, y);
  g.arcTo(x + width, y, x + width, y + height, radius);
  g.arcTo(x + width, y + height, x, y + height, radius);
  g.arcTo(x, y + height, x, y, radius);
  g.arcTo(x, y, x + width, y, radius);
  g.closePath();
}

/**
 * Stroke a wall-aligned line (segment or opening).
 *
 * @param {CanvasRenderingContext2D} g Context.
 * @param {{axis: 'h'|'v', line: number, from: number, to: number}} piece What to draw.
 * @returns {void}
 */
function strokeWallLine(g, piece) {
  g.beginPath();
  if (piece.axis === 'h') {
    g.moveTo(toScreenX(piece.from), toScreenY(piece.line));
    g.lineTo(toScreenX(piece.to), toScreenY(piece.line));
  } else {
    g.moveTo(toScreenX(piece.line), toScreenY(piece.from));
    g.lineTo(toScreenX(piece.line), toScreenY(piece.to));
  }
  g.stroke();
}

/**
 * Draw the selection outline and its eight handles (round on edges, square on corners).
 *
 * @param {CanvasRenderingContext2D} g Context.
 * @param {Room} room Selected room.
 * @returns {void}
 */
function drawSelection(g, room) {
  const scale = planView.scale;
  g.strokeStyle = '#ffcf5a';
  g.lineWidth = 2;
  g.setLineDash([7, 5]);
  g.strokeRect(toScreenX(room.x), toScreenY(room.z), room.w * scale, room.d * scale);
  g.setLineDash([]);
  const xs = [toScreenX(room.x), toScreenX(room.x + room.w / 2), toScreenX(room.x + room.w)];
  const ys = [toScreenY(room.z), toScreenY(room.z + room.d / 2), toScreenY(room.z + room.d)];
  const size = IS_COARSE_POINTER ? 9 : 6;
  xs.forEach((sx, i) =>
    ys.forEach((sy, j) => {
      if (i === 1 && j === 1) return;
      g.fillStyle = '#ffcf5a';
      g.strokeStyle = '#000';
      g.lineWidth = 1;
      if (i === 1 || j === 1) {
        g.beginPath();
        g.arc(sx, sy, size, 0, 7);
        g.fill();
        g.stroke();
      } else {
        g.fillRect(sx - size, sy - size, size * 2, size * 2);
        g.strokeRect(sx - size, sy - size, size * 2, size * 2);
      }
    }),
  );
}

/**
 * @typedef {object} PlanItem
 * @property {number} x World x, meters.
 * @property {number} z World z, meters.
 * @property {number} [screenX] Canvas x, pixels.
 * @property {number} [screenY] Canvas y, pixels.
 * @property {string} name Work name.
 * @property {string} year Work year.
 * @property {boolean} pedestal True for a pedestal (square dot).
 * @property {Work|null} work Image work for the thumbnail, or null.
 */

/**
 * Tooltips for up to five items near the pointer: thumbnail (or an emoji), name and year.
 * Boxes are stacked so they do not overlap, and flip below the dot near the top toolbar.
 *
 * @param {CanvasRenderingContext2D} g Context.
 * @param {PlanItem[]} items Dots on the plan, with screen positions filled in.
 * @param {{x: number, y: number}} pointer Pointer, CSS pixels.
 * @returns {void}
 */
function drawTooltips(g, items, pointer) {
  const near = items
    .map((item) => ({
      item,
      distance: Math.hypot(
        /** @type {number} */ (item.screenX) - pointer.x,
        /** @type {number} */ (item.screenY) - pointer.y,
      ),
    }))
    .filter((entry) => entry.distance < TOOLTIP_RADIUS_PX)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 5);
  /** @type {Array<{x: number, y: number, w: number, h: number}>} */
  const placed = [];
  const boxWidth = 140;
  const boxHeight = 78;
  near.forEach(({ item }) => {
    const sx = /** @type {number} */ (item.screenX);
    const sy = /** @type {number} */ (item.screenY);
    const bx = Math.max(4, Math.min(canvasSize.width - boxWidth - 4, sx - boxWidth / 2));
    let by = sy - boxHeight - 14;
    let tries = 0;
    /**
     * Whether the box at (bx, by) overlaps a box placed earlier.
     *
     * @returns {boolean} True on overlap.
     */
    const overlaps = () =>
      placed.some((p) => bx < p.x + p.w && bx + boxWidth > p.x && by < p.y + p.h && by + boxHeight > p.y);
    while (overlaps() && tries++ < 6) by -= boxHeight + 4;
    if (by < 56) {
      by = sy + 14;
      tries = 0;
      while (overlaps() && tries++ < 6) by += boxHeight + 4;
    }
    placed.push({ x: bx, y: by, w: boxWidth, h: boxHeight });

    g.strokeStyle = '#ffffffaa';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(sx, sy);
    g.lineTo(bx + boxWidth / 2, by < sy ? by + boxHeight : by);
    g.stroke();
    g.fillStyle = '#1c1410f2';
    g.strokeStyle = '#ffffff66';
    roundedRect(g, bx, by, boxWidth, boxHeight, 10);
    g.fill();
    g.stroke();

    if (item.work && item.work.t === 'i') {
      const image = thumbnail(item.work);
      if (image.complete && image.naturalWidth) {
        // Cover-fit the image into a 64 px rounded square on the right (RTL).
        g.save();
        roundedRect(g, bx + boxWidth - 70, by + 7, 64, 64, 6);
        g.clip();
        const k = Math.max(64 / image.naturalWidth, 64 / image.naturalHeight);
        const dw = image.naturalWidth * k;
        const dh = image.naturalHeight * k;
        g.drawImage(image, bx + boxWidth - 70 + (64 - dw) / 2, by + 7 + (64 - dh) / 2, dw, dh);
        g.restore();
      }
    } else {
      g.font = '34px system-ui';
      g.textAlign = 'center';
      g.fillStyle = '#fff';
      g.fillText(item.pedestal ? '🗿' : '🖼', bx + boxWidth - 38, by + 50);
    }
    g.textAlign = 'right';
    g.direction = 'rtl';
    g.fillStyle = '#fff';
    g.font = 'bold 13px system-ui,Arial';
    g.fillText(String(item.name || 'ללא שם'), bx + boxWidth - 78, by + 30, boxWidth - 88);
    if (item.year) {
      g.fillStyle = '#ffffffaa';
      g.font = '11px system-ui,Arial';
      g.fillText(String(item.year), bx + boxWidth - 78, by + 48, boxWidth - 88);
    }
    g.textAlign = 'center';
  });
  g.strokeStyle = '#ffffff33';
  g.lineWidth = 1;
  g.beginPath();
  g.arc(pointer.x, pointer.y, TOOLTIP_RADIUS_PX, 0, 7);
  g.stroke();
}

/**
 * Redraw the plan if something changed: grid, rooms, pillars, walls, doors, names and sizes,
 * selection, artwork and pedestal dots, the player arrow, and tooltips near the pointer.
 * Called every frame by the main loop while the plan is showing; cheap when nothing changed.
 *
 * @returns {void}
 */
export function drawPlan() {
  if (!session.planDirty || session.mode !== 'plan') return;
  session.planDirty = false;
  const g = context;
  const scale = planView.scale;
  const { width, height } = canvasSize;
  g.setTransform(canvasSize.pixelRatio, 0, 0, canvasSize.pixelRatio, 0, 0);
  g.fillStyle = '#17110d';
  g.fillRect(0, 0, width, height);

  // 1 m grid, brighter every 5 m. Hidden when zoomed far out.
  if (scale >= 9) {
    const x0 = Math.floor(toWorldX(0));
    const x1 = Math.ceil(toWorldX(width));
    const z0 = Math.floor(toWorldZ(0));
    const z1 = Math.ceil(toWorldZ(height));
    g.lineWidth = 1;
    for (let x = x0; x <= x1; x++) {
      g.strokeStyle = x % 5 ? '#ffffff0d' : '#ffffff24';
      g.beginPath();
      g.moveTo(toScreenX(x), 0);
      g.lineTo(toScreenX(x), height);
      g.stroke();
    }
    for (let z = z0; z <= z1; z++) {
      g.strokeStyle = z % 5 ? '#ffffff0d' : '#ffffff24';
      g.beginPath();
      g.moveTo(0, toScreenY(z));
      g.lineTo(width, toScreenY(z));
      g.stroke();
    }
  }

  const geometry = computeGeometry(state.L);
  const rooms = state.L.rooms;
  rooms.forEach((room) => {
    g.fillStyle = room.k === 'cor' ? '#34434e' : '#4a382b';
    g.fillRect(toScreenX(room.x), toScreenY(room.z), room.w * scale, room.d * scale);
  });
  rooms.forEach((room) => {
    if (room.pil && room.pil.on) {
      const side = room.pil.s * scale;
      g.fillStyle = '#8f8575';
      g.fillRect(toScreenX(room.x + room.w / 2) - side / 2, toScreenY(room.z + room.d / 2) - side / 2, side, side);
    }
  });
  g.lineCap = 'butt';
  g.strokeStyle = '#f3efe6';
  g.lineWidth = Math.max(3, 0.2 * scale); // true 20 cm wall thickness, but never thinner than 3 px
  geometry.segments.forEach((segment) => strokeWallLine(g, segment));
  g.strokeStyle = '#e8a33d';
  geometry.openings.forEach((opening) => {
    if (opening.door) strokeWallLine(g, opening);
  });

  g.textAlign = 'center';
  g.direction = 'rtl';
  rooms.forEach((room) => {
    const roomy = room.d * scale > 46; // enough height for name and size inside
    g.fillStyle = '#ffffffcc';
    g.font = 'bold 13px system-ui,Arial';
    g.fillText(
      room.n,
      toScreenX(room.x + room.w / 2),
      toScreenY(room.z) + (room.id === session.selectedRoomId || roomy ? 22 : -6),
      room.w * scale - 8,
    );
    g.font = '11px system-ui,Arial';
    g.fillStyle = '#ffffff99';
    if (roomy) {
      g.fillText(
        `${+room.w.toFixed(1)} × ${+room.d.toFixed(1)} מ׳`,
        toScreenX(room.x + room.w / 2),
        toScreenY(room.z) + 38,
        room.w * scale - 8,
      );
    }
  });

  const selected = selectedRoom();
  if (selected) drawSelection(g, selected);

  /** @type {PlanItem[]} */
  const items = [];
  state.a.forEach((art) => {
    const work = state.w.find((candidate) => candidate.id === art.w);
    if (work) items.push({ x: art.p[0], z: art.p[2], name: work.n, year: work.y, pedestal: false, work });
  });
  state.p.forEach((pedestal) => {
    const work = pedestal.m ? state.w.find((candidate) => candidate.id === pedestal.m) : undefined;
    items.push({
      x: pedestal.x,
      z: pedestal.z,
      name: work ? work.n : 'בסיס ריק',
      year: work ? work.y : '',
      pedestal: true,
      work: null,
    });
  });
  items.forEach((item) => {
    item.screenX = toScreenX(item.x);
    item.screenY = toScreenY(item.z);
    g.fillStyle = item.pedestal ? '#ffd9a0' : '#fff';
    g.strokeStyle = '#000b';
    g.lineWidth = 1.2;
    g.beginPath();
    if (item.pedestal) g.rect(item.screenX - 5, item.screenY - 5, 10, 10);
    else g.arc(item.screenX, item.screenY, 4.5, 0, 7);
    g.fill();
    g.stroke();
  });

  // Player arrow, pointing where the camera looks.
  {
    const forwardX = Math.sin(session.player.yaw);
    const forwardZ = Math.cos(session.player.yaw);
    const sx = toScreenX(session.player.x);
    const sy = toScreenY(session.player.z);
    const angle = Math.atan2(-forwardZ, -forwardX);
    g.fillStyle = '#4aa3ff';
    g.strokeStyle = '#fff';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(sx + Math.cos(angle) * 11, sy + Math.sin(angle) * 11);
    g.lineTo(sx + Math.cos(angle + 2.5) * 8, sy + Math.sin(angle + 2.5) * 8);
    g.lineTo(sx + Math.cos(angle - 2.5) * 8, sy + Math.sin(angle - 2.5) * 8);
    g.closePath();
    g.fill();
    g.stroke();
  }

  if (hoverPointer && !drag) drawTooltips(g, items, hoverPointer);
}
