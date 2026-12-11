// @ts-check
/**
 * @file Input and camera in the 3D gallery: keyboard (WASD, arrows, undo shortcuts), drag to
 * look, tap to set the nail, long press or right click for the menu, the touch joystick,
 * walking and running with collision, and the first-person or third-person camera.
 * Running: Shift held on a keyboard; on touch the 🏃 toggle, or the finger pulled past the
 * joystick's edge. Speed ramps up and down briefly (gait.js); third person is slower and moves the
 * figure of avatar.js; its camera follows smoothly and still never passes through a wall.
 *
 * Owns: keys held, the look drag, the joystick vector, the run toggle, the player's velocity,
 * picking, the nail position, the view toggle, the smoothed third-person camera.
 * Must not: change saved state directly (menus in art-menu.js do).
 * Depends on: global THREE, state.js, app.js, world.js, artworks.js (streaming), art-menu.js, room-panel.js,
 * work-view.js, dom.js, gait.js, avatar.js.
 *
 * Viewer mode (`session.readOnly`): no nail and no menus; tapping or long-pressing a work opens it
 * larger (work-view.js). The same tap opens it for the admin when editing is off.
 */

import { cancelArtworkMove } from './app.js';
import { openMenu, placeCarriedArtwork, placeCarriedPedestal } from './art-menu.js';
import { updateStreaming } from './artworks.js';
import { openAvatarPicker, prepareAvatar, updateAvatar } from './avatar.js';
import { IS_COARSE_POINTER, byId } from './dom.js';
import { followPoint, rampVelocity } from './gait.js';
import { RUN_SPEED_MPS, THIRD_PERSON_RUN_SPEED_MPS, THIRD_PERSON_WALK_SPEED_MPS, WALK_SPEED_MPS } from './layout.js';
import { deleteSelectedRoom } from './room-panel.js';
import { session } from './state.js';
import { openWorkView } from './work-view.js';
import {
  EYE_HEIGHT_M,
  avatar,
  camera,
  canStand,
  dynamicGroup,
  floorMeshes,
  nailMarker,
  renderer,
  updateRoomLights,
  wallMeshes,
} from './world.js';

/** @typedef {import('./state.js').PickHit} PickHit */

/** Picks farther than this are ignored, meters. */
const MAX_PICK_DISTANCE_M = 16;
/** Look sensitivity, radians per pixel dragged. */
const YAW_PER_PX = 0.005;
const PITCH_PER_PX = 0.004;
/** Pointer travel that turns a tap into a look drag, pixels. */
const DRAG_THRESHOLD_PX = 8;
/** Hold time for a long press on touch, milliseconds. */
const LONG_PRESS_MS = 550;
/** Third-person camera distance behind the player, meters, and its wall margin. */
const THIRD_PERSON_DISTANCE_M = 3;
const CAMERA_MARGIN_M = 0.2;
/** A camera target farther than this from the smoothed camera is jumped to, not followed (a jump to a work), meters. */
const CAMERA_SNAP_M = 2;
/** Lights are re-assigned to rooms every this many frames (cheap enough, not every frame). */
const LIGHT_UPDATE_FRAMES = 20;
/** Time between checks of what to load near the visitor, milliseconds. Time, not frames: slow phones have few frames. */
const STREAMING_UPDATE_MS = 500;

/** @type {Record<string, boolean>} Keys currently held, by KeyboardEvent.code. */
const keysDown = {};
/** Joystick deflection, -1..1 on each axis (x right, z down); `beyond` when the finger is past the pad's edge. */
const joystick = { x: 0, z: 0, beyond: false };
/** The 🏃 toggle on touch screens: run until tapped again. */
let runToggled = false;
/** @type {null | {x: number, y: number, moved: boolean, longPressed: boolean, timer?: number}} Current look drag on the 3D canvas. */
let lookDrag = null;
/** The player's velocity after the speed ramp, meters per second (x, z). */
let velocity = { x: 0, z: 0 };
/** @type {{x: number, y: number, z: number}|null} Smoothed third-person camera position; null in first person. */
let followCamera = null;
let frameCount = 0;
let lastStreamingUpdate = 0;
const raycaster = new THREE.Raycaster();

/**
 * What is under a screen point: wall, floor, artwork or pedestal, within 16 m.
 *
 * @param {number} sx Screen x, CSS pixels.
 * @param {number} sy Screen y, CSS pixels.
 * @returns {PickHit|null} The hit, or null.
 */
