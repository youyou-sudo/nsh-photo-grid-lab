// The one mutable engine: state machine, rAF loop, gestures, controls and the demo.

import { batch, createAnimatedValue, reduceMotion, signal } from "nsh";
import type { GestureResponderEvent, KeyEvent, PinchEvent, ViewRef, WheelEvent } from "nsh";
import { COUNT, LEVELS, clamp, gapFor, mix, mod } from "./constants";
import { computeFrame, hitTest, tilesHeldBack, type Frame } from "./frame";
import { Z_EPS, geometry, layout, maxScroll, planeScale, restsAtTop } from "./layout";
import { formatDate, loadPhotos, photos } from "./photos";
import { createState, type GridState, type Point, type Rect } from "./state";
import { strings, type Lang } from "../i18n";

/** How fast a coasting list slows down, per millisecond: the velocity is multiplied
 * by this for every millisecond that passes. 0.998 is what UIScrollView's normal
 * deceleration rate amounts to. Tunable: 0.990 stops in about a fifth of the
 * distance, 0.999 keeps going for ten times as long. */
export const DECELERATION_RATE = 0.998;
const DECELERATION_LOG = Math.log(DECELERATION_RATE);
/** A release slower than this was not a flick, and the list does not coast. */
export const MIN_FLING_VELOCITY = 50;
/** A release faster than this is a finger that outran the digitizer. */
export const MAX_FLING_VELOCITY = 16000;
/** The coast is over below this: the list stops and the velocity is dropped. */
export const STOP_VELOCITY = 15;
/** How far back a release looks for the finger's speed. */
export const VELOCITY_WINDOW_MS = 80;
/** A finger that has not moved for this long before it lifts is at rest. */
export const STALE_RELEASE_MS = 50;
/** Two events closer together than this are one event: their distance says nothing. */
export const MIN_SAMPLE_GAP_MS = 2;

/**
 * How far a coasting list travels in one step, in dp.
 *
 * The velocity is v(t) = v0 · rate^t with t in milliseconds, so the distance over a
 * step is the integral of that curve, v0 · (rate^dt − 1) / ln(rate). Taking v · dt
 * instead would answer almost the same question, but not quite: it makes the
 * distance depend on how long the step was, by about 2% between 60 Hz and 120 Hz.
 * This form does not, so a flick travels the same distance on either display.
 */
export function coastDistance(v: number, dtMs: number, rate: number = DECELERATION_RATE): number {
  return (v * (Math.pow(rate, dtMs) - 1)) / (Math.log(rate) * 1000);
}

const EMPTY_FRAME: Frame = {
  planes: [],
  focal: null,
  ring: null,
  rects: [],
  dateIndex: 0,
  z: 1,
  level: 1,
  columns: 3,
  morphing: false,
  ringAlive: false,
};

export interface Hud {
  dateText: string;
  columns: number;
  canZoomOut: boolean;
  canZoomIn: boolean;
  morphing: boolean;
}

const state: GridState = createState();

/** The immutable frame the grid views render. */
export const frameSignal = signal<Frame>(EMPTY_FRAME);
/** The structural values the chrome around the grid reads (changes only on date/level/morph). */
export const hudSignal = signal<Hud>({
  dateText: formatDate(0, "zh"),
  columns: 3,
  canZoomOut: true,
  canZoomIn: true,
  morphing: false,
});
/** The slider's settled value, updated only when not actively pinching/animating so
 * native Slider never triggers relayouts mid-pinch. */
export const zoomValueSignal = signal<number>(3);
/** Native compositor-driven slider fill scale (0..1), updated at 120 Hz with zero relayout. */
export const zoomFillScale = createAnimatedValue(3 / 4);
let lastZoomFill = 3 / 4;
export const langSignal = signal<Lang>("zh");
export const readySignal = signal(false);
export const playingSignal = signal(false);
export const hintSignal = signal(true);
export const announceSignal = signal("");
/** What the probe over the grid shows, written four times a second. Writing it on
 * every frame would re-render the probe's own text on every frame, on the budget it
 * measures. */
