// The one mutable engine: state machine, rAF loop, gestures, controls and the demo.

import { batch, createAnimatedValue, signal } from "nsh";
import type { GestureResponderEvent, KeyEvent, PinchEvent, ViewRef, WheelEvent } from "nsh";
import { COUNT, DAY_SIZE, LEVELS, clamp, mix } from "./constants";
import { computeFrame, hitTest, tilesHeldBack, type Frame } from "./frame";
import { hasPendingTierUpgrades, setAllowTierUpgrades } from "./Grid";
import { Z_EPS, geometry, layout, lowerBound, maxScroll, pitchFor, planeScale } from "./layout";
import {
  IDLE_SWEEP_DELAY_MS,
  MAX_EVICTIONS_PER_SWEEP,
  PRIORITY_NEAR,
  PRIORITY_VISIBLE,
  TIER_M,
  TIER_ORIG,
  advanceLoadEpoch,
  formatDate,
  getHeavyLruBytes,
  getPendingLoadCount,
  initMemoryBudget,
  loadPhotos,
  memoryBudget,
  photos,
  requestTierNow,
  scheduleTierLoads,
  setOnTierReadyListener,
  sweepHeavyLru,
  tierForLevel,
  type TierLoadRequest,
} from "./photos";
import { createState, type GridState, type Point, type Rect } from "./state";
import { strings, type Lang } from "../i18n";
import { metricsEnabled, recordFrame, toggleMetrics } from "../debug/performance";
import { currentMotionPolicy } from "../motion/policy";
import { scaleFromDistance, stepScale, zoomForScale } from "./input/pinch";
import { scrollPoints, zoomDelta } from "./input/wheel";
import { MIN_FLING_VELOCITY, STOP_VELOCITY, coastDistance, decayedVelocity, flingVelocity } from "./motion/fling";
import { monotonicNow } from "./motion/clock";
import { velocityTracker } from "./motion/velocity";
import { dropsForZoom, hasHiddenLeading, normalizedDrops, trackTop } from "./control/restore";
import { DEMO_REST_MS, DEMO_TARGETS, DEMO_ZOOM_MS } from "./control/zoom";

// The engine keeps the state; the modules under input/, motion/ and control/ hold
// the pure pieces. Everything they define that used to live here is re-exported so
// imports elsewhere (and the tests) keep working.
export { DECELERATION_RATE, MAX_FLING_VELOCITY, MIN_FLING_VELOCITY, STOP_VELOCITY, coastDistance } from "./motion/fling";
export { STALE_RELEASE_MS, VELOCITY_WINDOW_MS, MIN_SAMPLE_GAP_MS, velocityTracker } from "./motion/velocity";
export { hasHiddenLeading } from "./control/restore";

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
  /** The record the date text was built from (exact within its day group). */
  dateIndex: number;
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
  dateIndex: 0,
  columns: 3,
  canZoomOut: true,
  canZoomIn: true,
  morphing: false,
});
/** The photo the detail overlay shows, or null when it is closed. */
export const viewerSignal = signal<number | null>(null);
/** Whether the wall has no records at all (a future empty collection). */
export const emptySignal = signal(false);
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
  return maxScroll(state.W, state.H, z, state.drops);
}

/** Whether state changed since the last publish (lets VSync stay armed during a still touch without re-publishing). */
let frameDirty = true;
/** Cached maxScroll for the active single-finger drag (z/W/H/drops never change mid-drag). */
let dragMaxScroll = 0;
/** Coalesced pinch move target, applied once per VSync inside tick() instead of at 240Hz. */
let pendingPinchZ = 0;
let pendingPinchX = 0;
let pendingPinchY = 0;
let hasPendingPinch = false;
/** Coalesced slider drag target, applied once per VSync inside tick() instead of at 240Hz. */
let pendingRangeZ = 0;
let hasPendingRange = false;

/** Minimum duration (seconds) for a full 0 <-> 1 crossfade so rapid pinches never flicker. */
const FADE_DURATION_S = 0.18;

/** Timestamp of the most recent touchMove, used to stop spinning rAF when a held
 * finger pauses (> 50 ms) so Android's BLAST BufferQueue drains with zero backpressure. */
let lastInputAt = 0;
/** Timestamp of the last same-VSync touch commit (coalesces 240Hz+ touch bursts to <=1 commit/VSync). */
let lastTouchCommitAt = 0;
/** Minimum gap (ms) between direct touchMove commits (~1 commit per 120 Hz VSync). */
const TOUCH_COMMIT_COALESCE_MS = 6;

function requestFrame(): void {
  frameDirty = true;
  if (!state.raf) state.raf = requestAnimationFrame(tick);
}

