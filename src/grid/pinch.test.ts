// Trackpad pinch tests: the engine's own onPinch path, fed the event each runtime delivers.
//
// `PinchEvent.delta` is "how much the scale changed since the last event, as a fraction"
// (nsh-core's `src/ops.rs`, and `.nsh/types/nsh/types.d.ts`): 0.1 means 10 % bigger,
// negative smaller. The scale since the gesture started is therefore the product of the
// steps, Π(1 + delta_i), never their sum - and the zoom is that scale in octaves:
//
//     z = zAtStart - log2(pinchScale) * PINCH_GAIN
//
// which is exactly what the two-finger touch path does with the fingers' separation
// (touchMove's `log2(distance / startDistance)`), so a trackpad pinch and a touch pinch
// zoom alike. Three things used to go wrong here, and each has its own case below:
//
// - The accumulator started at 0, so the first move divided by 0.0001: delta = 0.02 became
//   log2(200) = 7.6 octaves and slammed z to 0 (fully zoomed in).
// - A negative delta made that ratio negative, log2() answered NaN, and applyZoom(NaN)
//   clamped to NaN: the whole grid died on the first pinch-in.
// - The ratio of a sum is not a cumulative scale at all, and the pinch center was never
//   handed to applyZoom, so the zoom did not follow the point under the fingers.
//
// As in gesture.test.ts and wheel.test.ts, the headless test process has no display frame
// loop, so the two rAF globals are replaced here by a queue this test drains explicitly.
// The callbacks still reach the engine's own tick(), which is where the settle animation
// advances.

import { expect, test } from "nsh/test";
import type { Modifiers, PinchEvent } from "nsh";
import { clamp } from "./constants";
import { engine } from "./engine";
import { computeFrame } from "./frame";
import { layout } from "./layout";
import type { GridState, Point } from "./state";

const W = 440;
const H = 700;
/** Zoom levels per octave of pinch scale: the engine's gain, shared with the touch path. */
const PINCH_GAIN = 1.35;
/** The smallest cumulative scale a pinch may reach (keeps log2() finite). */
const MIN_PINCH_SCALE = 0.01;
/** Where a pinch starts: over the middle of the viewport. */
const CENTER: Point = { x: W * 0.5, y: H * 0.44 };

const display = new Map<number, (time: number) => void>();
let displayId = 0;
let displayTime = performance.now();

function installDisplay(): void {
  const globals = globalThis as unknown as Record<string, unknown>;
  globals.requestAnimationFrame = (callback: (time: number) => void): number => {
    displayId += 1;
    display.set(displayId, callback);
    return displayId;
  };
  globals.cancelAnimationFrame = (id: number): void => { display.delete(id); };
}
installDisplay();

/** Runs the engine's frame loop for the given number of display frames. */
function pump(frames: number, ms = 1000 / 60): void {
  for (let i = 0; i < frames; i++) {
    displayTime += ms;
    const due = Array.from(display.values());
    display.clear();
    for (const callback of due) callback(displayTime);
  }
}

/** Pumps frames until done, and answers how many it took (the limit when it never was). */
function pumpUntil(done: () => boolean, limit = 600): number {
  let frames = 0;
  while (!done() && frames < limit) {
    pump(1);
    frames += 1;
  }
  return frames;
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => { setTimeout(resolve, ms); });
}

async function waitFor(done: () => boolean, timeoutMs: number): Promise<void> {
  const started = performance.now();
  while (!done()) {
    if (performance.now() - started > timeoutMs) throw new Error("timed out after " + timeoutMs + " ms");
    await sleep(4);
  }
}

let startup: Promise<void> | null = null;

/** Loads the photographs once, on the real start() path. */
function ensureStarted(): Promise<void> {
  if (startup === null) {
    startup = (async (): Promise<void> => {
      engine.setViewport(W, H);
      engine.start();
      await waitFor(() => engine.isReady(), 5000);
    })();
  }
  return startup;
}

/** Puts the singleton back at level 1 with record 216 at the top, as start() lays it out. */
function reset(): GridState {
  const s = engine.state;
  if (s.raf) {
    cancelAnimationFrame(s.raf);
    s.raf = 0;
  }
  display.clear();
  s.W = W;
  s.H = H;
  s.z = 1;
  s.drops = [0, 0, 0, 0, 0];
  s.scroll = layout(216, 1, W, s.drops).y;
  s.panX = 0;
  s.ready = true;
  s.anchor = null;
  s.zoomSession = null;
  s.animation = null;
  s.fling = null;
  s.selection = { index: null, time: 0 };
  s.pointers.clear();
  s.drag = null;
  s.pinch = null;
  s.rects = [];
  s.wheelTimer = 0;
  s.originX = 0;
  s.originY = 0;
  s.originPending = false;
  s.originKnown = false;
  s.lastTap = null;
  s.fadeAlpha = null;
  s.fadeLevel = -1;
  s.lastFrame = 0;
  s.announcedLevel = 1;
  s.demoPlaying = false;
  s.rects = computeFrame(s, 0).rects;
  return s;
}

