// @ts-check
/**
 * @file The math of the closer look at a sculpture (Phase 7): turning it with a drag, rolling it
 * with a two-finger twist, zooming with a pinch or the wheel, the start view, and a double tap.
 *
 * Orientation is a unit quaternion `[x, y, z, w]`, the same layout as THREE.Quaternion, so the
 * view can copy it straight in. The camera stays still on +z, looking at the origin with +y up, so
 * the screen's axes are the world's axes: a drag turns the sculpture around the screen's own axes
 * (trackball style), and every side can be brought to the front, the bottom too.
 *
 * Screen coordinates are CSS pixels with y pointing down, as in pointer events.
 *
 * Owns: quaternion helpers, drag / twist / pinch / wheel rules, zoom limits, fit distance, reset.
 * Must not: touch the DOM, THREE or shared state. Pure, unit tested in tests/unit/inspect-rules.test.js.
 * Depends on: util.js.
 */

import { clamp } from './util.js';

/** @typedef {[number, number, number, number]} Quat Unit quaternion `[x, y, z, w]`. */
/** @typedef {{x: number, y: number}} ScreenPoint CSS pixels, y down. */

/** Smallest zoom: the whole sculpture fits the screen. */
export const MIN_ZOOM = 1;
/** Largest zoom: about four times closer than the fit (SPEC.md Phase 7). */
export const MAX_ZOOM = 4;
/**
 * Turn per pixel dragged, radians. A full phone-width swipe (about 390 px) is a little more than
 * half a turn, so one swipe brings the back to the front without the sculpture spinning away.
 */
export const RADIANS_PER_PX = 0.008;
/** Wheel zoom: one 100 px notch zooms by about 16%. */
export const WHEEL_ZOOM_PER_PX = 0.0015;
/** Two taps closer than this in time (milliseconds) and space (pixels) are a double tap. */
export const DOUBLE_TAP_MS = 320;
export const DOUBLE_TAP_PX = 30;
/** Room left around the sculpture at zoom 1, as a factor of its radius (buttons and caption). */
export const FIT_MARGIN = 1.15;

/** @type {Quat} */
export const IDENTITY = [0, 0, 0, 1];

/**
 * Hamilton product `a * b`: first turn by `b`, then by `a`.
 *
 * @param {Quat} a Left quaternion.
 * @param {Quat} b Right quaternion.
 * @returns {Quat} The product.
 */
