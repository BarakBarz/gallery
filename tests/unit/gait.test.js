// Unit tests for site/src/gait.js (speed ramps, clip weights, playback rates, turning, camera follow).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FADE_BELOW_M,
  MAX_PLAYBACK_RATE,
  MIN_PLAYBACK_RATE,
  WALK_CLIP_SPEED_MPS,
  figureOpacity,
  followPoint,
  gaitWeights,
  playbackRates,
  rampVelocity,
  smoothingFactor,
  turnToward,
  wrapAngle,
} from '../../site/src/gait.js';
import {
  MAX_FRAME_SECONDS,
  PLAYER_MARGIN_M,
  RUN_SPEED_MPS,
  THIRD_PERSON_RUN_SPEED_MPS,
  THIRD_PERSON_WALK_SPEED_MPS,
} from '../../site/src/layout.js';

const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const FRAME = 1 / 60;

/**
 * Run the speed ramp for a number of frames from a velocity toward a target.
 *
 * @param {{x: number, z: number}} start Starting velocity, m/s.
 * @param {{x: number, z: number}} target Target velocity, m/s.
 * @param {number} seconds How long, seconds.
 * @param {number} [dt] Frame time, seconds.
 * @returns {{x: number, z: number}} Velocity at the end.
 */
function ramp(start, target, seconds, dt = FRAME) {
  let v = start;
  for (let t = 0; t < seconds - 1e-9; t += dt) v = rampVelocity(v, target, dt);
  return v;
}

test('ramp: about full speed after 0.2 s, standing after about 0.12 s', () => {
  const up = ramp({ x: 0, z: 0 }, { x: 3, z: 0 }, 0.2);
  assert.ok(up.x > 0.95 * 3 && up.x <= 3, String(up.x));
  const down = ramp({ x: 3, z: 0 }, { x: 0, z: 0 }, 0.12);
  assert.ok(down.x < 0.15, String(down.x));
});

test('ramp: does not depend on the frame rate', () => {
  const fine = ramp({ x: 0, z: 0 }, { x: 0, z: 2 }, 0.1, 1 / 120);
  const coarse = ramp({ x: 0, z: 0 }, { x: 0, z: 2 }, 0.1, 1 / 30);
  assert.ok(near(fine.z, coarse.z, 1e-6));
});

test('ramp: never faster than the target or the start, so the step limit holds', () => {
  let v = { x: -RUN_SPEED_MPS, z: 0 };
  for (let i = 0; i < 200; i++) {
    v = rampVelocity(v, { x: 0, z: RUN_SPEED_MPS }, MAX_FRAME_SECONDS);
    assert.ok(Math.hypot(v.x, v.z) <= RUN_SPEED_MPS + 1e-9);
    assert.ok(Math.hypot(v.x, v.z) * MAX_FRAME_SECONDS < PLAYER_MARGIN_M);
  }
});

test('weights: always sum to 1, stopping goes back to idle', () => {
  for (let s = 0; s <= 6; s += 0.05) {
    const w = gaitWeights(s, THIRD_PERSON_WALK_SPEED_MPS, THIRD_PERSON_RUN_SPEED_MPS);
    assert.ok(near(w.idle + w.walk + w.run, 1), String(s));
    for (const value of Object.values(w)) assert.ok(value >= 0 && value <= 1);
  }
  assert.deepEqual(gaitWeights(0, 1.6, 3.2), { idle: 1, walk: 0, run: 0 });
  assert.deepEqual(gaitWeights(1.6, 1.6, 3.2), { idle: 0, walk: 1, run: 0 });
  assert.deepEqual(gaitWeights(3.2, 1.6, 3.2), { idle: 0, walk: 0, run: 1 });
  assert.equal(gaitWeights(9, 1.6, 3.2).run, 1);
});

test('weights: a blocked step (lower real speed) shows less walking', () => {
  const free = gaitWeights(1.6, 1.6, 3.2);
  const blocked = gaitWeights(0.3, 1.6, 3.2);
  assert.ok(blocked.walk < free.walk && blocked.idle > 0);
});

test('rates: follow the real speed, so a blocked step slows the feet; clamped at both ends', () => {
  assert.ok(near(playbackRates(WALK_CLIP_SPEED_MPS).walk, 1));
  assert.ok(playbackRates(0.8).walk < playbackRates(1.6).walk);
  assert.equal(playbackRates(0).walk, MIN_PLAYBACK_RATE);
  assert.equal(playbackRates(50).run, MAX_PLAYBACK_RATE);
  assert.equal(playbackRates(3).idle, 1);
  // At the chosen third-person speeds the feet grip without hitting the clamp.
  assert.ok(playbackRates(THIRD_PERSON_WALK_SPEED_MPS).walk < MAX_PLAYBACK_RATE);
  assert.ok(playbackRates(THIRD_PERSON_RUN_SPEED_MPS).run < MAX_PLAYBACK_RATE);
});

test('turning: the short way round across -180/180', () => {
  const from = (170 * Math.PI) / 180;
  const to = (-170 * Math.PI) / 180;
  const next = turnToward(from, to, FRAME);
  // A small step past 180 degrees, not a long swing back through 0.
  assert.ok(Math.abs(wrapAngle(next - from)) < (20 * Math.PI) / 180);
  assert.ok(Math.abs(next) > from - 1e-9);
  let heading = 0;
  for (let i = 0; i < 9; i++) heading = turnToward(heading, Math.PI * 0.999, FRAME); // 0.15 s
  assert.ok(Math.abs(wrapAngle(heading - Math.PI)) < 0.2, String(heading));
  assert.ok(near(wrapAngle(3 * Math.PI), Math.PI) || near(wrapAngle(3 * Math.PI), -Math.PI));
});

test('camera follow and fade', () => {
  const p = followPoint({ x: 0, y: 0, z: 0 }, { x: 1, y: 2, z: 3 }, FRAME);
  const k = smoothingFactor(FRAME, 0.05);
  assert.ok(near(p.x, k) && near(p.y, 2 * k) && near(p.z, 3 * k));
  assert.equal(smoothingFactor(0, 0.05), 0);
  assert.equal(figureOpacity(FADE_BELOW_M + 0.01), 1);
  assert.ok(figureOpacity(0.5) < 1);
});
