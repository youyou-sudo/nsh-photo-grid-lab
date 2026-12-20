// End-to-end gesture tests: the engine's own touch path, not a shortcut around it.
//
// Every finger here is a GestureResponderEvent as the runtime delivers it, and every
// event goes through engine.touchStart / touchMove / touchEnd. applyZoom() therefore
// runs its real clampPanX(), beginZoom() its syncDrops(), and touchEnd() its release
// velocity tracker; the fling case runs tick()'s real fling branch. The anchored
// photograph is read back from state.rects, the hit-test list the frame publishes, which
// is what the user sees.
//
// One environment fact shapes the file: the headless test process has no display frame
// loop, so requestAnimationFrame never fires there (a callback registered before the
// tests had still not run 150 ms later). tick() is the engine's real frame loop and the
// settle animation and the fling only advance inside it, so the test owns the display:
// the two globals are replaced by a queue the test drains explicitly. The callbacks
// still reach the engine's own tick(); the test only decides when a frame happens.

import { expect, test } from "nsh/test";
import type { GestureResponderEvent } from "nsh";
import { engine, viewerSignal } from "./engine";
import { setClock } from "./motion/clock";
import { computeFrame } from "./frame";
import { DAY_SIZE, LEVELS } from "./constants";
import { geometry, layout, maxScroll, pitchFor } from "./layout";
import type { GridState, Rect } from "./state";
const W = 440;
const H = 700;
/** Finger separation a pinch starts at, in points. */
const PINCH_START = 320;
/** Zoom levels per octave of finger separation: touchMove's 1.35. */
const PINCH_GAIN = 1.35;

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

interface Finger {
  id: number;
  x: number;
  y: number;
}

function touch(...fingers: Finger[]): GestureResponderEvent {
  const points = fingers.map((finger) => ({
    identifier: finger.id,
    pageX: finger.x,
    pageY: finger.y,
  }));
  // Headless has no viewportRef, so the engine's toLocal() subtracts origin 0 and these
  // page coordinates are the screen coordinates the case reasons about.
  return { changedTouches: points, touches: points } as unknown as GestureResponderEvent;
}

/** Two fingers on one horizontal line, apart, centred on (cx, cy). */
function chord(cx: number, cy: number, distance: number): GestureResponderEvent {
  return touch(
    { id: 1, x: cx - distance / 2, y: cy },
    { id: 2, x: cx + distance / 2, y: cy },
  );
}

/** The finger separation that reaches zoom z from a pinch starting at startZ. */
function distanceFor(z: number, startZ = 1): number {
  return PINCH_START * Math.pow(2, (startZ - z) / PINCH_GAIN);
}

/** The anchored photo's screen rect: the last match is the one painted on top (the focal). */
function anchoredRect(s: GridState): Rect | null {
  const index = s.anchor === null ? -1 : s.anchor.index;
  let found: Rect | null = null;
  for (const rect of s.rects) {
    if (rect.index === index) found = rect;
  }
  return found;
}

interface PinchStep {
  z: number;
  columns: number;
  panX: number;
  clamped: boolean;
  dx: number;
  dy: number;
  limit: number;
}

/**
 * Drives a whole two-finger pinch and measures the anchored photograph after each move.
 *
 * The limit is 1 px while the engine can keep the anchor exactly under the fingers. When
 * clampPanX() has to pull the denser plane back so it still covers the viewport it cannot,
 * and the drop math already snaps the anchor toward a column: the closest it can be is
 * within half a column cell of the denser level.
 */
