// Unit tests for site/src/inspect-rules.js (the closer look at a sculpture, Phase 7).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  DOUBLE_TAP_MS,
  IDENTITY,
  MAX_ZOOM,
  MIN_ZOOM,
  RADIANS_PER_PX,
  cameraDistance,
  clampZoom,
  dragRotation,
  fitDistance,
  isDoubleTap,
  multiplyQuat,
  pinchZoom,
  quatFromAxisAngle,
  rollRotation,
  rotateVector,
  startView,
  twoFingerChange,
  wheelZoom,
} from '../../site/src/inspect-rules.js';

const close = (actual, expected, label, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${label}: ${actual} instead of ${expected}`);
const closeVector = (actual, expected, label, tolerance = 1e-9) =>
  expected.forEach((value, index) => close(actual[index], value, `${label}[${index}]`, tolerance));
/**
 * Assert two quaternions turn alike (q and -q are the same turn).
 *
 * @param {number[]} a First.
 * @param {number[]} b Second.
 * @param {string} label Message.
 * @returns {void}
 */
const sameTurn = (a, b, label) => {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  close(Math.abs(dot), 1, label, 1e-9);
};
const FRONT = [0, 0, 1]; // the side facing the camera on +z

test('start view matches THREE.Euler XYZ, the rotation artworks.js gives the model on its pedestal', () => {
  for (const degrees of [
    [0, 0, 0],
    [90, 0, 0],
    [0, 45, 0],
    [30, -60, 120],
    [-90, 180, 15],
  ]) {
    const expected = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(...degrees.map((value) => (value * Math.PI) / 180), 'XYZ'),
    );
    const { orientation, zoom } = startView(degrees);
    sameTurn(orientation, [expected.x, expected.y, expected.z, expected.w], `r=${degrees}`);
    assert.equal(zoom, MIN_ZOOM);
  }
  assert.deepEqual(startView(undefined).orientation, [0, 0, 0, 1], 'no rotation saved: as modeled');
});

test('a drag to the right turns the front to the right, a drag down turns it down', () => {
  const quarter = Math.PI / 2 / RADIANS_PER_PX; // pixels for a quarter turn
  closeVector(rotateVector(dragRotation(IDENTITY, quarter, 0), FRONT), [1, 0, 0], 'right');
  closeVector(rotateVector(dragRotation(IDENTITY, -quarter, 0), FRONT), [-1, 0, 0], 'left');
  closeVector(rotateVector(dragRotation(IDENTITY, 0, quarter), FRONT), [0, -1, 0], 'down');
  closeVector(rotateVector(dragRotation(IDENTITY, 0, -quarter), FRONT), [0, 1, 0], 'up');
});

test('every side can be brought to the front, the bottom too', () => {
  const quarter = Math.PI / 2 / RADIANS_PER_PX;
  // The bottom (-y in the model) faces the camera after dragging up by a quarter turn.
  closeVector(rotateVector(dragRotation(IDENTITY, 0, -quarter), [0, -1, 0]), FRONT, 'bottom');
  closeVector(rotateVector(dragRotation(IDENTITY, quarter * 2, 0), [0, 0, -1]), FRONT, 'back');
});

test('drags turn around the screen axes, whatever the current turn (trackball)', () => {
  // After turning the sculpture on its side, a drag to the right still turns about screen up.
  const tilted = quatFromAxisAngle([1, 0, 0], 1.1);
  const turned = dragRotation(tilted, 100, 0);
  const screenTurn = quatFromAxisAngle([0, 1, 0], 100 * RADIANS_PER_PX);
  sameTurn(turned, multiplyQuat(screenTurn, tilted), 'left multiply');
  const length = Math.hypot(...turned);
  close(length, 1, 'stays a unit quaternion');
  assert.equal(dragRotation(tilted, 0, 0), tilted, 'no movement, no change');
});

test('a diagonal drag turns about one tilted axis by its whole length', () => {
  const turned = dragRotation(IDENTITY, 30, 40);
  const expected = quatFromAxisAngle([40, 30, 0], 50 * RADIANS_PER_PX);
  sameTurn(turned, expected, 'diagonal');
});

test('many small drags keep the orientation a unit quaternion', () => {
  let orientation = startView([10, 20, 30]).orientation;
  for (let step = 0; step < 5000; step++) orientation = dragRotation(orientation, 3, -2);
  close(Math.hypot(...orientation), 1, 'length', 1e-12);
});

test('a clockwise twist rolls the sculpture clockwise as seen from the camera', () => {
  const rolled = rollRotation(IDENTITY, Math.PI / 2);
  // The top (+y) goes to the right (+x) when turned clockwise on screen.
  closeVector(rotateVector(rolled, [0, 1, 0]), [1, 0, 0], 'top to the right');
  closeVector(rotateVector(rolled, FRONT), FRONT, 'front stays front');
  assert.equal(rollRotation(IDENTITY, 0), IDENTITY);
});

test('two fingers: distance ratio and clockwise twist', () => {
  const a = { x: 100, y: 400 };
  const apart = twoFingerChange(a, { x: 200, y: 400 }, a, { x: 300, y: 400 });
  close(apart.scale, 2, 'twice as far apart');
  close(apart.twist, 0, 'no twist');
  // Second finger moves from the right of the first to below it: clockwise on a screen with y down.
  const twisted = twoFingerChange(a, { x: 200, y: 400 }, a, { x: 100, y: 500 });
  close(twisted.scale, 1, 'same distance');
  close(twisted.twist, Math.PI / 2, 'quarter turn clockwise');
  // Across the -pi/pi seam the twist stays small.
  const seam = twoFingerChange(a, { x: 0, y: 401 }, a, { x: 0, y: 399 });
  assert.ok(Math.abs(seam.twist) < 0.05, `seam ${seam.twist}`);
  assert.deepEqual(
    twoFingerChange(a, { x: 104, y: 400 }, a, { x: 300, y: 400 }),
    { scale: 1, twist: 0 },
    'fingers too close',
  );
});

test('zoom stays between fitting the whole sculpture and four times closer', () => {
  assert.equal(MIN_ZOOM, 1);
  assert.equal(MAX_ZOOM, 4);
  assert.equal(clampZoom(0.2), 1);
  assert.equal(clampZoom(9), 4);
  assert.equal(clampZoom(2.5), 2.5);
  assert.equal(clampZoom(NaN), 1);
  assert.equal(pinchZoom(1, 2), 2, 'fingers twice as far: twice as close');
  assert.equal(pinchZoom(3, 2), 4, 'clamped at the top');
  assert.equal(pinchZoom(1.5, 0.25), 1, 'clamped at the fit');
  assert.ok(wheelZoom(1, -100) > 1, 'wheel up zooms in');
  assert.equal(wheelZoom(1, 100), 1, 'wheel down at the fit stays');
  assert.equal(wheelZoom(4, -1000), 4, 'wheel up at the top stays');
  close(wheelZoom(wheelZoom(2, -120), 120), 2, 'wheel up and down cancel');
});

test('fit distance keeps the whole sculpture on screen, portrait or landscape', () => {
  const radius = 0.5;
  for (const aspect of [390 / 844, 1, 16 / 9]) {
    const distance = fitDistance(radius, 35, aspect, 1);
    const halfVertical = (35 * Math.PI) / 360;
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * aspect);
    const half = Math.min(halfVertical, halfHorizontal);
    // The sphere's edge touches the narrower side of the view exactly.
    close(Math.asin(radius / distance), half, `aspect ${aspect}`);
  }
  assert.ok(fitDistance(0.5, 35, 0.46) > fitDistance(0.5, 35, 1.8), 'a portrait phone stands farther back');
  assert.ok(fitDistance(0.5, 35, 1) > fitDistance(0.5, 35, 1, 1), 'margin adds room');
  close(cameraDistance(8, 4), 2, 'zoom 4: a quarter of the distance');
  close(cameraDistance(8, 10), 2, 'zoom clamped');
  close(cameraDistance(8, 1), 8, 'zoom 1: the fit');
});

test('reset returns to the start view', () => {
  let { orientation, zoom } = startView([0, 90, 0]);
  const start = orientation;
  orientation = dragRotation(orientation, 120, 80);
  zoom = pinchZoom(zoom, 3);
  assert.notDeepEqual(orientation, start);
  assert.equal(zoom, 3);
  ({ orientation, zoom } = startView([0, 90, 0]));
  assert.deepEqual(orientation, start);
  assert.equal(zoom, 1);
});

test('double tap: two taps close in time and place', () => {
  const first = { time: 1000, x: 200, y: 300 };
  assert.equal(isDoubleTap(null, first), false);
  assert.equal(isDoubleTap(first, { time: 1200, x: 210, y: 310 }), true);
  assert.equal(isDoubleTap(first, { time: 1000 + DOUBLE_TAP_MS + 1, x: 200, y: 300 }), false, 'too slow');
  assert.equal(isDoubleTap(first, { time: 1100, x: 260, y: 300 }), false, 'too far apart');
  assert.equal(isDoubleTap(first, { time: 900, x: 200, y: 300 }), false, 'clock went back');
});