function pickAt(sx, sy) {
  raycaster.setFromCamera({ x: (sx / innerWidth) * 2 - 1, y: (-sy / innerHeight) * 2 + 1 }, camera);
  const hit = raycaster
    .intersectObjects([...wallMeshes, ...floorMeshes, dynamicGroup], true)
    .find((/** @type {any} */ candidate) => candidate.object.userData.k);
  if (!hit || hit.distance > MAX_PICK_DISTANCE_M) return null;
  const data = hit.object.userData;
  return {
    kind: data.k,
    id: data.id,
    roomId: data.rid,
    onPillar: !!data.pl,
    face: data.face,
    point: hit.point.clone(),
    normal: hit.face.normal.clone().transformDirection(hit.object.matrixWorld),
  };
}

/**
 * Show the nail marker at the cursor, slightly off the surface. Hidden on artworks.
 *
 * @returns {void}
 */
function showNail() {
  const cursor = session.cursor;
  nailMarker.visible = !!cursor && cursor.kind !== 'art';
  if (cursor) nailMarker.position.copy(cursor.point).addScaledVector(cursor.normal, 0.03);
}

/**
 * Handle a tap or a menu request at a screen point. A carried pedestal is placed on floor taps.
 * A carried artwork is hung on wall taps and put back on floor taps; other taps leave it lifted.
 * In edit mode a tap sets the nail and opens the menu for art and pedestals. With editing off a
 * tap on a work opens it larger; a viewer gets only that, whatever the gesture.
 *
 * @param {number} sx Screen x, CSS pixels.
 * @param {number} sy Screen y, CSS pixels.
 * @param {boolean} wantsMenu Right click or long press.
 * @returns {void}
 */
function tapAt(sx, sy, wantsMenu) {
  const hit = pickAt(sx, sy);
  const onWork = !!hit && (hit.kind === 'art' || hit.kind === 'ped');
  if (session.readOnly) {
    if (onWork) openWorkView(/** @type {'art'|'ped'} */ (hit.kind), String(hit.id));
    return;
  }
  if (!wantsMenu && !session.editEnabled && onWork) {
    openWorkView(/** @type {'art'|'ped'} */ (hit.kind), String(hit.id));
    return;
  }
  if (session.carriedArtworkId && session.editEnabled && !wantsMenu) {
    if (hit && hit.kind === 'wall') placeCarriedArtwork(hit);
    else if (hit && hit.kind === 'floor') cancelArtworkMove();
    return;
  }
  if (session.carriedPedestalId && session.editEnabled && hit && hit.kind === 'floor') {
    placeCarriedPedestal(hit.point.x, hit.point.z);
    return;
  }
  if (wantsMenu) {
    session.cursor = hit;
    showNail();
    openMenu();
  } else if (session.editEnabled) {
    session.cursor = hit;
    showNail();
    if (hit && (hit.kind === 'art' || hit.kind === 'ped')) openMenu();
  }
}

/**
 * Switch between first person and the third-person avatar.
 *
 * @returns {void}
 */
function toggleView() {
  session.thirdPerson = !session.thirdPerson;
  byId('vb').textContent = session.thirdPerson ? '🧍 גוף שלישי' : '👁 POV';
  // The figure picker only makes sense when the figure shows; the file loads on the first switch.
  byId('avatar-pick').hidden = !session.thirdPerson;
  if (session.thirdPerson) prepareAvatar();
}

/**
 * Wire keyboard, 3D canvas, joystick and the view button. Shows the help line for 9 seconds.
 *
 * @param {{undo: () => void, redo: () => void}} historyActions Undo and redo.
 * @returns {void}
 */
