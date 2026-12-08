// The one mutable engine: state machine, rAF loop, gestures, controls and the demo.

import { batch, reduceMotion, signal } from "nsh";
import type { GestureResponderEvent, KeyEvent, PinchEvent, ViewRef, WheelEvent } from "nsh";
import { COUNT, LEVELS, clamp, gapFor, mix, mod } from "./constants";
import { computeFrame, hitTest, type Frame } from "./frame";
import { geometry, layout, maxScroll, restsAtTop } from "./layout";
import { formatDate, loadPhotos, photos } from "./photos";
import { createState, type GridState, type Point, type Rect } from "./state";
import { strings, type Lang } from "../i18n";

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
  zoomValue: number;
  canZoomOut: boolean;
  canZoomIn: boolean;
  morphing: boolean;
}

const state: GridState = createState();

/** The immutable frame the grid views render. */
export const frameSignal = signal<Frame>(EMPTY_FRAME);
/** The small values the chrome around the grid reads. */
export const hudSignal = signal<Hud>({
  dateText: formatDate(0, "zh"),
  columns: 3,
  zoomValue: 3,
  canZoomOut: true,
  canZoomIn: true,
  morphing: false,
});
export const langSignal = signal<Lang>("zh");
export const readySignal = signal(false);
export const playingSignal = signal(false);
export const hintSignal = signal(true);
export const announceSignal = signal("");
/** The JavaScript side of the last frame, in milliseconds: everything tick() does,
 * from the physics to the views' new geometry. What it leaves of the refresh is
 * what the platform has for drawing. */
export const frameCostSignal = signal(0);
/** The measured cadence, for the hosts that have no performance monitor (Android,
 * among them): rAF arrivals a second, their mean gap, and the share of gaps over
 * half a 120 Hz refresh, which is a frame that missed its budget. */
export const cadenceSignal = signal({ fps: 0, gap: 0, late: 0, count: 0 });
let cadenceStart = 0;
let cadenceFrames = 0;
let cadenceLate = 0;
let cadenceGap = 0;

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

function requestFrame(): void {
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
  const hud: Hud = {
    dateText: formatDate(frame.dateIndex, langSignal()),
    columns: frame.columns,
    zoomValue: 4 - state.z,
    canZoomOut: state.z < 3.995,
    canZoomIn: state.z > 0.005,
    morphing: frame.morphing,
  };
  const previous = hudSignal();
  const hudChanged = previous.dateText !== hud.dateText
    || previous.columns !== hud.columns
    || Math.abs(previous.zoomValue - hud.zoomValue) > 0.0005
    || previous.canZoomOut !== hud.canZoomOut
    || previous.canZoomIn !== hud.canZoomIn
    || previous.morphing !== hud.morphing;
  batch(() => {
    frameSignal.set(frame);
    if (hudChanged) hudSignal.set(hud);
  });
}

function tick(now: number): void {
  state.raf = 0;
  const started = performance.now();
  state.lastGap = state.lastFrame ? now - state.lastFrame : 0;
  const dt = clamp((now - (state.lastFrame || now)) / 1000, 0.001, 0.033);
  state.lastFrame = now;

  if (state.animation) {
    const a = state.animation;
    const done = now - a.start >= a.duration;
    const p = done ? 1 : ease(clamp((now - a.start) / a.duration, 0, 1));
    applyZoom(done ? a.to : mix(a.from, a.to, p));
    state.panX *= 1 - p;
    if (done) {
      state.animation = null;
      finishZoom();
      a.resolve?.();
    }
  }

  if (state.fling) {
    const fling = state.fling;
    const bounds = maxScrollNow();
    const target = clamp(state.scroll, 0, bounds);
    if (state.scroll < 0 || state.scroll > bounds) {
      fling.v += ((target - state.scroll) * 155 - fling.v * 23) * dt;
    } else {
      fling.v *= Math.exp(-5.2 * dt);
    }
    state.scroll += fling.v * dt;
    if (Math.abs(fling.v) < 4 && Math.abs(state.scroll - target) < 0.5) {
      state.scroll = target;
      state.fling = null;
    }
  }

  publish(now);

  // Smoothed, so the readout does not flicker between neighbouring frames.
  frameCostSignal.update((last) => last + (performance.now() - started - last) * 0.08);

  // The cadence, counted here: the arrival gap is what the display actually gave
  // us, whatever the platform's own monitor would have said.
  if (!cadenceStart) { cadenceStart = now; cadenceFrames = 0; cadenceLate = 0; }
  if (state.lastGap > 0) {
    cadenceGap += (state.lastGap - cadenceGap) * 0.08;
    if (state.lastGap > 8.33) cadenceLate++;
  }
  cadenceFrames++;
  const elapsed = now - cadenceStart;
  if (elapsed >= 1000) {
    cadenceSignal.set({
      fps: (cadenceFrames * 1000) / elapsed,
      gap: cadenceGap,
      late: cadenceFrames ? cadenceLate / cadenceFrames : 0,
      count: cadenceFrames,
    });
    cadenceStart = now;
    cadenceFrames = 0;
    cadenceLate = 0;
  }

  if (state.animation || state.fling || frameSignal().ringAlive) requestFrame();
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

function applyZoom(value: number, point?: Point): void {
  state.z = clamp(value, 0, 4);
  const at = point ?? state.anchor?.point;
  if (state.anchor && at) {
    state.anchor.point = at;
    const p = geometry(state.anchor.index, state.z, state.W, state.pads);
    state.panX = at.x - p.x - state.anchor.u * p.w;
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
  const ps = [...state.pointers.values()];
  return { x: (ps[0].x + ps[1].x) / 2, y: (ps[0].y + ps[1].y) / 2 };
}

function distancePoints(): number {
  const ps = [...state.pointers.values()];
  return Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y);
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
    state.drag = {
      x: point.x,
      y: point.y,
      scroll: state.scroll,
      time: performance.now(),
      v: 0,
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
    applyZoom(state.pinch.z - ratio * 1.35, centerPoints());
    return;
  }
  const drag = state.drag;
  if (!drag) return;
  const point = localOf(e);
  const dy = drag.y - point.y;
  const dt = Math.max(8, now - drag.time);
  if (Math.abs(point.y - drag.y) > 2 || drag.moved) {
    if (!drag.moved) stopAnimation(true);
    drag.moved = true;
  }
  const next = state.scroll + dy;
  const max = maxScrollNow();
  state.scroll = next < 0 || next > max ? state.scroll + dy * 0.38 : next;
  drag.v = drag.v * 0.35 + (dy / dt * 1000) * 0.65;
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
      state.pinch = null;
      state.drag = null;
      settle();
    }
    return;
  }
  const drag = state.drag;
  if (!drag) return;
  if (drag.moved) {
    const stale = performance.now() - drag.time > 100;
    state.fling = { v: reduceMotion() || stale ? 0 : clamp(drag.v, -3600, 3600) };
    requestFrame();
  } else {
    stopAnimation(true);
    onTap(point);
  }
  state.drag = null;
}

function touchCancel(e: GestureResponderEvent): void {
  for (const touch of e.changedTouches) state.pointers.delete(touch.identifier);
  state.pinch = null;
  state.drag = null;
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

/** Loads the photographs once and lays the grid at its first, 3-column level. */
function start(): void {
  if (started) return;
  started = true;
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