async function pinchAcross(s: GridState, cx: number, cy: number, targets: number[]): Promise<PinchStep[]> {
  const startZ = s.z;
  engine.touchStart(chord(cx, cy, PINCH_START));
  const anchor = s.anchor;
  if (anchor === null) throw new Error("the pinch found no anchor");
  const steps: PinchStep[] = [];
  for (const target of targets) {
    // Let the 6 ms same-VSync coalescing window pass; the frame below also flushes a move
    // the engine held back, so each step is measured after applyZoom() ran.
    await sleep(8);
    engine.touchMove(chord(cx, cy, distanceFor(target, startZ)));
    pump(1);
    const rect = anchoredRect(s);
    if (rect === null) throw new Error("the frame drew no rect for the anchored photo at z=" + s.z);
    const box = geometry(anchor.index, s.z, W, s.drops);
    const rawPanX = cx - (box.x + anchor.u * box.w);
    const clamped = Math.abs(s.panX - rawPanX) > 1e-6;
    const level = Math.min(LEVELS.length - 1, Math.ceil(s.z));
    steps.push({
      z: s.z,
      columns: LEVELS[Math.round(s.z)],
      panX: s.panX,
      clamped,
      dx: rect.x + anchor.u * rect.w - cx,
      dy: rect.y + anchor.v * rect.h - cy,
      limit: clamped ? pitchFor(level, W) / 2 : 1,
    });
  }
  engine.touchEnd(chord(cx, cy, 1));
  const frames = pumpUntil(
    () => s.animation === null && s.pinch === null && s.z === Math.round(s.z),
    300,
  );
  if (frames >= 300) {
    throw new Error("the pinch did not settle: z=" + s.z + " animation=" + JSON.stringify(s.animation));
  }
  return steps;
}

function expectUnderFingers(step: PinchStep): void {
  expect({
    z: Math.round(step.z * 1000) / 1000,
    dxWithinLimit: Math.abs(step.dx) <= step.limit,
    dyWithinLimit: Math.abs(step.dy) <= step.limit,
  }).toEqual({
    z: Math.round(step.z * 1000) / 1000,
    dxWithinLimit: true,
    dyWithinLimit: true,
  });
}

function worstDeviation(steps: PinchStep[]): number {
  let worst = 0;
  for (const step of steps) worst = Math.max(worst, Math.abs(step.dx), Math.abs(step.dy));
  return worst;
}

/** A short pinch that lands on level 3, leaving at least one leading drop behind. */
async function pinchToSettledLevelThree(s: GridState): Promise<void> {
  await pinchAcross(s, W * 0.5, H * 0.44, [1.6, 2.3, 2.8]);
}

/** The zoom path every case walks: 3 columns -> 5 columns -> 9 columns. */
const PINCH_STEPS = [
  1.15, 1.35, 1.55, 1.75, 1.9, 1.98, 2.02, 2.15, 2.3, 2.45,
  2.6, 2.75, 2.9, 2.98, 3.02, 3.15, 3.3,
];

test("a pinch keeps the anchored photograph under the fingers", async () => {
  // A pinch on the exact centre: every column count has its middle column centred there,
  // so applyZoom() can satisfy both planes and the anchor must not move by a pixel.
  let s = await fresh();
  const centered = await pinchAcross(s, W * 0.5, H * 0.44, PINCH_STEPS);
  for (const step of centered) expectUnderFingers(step);
  expect(centered.some((step) => step.clamped)).toBe(false);
  expect(worstDeviation(centered)).toBeLessThanOrEqual(1);

  const columns = new Set(centered.map((step) => step.columns));
  expect(columns.has(3)).toBe(true);
  expect(columns.has(5)).toBe(true);
  expect(columns.has(9)).toBe(true);
  expect(centered.some((step) => step.z < 2) && centered.some((step) => step.z > 2)).toBe(true);
  expect(centered.some((step) => step.z < 3) && centered.some((step) => step.z > 3)).toBe(true);

  // Side / off-center pinch across levels: panX stays 0 so crossing integer levels
  // (3 -> 5 -> 9 cols) never whips/jitters the list left and right. Vertically the
  // anchor stays pinned to the finger (< 0.5 px), and horizontally it stays within
  // half a column of the pinch center with smooth step-to-step motion.
  for (const frac of [0.15, 0.62, 0.85]) {
    s = await fresh();
    const offCenter = await pinchAcross(s, W * frac, H * 0.42, PINCH_STEPS);
    for (const step of offCenter) {
      expect(step.panX).toBe(0);
      expect(Math.abs(step.dy)).toBeLessThan(0.5);
      const halfCol = pitchFor(Math.floor(step.z), W) / 2 + 1;
      expect(Math.abs(step.dx)).toBeLessThanOrEqual(halfCol);
    }
    // No sudden horizontal jump between consecutive zoom steps (eliminates cross-level jitter).
    for (let i = 1; i < offCenter.length; i++) {
      const jump = Math.abs(offCenter[i].dx - offCenter[i - 1].dx);
      expect(jump).toBeLessThan(12);
    }
  }

  console.log(
    "[pinch] worst deviation: centred " + worstDeviation(centered).toFixed(2) + " px, side pinches smooth with panX=0",
  );
});