function keepFrameAlive(): void {
  if (!state.raf) state.raf = requestAnimationFrame(tick);
}

/** The ease-out shape's constant: a bigger k leaves faster and settles harder. */
const EASE_K = 8.2;
/** The normalization that makes ease(1) exactly 1. */
const EASE_BASE = 1 - (1 + EASE_K) * Math.exp(-EASE_K);

/** The eased progress the animations use. */
function ease(x: number): number {
  return (1 - (1 + EASE_K * x) * Math.exp(-EASE_K * x)) / EASE_BASE;
}

/** Pinch speed threshold (zoom levels/sec) above which Tier 0/1 decoding is gated off. */
export const HIGH_PINCH_VELOCITY = 1.6;

export type InteractionPhase = "idle" | "scrolling" | "pinching" | "settling";

/** Pure helper: determines current interaction phase from engine state flags. */
export function computeInteractionPhase(
  pinching: boolean,
  animating: boolean,
  scrolling: boolean,
): InteractionPhase {
  if (pinching) return "pinching";
  if (animating) return "settling";
  if (scrolling) return "scrolling";
  return "idle";
}

/** Pure helper: true when active pinching exceeds HIGH_PINCH_VELOCITY (caps decoding to Tier 2). */
export function isHighSpeedPinch(phase: InteractionPhase, zoomVelocity: number): boolean {
  return phase === "pinching" && Math.abs(zoomVelocity) > HIGH_PINCH_VELOCITY;
}

/**
 * Builds center-first heavy-tier decode requests for `level` around `(scroll, W, H)`:
 * visible center tiles first, then visible edge tiles, then +/-1 page preload tiles.
 */
export function buildCenterFirstRequests(
  level: number,
  scroll: number,
  W: number,
  H: number,
  drops: readonly number[],
): TierLoadRequest[] {
  const tier = tierForLevel(level);
  if (tier > TIER_M) return [];
  const y0 = Math.max(0, scroll - H);
  const y1 = scroll + 2 * H;
  const cx = W * 0.5;
  const cy = scroll + H * 0.44;
  const c = LEVELS[level];
  const out: TierLoadRequest[] = [];

  if (c === 1) {
    const start = Math.max(0, lowerBound(y0, W));
    const end = Math.min(COUNT, lowerBound(y1, W) + 2);
    for (let i = start; i < end; i++) {
      const box = layout(i, 0, W, drops);
      const dy = (box.y + box.h * 0.5) - cy;
      const onScreen = box.y + box.h >= scroll && box.y <= scroll + H;
      out.push({ photoIndex: i, tier, dist: Math.abs(dy), priority: onScreen ? PRIORITY_VISIBLE : PRIORITY_NEAR });
    }
  } else {
    const pitch = pitchFor(level, W);
    const drop = drops[level];
    const maxRow = Math.ceil((COUNT - drop) / c) - 1;
    const r0 = Math.max(0, Math.floor(y0 / pitch));
    const r1 = Math.min(maxRow, Math.floor(y1 / pitch));
    for (let row = r0; row <= r1; row++) {
      const rowTop = row * pitch;
      const onScreen = rowTop + pitch >= scroll && rowTop <= scroll + H;
      const rowY = (row + 0.5) * pitch;
      const dy = rowY - cy;
      const rowBase = row * c + drop;
      for (let col = 0; col < c; col++) {
        const i = rowBase + col;
        if (i >= COUNT) continue;
        const dx = (col + 0.5) * pitch - cx;
        out.push({ photoIndex: i, tier, dist: Math.hypot(dx, dy), priority: onScreen ? PRIORITY_VISIBLE : PRIORITY_NEAR });
      }
    }
  }
  out.sort((a, b) => a.priority - b.priority || a.dist - b.dist);
  return out;
}

/** Last decode window key so we only reschedule when level, gate, or scroll bucket (>0.5 page) changes. */
let schedLevel = -1;
let schedBucket = -1;
let schedGated = false;
/** Smoothed zoom velocity (levels/sec) tracked inside tick(). */
let zoomVelocity = 0;
let prevTickZ = 1;
/** Duration of the last computeFrame(), in ms; reset every tick (debug sampling only). */
let lastComputeMs = 0;
/** Idle LRU sweep timer (cancelled immediately on any gesture/animation). */
let idleSweepTimer = 0;

function cancelIdleSweep(): void {
  if (idleSweepTimer) {
    clearTimeout(idleSweepTimer);
    idleSweepTimer = 0;
  }
}