export const perfSignal = signal({
  /** rAF arrivals a second, over the last whole second. */
  fps: 0,
  /** The JavaScript side of a frame, in milliseconds: everything tick() does, from
   * the physics to the views' new geometry, smoothed. */
  js: 0,
  /** The share of the last second's frames that missed the display's own budget. */
  late: 0,
  /** How many frames that was. */
  lateCount: 0,
  /** The refresh rate the budget was taken from, in hertz. */
  hz: 60,
  /** The tiles alive in the grid's views. */
  tiles: 0,
});
let cadenceStart = 0;
let cadenceFrames = 0;
let cadenceGap = 0;
/** The window's rAF gaps, kept so "late" can be judged once the window ends: the
 * display's period is not known until the shortest gap of the second has been seen. */
const CADENCE_ROOM = 1024;
const cadenceGaps = new Float64Array(CADENCE_ROOM);
let cadenceGapCount = 0;
/** The display's period in milliseconds. It falls at once when a shorter gap shows
 * up and creeps back up slowly, so a run of dropped frames cannot talk it into
 * calling itself slow. */
let cadencePeriod = 16.7;
let cadenceFps = 0;
let cadenceLate = 0;
let cadenceLateCount = 0;
/** The smoothed JavaScript cost of a frame. */
let frameCost = 0;
/** The tiles alive in the grid's views, and the probe's refresh. */
let liveTiles = 0;
let perfTimer = 0;
/** When the chrome around the grid last read its small values. */
let hudAt = 0;
/** The date the HUD shows, kept so it is not rebuilt on every frame. */
let dateIndex = -1;
let dateLang: Lang = "zh";
let dateText = "";

/** The viewport's own view, to measure where its top left corner is. */
let viewportRef: ViewRef | null = null;

function t() {
  return strings(langSignal());
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => { setTimeout(resolve, ms); });
}

function maxScrollNow(z = state.z): number {
  return maxScroll(state.W, state.H, z, state.pads);
}

/** Whether state changed since the last publish (lets VSync stay armed during a still touch without re-publishing). */
let frameDirty = true;
/** Cached maxScroll for the active single-finger drag (z/W/H/pads never change mid-drag). */
let dragMaxScroll = 0;
/** Coalesced pinch move target, applied once per VSync inside tick() instead of at 240Hz. */
let pendingPinchZ = 0;
let pendingPinchX = 0;
let pendingPinchY = 0;
let hasPendingPinch = false;

function requestFrame(): void {
  frameDirty = true;
  if (!state.raf) state.raf = requestAnimationFrame(tick);
}

function keepFrameAlive(): void {
  if (!state.raf) state.raf = requestAnimationFrame(tick);
}

/** The eased progress the animations use. */
function ease(x: number): number {
  const k = 8.2;
  const base = 1 - (1 + k) * Math.exp(-k);
  return (1 - (1 + k * x) * Math.exp(-k * x)) / base;
}

function publish(now: number): void {
  // A pad starts the level's first record a few columns in, which leaves the top
  // row ragged. Every way of reaching the top (a drag, a fling, the keys, a zoom
  // that ends there) comes through here, so this is the one place that drops it.
  if (restsAtTop(state.z, state.scroll, state.zoomSession !== null || state.animation !== null)) {
    state.pads[Math.round(state.z)] = 0;
  }
  const frame = computeFrame(state, now);
  state.rects = frame.rects;
  let tiles = 0;
  for (const plane of frame.planes) tiles += plane.tiles.length;
  liveTiles = tiles;
  // The date pill is hidden (opacity: 0) while morphing, so freeze dateText during
  // pinches to avoid invisible wrap_content text changes triggering Android requestLayout().
  const lang = langSignal();
  if ((!frame.morphing && frame.dateIndex !== dateIndex) || lang !== dateLang) {
    dateIndex = frame.dateIndex;
    dateLang = lang;
    dateText = formatDate(dateIndex, dateLang);
  }
  const canZoomOut = state.z < 3.995;
  const canZoomIn = state.z > 0.005;
  const previous = hudSignal();
  // What the chrome cannot wait for: a new date, a new density, a button that
  // enables itself, the morph that hides the date pill.
  const structural = previous.dateText !== dateText
    || previous.columns !== frame.columns
    || previous.canZoomOut !== canZoomOut
    || previous.canZoomIn !== canZoomIn
    || previous.morphing !== frame.morphing;
  // Update the slider fill bar on the compositor via AnimatedValue (zero relayout),
  // and only push zoomValueSignal to the native <Slider> once the gesture/animation settles.
  const zoomValue = 4 - state.z;
  const fill = zoomValue / 4;
  if (Math.abs(fill - lastZoomFill) > 0.0002) {
    lastZoomFill = fill;
    zoomFillScale.set(fill);
  }
  const busy = state.zoomSession !== null || state.animation !== null;
  const zoomMoved = Math.abs(zoomValueSignal() - zoomValue) > 0.0005;
  const writeZoom = zoomMoved && !busy;
  if (structural || writeZoom) {
    batch(() => {
      frameSignal.set(frame);
      if (structural) {
        hudSignal.set({
          dateText,
          columns: frame.columns,
          canZoomOut,
          canZoomIn,
          morphing: frame.morphing,
        });
      }
      if (writeZoom) zoomValueSignal.set(zoomValue);
    });
  } else {
    frameSignal.set(frame);
  }
}