test("a fast fling to the top restores the dropped photos once, then stops updating on further upward scrolls", async () => {
  const s = await fresh();
  await pinchToSettledLevelThree(s);
  const settledLevel = Math.round(s.z);
  const hiddenCount = s.drops[settledLevel];
  expect(hiddenCount).toBeGreaterThan(0);
  // Inactive levels were normalized to 0 on settle.
  for (let l = 0; l < s.drops.length; l++) {
    if (l !== settledLevel) expect(s.drops[l]).toBe(0);
  }
  expect(s.scroll).toBeGreaterThan(0);

  // Start near the top: a coast travels about half its release velocity in dp,
  // so from far down the list a ~1000 dp/s flick can stop short of the top and
  // the fling would never get there. From 500 dp (240 dp of drag below), even a
  // release at the 800 dp/s threshold travels 400 dp and crosses the top.
  s.scroll = 500;

  // One finger moves down: the list goes up. The moves are real, and so is the
  // velocity tracker: a virtual clock advanced 16 ms per move keeps the release
  // speed exact, instead of depending on the host's timer resolution.
  const x = W * 0.5;
  let y = H * 0.6;
  setClock({ now: () => displayTime });
  engine.touchStart(touch({ id: 3, x, y }));
  for (let i = 0; i < 8; i++) {
    displayTime += 16;
    y += 30;
    engine.touchMove(touch({ id: 3, x, y }));
  }
  engine.touchEnd(touch({ id: 3, x, y }));
  setClock(null);
  if (s.fling === null) throw new Error("the release did not fling");
  const release = s.fling.release;
  // 30 dp per 16 ms, by least squares: exactly 1875 dp/s, on every machine.
  expect(Math.abs(release + 1875)).toBeLessThan(1);
  expect(release).toBeLessThanOrEqual(-800);

  const frames = pumpUntil(() => s.fling === null, 600);
  expect(frames).toBeLessThan(600);
  expect(s.scroll).toBe(0);
  expect(s.drops).toEqual([0, 0, 0, 0, 0]);
  // Photo 0 is now visible at the top-left of the grid.
  expect(s.rects.some((r) => r.index === 0)).toBe(true);

  // Scroll down and fling back to the top again: since nothing was hidden again,
  // drops stay all zero and no list update happens.
  s.scroll = 400;
  y = H * 0.6;
  engine.touchStart(touch({ id: 30, x, y }));
  for (let i = 0; i < 8; i++) {
    await sleep(9);
    y += 30;
    engine.touchMove(touch({ id: 30, x, y }));
  }
  engine.touchEnd(touch({ id: 30, x, y }));
  pumpUntil(() => s.fling === null, 600);
  expect(s.drops).toEqual([0, 0, 0, 0, 0]);
  console.log("[fling] release " + release.toFixed(1) + " dp/s, " + frames + " frames to top, drops=" + JSON.stringify(s.drops));
});

