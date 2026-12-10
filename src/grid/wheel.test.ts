// Desktop wheel tests: the engine's own onWheel path, fed the event each runtime delivers.
//
// The same gesture arrives in two shapes. The Windows native backend reports one notch
// of a mouse wheel as `deltaMode: "lines"` with `delta.y = ±3` (120 raw units / 16 = 3
// lines, its `lines_per_notch`); the web runtime reports it as `deltaMode: "points"` with
// about ±100. Ctrl + wheel zooms on both, so one notch has to add the same zoom level on
// both - before lines were normalized, a desktop notch added 3 * 0.006 = 0.018 levels and
// the zoom barely moved, while the web's 100 * 0.006 = 0.6 levels worked.
//
// As in gesture.test.ts, the headless test process has no display frame loop, so the two
// rAF globals are replaced here by a queue this test drains explicitly. The callbacks
// still reach the engine's own tick(), which is where the settle animation advances.

import { expect, test } from "nsh/test";
import type { Modifiers, WheelEvent } from "nsh";
import { engine } from "./engine";
import { computeFrame } from "./frame";
import { layout } from "./layout";
import type { GridState } from "./state";

const W = 440;
const H = 700;
/** One notch of a native mouse wheel, in lines: 120 raw units / 16 points a line. */
const NOTCH_LINES = 3;
/** What a line is worth to a zoom (nsh's web runtime: `e.deltaY * 33` for Ctrl + wheel). */
const ZOOM_POINTS_PER_LINE = 33;
/** A notch in points: what the desktop event is normalized to before it is applied. */
const NOTCH_POINTS = NOTCH_LINES * ZOOM_POINTS_PER_LINE;
/** Zoom levels a point of wheel delta adds. */
const ZOOM_PER_POINT = 0.006;
/** One notch of a wheel as Chrome reports it, and so the zoom it must still add. */
const WEB_NOTCH_POINTS = 100;
const WEB_NOTCH_ZOOM = WEB_NOTCH_POINTS * ZOOM_PER_POINT;
/** What a line is worth to a scroll: the platform's own convention, unchanged. */
const SCROLL_POINTS_PER_LINE = 16;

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

function modifiers(control: boolean): Modifiers {
  return { control, alt: false, shift: false, platform: false, altGraph: false };
}

/** A wheel over the middle of the viewport, as the runtime hands it to onWheel. */
function wheel(deltaY: number, deltaMode: "points" | "lines", control = false): WheelEvent {
  const position = { x: W * 0.5, y: H * 0.44 };
  return {
    position,
    pagePosition: { x: position.x, y: position.y },
    delta: { x: 0, y: deltaY },
    deltaMode,
    modifiers: modifiers(control),
  } as unknown as WheelEvent;
}

/**
 * Lets the 160 ms wheel timer fire, then drains the display until the settle animation
 * has landed. Waiting a real 160 ms is what arms the timer; the frames come from pump().
 * The timer is cleared afterwards so it can never fire into another test.
 */
async function settleWheel(s: GridState): Promise<void> {
  await waitFor(() => s.animation !== null, 3000);
  const frames = pumpUntil(() => s.animation === null && s.zoomSession === null, 600);
  if (frames >= 600) throw new Error("the wheel zoom did not settle: z=" + s.z);
  clearTimeout(s.wheelTimer);
  s.wheelTimer = 0;
}

test("one wheel notch on the native desktop zooms as far as one notch on the web", async () => {
  // The Windows backend: a notch is 3 lines, wheel forward (negative y) zooms in.
  const desktop = await fresh();
  const desktopBefore = desktop.z;
  engine.onWheel(wheel(-NOTCH_LINES, "lines", true));
  const desktopMove = Math.abs(desktop.z - desktopBefore);
  // The regression: 3 lines used to be applied raw, 3 * 0.006 = 0.018 levels a notch.
  expect(desktopMove).toBeGreaterThan(0.5);
  expect(desktopMove).toBeLessThan(0.7);
  // Lines are worth 33 points to a zoom, so a notch is the ~99 points a browser sends.
  expect(Math.abs(desktopMove - NOTCH_POINTS * ZOOM_PER_POINT)).toBeLessThan(1e-9);

  // And the settle (round + 380 ms animation) carries it over to the next level.
  await settleWheel(desktop);
  const landed = Math.round(desktop.z);
  expect(landed).toBe(Math.round(desktopBefore) - 1);
  expect(desktop.z).toBe(landed);
  expect(desktop.zoomSession).toBe(null);

  // The web runtime: a notch is ~100 points. Nearly the same zoom, by design.
  const web = await fresh();
  const webBefore = web.z;
  engine.onWheel(wheel(-WEB_NOTCH_POINTS, "points", true));
  const webMove = Math.abs(web.z - webBefore);
  await settleWheel(web);

  expect(Math.abs(desktopMove - webMove)).toBeLessThan(0.02);
  console.log(
    "[wheel] a notch moves z by " + desktopMove.toFixed(4) + " on the desktop (3 lines), "
    + webMove.toFixed(4) + " on the web (100 points)",
  );
});

test("a points wheel delta zooms exactly as it did before the fix", async () => {
  const s = await fresh();
  const before = s.z;
  engine.onWheel(wheel(-WEB_NOTCH_POINTS, "points", true));
  const move = Math.abs(s.z - before);
  // Points are never rescaled: 100 * 0.006 = 0.6, to the last bit.
  expect(Math.abs(move - WEB_NOTCH_ZOOM)).toBeLessThan(1e-9);
  expect(s.zoomSession === null ? "no session" : s.zoomSession.kind).toBe("wheel");

  await settleWheel(s);
  expect(Math.round(s.z)).toBe(Math.round(before) - 1);
});

test("without Ctrl a wheel notch still scrolls 16 points a line in lines mode", async () => {
  const s = await fresh();
  const before = s.scroll;
  const zBefore = s.z;

  engine.onWheel(wheel(NOTCH_LINES, "lines"));
  expect(s.scroll - before).toBe(NOTCH_LINES * SCROLL_POINTS_PER_LINE);
  expect(s.z).toBe(zBefore);
  expect(s.zoomSession).toBe(null);

  // Points mode is still one point a unit, as before.
  const afterLines = s.scroll;
  engine.onWheel(wheel(20, "points"));
  expect(s.scroll - afterLines).toBe(20);

  // The zoom branch was not taken, so nothing was armed.
  expect(s.wheelTimer).toBe(0);
  console.log("[wheel] a notch scrolled the list " + (NOTCH_LINES * SCROLL_POINTS_PER_LINE) + " points");
});