export function initControls(historyActions) {
  addEventListener('keydown', (event) => {
    const target = /** @type {HTMLElement|null} */ (event.target);
    if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
    const withModifier = event.ctrlKey || event.metaKey;
    if (withModifier && event.code === 'KeyZ') {
      event.preventDefault();
      if (event.shiftKey) historyActions.redo();
      else historyActions.undo();
      return;
    }
    if (withModifier && event.code === 'KeyY') {
      event.preventDefault();
      historyActions.redo();
      return;
    }
    if (event.key === 'Shift') session.planDirty = true;
    if (event.key === 'Escape' && cancelArtworkMove()) return;
    if (session.mode === 'plan' && (event.key === 'Delete' || event.key === 'Backspace') && session.selectedRoomId) {
      deleteSelectedRoom();
      return;
    }
    keysDown[event.code] = true;
  });
  addEventListener('keyup', (event) => {
    keysDown[event.code] = false;
    if (event.key === 'Shift') session.planDirty = true;
  });

  const canvas = renderer.domElement;
  canvas.addEventListener('pointerdown', (/** @type {PointerEvent} */ event) => {
    const drag = { x: event.clientX, y: event.clientY, moved: false, longPressed: false, timer: undefined };
    lookDrag = drag;
    if (event.pointerType === 'touch') {
      const { clientX, clientY } = event;
      drag.timer = /** @type {any} */ (
        setTimeout(() => {
          if (lookDrag === drag && !drag.moved) {
            drag.longPressed = true;
            tapAt(clientX, clientY, true);
          }
        }, LONG_PRESS_MS)
      );
    }
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (/** @type {PointerEvent} */ event) => {
    if (!lookDrag) return;
    const dx = event.clientX - lookDrag.x;
    const dy = event.clientY - lookDrag.y;
    if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) lookDrag.moved = true;
    if (lookDrag.moved) {
      session.player.yaw -= dx * YAW_PER_PX;
      session.player.pitch = Math.max(-1, Math.min(1, session.player.pitch - dy * PITCH_PER_PX));
      lookDrag.x = event.clientX;
      lookDrag.y = event.clientY;
    }
  });
  canvas.addEventListener('pointerup', (/** @type {PointerEvent} */ event) => {
    if (!lookDrag) return;
    clearTimeout(lookDrag.timer);
    if (!lookDrag.moved && !lookDrag.longPressed && event.button === 0) tapAt(event.clientX, event.clientY, false);
    lookDrag = null;
  });
  canvas.addEventListener('pointercancel', () => {
    if (lookDrag) clearTimeout(lookDrag.timer);
    lookDrag = null;
  });
  canvas.addEventListener('contextmenu', (/** @type {MouseEvent} */ event) => {
    event.preventDefault();
    tapAt(event.clientX, event.clientY, true);
  });

  // Touch joystick: 120 px pad, knob travel 40 px, full speed at 50 px from the center, running
  // past the pad's edge (60 px), so pulling further means "faster" without lifting the finger.
  const stick = byId('stick');
  const knob = byId('knob');
  /** @type {number|null} */
  let stickPointer = null;
  const runButton = byId('run');
  if (IS_COARSE_POINTER) stick.style.display = runButton.style.display = 'block';
  runButton.addEventListener('click', () => {
    runToggled = !runToggled;
    runButton.classList.toggle('on', runToggled);
    runButton.setAttribute('aria-pressed', String(runToggled));
  });
  /**
   * Update the joystick vector from a pointer position on the pad.
   *
   * @param {PointerEvent} event Pointer event.
   * @returns {void}
   */
  const moveStick = (event) => {
    const rect = stick.getBoundingClientRect();
    const dx = (event.clientX - rect.left - 60) / 50;
    const dy = (event.clientY - rect.top - 60) / 50;
    const length = Math.min(1, Math.hypot(dx, dy));
    joystick.beyond = Math.hypot(dx, dy) > 60 / 50;
    const angle = Math.atan2(dy, dx);
    joystick.x = Math.cos(angle) * length;
    joystick.z = Math.sin(angle) * length;
    knob.style.transform = `translate(${joystick.x * 40}px,${joystick.z * 40}px)`;
  };
  stick.addEventListener('pointerdown', (event) => {
    stickPointer = event.pointerId;
    stick.setPointerCapture(stickPointer);
    moveStick(event);
  });
  stick.addEventListener('pointermove', (event) => {
    if (event.pointerId === stickPointer) moveStick(event);
  });
  /**
   * Release the joystick.
   *
   * @param {PointerEvent} event Pointer event.
   * @returns {void}
   */
  const releaseStick = (event) => {
    if (event.pointerId !== stickPointer) return;
    stickPointer = null;
    joystick.x = joystick.z = 0;
    joystick.beyond = false;
    knob.style.transform = '';
  };
  stick.addEventListener('pointerup', releaseStick);
  stick.addEventListener('pointercancel', releaseStick);

  byId('vb').addEventListener('click', toggleView);
  byId('avatar-pick').addEventListener('click', openAvatarPicker);
  byId('menu-open').addEventListener('click', () => {
    if (!session.readOnly) openMenu();
  });
  byId('u1').addEventListener('click', historyActions.undo);
  byId('r1').addEventListener('click', historyActions.redo);

  const help = byId('h');
  if (session.readOnly) {
    help.textContent = IS_COARSE_POINTER
      ? 'ג׳ויסטיק לתנועה · גרור להסתכלות · הקשה על יצירה = הגדלה'
      : 'WASD לתנועה · גרור להסתכלות · קליק על יצירה = הגדלה';
  } else {
    help.textContent = IS_COARSE_POINTER
      ? 'ג׳ויסטיק לתנועה · גרור להסתכלות · הקשה = מסמר · לחיצה ארוכה = תפריט'
      : 'WASD לתנועה · גרור להסתכלות · קליק = מסמר · קליק ימני = תפריט';
  }
  setTimeout(() => {
    if (!session.carriedPedestalId && !session.carriedArtworkId) help.style.opacity = '0';
  }, 9000);
}

