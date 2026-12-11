// @ts-check
/**
 * @file Walking rules for the player and the third-person figure (Phase 9): speed ramps, how much
 * of the idle, walk and run clips to show, how fast to play them so the feet do not slide, and
 * smooth turning and camera follow.
 *
 * Owns: the gait constants (ramp times, clip speeds, turn and camera lag) and their math.
 * Must not: touch the DOM, Three.js or app state. Pure functions only, unit tested in
 * tests/unit/gait.test.js.
 * Depends on: nothing.
 *
 * Every smoothing step uses `1 - exp(-dt / tau)`, so the result does not depend on the frame rate:
 * two 1/60 s frames end where one 1/30 s frame does.
 */

/**
 * Time constant of the speed ramp when speeding up, seconds. About 95% of full speed after three
 * of these (0.18 s), the "full speed after about 0.2 s" of SPEC.md Phase 9.
 */
export const ACCELERATE_TAU_S = 0.06;
/** Time constant when slowing down or stopping, seconds: standing after about 0.12 s. */
export const DECELERATE_TAU_S = 0.04;
/** Below this speed the figure stands (idle only), meters per second. */
export const IDLE_BELOW_MPS = 0.15;

/** Height the figures are scaled to, meters. 1.7 at first; the owner asked for a smaller figure (2026-12-11). */
export const FIGURE_HEIGHT_M = 1.5;
/**
 * Measured once from the foot bones of the Quaternius figures (all five share one skeleton and
 * clips), in the file's own units: Walk moves the planted foot about 1.6 units/s, Run about 3.0,
 * and the figures are about 3.1 units tall. Re-measure if another figure set is added.
 */
const WALK_CLIP_SPEED_UNITS = 1.6;
const RUN_CLIP_SPEED_UNITS = 3.0;
const FIGURE_HEIGHT_UNITS = 3.1;
/**
 * The figures' own clip speeds: how fast the body would travel for the planted foot to stay still
 * at playback rate 1, meters per second, at FIGURE_HEIGHT_M. A smaller figure takes shorter steps,
 * so these shrink with it (about 0.77 and 1.45 m/s at 1.5 m).
 */
export const WALK_CLIP_SPEED_MPS = (WALK_CLIP_SPEED_UNITS * FIGURE_HEIGHT_M) / FIGURE_HEIGHT_UNITS;
export const RUN_CLIP_SPEED_MPS = (RUN_CLIP_SPEED_UNITS * FIGURE_HEIGHT_M) / FIGURE_HEIGHT_UNITS;
/**
 * Playback rates are kept in this range; outside it a clip looks frozen or frantic. The top allows
 * the 1.5 m figure to keep its grip at the third-person running speed (3.2 / 1.45 = 2.2).
 */
export const MIN_PLAYBACK_RATE = 0.5;
export const MAX_PLAYBACK_RATE = 2.4;

/** Time constant of the figure's turn toward its walking direction, seconds (a half turn in about 0.15 s). */
export const TURN_TAU_S = 0.05;
/** Time constant of the third-person camera following the figure, seconds (about 0.15 s of lag). */
export const CAMERA_TAU_S = 0.05;
/** The figure turns semi-transparent when the camera is closer than this, meters. */
export const FADE_BELOW_M = 0.9;

/**
 * Share of the way to move toward a target in one frame.
 *
 * @param {number} dt Frame time, seconds.
 * @param {number} tau Time constant, seconds.
 * @returns {number} 0..1.
 */
export function smoothingFactor(dt, tau) {
  return dt <= 0 ? 0 : 1 - Math.exp(-dt / tau);
}

/**
 * Move the velocity toward the target velocity for one frame. Speeding up uses ACCELERATE_TAU_S,
 * slowing down DECELERATE_TAU_S. The result is a blend of the old and the target velocity, so its
 * length never exceeds the larger of the two: the per-frame step limit of layout.js still holds.
 *
 * @param {{x: number, z: number}} velocity Current velocity, meters per second.
 * @param {{x: number, z: number}} target Wanted velocity from the input, meters per second.
 * @param {number} dt Frame time, seconds.
 * @returns {{x: number, z: number}} New velocity, meters per second.
 */
