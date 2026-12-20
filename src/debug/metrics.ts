// The numbers the debug overlay shows, and the signals that carry them.

import { signal } from "nsh";

/** One snapshot of the sampling window, read by PerformanceOverlay. */
export interface FrameStats {
  /** Frames in the window. */
  frames: number;
  /** Frame duration percentiles, in ms. */
  p50Ms: number;
  p95Ms: number;
  worstMs: number;
  /** computeFrame() duration, p95 over the window, in ms. */
  computeP95Ms: number;
  /** Frames longer than a vsync budget since the window was reset. */
  dropped: number;
  /** Tiles / planes / images drawn in the last frame. */
  tiles: number;
  planes: number;
  images: number;
  /** Heavy-tier decodes waiting in the queue or running. */
  pendingLoads: number;
  /** Estimated bytes held by the heavy-tier LRU (Tier 0 + Tier 1). */
  cacheBytes: number;
  z: number;
  phase: string;
}

export const EMPTY_STATS: FrameStats = {
  frames: 0,
  p50Ms: 0,
  p95Ms: 0,
  worstMs: 0,
  computeP95Ms: 0,
  dropped: 0,
  tiles: 0,
  planes: 0,
  images: 0,
  pendingLoads: 0,
  cacheBytes: 0,
  z: 1,
  phase: "idle",
};

/** The global a dev session flips to turn sampling on: `globalThis.__photoGridDebug = true`. */
export const DEBUG_FLAG = "__photoGridDebug";

export function debugFlagEnabled(): boolean {
  return (globalThis as unknown as Record<string, unknown>)[DEBUG_FLAG] === true;
}

/** Whether the debug overlay and sampling are on. */
export const debugSignal = signal(debugFlagEnabled());

/** The latest completed window, republished at most every PUBLISH_INTERVAL_MS. */
export const statsSignal = signal<FrameStats>(EMPTY_STATS);