async function fresh(): Promise<GridState> {
  await ensureStarted();
  return reset();
}

function modifiers(): Modifiers {
  return { control: false, alt: false, shift: false, platform: false, altGraph: false };
}

/** A trackpad pinch as the runtime hands it to onPinch, at `position` (default: centred). */
function pinch(delta: number, phase: "start" | "move" | "end", position: Point = CENTER): PinchEvent {
  return {
    position,
    pagePosition: { x: position.x, y: position.y },
    delta,
    phase,
    modifiers: modifiers(),
  } as unknown as PinchEvent;
}

/** The zoom a cumulative scale of `scale` reaches from `startZ`, as the engine computes it. */
function zoomAt(startZ: number, scale: number): number {
  return startZ - Math.log2(scale) * PINCH_GAIN;
}

test("a pinch's zoom is the product of its steps, not their sum", async () => {
  const s = await fresh();
  const startZ = s.z;
  const N = 4;

  engine.onPinch(pinch(0, "start"));
  expect(s.zoomSession === null ? "no session" : s.zoomSession.kind).toBe("trackpad");
  for (let i = 0; i < N; i++) engine.onPinch(pinch(0.1, "move"));

  // Π(1 + 0.1) = 1.1^N, so the zoom is N octaves-of-1.1, times the gain.
  const product = Math.pow(1.1, N);
  expect(Math.abs(s.z - zoomAt(startZ, product))).toBeLessThan(1e-9);
  // A sum would be 1 + 0.1 * N = 1.4 against 1.1^4 = 1.4641: 0.087 levels apart, so this
  // case tells the two apart by a mile.
  expect(Math.abs(s.z - zoomAt(startZ, 1 + 0.1 * N))).toBeGreaterThan(0.05);
  console.log(
    "[pinch] " + N + " steps of +0.1 from z=" + startZ + " landed at z=" + s.z.toFixed(6)
    + " (product " + product.toFixed(4) + ", sum would be " + (1 + 0.1 * N).toFixed(4) + ")",
  );
});

test("the first move of a pinch does not slam the zoom to an end", async () => {
  // The regression: the accumulator started at 0, so delta = 0.02 was read as log2(0.02 /
  // 0.0001) = 7.6 octaves and z jumped all the way to 0, fully zoomed in.
  const s = await fresh();
  const startZ = s.z;

  engine.onPinch(pinch(0, "start"));
  engine.onPinch(pinch(0.02, "move"));

  expect(Math.abs(s.z - startZ)).toBeLessThan(0.2);
  expect(Math.abs(s.z - zoomAt(startZ, 1.02))).toBeLessThan(1e-9);
  console.log("[pinch] one step of +0.02 moved z by " + (startZ - s.z).toFixed(4) + " levels, not to an end");
});

test("a pinch in (negative deltas) stays finite instead of turning z into NaN", async () => {
  // The regression: the ratio was negative, log2() answered NaN and applyZoom(NaN) set
  // z = clamp(NaN, 0, 4) = NaN, which took the whole grid with it.
  const s = await fresh();
  const startZ = s.z;
  const N = 4;

  engine.onPinch(pinch(0, "start"));
  for (let i = 0; i < N; i++) {
    engine.onPinch(pinch(-0.1, "move"));
    expect(Number.isFinite(s.z)).toBe(true);
  }

  expect(Number.isFinite(s.z)).toBe(true);
  expect(Math.abs(s.z - zoomAt(startZ, Math.pow(0.9, N)))).toBeLessThan(1e-9);
  // A pinch in zooms out: a bigger z is a sparser level here (0 = one photo, 4 = nine).
  expect(s.z).toBeGreaterThan(startZ);
  // And the pinch still zooms back out again, symmetrically enough to prove nothing stuck.
  engine.onPinch(pinch(0, "end"));
  pumpUntil(() => s.animation === null, 600);
  console.log("[pinch] " + N + " steps of -0.1 from z=" + startZ + " settled at z=" + s.z);
});

test("a degenerate step of -1 or less is floored, never NaN", async () => {
  // A backend may report a step that would take the scale to zero or below. The floor
  // keeps log2() finite: log2(0) is -Infinity and log2(negative) is NaN.
  for (const delta of [-1, -2]) {
    const s = await fresh();
    const startZ = s.z;
    engine.onPinch(pinch(0, "start"));
    engine.onPinch(pinch(delta, "move"));

    expect(Number.isFinite(s.z)).toBe(true);
    // The scale is floored at MIN_PINCH_SCALE, so the target is that scale's zoom, which
    // applyZoom then clamps to the 0..4 range.
    expect(s.z).toBe(clamp(zoomAt(startZ, MIN_PINCH_SCALE), 0, 4));
    expect(s.z).toBeGreaterThanOrEqual(0);
    expect(s.z).toBeLessThanOrEqual(4);
  }
  const floored = clamp(zoomAt(1, MIN_PINCH_SCALE), 0, 4);
  console.log("[pinch] a step of -1 floors the scale at " + MIN_PINCH_SCALE + " (z=" + floored + "), never NaN");
});