function tick(now: number): void {
  state.raf = 0;
  const started = performance.now();
  state.lastGap = state.lastFrame ? now - state.lastFrame : 0;
  const dt = clamp((now - (state.lastFrame || now)) / 1000, 0.001, 0.033);
  state.lastFrame = now;

  if (hasPendingPinch && state.pinch) {
    hasPendingPinch = false;
    applyZoom(pendingPinchZ, { x: pendingPinchX, y: pendingPinchY });
  }

  if (state.animation) {
    const a = state.animation;
    const done = now - a.start >= a.duration;
    const p = done ? 1 : ease(clamp((now - a.start) / a.duration, 0, 1));
    applyZoom(done ? a.to : mix(a.from, a.to, p));
    state.panX *= 1 - p;
    frameDirty = true;
    if (done) {
      state.animation = null;
      finishZoom();
      a.resolve?.();
    }
  }

  if (state.fling) {
    frameDirty = true;
    const fling = state.fling;
    const bounds = maxScrollNow();
    const target = clamp(state.scroll, 0, bounds);
    if (state.scroll < 0 || state.scroll > bounds) {
      // Past an edge the overscroll spring takes over, exactly as it did before.
      fling.v += ((target - state.scroll) * 155 - fling.v * 23) * dt;
      state.scroll += fling.v * dt;
      if (Math.abs(fling.v) < 4 && Math.abs(state.scroll - target) < 0.5) {
        state.scroll = target;
        fling.v = 0;
        state.fling = null;
      }
    } else {
      // The coast: the velocity falls by DECELERATION_RATE for every millisecond of
      // the frame, and the step moves the list by the exact integral of that curve.
      // Nothing here is per-frame, so a flick travels the same distance at 60 Hz and
      // at 120 Hz.
      const decay = Math.pow(DECELERATION_RATE, dt * 1000);
      state.scroll += coastDistance(fling.v, dt * 1000);
      fling.v *= decay;
      if (Math.abs(fling.v) < STOP_VELOCITY) {
        fling.v = 0;
        state.fling = null;
      }
    }
  }

  if (frameDirty || frameSignal().ringAlive || tilesHeldBack()) {
    frameDirty = false;
    publish(now);
  }

  // Smoothed, so the readout does not flicker between neighbouring frames.
  frameCost += (performance.now() - started - frameCost) * 0.08;

  // The cadence, counted here: the arrival gap is what the display actually gave
  // us, whatever the platform's own monitor would have said.
  if (!cadenceStart) { cadenceStart = now; cadenceFrames = 0; cadenceGapCount = 0; }
  if (state.lastGap > 0) {
    cadenceGap += (state.lastGap - cadenceGap) * 0.08;
    if (cadenceGapCount < CADENCE_ROOM) cadenceGaps[cadenceGapCount++] = state.lastGap;
  }
  cadenceFrames++;
  const elapsed = now - cadenceStart;
  if (elapsed >= 1000) {
    // The display's own period is the shortest gap of the second: what a frame that
    // made its budget looks like. A fixed 8.33 ms called every frame of a 60 Hz phone
    // late, so the readout said nothing on the phones it was written for.
    let shortest = Infinity;
    for (let i = 0; i < cadenceGapCount; i++) {
      if (cadenceGaps[i] < shortest) shortest = cadenceGaps[i];
    }
    if (cadenceGapCount) cadencePeriod = clamp(Math.min(shortest, cadencePeriod * 1.02), 4, 34);
    let late = 0;
    for (let i = 0; i < cadenceGapCount; i++) {
      if (cadenceGaps[i] > cadencePeriod * 1.5) late++;
    }
    cadenceFps = (cadenceFrames * 1000) / elapsed;
    cadenceLate = cadenceGapCount ? late / cadenceGapCount : 0;
    cadenceLateCount = late;
    cadenceStart = now;
    cadenceFrames = 0;
    cadenceGapCount = 0;
  }

  // Keep rAF continuously armed on every VSync while dragging or pinching; dropping
  // out of rAF between touch events forces an async UI->JS->Choreographer round-trip
  // that misses the 8.33 ms 120 Hz VSync window and caps active gestures at 40-60 FPS.
  if (
    state.animation
    || state.fling
    || state.pinch
    || (state.drag !== null && state.drag.moved)
    || frameSignal().ringAlive
    || tilesHeldBack()
  ) {
    keepFrameAlive();
  } else {
    // Going idle: reset lastFrame so the pause before the next gesture is not
    // counted as a late frame when the loop wakes up.
    state.lastFrame = 0;
  }
}