test("a slow drag to the top also restores the dropped photos consistently and never repeats until the next hide", async () => {
  const s = await fresh();
  await pinchToSettledLevelThree(s);
  const settledLevel = Math.round(s.z);
  const hiddenCount = s.drops[settledLevel];
  expect(hiddenCount).toBeGreaterThan(0);
  expect(s.scroll).toBeGreaterThan(0);

  const x = W * 0.5;
  let y = H * 0.6;
  engine.touchStart(touch({ id: 4, x, y }));
  // Drag smoothly to the top and cross scroll <= 0 without a fast flick.
  for (let guard = 0; guard < 80 && s.scroll > 6; guard++) {
    await sleep(9);
    y += Math.min(50, s.scroll);
    engine.touchMove(touch({ id: 4, x, y }));
  }
  for (let i = 0; i < 8 && s.scroll > -1; i++) {
    await sleep(70);
    y += 2;
    engine.touchMove(touch({ id: 4, x, y }));
  }
  await sleep(90);
  engine.touchEnd(touch({ id: 4, x, y }));

  const frames = pumpUntil(() => s.fling === null && Math.abs(s.scroll) < 0.5, 600);
  expect(frames).toBeLessThan(600);
  expect(s.scroll).toBe(0);
  expect(s.drops).toEqual([0, 0, 0, 0, 0]);
  expect(s.rects.some((r) => r.index === 0)).toBe(true);

  // Pull down at the top again slowly: nothing is hidden anymore, drops stay zero.
  y = H * 0.4;
  engine.touchStart(touch({ id: 40, x, y }));
  for (let i = 0; i < 6; i++) {
    await sleep(16);
    y += 12;
    engine.touchMove(touch({ id: 40, x, y }));
    expect(s.drops).toEqual([0, 0, 0, 0, 0]);
  }
  engine.touchEnd(touch({ id: 40, x, y }));
  pumpUntil(() => s.fling === null, 300);
  expect(s.drops).toEqual([0, 0, 0, 0, 0]);

  // Only after a new pinch hides photos again should scrolling to the top restore once more.
  s.scroll = layout(216, settledLevel, W, s.drops).y;
  s.rects = computeFrame(s, displayTime).rects;
  await pinchAcross(s, W * 0.35, H * 0.44, [2.6, 2.1]);
  const nextLevel = Math.round(s.z);
  const nextHidden = s.drops[nextLevel];
  expect(nextHidden).toBeGreaterThan(0);
  s.scroll = 10;
  y = H * 0.5;
  engine.touchStart(touch({ id: 41, x, y }));
  await sleep(16);
  y += 25;
  engine.touchMove(touch({ id: 41, x, y }));
  expect(s.drops).toEqual([0, 0, 0, 0, 0]);
  engine.touchEnd(touch({ id: 41, x, y }));
  pumpUntil(() => s.fling === null, 300);
  console.log("[slow] scroll " + s.scroll + " after " + frames + " frames, drops " + JSON.stringify(s.drops));
});

test("button zoom from 9 cols to 5 cols keeps panX at 0 with zero horizontal sway", async () => {
  const s = await fresh();
  await pinchToSettledLevelThree(s);
  expect(Math.round(s.z)).toBe(3);

  engine.step(-1);
  let maxAbsPanX = 0;
  const frames = pumpUntil(() => {
    maxAbsPanX = Math.max(maxAbsPanX, Math.abs(s.panX));
    return s.animation === null;
  }, 300);
  expect(frames).toBeLessThan(300);
  expect(Math.round(s.z)).toBe(2);
  expect(maxAbsPanX).toBe(0);
});

test("jumping to a date keeps the zoom level and lands on that day's first record", async () => {
  const s = await fresh();
  s.z = 3;
  s.drops = [0, 0, 0, 2, 0];
  s.scroll = layout(216, 3, W, s.drops).y;

  engine.jumpToDate(10);
  const target = 10 * DAY_SIZE;
  // The jump gives the hidden leading records back and lands on the day.
  expect(s.drops).toEqual([0, 0, 0, 0, 0]);
  expect(s.z).toBe(3);
  expect(Math.abs(s.scroll - layout(target, 3, W, s.drops).y)).toBeLessThan(1e-6);
  // The landed record carries the tap ring, so the eye finds it.
  expect(s.selection.index).toBe(target);

  // The last day is clamped into the list, never past it.
  engine.jumpToDate(9999);
  expect(Math.abs(s.scroll - maxScroll(W, H, 3, s.drops))).toBeLessThan(1e-6);
});