/**
 * Advance one frame in the gallery: walk or run with a short speed ramp (each axis checked
 * separately so you slide along walls), move and animate the figure in third person, move the
 * lights now and then, and place the camera.
 *
 * @param {number} dt Seconds since the last frame, capped at MAX_FRAME_SECONDS (layout.js) by the
 *   caller; that cap keeps a running step shorter than the player margin, and the ramp never goes
 *   faster than the running speed (gait.js), so it still holds.
 * @returns {void}
 */
export function updateGalleryFrame(dt) {
  const player = session.player;
  let forward =
    (keysDown.KeyW || keysDown.ArrowUp ? 1 : 0) - (keysDown.KeyS || keysDown.ArrowDown ? 1 : 0) - joystick.z;
  let right =
    (keysDown.KeyD || keysDown.ArrowRight ? 1 : 0) - (keysDown.KeyA || keysDown.ArrowLeft ? 1 : 0) + joystick.x;
  const length = Math.hypot(forward, right);
  if (length > 1) {
    forward /= length;
    right /= length;
  }
  // Forward is (-sin(yaw), -cos(yaw)) on the x,z plane; right is perpendicular to it.
  const sinYaw = Math.sin(player.yaw);
  const cosYaw = Math.cos(player.yaw);
  const running = keysDown.ShiftLeft || keysDown.ShiftRight || runToggled || joystick.beyond;
  const speeds = session.thirdPerson
    ? { walk: THIRD_PERSON_WALK_SPEED_MPS, run: THIRD_PERSON_RUN_SPEED_MPS }
    : { walk: WALK_SPEED_MPS, run: RUN_SPEED_MPS };
  const speed = running ? speeds.run : speeds.walk;
  velocity = rampVelocity(
    velocity,
    { x: (-sinYaw * forward + cosYaw * right) * speed, z: (-cosYaw * forward - sinYaw * right) * speed },
    dt,
  );
  const startX = player.x;
  const startZ = player.z;
  // A blocked axis loses its speed, so pushing into a wall does not store up momentum.
  if (canStand(player.x + velocity.x * dt, player.z)) player.x += velocity.x * dt;
  else velocity.x = 0;
  if (canStand(player.x, player.z + velocity.z * dt)) player.z += velocity.z * dt;
  else velocity.z = 0;
  if (++frameCount % LIGHT_UPDATE_FRAMES === 0) updateRoomLights();
  if (performance.now() - lastStreamingUpdate >= STREAMING_UPDATE_MS) {
    lastStreamingUpdate = performance.now();
    updateStreaming();
  }
  avatar.visible = session.thirdPerson;
  avatar.position.set(player.x, 0, player.z);
  if (!session.thirdPerson) {
    followCamera = null;
    camera.position.set(player.x, EYE_HEIGHT_M, player.z);
    camera.rotation.set(player.pitch, player.yaw, 0);
    return;
  }
  // Pull the camera in from 3 m until it is clear of walls, so it never clips through one: coarse
  // steps first, then 5 cm steps near the figure, where a backed-up player needs them. If nothing is
  // clear (the player pressed into a corner), the camera stands where the player does.
  let x = player.x;
  let z = player.z;
  const horizontal = Math.cos(player.pitch);
  for (let distance = THIRD_PERSON_DISTANCE_M; distance >= 0.1; distance -= distance > 0.5 ? 0.25 : 0.05) {
    const tryX = player.x + sinYaw * distance * horizontal;
    const tryZ = player.z + cosYaw * distance * horizontal;
    if (canStand(tryX, tryZ, CAMERA_MARGIN_M)) {
      x = tryX;
      z = tryZ;
      break;
    }
  }
  const target = { x, y: Math.max(0.4, Math.min(3.6, EYE_HEIGHT_M - 3 * Math.sin(player.pitch))), z };
  // Follow smoothly; jump when far (just switched view, or a jump to a work), and fall back to the
  // checked target whenever the smoothed point would sit inside a wall's margin.
  const far = !followCamera || Math.hypot(target.x - followCamera.x, target.z - followCamera.z) > CAMERA_SNAP_M;
  let next = far ? target : followPoint(/** @type {any} */ (followCamera), target, dt);
  if (!canStand(next.x, next.z, CAMERA_MARGIN_M)) next = target;
  followCamera = next;
  camera.position.set(next.x, next.y, next.z);
  camera.lookAt(player.x, 1.4, player.z);
  const moved = dt > 0 ? { x: (player.x - startX) / dt, z: (player.z - startZ) / dt } : { x: 0, z: 0 };
  updateAvatar(dt, moved, speeds, Math.hypot(next.x - player.x, next.z - player.z));
}