function scheduleIdleSweep(delayMs: number = IDLE_SWEEP_DELAY_MS, continuing = false): void {
  cancelIdleSweep();
  idleSweepTimer = setTimeout(() => {
    idleSweepTimer = 0;
    if (
      state.animation === null
      && state.fling === null
      && state.pinch === null
      && state.drag === null
      && state.zoomSession === null
    ) {
      const budget = memoryBudget();
      const triggerWatermark = continuing ? budget.lowWatermark : budget.highWatermark;
      const evicted = sweepHeavyLru(triggerWatermark, budget.lowWatermark, MAX_EVICTIONS_PER_SWEEP);
      // If still above low watermark, spread remaining evictions across idle slices so UI never stalls.
      if (evicted >= MAX_EVICTIONS_PER_SWEEP && getHeavyLruBytes() > budget.lowWatermark) {
        scheduleIdleSweep(50, true);
      }
    }
  }, delayMs);
}

function updateDecodeScheduler(phase: InteractionPhase): void {
  const gated = isHighSpeedPinch(phase, zoomVelocity);
  const allowTier0 = !gated && (phase === "idle" || phase === "settling" || Math.abs(zoomVelocity) < 0.6);
  setAllowTierUpgrades(!gated, allowTier0);
  if (gated) {
    if (!schedGated) {
      schedGated = true;
      // Bump epoch so any queued Tier 0/1 tasks from before the fast pinch are dropped.
      advanceLoadEpoch();
    }
    return;
  }

  const targetLevel = state.animation ? Math.round(state.animation.to) : Math.round(state.z);
  const bucket = Math.floor(state.scroll / Math.max(1, state.H * 0.5));
  if (!schedGated && targetLevel === schedLevel && bucket === schedBucket) return;
  schedGated = false;
  schedLevel = targetLevel;
  schedBucket = bucket;

  const epoch = advanceLoadEpoch();
  const requests = buildCenterFirstRequests(targetLevel, state.scroll, state.W, state.H, state.drops);
  if (requests.length > 0) {
    scheduleTierLoads(epoch, requests);
  }
}