export function rampVelocity(velocity, target, dt) {
  const speeding = Math.hypot(target.x, target.z) > Math.hypot(velocity.x, velocity.z);
  const k = smoothingFactor(dt, speeding ? ACCELERATE_TAU_S : DECELERATE_TAU_S);
  return { x: velocity.x + (target.x - velocity.x) * k, z: velocity.z + (target.z - velocity.z) * k };
}

/**
 * How much of each clip to show at a speed. Idle fades into Walk between IDLE_BELOW_MPS and the
 * walking speed's 40%, Walk into Run between the walking and running speeds. Always sums to 1.
 *
 * @param {number} speed Speed the player really moved, meters per second.
 * @param {number} walkSpeed Walking speed of the current view, meters per second.
 * @param {number} runSpeed Running speed of the current view, meters per second.
 * @returns {{idle: number, walk: number, run: number}} Clip weights, 0..1 each.
 */
export function gaitWeights(speed, walkSpeed, runSpeed) {
  const startWalk = Math.max(IDLE_BELOW_MPS + 0.01, walkSpeed * 0.4);
  if (speed <= IDLE_BELOW_MPS) return { idle: 1, walk: 0, run: 0 };
  if (speed < startWalk) {
    const walk = (speed - IDLE_BELOW_MPS) / (startWalk - IDLE_BELOW_MPS);
    return { idle: 1 - walk, walk, run: 0 };
  }
  if (speed <= walkSpeed) return { idle: 0, walk: 1, run: 0 };
  const run = Math.min(1, (speed - walkSpeed) / (runSpeed - walkSpeed));
  return { idle: 0, walk: 1 - run, run };
}

/**
 * Playback rates that keep the planted foot still: real speed over the clip's own speed, clamped.
 * Idle always plays at 1.
 *
 * @param {number} speed Speed the player really moved, meters per second.
 * @returns {{idle: number, walk: number, run: number}} Playback rates.
 */
export function playbackRates(speed) {
  /**
   * Rate for one clip.
   *
   * @param {number} clipSpeed The clip's own speed, meters per second.
   * @returns {number} Clamped rate.
   */
  const rate = (clipSpeed) => Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, speed / clipSpeed));
  return { idle: 1, walk: rate(WALK_CLIP_SPEED_MPS), run: rate(RUN_CLIP_SPEED_MPS) };
}

/**
 * Wrap an angle to -PI..PI.
 *
 * @param {number} angle Radians.
 * @returns {number} The same direction, -PI..PI.
 */
export function wrapAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/**
 * Turn an angle toward a target the short way round, for one frame.
 *
 * @param {number} current Current heading, radians.
 * @param {number} target Wanted heading, radians.
 * @param {number} dt Frame time, seconds.
 * @param {number} [tau] Time constant, seconds.
 * @returns {number} New heading, radians, -PI..PI.
 */
export function turnToward(current, target, dt, tau = TURN_TAU_S) {
  return wrapAngle(current + wrapAngle(target - current) * smoothingFactor(dt, tau));
}

/**
 * Move a point toward a target for one frame (the third-person camera).
 *
 * @param {{x: number, y: number, z: number}} current Current position, meters.
 * @param {{x: number, y: number, z: number}} target Wanted position, meters.
 * @param {number} dt Frame time, seconds.
 * @param {number} [tau] Time constant, seconds.
 * @returns {{x: number, y: number, z: number}} New position, meters.
 */
export function followPoint(current, target, dt, tau = CAMERA_TAU_S) {
  const k = smoothingFactor(dt, tau);
  return {
    x: current.x + (target.x - current.x) * k,
    y: current.y + (target.y - current.y) * k,
    z: current.z + (target.z - current.z) * k,
  };
}

/**
 * Opacity of the figure for a camera distance: fully opaque from FADE_BELOW_M on, 0.35 closer in.
 *
 * @param {number} distance Camera to figure, horizontal, meters.
 * @returns {number} Opacity, 0.35 or 1.
 */
export function figureOpacity(distance) {
  return distance < FADE_BELOW_M ? 0.35 : 1;
}
