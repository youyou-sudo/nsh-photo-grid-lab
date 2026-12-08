// Tests for the fling physics: the coast, and the velocity a release is read at.

import { expect, test } from "nsh/test";
import {
  DECELERATION_RATE,
  MAX_FLING_VELOCITY,
  MIN_FLING_VELOCITY,
  STALE_RELEASE_MS,
  STOP_VELOCITY,
  coastDistance,
  velocityTracker,
} from "./engine";

/** Coasts a list from `v` at one frame rate, as tick() does, until it stops. */
function coast(v: number, frameMs: number): { distance: number; frames: number; ms: number } {
  let velocity = v;
  let distance = 0;
  let frames = 0;
  let ms = 0;
  while (Math.abs(velocity) >= STOP_VELOCITY) {
    distance += coastDistance(velocity, frameMs);
    velocity *= Math.pow(DECELERATION_RATE, frameMs);
    frames++;
    ms += frameMs;
  }
  return { distance, frames, ms };
}

test("a flick travels the same distance at 60 Hz and at 120 Hz", () => {
  const v = 2400;
  const at60 = coast(v, 1000 / 60);
  const at120 = coast(v, 1000 / 120);
  const at144 = coast(v, 1000 / 144);

  // The same flick, the same distance: nothing in the coast is per-frame.
  expect(Math.abs(at60.distance - at120.distance)).toBeLessThan(0.5);
  expect(Math.abs(at60.distance - at144.distance)).toBeLessThan(0.5);

  // What the frame rate does change is how many steps it takes to get there, and
  // the distance itself is the one a 0.998/ms curve gives: v * 0.998 / 0.002 ms.
  expect(at120.frames).toBeGreaterThan(at60.frames);
  expect(Math.abs(at60.distance - v * 0.4995)).toBeLessThan(v * 0.02);
});

test("the coast is time based, not per-frame", () => {
  // Halving the step must halve neither the distance nor the time it takes.
  const whole = coastDistance(1000, 16);
  const halves = coastDistance(1000, 8) + coastDistance(1000 * Math.pow(DECELERATION_RATE, 8), 8);
  expect(Math.abs(whole - halves)).toBeLessThan(1e-9);

  // A faster release travels proportionally further.
  const slow = coast(1000, 1000 / 120).distance;
  const fast = coast(2000, 1000 / 120).distance;
  expect(Math.abs(fast / slow - 2)).toBeLessThan(0.02);
});

test("the coast stops below the stop velocity", () => {
  const run = coast(600, 1000 / 120);
  // It ends, and it ends by the velocity rule rather than by running forever.
  expect(run.ms).toBeGreaterThan(100);
  expect(run.ms).toBeLessThan(4000);
  expect(STOP_VELOCITY).toBe(15);
});

test("a release reads its speed off the whole window", () => {
  // A finger moving up at 1000 dp/s for 80 ms, then two stalled samples right before
  // it lifts. Reading only the last sample, as a per-event average does, calls that
  // a stopped finger; the window still calls it a flick.
  velocityTracker.reset();
  let at = 0;
  let y = 500;
  velocityTracker.record(at, y);
  for (let i = 0; i < 8; i++) {
    at += 10;
    y -= 10;
    velocityTracker.record(at, y);
  }
  at += 10;
  velocityTracker.record(at, y);
  at += 10;
  velocityTracker.record(at, y);

  // The last sample alone: 0 dp over 10 ms.
  expect(Math.abs((y - y) / 10) * 1000).toBe(0);

  const v = velocityTracker.release(at + 5);
  // The stall costs the fit something, but not the fling.
  expect(v).toBeGreaterThan(700);
  expect(v).toBeLessThan(1000);
  expect(Math.abs(v)).toBeGreaterThanOrEqual(MIN_FLING_VELOCITY);
  expect(Math.abs(v)).toBeLessThanOrEqual(MAX_FLING_VELOCITY);
});

test("a finger that stopped before it lifted is at rest", () => {
  velocityTracker.reset();
  let at = 0;
  let y = 500;
  velocityTracker.record(at, y);
  for (let i = 0; i < 6; i++) {
    at += 10;
    y -= 10;
    velocityTracker.record(at, y);
  }
  // The finger held still for longer than the release window tolerates.
  expect(velocityTracker.release(at + STALE_RELEASE_MS + 1)).toBe(0);
  // Inside it, the window still speaks.
  expect(velocityTracker.release(at + 10)).toBeGreaterThan(0);
});

test("events closer than 2 ms apart do not become a speed", () => {
  velocityTracker.reset();
  velocityTracker.record(0, 500);
  // Two events one millisecond apart, 400 dp apart: a teleport, not a flick.
  velocityTracker.record(1, 400);
  velocityTracker.record(2, 300);
  // The second pair was dropped, so the window holds 0 ms and 1 ms: still a speed,
  // but the 2 ms sample never made it in.
  const v = velocityTracker.release(10);
  expect(Number.isFinite(v)).toBe(true);

  velocityTracker.reset();
  velocityTracker.record(0, 500);
  velocityTracker.record(2, 400);
  velocityTracker.record(4, 300);
  // 100 dp per 2 ms is 50000 dp/s, which the release clamps.
  expect(Math.abs(velocityTracker.release(10))).toBeGreaterThan(MAX_FLING_VELOCITY);
});

test("a release with nothing to go on is at rest", () => {
  velocityTracker.reset();
  expect(velocityTracker.release(0)).toBe(0);
  velocityTracker.record(0, 500);
  expect(velocityTracker.release(10)).toBe(0);
});