function publish(now: number, phase: InteractionPhase): void {
  updateDecodeScheduler(phase);
  const measuring = metricsEnabled();
  const computeStart = measuring ? performance.now() : 0;
  const frame = computeFrame(state, now);
  if (measuring) lastComputeMs = performance.now() - computeStart;
  state.rects = frame.rects;
  const busy = state.zoomSession !== null || state.animation !== null;
  const activeZoom = state.pinch !== null || (state.zoomSession !== null && state.zoomSession.kind === "range");
  // Freeze text nodes (date HUD and Header density label) during active pinching or
  // slider dragging so no Text view is reassigned/relayed out while fingers are moving;
  // everything syncs once settled.
  const lang = langSignal();
  if ((!frame.morphing && !activeZoom && frame.dateIndex !== dateIndex) || lang !== dateLang) {
    dateIndex = frame.dateIndex;
    dateLang = lang;
    dateText = formatDate(dateIndex, dateLang);
  }
  const previous = hudSignal();
  const nextColumns = activeZoom ? previous.columns : frame.columns;
  const canZoomOut = activeZoom ? previous.canZoomOut : state.z < 3.995;
  const canZoomIn = activeZoom ? previous.canZoomIn : state.z > 0.005;
  // What the chrome cannot wait for: a new date, a new density, a button that
  // enables itself, the morph that hides the date pill.
  const structural = previous.dateText !== dateText
    || previous.columns !== nextColumns
    || previous.canZoomOut !== canZoomOut
    || previous.canZoomIn !== canZoomIn
    || previous.morphing !== frame.morphing;
  // Drive both slider fill (scaleX) and thumb (translateX) via native AnimatedValue
  // RenderNode transforms; only sync the underlying <Slider value> once settled.
  const zoomValue = 4 - state.z;
  const fill = zoomValue / 4;
  if (Math.abs(fill - lastZoomFill) > 0.0002) {
    lastZoomFill = fill;
    zoomFillScale.set(fill);
  }
  const zoomMoved = Math.abs(zoomValueSignal() - zoomValue) > 0.0005;
  const writeZoom = zoomMoved && !busy;
  if (structural || writeZoom) {
    batch(() => {
      frameSignal.set(frame);
      if (structural) {
        hudSignal.set({
          dateText,
          dateIndex,
          columns: nextColumns,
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

/** The last time the crossfade alpha advanced: it keeps its own clock so a VSync
 * that reaches it twice (a touch commit, then tick) advances it once. */
let lastFadeAt = 0;

/** Advances the time-smoothed crossfade alpha towards its target; returns true if still moving. */
function stepFadeAlpha(now: number): boolean {
  const dt = lastFadeAt ? clamp((now - lastFadeAt) / 1000, 0.001, 0.033) : 0.001;
  lastFadeAt = now;
  let fadeAlive = false;
  const fa = Math.floor(state.z);
  const ft = state.z - fa;
  if (state.anchor && ft > Z_EPS && ft < 1 - Z_EPS) {
    const fu = clamp((ft - 0.06) / 0.88, 0, 1);
    const targetAlpha = 1 - fu * fu * (3 - 2 * fu);
    if (state.fadeAlpha === null || state.fadeLevel !== fa) {
      if (state.fadeLevel >= 0 && fa > state.fadeLevel) {
        state.fadeAlpha = 1;
      } else if (state.fadeLevel >= 0 && fa < state.fadeLevel) {
        state.fadeAlpha = 0;
      } else {
        state.fadeAlpha = targetAlpha;
      }
      state.fadeLevel = fa;
      frameDirty = true;
    }
    const diff = targetAlpha - state.fadeAlpha;
    const maxStep = dt / FADE_DURATION_S;
    if (Math.abs(diff) <= maxStep) {
      if (diff !== 0) {
        state.fadeAlpha = targetAlpha;
        frameDirty = true;
      }
    } else {
      state.fadeAlpha += (diff > 0 ? maxStep : -maxStep);
      frameDirty = true;
      fadeAlive = true;
    }
  } else if (state.fadeAlpha !== null) {
    state.fadeAlpha = null;
    state.fadeLevel = -1;
    frameDirty = true;
  }
  return fadeAlive;
}

/** Commits coalesced touch input in the same VSync (max once per TOUCH_COMMIT_COALESCE_MS)
 * to eliminate the extra 1-VSync rAF wait that drives High input latency. */
function commitTouchSameVsync(now: number, phase: InteractionPhase): void {
  if (now - lastTouchCommitAt < TOUCH_COMMIT_COALESCE_MS) {
    requestFrame();
    return;
  }
  const dt = clamp((now - (lastTouchCommitAt || now)) / 1000, 0.001, 0.033);
  lastTouchCommitAt = now;
  const instVel = Math.abs(state.z - prevTickZ) / dt;
  zoomVelocity += (instVel - zoomVelocity) * 0.35;
  prevTickZ = state.z;
  cancelIdleSweep();
  stepFadeAlpha(now);
  frameDirty = false;
  publish(now, phase);
  keepFrameAlive();
}

function tick(now: number): void {
  state.raf = 0;
  const rawDt = state.lastFrame ? now - state.lastFrame : 0;
  const dt = clamp(rawDt / 1000, 0.001, 0.033);
  state.lastFrame = now;
  lastComputeMs = 0;

  if (hasPendingPinch && state.pinch) {
    hasPendingPinch = false;
    applyZoom(pendingPinchZ, { x: pendingPinchX, y: pendingPinchY });
  }
  if (hasPendingRange && state.zoomSession && state.zoomSession.kind === "range") {
    hasPendingRange = false;
    applyZoom(pendingRangeZ);
  }

  if (state.animation) {
    const a = state.animation;
    const done = now - a.start >= a.duration;
    const p = done ? 1 : ease(clamp((now - a.start) / a.duration, 0, 1));
    applyZoomValue(done ? a.to : mix(a.from, a.to, p));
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
      state.scroll += coastDistance(fling.v, dt * 1000);
      fling.v = decayedVelocity(fling.v, dt * 1000);
      if (Math.abs(fling.v) < STOP_VELOCITY && state.scroll >= 0 && state.scroll <= bounds) {
        fling.v = 0;
        state.fling = null;
      }
    }
    noteScroll(state.scroll, fling.release);
    maybeRestoreAtTop();
  }

  // Advance time-smoothed crossfade alpha at a capped rate so fast pinches or finger
  // jitter never cause abrupt opacity snapping / flickering.
  const fadeAlive = stepFadeAlpha(now);

  // Track smoothed zoom velocity (levels/sec) for high-speed pinch gating.
  const instVel = Math.abs(state.z - prevTickZ) / dt;
  zoomVelocity += (instVel - zoomVelocity) * 0.35;
  prevTickZ = state.z;

  const phase = computeInteractionPhase(
    state.pinch !== null || (state.zoomSession !== null && state.animation === null),
    state.animation !== null,
    state.fling !== null || (state.drag !== null && state.drag.moved),
  );
  if (phase !== "idle") cancelIdleSweep();

  if (frameDirty || frameSignal().ringAlive || tilesHeldBack() || hasPendingTierUpgrades()) {
    frameDirty = false;
    publish(now, phase);
  }

  // Keep rAF continuously armed on every VSync while touch input is actively moving
  // (within 50 ms of the last touchMove/slider drag) so gestures stay locked to 120 Hz
  // without spinning empty frames into Android's BLAST BufferQueue when a finger pauses.
  const activeRange = state.zoomSession !== null && state.zoomSession.kind === "range";
  const activeTouch = (state.pinch !== null || activeRange || (state.drag !== null && state.drag.moved))
    && (now - lastInputAt < 50);
  if (
    state.animation
    || state.fling
    || activeTouch
    || fadeAlive
    || hasPendingTierUpgrades()
    || frameSignal().ringAlive
    || tilesHeldBack()
  ) {
    keepFrameAlive();
  } else {
    // Going idle: reset lastFrame and velocity, and schedule delayed LRU sweep (400 ms).
    state.lastFrame = 0;
    zoomVelocity = 0;
    scheduleIdleSweep();
  }

  if (rawDt > 0 && metricsEnabled()) {
    const frame = frameSignal();
    let tiles = 0;
    for (const plane of frame.planes) tiles += plane.tiles.length;
    recordFrame(rawDt, lastComputeMs, {
      tiles,
      planes: frame.planes.length,
      images: tiles + (frame.focal ? 1 : 0),
      pendingLoads: getPendingLoadCount(),
      cacheBytes: getHeavyLruBytes(),
      z: state.z,
      phase,
    });
  }
}

function stopAnimation(normalize = false): void {
  if (state.animation) {
    const a = state.animation;
    state.animation = null;
    a.resolve?.();
  }
  state.fling = null;
  if (normalize) {
    clearTimeout(state.wheelTimer);
    state.wheelTimer = 0;
    if (Math.abs(state.z - Math.round(state.z)) > 0.00001) {
      const p = state.anchor ? geometry(state.anchor.index, state.z, state.W, state.drops) : null;
      const focalY = p && state.anchor ? p.y - state.scroll + state.anchor.v * p.h : 0;
      state.z = Math.round(state.z);
      if (state.anchor) {
        const q = geometry(state.anchor.index, state.z, state.W, state.drops);
        state.scroll = clamp(q.y + state.anchor.v * q.h - focalY, 0, maxScrollNow());
      }
      state.panX = 0;
      state.zoomSession = null;
      normalizeSettledDrops(state.z);
      requestFrame();
    } else if (state.zoomSession !== null) {
      state.panX = 0;
      state.zoomSession = null;
      normalizeSettledDrops(Math.round(state.z));
      requestFrame();
    }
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

/** Recomputes the per-level leading drops so the anchor's point sits under the pinch center. */
function syncDrops(): void {
  const a = state.anchor;
  if (!a) return;
  state.drops = dropsForZoom(a.index, a.u, clamp(a.point.x, 0, state.W), state.z, state.drops, state.W);
}

/**
 * Once a zoom settles at an integer level, only that level's drop is actually hiding
 * photos on screen. Zero out inactive levels so we never trigger a phantom update when
 * nothing is hidden at the current level.
 */
function normalizeSettledDrops(level: number): void {
  state.drops = normalizedDrops(state.drops, level);
}

/** Updates the top latch and the user's scroll intent for one scroll move. */
function noteScroll(scroll: number, delta: number): void {
  const next = trackTop(state.atTop, state.topIntent, scroll, delta);
  state.atTop = next.atTop;
  state.topIntent = next.intent;
}

/** Restores the hidden leading photos once the user, heading for the top, is at it.
 * The intent comes from the gesture, the position from the latch: a spring that
 * reverses the physical velocity cannot flip the user's direction. */
function maybeRestoreAtTop(): boolean {
  if (!state.topIntent || !state.atTop) return false;
  const restored = restoreLeadingPhotos();
  if (restored) state.topIntent = false;
  return restored;
}

/**
 * Restores the leading photos that were hidden to keep the previous pinch centered
 * and clears `drops` so subsequent upward scrolls never update the list again until
 * a future zoom hides photos.
 */
function restoreLeadingPhotos(): boolean {
  if (state.pinch !== null || state.zoomSession !== null || state.animation !== null) return false;
  const level = Math.round(state.z);
  if (Math.abs(state.z - level) > Z_EPS) return false;
  if (!hasHiddenLeading(state.drops, level)) return false;

  state.drops = [0, 0, 0, 0, 0];
  // Force the decode scheduler to prioritize the newly revealed leading photos.
  schedBucket = -1;
  frameDirty = true;
  requestFrame();
  return true;
}

/** The timer that opens the detail overlay after the double-tap window. */
let pendingViewerTimer = 0;

function clearPendingViewer(): void {
  if (pendingViewerTimer) {
    clearTimeout(pendingViewerTimer);
    pendingViewerTimer = 0;
  }
}

/** Opens the detail overlay for a record. It only covers the wall: the zoom,
 * scroll, drops and anchor are untouched, so closing it returns exactly where
 * the viewer was opened. */
export function openViewer(index: number): void {
  if (index < 0 || index >= photos.length) return;
  stopDemo();
  // The viewer is the largest surface in the app: ask for the sharpest tier of
  // this photo now instead of showing whatever the grid had ready.
  requestTierNow(index, TIER_ORIG);
  viewerSignal.set(index);
  requestFrame();
}

export function closeViewer(): void {
  if (viewerSignal() === null) return;
  viewerSignal.set(null);
  requestFrame();
}

/** Jumps the list to the first record of `day`, keeping the zoom level. */
export function jumpToDate(day: number): void {
  if (!state.ready) return;
  const level = Math.round(state.z);
  const target = clamp(day * DAY_SIZE, 0, COUNT - 1);
  clearPendingViewer();
  stopDemo();
  // An explicit jump ends any pending wheel zoom instead of racing its timer.
  clearTimeout(state.wheelTimer);
  state.wheelTimer = 0;
  stopAnimation(true);
  state.zoomSession = null;
  // An explicit jump wins over the leading records a pinch hid.
  if (hasHiddenLeading(state.drops, level)) state.drops = [0, 0, 0, 0, 0];
  state.scroll = clamp(layout(target, level, state.W, state.drops).y, 0, maxScrollNow());
  state.selection = { index: target, time: monotonicNow() };
  // An explicit jump is not a scroll toward anything; the latch follows the position.
  noteScroll(state.scroll, 0);
  state.topIntent = false;
  announceSignal.set(t().jumpTo(formatDate(target, langSignal())));
  requestFrame();
}

function beginZoom(point: Point, kind: string): void {
  stopAnimation();
  clearTimeout(state.wheelTimer);
  state.wheelTimer = 0;
  clearPendingViewer();
  // 捏合开始时按锚点和手指位置算出每层级开头要去掉的张数（减法），使锚点图片在每一档都能停在手指中心；
  // 向上滑到顶部时会直接恢复这些被隐藏的图片，恢复后在下一次捏合隐藏前不再更新列表。
  state.anchor = makeAnchor(point);
  syncDrops();
  state.zoomSession = { start: state.z, kind };
  state.fling = null;
  markInteracted();
  requestFrame();
}

function applyZoom(value: number, point?: Point): void {
  applyZoomValue(value, point);
  requestFrame();
}

/** The zoom itself, without the frame request: tick() is already inside a frame. */
function applyZoomValue(value: number, point?: Point): void {
  state.z = clamp(value, 0, 4);
  const at = point ?? state.anchor?.point;
  if (state.anchor && at) {
    state.anchor.point = at;
    // 水平方向完全由 dropsFor + geometry 线性插值驱动（panX 恒为 0）：
    // 各档位列格在整数档时必须贴齐视口左右边，若强行叠加横向 panX 残差，从侧边跨档捏合时
    // 会在每个整数档边界来回拉扯抖动。保持 panX = 0 可保证任意侧边位置跨档平滑无抖动。
    const p = geometry(state.anchor.index, state.z, state.W, state.drops);
    state.panX = 0;
    state.scroll = clamp(p.y + state.anchor.v * p.h - at.y, 0, maxScrollNow());
  }
}

function animateTo(target: number, duration = 440): Promise<void> {
  const to = clamp(target, 0, 4);
  if (!state.anchor) beginZoom({ x: state.W * 0.5, y: state.H * 0.44 }, "control");
  stopAnimation();
  return new Promise<void>((resolve) => {
    state.animation = {
      from: state.z,
      to,
      start: monotonicNow(),
      duration: currentMotionPolicy().settle ? duration : 1,
      resolve,
    };
    state.zoomSession = null;
    requestFrame();
  });
}

function settle(): void {
  if (!state.zoomSession) return;
  clearTimeout(state.wheelTimer);
  state.wheelTimer = 0;
  void animateTo(Math.round(state.z), 380);
}

function finishZoom(): void {
  state.zoomSession = null;
  state.panX = 0;
  const level = Math.round(state.z);
  normalizeSettledDrops(level);
  state.scroll = clamp(state.scroll, 0, maxScrollNow());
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

function touchStart(e: GestureResponderEvent): void {
  if (!state.ready) return;
  cancelIdleSweep();
  clearPendingViewer();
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
    const now = monotonicNow();
    // A new finger, a new window: the samples of the last drag say nothing about it.
    velocityTracker.reset();
    velocityTracker.record(now, point.y);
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
  const now = monotonicNow();
  lastInputAt = now;
  if (state.pinch && state.pointers.size >= 2) {
    const c = centerPoints();
    pendingPinchZ = zoomForScale(state.pinch.z, scaleFromDistance(state.pinch.distance, distancePoints()));
    pendingPinchX = c.x;
    pendingPinchY = c.y;
    if (now - lastTouchCommitAt >= TOUCH_COMMIT_COALESCE_MS) {
      hasPendingPinch = false;
      applyZoom(pendingPinchZ, { x: pendingPinchX, y: pendingPinchY });
      commitTouchSameVsync(now, "pinching");
    } else {
      hasPendingPinch = true;
      requestFrame();
    }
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
  noteScroll(next, dy);
  if (maybeRestoreAtTop()) dragMaxScroll = maxScrollNow();
  // The tracker keeps the window; the release reads the speed off all of it.
  velocityTracker.record(now, point.y);
  drag.y = point.y;
  drag.time = now;
  commitTouchSameVsync(now, "scrolling");
}

function onTap(point: Point): void {
  const now = monotonicNow();
  const last = state.lastTap;
  if (last && now - last.time < 300 && Math.hypot(point.x - last.x, point.y - last.y) < 12) {
    state.lastTap = null;
    clearPendingViewer();
    beginZoom(point, "double-tap");
    void animateTo(state.z > 0.01 ? Math.max(0, Math.round(state.z) - 1) : 1, 450);
    return;
  }
  state.lastTap = { x: point.x, y: point.y, time: now };
  // Any new tap ends the previous tap's pending open.
  clearPendingViewer();
  const hit: Rect | null = hitTest(state.rects, point.x, point.y);
  if (hit) {
    state.selection = { index: hit.index, time: now };
    requestFrame();
    // The detail opens once the double-tap window has passed; a second tap
    // cancels it and zooms instead.
    pendingViewerTimer = setTimeout(() => {
      pendingViewerTimer = 0;
      openViewer(hit.index);
    }, 300);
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
    const raw = currentMotionPolicy().fling ? velocityTracker.release(monotonicNow()) : 0;
    // Below the threshold the finger was not thrown, so the velocity is dropped. The
    // fling itself still has to exist: the overscroll spring rides on it to bring a
    // list that was dragged past an edge back to it.
    const fast = Math.abs(raw) >= MIN_FLING_VELOCITY;
    state.fling = {
      v: flingVelocity(raw),
      release: fast ? raw : 0,
    };
    requestFrame();
  } else {
    stopAnimation(true);
    onTap(point);
    if (state.animation === null) {
      const bounds = maxScrollNow();
      if (state.scroll < 0 || state.scroll > bounds) {
        state.fling = { v: 0, release: 0 };
        requestFrame();
      }
    }
  }
  state.drag = null;
  velocityTracker.reset();
}

function touchCancel(e: GestureResponderEvent): void {
  for (const touch of e.changedTouches) state.pointers.delete(touch.identifier);
  const wasPinching = state.pinch !== null || state.zoomSession?.kind === "gesture";
  hasPendingPinch = false;
  state.pinch = null;
  state.drag = null;
  velocityTracker.reset();
  if (wasPinching && state.zoomSession) {
    settle();
  } else if (state.animation === null && Math.abs(state.z - Math.round(state.z)) > 0.00001) {
    stopAnimation(true);
  }
  const bounds = maxScrollNow();
  if (state.animation === null && (state.scroll < 0 || state.scroll > bounds)) {
    state.fling = { v: 0, release: 0 };
    requestFrame();
  }
}

function onWheel(e: WheelEvent): void {
  if (!state.ready) return;
  // A wheel means the user moved on: no detail may open for the old tap.
  clearPendingViewer();
  stopDemo();
  markInteracted();
  if (e.modifiers.control || e.modifiers.platform) {
    if (!state.zoomSession || state.zoomSession.kind !== "wheel") beginZoom(e.position, "wheel");
    // Lines are normalized to points first, so one notch zooms as far on a native desktop
    // (lines) as it does in a browser (points); a points delta is used exactly as before.
    applyZoom(state.z + zoomDelta(e.delta.y, e.deltaMode));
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
  const delta = scrollPoints(e.delta.y, e.deltaMode);
  const rawNext = state.scroll + delta;
  state.scroll = clamp(rawNext, 0, maxScrollNow());
  noteScroll(rawNext, delta);
  maybeRestoreAtTop();
  requestFrame();
}

/** The zoom the running pinch began at, and its scale since then (1 = unchanged). */
let pinchZ = 0;
let pinchScale = 1;

function onPinch(e: PinchEvent): void {
  if (!state.ready) return;
  if (e.phase === "end") {
    // Backends report no change at the end (the web runtime sends 0): the gesture just stops.
    settle();
    return;
  }
  if (e.phase === "start" || state.zoomSession === null || state.zoomSession.kind !== "trackpad") {
    stopDemo();
    beginZoom(e.position, "trackpad");
    pinchZ = state.z;
    pinchScale = 1;
  }
  if (!Number.isFinite(e.delta)) return;
  // `delta` is how much the scale changed since the last event, so the scale since the
  // start is the product of the steps, never their sum.
  pinchScale = stepScale(pinchScale, e.delta);
  applyZoom(zoomForScale(pinchZ, pinchScale), e.position);
}

function step(direction: number): void {
  if (!state.ready) return;
  stopDemo();
  beginZoom({ x: state.W * 0.5, y: state.H * 0.44 }, "button");
  void animateTo(Math.round(state.z) + direction);
}

function onKeyDown(e: KeyEvent): void {
  if (!state.ready) return;
  // A key means the user moved on: no detail may open for the old tap.
  clearPendingViewer();
  const key = e.key;
  if (key === "+" || key === "=") { step(-1); return; }
  if (key === "-" || key === "_") { step(1); return; }
  if (key === "ArrowDown" || key === "ArrowUp" || key === "PageDown" || key === "PageUp" || key === "Home" || key === "End") {
    stopDemo();
    stopAnimation(true);
    if (key === "Home") {
      state.scroll = 0;
      noteScroll(0, -1);
      maybeRestoreAtTop();
    } else if (key === "End") {
      state.scroll = maxScrollNow();
      noteScroll(state.scroll, 1);
    } else {
      const delta = key === "ArrowDown" ? 88 : key === "ArrowUp" ? -88
        : key === "PageDown" ? state.H * 0.85 : -state.H * 0.85;
      const rawNext = state.scroll + delta;
      state.scroll = clamp(rawNext, 0, maxScrollNow());
      noteScroll(rawNext, delta);
      maybeRestoreAtTop();
    }
    requestFrame();
    return;
  }
  if (key === "d") {
    // Dev tool: toggles the performance overlay (inert until something draws it).
    toggleMetrics();
    return;
  }
  if (key === "Escape") {
    if (viewerSignal() !== null) {
      closeViewer();
      return;
    }
    stopDemo();
    clearTimeout(state.wheelTimer);
    if (state.zoomSession) settle();
  }
}

let demoRun = 0;

async function runDemo(): Promise<void> {
  if (!state.ready) return;
  // Reduced motion turns the automatic playback off; the button is disabled then.
  if (!currentMotionPolicy().autoDemo) return;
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
  for (const target of DEMO_TARGETS) {
    if (!state.demoPlaying || token !== state.demoToken) break;
    const point = { x: state.W * 0.5, y: state.H * 0.44 };
    beginZoom(point, "demo");
    if (state.anchor) {
      state.anchor.index = focus.index;
      state.anchor.u = focus.u;
      state.anchor.v = focus.v;
      state.anchor.point = point;
      syncDrops();
    }
    await animateTo(target, DEMO_ZOOM_MS);
    if (!state.demoPlaying || token !== state.demoToken) break;
    await sleep(DEMO_REST_MS);
  }
  if (token === state.demoToken) stopDemo();
}

function onRangeChange(value: number): void {
  if (!state.ready) return;
  const now = monotonicNow();
  lastInputAt = now;
  const targetZ = clamp(4 - value, 0, 4);
  if (!state.zoomSession || state.zoomSession.kind !== "range") {
    stopDemo();
    beginZoom({ x: state.W * 0.5, y: state.H * 0.44 }, "range");
  }
  if (now - lastTouchCommitAt >= TOUCH_COMMIT_COALESCE_MS) {
    hasPendingRange = false;
    applyZoom(targetZ);
    commitTouchSameVsync(now, "pinching");
  } else {
    pendingRangeZ = targetZ;
    hasPendingRange = true;
    requestFrame();
  }
}

function onRangeEnd(): void {
  if (hasPendingRange && state.zoomSession && state.zoomSession.kind === "range") {
    hasPendingRange = false;
    applyZoom(pendingRangeZ);
  }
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
    const p = geometry(anchor.index, state.z, width, state.drops);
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
  initMemoryBudget();
  setOnTierReadyListener(() => requestFrame());
  loadPhotos().then(() => {
    state.ready = true;
    state.scroll = layout(216, 1, state.W, state.drops).y;
    emptySignal.set(photos.length === 0);
    batch(() => { readySignal.set(true); });
    requestFrame();
  }).catch((error: unknown) => {
    console.error("photo grid: could not size the photos", error);
    state.ready = true;
    emptySignal.set(true);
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
  openViewer,
  closeViewer,
  jumpToDate,
  isReady(): boolean { return state.ready; },
  photoCount(): number { return photos.length || COUNT; },
  demoRun(): number { return demoRun; },
};

export type { Frame };