function stopAnimation(normalize = false): void {
  if (state.animation) {
    const a = state.animation;
    state.animation = null;
    a.resolve?.();
  }
  state.fling = null;
  if (normalize && Math.abs(state.z - Math.round(state.z)) > 0.00001) {
    const p = state.anchor ? geometry(state.anchor.index, state.z, state.W, state.pads) : null;
    const focalY = p && state.anchor ? p.y - state.scroll + state.anchor.v * p.h : 0;
    state.z = Math.round(state.z);
    if (state.anchor) {
      const q = geometry(state.anchor.index, state.z, state.W, state.pads);
      state.scroll = clamp(q.y + state.anchor.v * q.h - focalY, 0, maxScrollNow());
    }
    state.panX = 0;
    state.zoomSession = null;
    requestFrame();
  }
}

function makeAnchor(point: Point) {
  const hit = hitTest(state.rects, point.x, point.y);
  if (!hit) return { index: 0, u: 0.5, v: 0.5, point };
  return {
    index: hit.index,
    u: clamp((point.x - hit.x) / hit.w, 0, 1),
    v: clamp((point.y - hit.y) / hit.h, 0, 1),
    point,
  };
}

function markInteracted(): void {
  if (hintSignal()) hintSignal.set(false);
}

function beginZoom(point: Point, kind: string): void {
  stopAnimation();
  clearTimeout(state.wheelTimer);
  const anchor = makeAnchor(point);
  const active = new Set([Math.floor(state.z), Math.ceil(state.z)]);
  for (let level = 0; level < 5; level++) {
    if (active.has(level)) continue;
    const c = LEVELS[level];
    if (c === 1) { state.pads[level] = 0; continue; }
    const pitch = (state.W + gapFor(c)) / c;
    // Near the top of the list, keep row 0 full and flush with the top-left corner
    // instead of introducing a pad that leaves empty leading cells in row 0.
    if (Math.floor(anchor.index / c) * pitch <= point.y + pitch) {
      state.pads[level] = 0;
      continue;
    }
    const size = pitch - gapFor(c);
    const col = clamp(Math.round((point.x - anchor.u * size) / pitch), 0, c - 1);
    state.pads[level] = mod(col - mod(anchor.index, c), c);
  }
  state.anchor = anchor;
  state.zoomSession = { start: state.z, kind };
  state.fling = null;
  markInteracted();
  requestFrame();
}

/** Bounds panX so planeB covers [0, W] and (when compatible) planeA stays inside [0, W]. */
function clampPanX(rawPanX: number, anchorIndex: number, z: number, W: number, pads: readonly number[]): number {
  const a = Math.floor(z);
  const b = Math.min(a + 1, LEVELS.length - 1);
  const t = z - a;
  if (t <= Z_EPS || t >= 1 - Z_EPS || a === b) return 0;
  const p = geometry(anchorIndex, z, W, pads);
  const f = layout(anchorIndex, b, W, pads);
  const { sx: sxB } = planeScale(b, a, b, t, W, p, f);
  const loB = W - W * sxB + f.x * sxB - p.x;
  const hiB = f.x * sxB - p.x;

  const g = layout(anchorIndex, a, W, pads);
  const { sx: sxA } = planeScale(a, a, b, t, W, p, g);
  const loA = g.x * sxA - p.x;
  const hiA = W - W * sxA + g.x * sxA - p.x;

  const lo = Math.max(loA, loB);
  const hi = Math.min(hiA, hiB);
  return lo <= hi ? clamp(rawPanX, lo, hi) : clamp(rawPanX, loB, hiB);
}

