// Development-only frame sampling: how long the frame loop and computeFrame()
// take, plus what the last frame drew. Inert unless the debug flag is set
// (globalThis.__photoGridDebug, or the "d" key), so a release build pays one
// global read per frame and nothing else.

import { DEBUG_FLAG, EMPTY_STATS, debugSignal, statsSignal, type FrameStats } from "./metrics";

/** How many frames the percentiles look at. */
export const WINDOW_FRAMES = 120;
/** A frame longer than this missed at least one vsync at 60 Hz. */
export const DROPPED_FRAME_MS = (1000 / 60) * 1.5;
/** How often the overlay's signal is republished, in ms. */
export const PUBLISH_INTERVAL_MS = 250;

/** What the last frame drew, carried into the overlay snapshot. */
export interface FrameInfo {
  tiles: number;
  planes: number;
  images: number;
  pendingLoads: number;
  cacheBytes: number;
  z: number;
  phase: string;
}

const durations: number[] = [];
const computes: number[] = [];
let dropped = 0;
let publishedAt = 0;

export function metricsEnabled(): boolean {
  return (globalThis as unknown as Record<string, unknown>)[DEBUG_FLAG] === true;
}

/** Turns sampling on or off at runtime; the overlay follows. */
export function setMetricsEnabled(on: boolean): void {
  (globalThis as unknown as Record<string, unknown>)[DEBUG_FLAG] = on;
  debugSignal.set(on);
  if (!on) resetMetrics();
}

export function toggleMetrics(): void {
  setMetricsEnabled(!metricsEnabled());
}

export function resetMetrics(): void {
  durations.length = 0;
  computes.length = 0;
  dropped = 0;
  publishedAt = 0;
  statsSignal.set(EMPTY_STATS);
}

/** The p-th percentile (0..1) by nearest rank; 0 on an empty list. */
export function percentileOf(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[rank];
}

/** The overlay snapshot for one window. Pure, so a test can pin it down. */
export function summarize(
  frameDurations: readonly number[],
  computeDurations: readonly number[],
  droppedFrames: number,
  info: FrameInfo,
): FrameStats {
  let worst = 0;
  for (const d of frameDurations) worst = Math.max(worst, d);
  return {
    frames: frameDurations.length,
    p50Ms: percentileOf(frameDurations, 0.5),
    p95Ms: percentileOf(frameDurations, 0.95),
    worstMs: worst,
    computeP95Ms: percentileOf(computeDurations, 0.95),
    dropped: droppedFrames,
    tiles: info.tiles,
    planes: info.planes,
    images: info.images,
    pendingLoads: info.pendingLoads,
    cacheBytes: info.cacheBytes,
    z: info.z,
    phase: info.phase,
  };
}

/**
 * Records one finished frame. `computeMs` is 0 when no frame was computed that
 * tick (a still touch, a running fling), so such ticks do not dilute the
 * computeFrame percentiles.
 */
export function recordFrame(durationMs: number, computeMs: number, info: FrameInfo): void {
  if (!metricsEnabled()) return;
  // Setting the global after startup still brings the overlay up.
  if (!debugSignal()) debugSignal.set(true);
  durations.push(durationMs);
  if (durations.length > WINDOW_FRAMES) durations.shift();
  if (computeMs > 0) {
    computes.push(computeMs);
    if (computes.length > WINDOW_FRAMES) computes.shift();
  }
  if (durationMs > DROPPED_FRAME_MS) dropped++;
  const now = performance.now();
  if (now - publishedAt < PUBLISH_INTERVAL_MS) return;
  publishedAt = now;
  statsSignal.set(summarize(durations, computes, dropped, info));
}