export function multiplyQuat(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/**
 * Scale a quaternion back to length 1. Many small turns multiplied together drift a little.
 *
 * @param {Quat} q Quaternion.
 * @returns {Quat} Unit quaternion (identity if `q` is zero).
 */
export function normalizeQuat(q) {
  const length = Math.hypot(q[0], q[1], q[2], q[3]);
  if (length < 1e-12) return [...IDENTITY];
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

/**
 * A turn around an axis.
 *
 * @param {number[]} axis Axis `[x, y, z]`, any length but not zero.
 * @param {number} angle Radians, counterclockwise when looking down the axis toward the origin.
 * @returns {Quat} Unit quaternion.
 */
export function quatFromAxisAngle(axis, angle) {
  const length = Math.hypot(axis[0], axis[1], axis[2]);
  if (length < 1e-12) return [...IDENTITY];
  const s = Math.sin(angle / 2) / length;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}

/**
 * The pedestal's model rotation as a quaternion, with the same rule as THREE.Euler's default
 * order 'XYZ' (artworks.js sets `model.rotation` that way), so the start view matches the gallery.
 *
 * @param {number[]|undefined} degrees Rotation `[x, y, z]` in degrees, or undefined for none.
 * @returns {Quat} Unit quaternion.
 */
export function quatFromEulerDegrees(degrees) {
  const [x, y, z] = (degrees || [0, 0, 0]).map((value) => ((Number(value) || 0) * Math.PI) / 360);
  const c1 = Math.cos(x);
  const c2 = Math.cos(y);
  const c3 = Math.cos(z);
  const s1 = Math.sin(x);
  const s2 = Math.sin(y);
  const s3 = Math.sin(z);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

/**
 * Turn a vector by a quaternion.
 *
 * @param {Quat} q Unit quaternion.
 * @param {number[]} v Vector `[x, y, z]`.
 * @returns {number[]} The turned vector.
 */
export function rotateVector(q, v) {
  const [x, y, z, w] = q;
  // t = 2 * cross(q.xyz, v); v' = v + w * t + cross(q.xyz, t)
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

/**
 * Turn the sculpture by a one-finger or mouse drag, around the screen's axes: dragging right turns
 * the front to the right (around screen up), dragging down turns the front down (around screen right).
 *
 * @param {Quat} orientation Current orientation.
 * @param {number} dxPx Drag to the right since the last event, pixels.
 * @param {number} dyPx Drag down since the last event, pixels.
 * @param {number} [radiansPerPx] Turn per pixel.
 * @returns {Quat} New orientation.
 */
export function dragRotation(orientation, dxPx, dyPx, radiansPerPx = RADIANS_PER_PX) {
  const distance = Math.hypot(dxPx, dyPx);
  if (distance === 0) return orientation;
  // Screen y points down while world y points up, so a drag down is a positive turn about +x.
  const turn = quatFromAxisAngle([dyPx, dxPx, 0], distance * radiansPerPx);
  // Turn in screen (camera) space: multiply on the left.
  return normalizeQuat(multiplyQuat(turn, orientation));
}

/**
 * Roll the sculpture by a two-finger twist, around the line of sight, following the fingers.
 *
 * @param {Quat} orientation Current orientation.
 * @param {number} twistRad Change of the angle between the fingers on screen, radians, clockwise
 *   positive (screen y points down).
 * @returns {Quat} New orientation.
 */
export function rollRotation(orientation, twistRad) {
  if (!twistRad) return orientation;
  // A clockwise twist on screen is a clockwise turn seen from the camera on +z: negative about +z.
  return normalizeQuat(multiplyQuat(quatFromAxisAngle([0, 0, 1], -twistRad), orientation));
}

/**
 * Keep a zoom inside its limits.
 *
 * @param {number} zoom Wanted zoom (1 = fit).
 * @returns {number} Zoom between MIN_ZOOM and MAX_ZOOM.
 */
export function clampZoom(zoom) {
  return clamp(Number.isFinite(zoom) ? zoom : MIN_ZOOM, MIN_ZOOM, MAX_ZOOM);
}

/**
 * How two fingers changed between two moments: how much farther apart and how much they turned.
 *
 * @param {ScreenPoint} fromA First finger before.
 * @param {ScreenPoint} fromB Second finger before.
 * @param {ScreenPoint} toA First finger now.
 * @param {ScreenPoint} toB Second finger now.
 * @returns {{scale: number, twist: number}} Distance ratio (above 1: apart) and turn in radians,
 *   clockwise positive, wrapped to -pi..pi. Scale is 1 when a distance is too small to measure.
 */
export function twoFingerChange(fromA, fromB, toA, toB) {
  const fromSpan = Math.hypot(fromB.x - fromA.x, fromB.y - fromA.y);
  const toSpan = Math.hypot(toB.x - toA.x, toB.y - toA.y);
  // Fingers closer than 10 px are nearly the same point: angle and ratio would jump.
  if (fromSpan < 10 || toSpan < 10) return { scale: 1, twist: 0 };
  let twist = Math.atan2(toB.y - toA.y, toB.x - toA.x) - Math.atan2(fromB.y - fromA.y, fromB.x - fromA.x);
  if (twist > Math.PI) twist -= 2 * Math.PI;
  if (twist < -Math.PI) twist += 2 * Math.PI;
  return { scale: toSpan / fromSpan, twist };
}

/**
 * Zoom by a pinch: fingers twice as far apart, twice as close.
 *
 * @param {number} zoom Current zoom.
 * @param {number} scale Finger distance ratio from twoFingerChange.
 * @returns {number} New zoom, within the limits.
 */
export function pinchZoom(zoom, scale) {
  return clampZoom(zoom * scale);
}

/**
 * Zoom by the mouse wheel. Scrolling down (positive delta) moves away, as in maps.
 *
 * @param {number} zoom Current zoom.
 * @param {number} deltaYPx WheelEvent.deltaY, pixels.
 * @returns {number} New zoom, within the limits.
 */
export function wheelZoom(zoom, deltaYPx) {
  return clampZoom(zoom * Math.exp(-deltaYPx * WHEEL_ZOOM_PER_PX));
}

/**
 * Camera distance at which a sphere around the sculpture fits the screen, whatever its turn.
 *
 * @param {number} radius Sculpture radius around its center, meters.
 * @param {number} verticalFovDeg Camera's vertical field of view, degrees.
 * @param {number} aspect Screen width divided by height.
 * @param {number} [margin] Extra room, as a factor of the radius.
 * @returns {number} Distance from the center, meters.
 */
export function fitDistance(radius, verticalFovDeg, aspect, margin = FIT_MARGIN) {
  const halfVertical = (verticalFovDeg * Math.PI) / 360;
  // On a portrait phone the width is the tighter side.
  const halfHorizontal = Math.atan(Math.tan(halfVertical) * Math.max(aspect, 1e-3));
  const half = Math.min(halfVertical, halfHorizontal);
  return (Math.max(radius, 1e-3) * margin) / Math.sin(half);
}

/**
 * Camera distance for a zoom.
 *
 * @param {number} fit Distance at zoom 1, from fitDistance.
 * @param {number} zoom Zoom.
 * @returns {number} Distance, meters.
 */
export function cameraDistance(fit, zoom) {
  return fit / clampZoom(zoom);
}

/**
 * The start view (also after "⟲ איפוס" or a double tap): turned as on the pedestal, whole.
 *
 * @param {number[]|undefined} pedestalRotationDeg The pedestal's model rotation `r`, degrees.
 * @returns {{orientation: Quat, zoom: number}} Orientation and zoom.
 */
export function startView(pedestalRotationDeg) {
  return { orientation: quatFromEulerDegrees(pedestalRotationDeg), zoom: MIN_ZOOM };
}

/**
 * Whether a tap completes a double tap with the tap before it.
 *
 * @param {{time: number, x: number, y: number}|null} previous The tap before (ms, px), or null.
 * @param {{time: number, x: number, y: number}} tap This tap.
 * @returns {boolean} True for a double tap.
 */
export function isDoubleTap(previous, tap) {
  if (!previous) return false;
  return (
    tap.time - previous.time <= DOUBLE_TAP_MS &&
    tap.time >= previous.time &&
    Math.hypot(tap.x - previous.x, tap.y - previous.y) <= DOUBLE_TAP_PX
  );
}