function applyZoom(value: number, point?: Point): void {
  state.z = clamp(value, 0, 4);
  const at = point ?? state.anchor?.point;
  if (state.anchor && at) {
    state.anchor.point = at;
    const p = geometry(state.anchor.index, state.z, state.W, state.pads);
    state.panX = clampPanX(at.x - p.x - state.anchor.u * p.w, state.anchor.index, state.z, state.W, state.pads);
    state.scroll = clamp(p.y + state.anchor.v * p.h - at.y, 0, maxScrollNow());
  }
  requestFrame();
}

function animateTo(target: number, duration = 440): Promise<void> {
  const to = clamp(target, 0, 4);
  if (!state.anchor) beginZoom({ x: state.W * 0.5, y: state.H * 0.44 }, "control");
  stopAnimation();
  return new Promise<void>((resolve) => {
    state.animation = {
      from: state.z,
      to,
      start: performance.now(),
      duration: reduceMotion() ? 1 : duration,
      resolve,
    };
    state.zoomSession = null;
    requestFrame();
  });
}

function settle(): void {
  if (!state.zoomSession) return;
  void animateTo(Math.round(state.z), 380);
}

function finishZoom(): void {
  state.zoomSession = null;
  state.panX = 0;
  state.scroll = clamp(state.scroll, 0, maxScrollNow());
  const level = Math.round(state.z);
  if (level !== state.announcedLevel) {
    announceSignal.set(t().announce(LEVELS[level]));
    state.announcedLevel = level;
  }
  requestFrame();
}

function stopDemo(): void {
  if (!state.demoPlaying) return;
  state.demoToken++;
  state.demoPlaying = false;
  playingSignal.set(false);
}

function centerPoints(): Point {
  const iter = state.pointers.values();
  const a = iter.next().value!;
  const b = iter.next().value!;
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
}