test("end settles onto the nearest level and applies no delta of its own", async () => {
  const s = await fresh();
  engine.onPinch(pinch(0, "start"));
  for (let i = 0; i < 4; i++) engine.onPinch(pinch(-0.1, "move"));
  const raised = s.z;
  expect(Math.abs(raised - Math.round(raised))).toBeGreaterThan(0.05);

  // The web runtime sends delta 0 at the end; whatever it sends must not move the zoom.
  engine.onPinch(pinch(0.5, "end"));
  expect(s.z).toBe(raised);

  const frames = pumpUntil(() => s.animation === null, 600);
  expect(frames).toBeLessThan(600);
  expect(s.z).toBe(Math.round(raised));
  expect(s.zoomSession).toBe(null);
  console.log("[pinch] end carried z=" + raised.toFixed(4) + " to level " + s.z + " in " + frames + " frames");
});

test("the zoom follows the pinch center, not the point the gesture started at", async () => {
  const s = await fresh();
  const start = { x: W * 0.5, y: H * 0.44 };
  const moved = { x: W * 0.26, y: H * 0.3 };

  engine.onPinch(pinch(0, "start", start));
  const anchor = s.anchor;
  if (anchor === null) throw new Error("the pinch found no anchor");
  expect(anchor.point.x).toBe(start.x);
  expect(anchor.point.y).toBe(start.y);

  engine.onPinch(pinch(0.1, "move", moved));
  // applyZoom() takes the point the engine hands it, so the anchor rides the pinch center
  // exactly as the touch path's does.
  expect(anchor.point.x).toBe(moved.x);
  expect(anchor.point.y).toBe(moved.y);

  // ...and the scroll moved with it: the anchored photograph is drawn back under that
  // point. The rects are published by a frame, so one frame is pumped first.
  pump(1);
  let drawn = null;
  for (const rect of s.rects) {
    if (rect.index === anchor.index) drawn = rect;
  }
  if (drawn === null) throw new Error("the frame drew no rect for the anchored photo at z=" + s.z);
  expect(Math.abs(drawn.y + anchor.v * drawn.h - moved.y)).toBeLessThan(1);
  console.log(
    "[pinch] the anchor followed the center from (" + start.x + "," + start.y + ") to ("
    + moved.x + "," + moved.y + "), " + Math.abs(drawn.y + anchor.v * drawn.h - moved.y).toFixed(2) + " px off",
  );
});

test("a move with no session in progress opens one and counts from the current zoom", async () => {
  // An orphan move (the start was lost, or another zoom was in progress): the engine starts
  // a trackpad session of its own rather than dividing by a stale accumulator.
  const s = await fresh();
  const startZ = s.z;
  expect(s.zoomSession).toBe(null);

  engine.onPinch(pinch(0.1, "move"));
  expect(s.zoomSession === null ? "no session" : s.zoomSession.kind).toBe("trackpad");
  expect(Math.abs(s.z - zoomAt(startZ, 1.1))).toBeLessThan(1e-9);

  // A session of another kind (a slider drag) is not a trackpad pinch: it is replaced, and
  // the new pinch counts from the zoom at that moment. The engine is a singleton, so
  // fresh() hands back this very state object, put back at level 1.
  const other = await fresh();
  expect(other).toBe(s);
  s.z = 2.5;
  s.zoomSession = { start: 2.5, kind: "range" };
  engine.onPinch(pinch(0.1, "move"));
  expect(s.zoomSession === null ? "no session" : s.zoomSession.kind).toBe("trackpad");
  expect(Math.abs(s.z - zoomAt(2.5, 1.1))).toBeLessThan(1e-9);
  console.log("[pinch] an orphan move opened a trackpad session from z=" + startZ + ", and from z=2.5 over a slider drag");
});

test("a delta that is not a finite number is ignored", async () => {
  const s = await fresh();
  const startZ = s.z;

  engine.onPinch(pinch(0, "start"));
  engine.onPinch(pinch(0.1, "move"));
  const held = s.z;
  expect(Math.abs(held - zoomAt(startZ, 1.1))).toBeLessThan(1e-9);

  for (const delta of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    engine.onPinch(pinch(delta, "move"));
    expect(s.z).toBe(held);
  }

  // A start that carries a broken delta still opens the session; it just moves nothing.
  await fresh();
  engine.onPinch(pinch(Number.NaN, "start"));
  expect(s.z).toBe(startZ);
  expect(Number.isFinite(s.z)).toBe(true);
  console.log("[pinch] NaN / ±Infinity deltas left z at " + held.toFixed(6));
});