test("the photo viewer opens and closes without touching the wall's position", async () => {
  const s = await fresh();
  s.z = 2.5;
  s.scroll = 1234.5;
  s.drops = [0, 0, 1, 0, 0];
  s.panX = 0;
  const anchor = { index: 40, u: 0.5, v: 0.5, point: { x: 100, y: 200 } };
  s.anchor = anchor;

  engine.openViewer(40);
  expect(viewerSignal()).toBe(40);
  engine.closeViewer();
  expect(viewerSignal()).toBe(null);

  // Exactly where it was: the viewer is an overlay, not a navigation.
  expect(s.z).toBe(2.5);
  expect(s.scroll).toBe(1234.5);
  expect(s.drops).toEqual([0, 0, 1, 0, 0]);
  expect(s.anchor).toBe(anchor);
  expect(s.panX).toBe(0);
});

test("tapping while overscrolled re-arms the bounce-back fling instead of stranding scroll", async () => {
  const s = await fresh();
  s.scroll = 0;
  engine.touchStart(touch({ id: 51, x: 200, y: 200 }));
  engine.touchMove(touch({ id: 51, x: 200, y: 280 }));
  expect(s.scroll).toBeLessThan(0);
  engine.touchEnd(touch({ id: 51, x: 200, y: 280 }));
  expect(s.fling).not.toBe(null);

  // Tap without moving while still overscrolled.
  engine.touchStart(touch({ id: 52, x: 200, y: 200 }));
  expect(s.fling).toBe(null);
  engine.touchEnd(touch({ id: 52, x: 200, y: 200 }));
  expect(s.fling).not.toBe(null);

  pumpUntil(() => s.fling === null, 300);
  expect(s.scroll).toBe(0);
});

test("touchCancel during pinch or mid-animation settles zoomSession and fractional z", async () => {
  const s = await fresh();
  engine.touchStart(touch({ id: 61, x: 100, y: 300 }));
  engine.touchStart(touch({ id: 62, x: 340, y: 300 }, { id: 61, x: 100, y: 300 }));
  engine.touchMove(touch({ id: 61, x: 140, y: 300 }, { id: 62, x: 300, y: 300 }));
  expect(s.zoomSession?.kind).toBe("gesture");

  engine.touchCancel(touch({ id: 61, x: 140, y: 300 }, { id: 62, x: 300, y: 300 }));
  expect(s.pinch).toBe(null);
  expect(s.zoomSession).toBe(null);
  pumpUntil(() => s.animation === null, 300);
  expect(Math.abs(s.z - Math.round(s.z))).toBeLessThan(1e-6);

  // Fractional z interrupted by touchStart then touchCancel must also normalize.
  s.z = 1.4;
  engine.touchStart(touch({ id: 63, x: 200, y: 300 }));
  engine.touchCancel(touch({ id: 63, x: 200, y: 300 }));
  expect(Math.abs(s.z - Math.round(s.z))).toBeLessThan(1e-6);
});

test("Home key clears integer-z wheel zoomSession/timer and restores hidden leading photos", async () => {
  const s = await fresh();
  s.z = 1;
  s.drops = [0, 2, 0, 0, 0];
  engine.onWheel({
    delta: { x: 0, y: 0 },
    deltaMode: "points",
    position: { x: 220, y: 300 },
    modifiers: { control: true, platform: false, shift: false, alt: false },
  } as unknown as Parameters<typeof engine.onWheel>[0]);
  expect(s.zoomSession?.kind).toBe("wheel");
  expect(s.wheelTimer).not.toBe(0);

  engine.onKeyDown({ key: "Home" } as unknown as Parameters<typeof engine.onKeyDown>[0]);
  expect(s.zoomSession).toBe(null);
  expect(s.wheelTimer).toBe(0);
  expect(s.drops).toEqual([0, 0, 0, 0, 0]);
});

test("jumpToDate stops a running demo so it cannot hijack the jumped position", async () => {
  const s = await fresh();
  s.demoPlaying = true;
  const beforeToken = s.demoToken;
  engine.jumpToDate(5);
  expect(s.demoPlaying).toBe(false);
  expect(s.demoToken).toBe(beforeToken + 1);
});