function distancePoints(): number {
  const iter = state.pointers.values();
  const a = iter.next().value!;
  const b = iter.next().value!;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function toLocal(point: { pageX: number; pageY: number }): Point {
  return { x: point.pageX - state.originX, y: point.pageY - state.originY };
}

function localOf(e: GestureResponderEvent): Point {
  const touch = e.changedTouches.length ? e.changedTouches[e.changedTouches.length - 1] : e;
  return toLocal(touch);
}

function pushPointers(e: GestureResponderEvent): void {
  for (const touch of e.changedTouches) state.pointers.set(touch.identifier, toLocal(touch));
}

/** The finger's last 80 ms: when it was and where it was. A release reads its speed
 * off the whole window by least squares, so one stalled sample just before the finger
 * lifts cannot take the fling away. A ring of numbers, so a drag allocates nothing. */
const HISTORY_ROOM = 64;
const historyAt = new Float64Array(HISTORY_ROOM);
const historyY = new Float64Array(HISTORY_ROOM);
let historyStart = 0;
let historyLength = 0;

function historyReset(): void {
  historyStart = 0;
  historyLength = 0;
}

/** Records one move, dropping the ones that arrived too close to the one before. */
function historyRecord(at: number, y: number): void {
  if (historyLength > 0) {
    const last = (historyStart + historyLength - 1) % HISTORY_ROOM;
    if (at - historyAt[last] < MIN_SAMPLE_GAP_MS) return;
  }
  const slot = (historyStart + historyLength) % HISTORY_ROOM;
  historyAt[slot] = at;
  historyY[slot] = y;
  if (historyLength < HISTORY_ROOM) historyLength++;
  else historyStart = (historyStart + 1) % HISTORY_ROOM;
}

/** The finger's speed in dp per second, in the direction the list scrolls, at a
 * release. Zero when the finger had stopped, or when the window holds too little to
 * tell a direction from a jitter. */
function releaseVelocity(now: number): number {
  // Only the window counts: older samples say nothing about the release.
  while (historyLength > 0 && now - historyAt[historyStart] > VELOCITY_WINDOW_MS) {
    historyStart = (historyStart + 1) % HISTORY_ROOM;
    historyLength--;
  }
  if (historyLength < 2) return 0;
  const newest = (historyStart + historyLength - 1) % HISTORY_ROOM;
  if (now - historyAt[newest] > STALE_RELEASE_MS) return 0;

  // Least squares: the slope of y against time over the window. Times are taken from
  // the newest sample so the sums stay small.
  const t0 = historyAt[newest];
  let sumT = 0;
  let sumY = 0;
  let sumTT = 0;
  let sumTY = 0;
  for (let i = 0; i < historyLength; i++) {
    const k = (historyStart + i) % HISTORY_ROOM;
    const t = historyAt[k] - t0;
    const y = historyY[k];
    sumT += t;
    sumY += y;
    sumTT += t * t;
    sumTY += t * y;
  }
  const n = historyLength;
  const spread = n * sumTT - sumT * sumT;
  if (spread <= 0) return 0;
  // Milliseconds to seconds, and the list moves the other way from the finger.
  return -((n * sumTY - sumT * sumY) / spread) * 1000;
}

/** The velocity tracker, so a test can drive it without a touch screen. */
export const velocityTracker = {
  reset: historyReset,
  record: historyRecord,
  release: releaseVelocity,
};

function touchStart(e: GestureResponderEvent): void {
  if (!state.ready) return;
  if (!state.originKnown) measureViewport();
  stopDemo();
  markInteracted();
  stopAnimation();
  pushPointers(e);
  if (state.pointers.size === 2) {
    beginZoom(centerPoints(), "gesture");
    state.pinch = { distance: distancePoints(), z: state.z };
    state.drag = null;
  } else if (state.pointers.size === 1) {
    const point = localOf(e);
    const now = performance.now();
    // A new finger, a new window: the samples of the last drag say nothing about it.
    historyReset();
    historyRecord(now, point.y);
    dragMaxScroll = maxScrollNow();
    state.drag = {
      x: point.x,
      y: point.y,
      scroll: state.scroll,
      time: now,
      moved: false,
    };
  }
}

function touchMove(e: GestureResponderEvent): void {
  if (!state.ready) return;
  pushPointers(e);
  const now = performance.now();
  if (state.pinch && state.pointers.size >= 2) {
    const ratio = Math.log2(Math.max(8, distancePoints()) / Math.max(8, state.pinch.distance));
    const c = centerPoints();
    pendingPinchZ = state.pinch.z - ratio * 1.35;
    pendingPinchX = c.x;
    pendingPinchY = c.y;
    hasPendingPinch = true;
    requestFrame();
    return;
  }
  const drag = state.drag;
  if (!drag) return;
  const point = localOf(e);
  const dy = drag.y - point.y;
  if (Math.abs(point.y - drag.y) > 2 || drag.moved) {
    if (!drag.moved) {
      stopAnimation(true);
      dragMaxScroll = maxScrollNow();
    }
    drag.moved = true;
  }
  const next = state.scroll + dy;
  state.scroll = next < 0 || next > dragMaxScroll ? state.scroll + dy * 0.38 : next;
  // The tracker keeps the window; the release reads the speed off all of it.
  historyRecord(now, point.y);
  drag.y = point.y;
  drag.time = now;
  requestFrame();
}

function onTap(point: Point): void {
  const now = performance.now();
  const last = state.lastTap;
  if (last && now - last.time < 300 && Math.hypot(point.x - last.x, point.y - last.y) < 12) {
    state.lastTap = null;
    beginZoom(point, "double-tap");
    void animateTo(state.z > 0.01 ? Math.max(0, Math.round(state.z) - 1) : 1, 450);
    return;
  }
  state.lastTap = { x: point.x, y: point.y, time: now };
  const hit: Rect | null = hitTest(state.rects, point.x, point.y);
  if (hit) {
    state.selection = { index: hit.index, time: now };
    requestFrame();
  }
}

function touchEnd(e: GestureResponderEvent): void {
  const point = localOf(e);
  for (const touch of e.changedTouches) state.pointers.delete(touch.identifier);
  if (state.pinch) {
    if (state.pointers.size < 2) {
      if (hasPendingPinch) {
        hasPendingPinch = false;
        applyZoom(pendingPinchZ, { x: pendingPinchX, y: pendingPinchY });
      }
      state.pinch = null;
      state.drag = null;
      settle();
    }
    return;
  }
  const drag = state.drag;
  if (!drag) return;
  if (drag.moved) {
    const raw = reduceMotion() ? 0 : releaseVelocity(performance.now());
    // Below the threshold the finger was not thrown, so the velocity is dropped. The
    // fling itself still has to exist: the overscroll spring rides on it to bring a
    // list that was dragged past an edge back to it.
    state.fling = {
      v: Math.abs(raw) < MIN_FLING_VELOCITY ? 0 : clamp(raw, -MAX_FLING_VELOCITY, MAX_FLING_VELOCITY),
    };
    requestFrame();
  } else {
    stopAnimation(true);
    onTap(point);
  }
  state.drag = null;
  historyReset();
}

function touchCancel(e: GestureResponderEvent): void {
  for (const touch of e.changedTouches) state.pointers.delete(touch.identifier);
  hasPendingPinch = false;
  state.pinch = null;
  state.drag = null;
  historyReset();
}

function onWheel(e: WheelEvent): void {
  if (!state.ready) return;
  stopDemo();
  markInteracted();
  if (e.modifiers.control || e.modifiers.platform) {
    if (!state.zoomSession || state.zoomSession.kind !== "wheel") beginZoom(e.position, "wheel");
    applyZoom(state.z + clamp(e.delta.y, -120, 120) * 0.006);
    clearTimeout(state.wheelTimer);
    state.wheelTimer = setTimeout(settle, 160);
    return;
  }
  if (state.zoomSession) {
    clearTimeout(state.wheelTimer);
    settle();
    return;
  }
  stopAnimation(true);
  state.panX = 0;
  const units = e.deltaMode === "lines" ? 16 : 1;
  state.scroll = clamp(state.scroll + e.delta.y * units, 0, maxScrollNow());
  requestFrame();
}

let pinchZ = 0;
let pinchSum = 0;

function onPinch(e: PinchEvent): void {
  if (!state.ready) return;
  if (e.phase === "start") {
    stopDemo();
    beginZoom(e.position, "trackpad");
    pinchZ = state.z;
    pinchSum = 0;
    return;
  }
  if (e.phase === "move") {
    applyZoom(pinchZ - Math.log2((pinchSum + e.delta) / Math.max(pinchSum, 0.0001)) * 1.35);
    pinchSum += e.delta;
    return;
  }
  settle();
}

function step(direction: number): void {
  if (!state.ready) return;
  stopDemo();
  beginZoom({ x: state.W * 0.5, y: state.H * 0.44 }, "button");
  void animateTo(Math.round(state.z) + direction);
}

function onKeyDown(e: KeyEvent): void {
  if (!state.ready) return;
  const key = e.key;
  if (key === "+" || key === "=") { step(-1); return; }
  if (key === "-" || key === "_") { step(1); return; }
  if (key === "ArrowDown" || key === "ArrowUp" || key === "PageDown" || key === "PageUp" || key === "Home" || key === "End") {
    stopDemo();
    stopAnimation(true);
    if (key === "Home") {
      state.scroll = 0;
    } else if (key === "End") {
      state.scroll = maxScrollNow();
    } else {
      const delta = key === "ArrowDown" ? 88 : key === "ArrowUp" ? -88
        : key === "PageDown" ? state.H * 0.85 : -state.H * 0.85;
      state.scroll = clamp(state.scroll + delta, 0, maxScrollNow());
    }
    requestFrame();
    return;
  }
  if (key === "Escape") {
    stopDemo();
    clearTimeout(state.wheelTimer);
    if (state.zoomSession) settle();
  }
}

let demoRun = 0;

async function runDemo(): Promise<void> {
  if (!state.ready) return;
  if (state.demoPlaying) {
    stopDemo();
    stopAnimation();
    if (state.zoomSession) settle();
    else {
      beginZoom({ x: state.W * 0.5, y: state.H * 0.44 }, "button");
      await animateTo(Math.round(state.z));
    }
    return;
  }
  stopAnimation();
  clearTimeout(state.wheelTimer);
  state.demoPlaying = true;
  const token = ++state.demoToken;
  demoRun++;
  playingSignal.set(true);
  markInteracted();
  const focus = makeAnchor({ x: state.W * 0.5, y: state.H * 0.44 });
  for (const target of [2, 3, 4, 3, 2, 1, 0, 1]) {
    if (!state.demoPlaying || token !== state.demoToken) break;
    const point = { x: state.W * 0.5, y: state.H * 0.44 };
    beginZoom(point, "demo");
    if (state.anchor) {
      state.anchor.index = focus.index;
      state.anchor.u = focus.u;
      state.anchor.v = focus.v;
      state.anchor.point = point;
    }
    await animateTo(target, 760);
    if (!state.demoPlaying || token !== state.demoToken) break;
    await sleep(reduceMotion() ? 350 : 400);
  }
  if (token === state.demoToken) stopDemo();
}

function onRangeChange(value: number): void {
  if (!state.ready) return;
  if (!state.zoomSession || state.zoomSession.kind !== "range") {
    stopDemo();
    beginZoom({ x: state.W * 0.5, y: state.H * 0.44 }, "range");
  }
  applyZoom(4 - value);
}

function onRangeEnd(): void {
  settle();
}

function setViewport(width: number, height: number): void {
  if (!width || !height) return;
  if (state.ready && state.W === width && state.H === height) return;
  const point = { x: state.W * 0.5, y: state.H * 0.44 };
  const keep = state.ready && state.rects.length ? makeAnchor(point) : null;
  state.W = width;
  state.H = height;
  if (keep) {
    const anchor = { ...keep, point: { x: width * 0.5, y: height * 0.44 } };
    state.anchor = anchor;
    const p = geometry(anchor.index, state.z, width, state.pads);
    state.scroll = clamp(p.y + anchor.v * p.h - anchor.point.y, 0, maxScrollNow());
    state.panX = 0;
  }
  requestFrame();
}

/** Registers the viewport's view (its `ref`), so its surface origin can be read. */
function attachMeasure(node: ViewRef | null): void {
  viewportRef = node;
  if (node) measureViewport();
}

/** Asks the viewport where it is in the surface; touches subtract that origin. */
function measureViewport(): void {
  const node = viewportRef;
  if (!node) return;
  node.measure().then((result) => {
    if (!result) return;
    state.originX = result.pagePosition.x;
    state.originY = result.pagePosition.y;
    state.originKnown = true;
  }).catch(() => { /* the view went away; the next layout measures again */ });
}

let started = false;

/** Refreshes the probe four times a second, whether or not the grid is moving: the
 * frame loop only runs while something is animating, and a probe that froze with it
 * would hide the very stall it exists to show. */
function startProbe(): void {
  if (perfTimer) return;
  perfTimer = setInterval(() => {
    perfSignal.set({
      fps: cadenceFps,
      js: frameCost,
      late: cadenceLate,
      lateCount: cadenceLateCount,
      hz: 1000 / cadencePeriod,
      tiles: liveTiles,
    });
  }, 250);
}

/** Loads the photographs once and lays the grid at its first, 3-column level. */
function start(): void {
  if (started) return;
  started = true;
  startProbe();
  loadPhotos().then(() => {
    state.ready = true;
    state.scroll = layout(216, 1, state.W, state.pads).y;
    batch(() => { readySignal.set(true); });
    requestFrame();
  }).catch((error: unknown) => {
    console.error("photo grid: could not size the photos", error);
    state.ready = true;
    readySignal.set(true);
    requestFrame();
  });
}

function toggleLang(): void {
  langSignal.set(langSignal() === "zh" ? "en" : "zh");
  requestFrame();
}

export const engine = {
  state,
  start,
  setViewport,
  attachMeasure,
  measureNow(): void { measureViewport(); },
  originKnown(): boolean { return state.originKnown; },
  touchStart,
  touchMove,
  touchEnd,
  touchCancel,
  onWheel,
  onPinch,
  onKeyDown,
  step,
  onRangeChange,
  onRangeEnd,
  demo(): void { void runDemo(); },
  toggleLang,
  isReady(): boolean { return state.ready; },
  photoCount(): number { return photos.length || COUNT; },
  demoRun(): number { return demoRun; },
};

export type { Frame };
