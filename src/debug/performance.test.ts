// Tests for the debug sampling's pure parts: the window percentiles and the summary.

import { expect, test } from "nsh/test";
import { EMPTY_STATS } from "./metrics";
import { DROPPED_FRAME_MS, percentileOf, summarize, type FrameInfo } from "./performance";

const info: FrameInfo = {
  tiles: 42,
  planes: 2,
  images: 43,
  pendingLoads: 1,
  cacheBytes: 1024,
  z: 1.5,
  phase: "pinching",
};

test("percentileOf uses nearest rank and answers 0 for nothing", () => {
  expect(percentileOf([], 0.95)).toBe(0);
  expect(percentileOf([10], 0.95)).toBe(10);
  // ceil(0.5 * 3) - 1 = 1, so the median of an odd list is its middle value.
  expect(percentileOf([5, 1, 3], 0.5)).toBe(3);
  expect(percentileOf([5, 1, 3], 0.95)).toBe(5);
  expect(percentileOf([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95)).toBe(10);
});

test("summarize keeps the window's percentiles and the last frame's info", () => {
  const stats = summarize([8, 16, 33, 12], [1, 2, 3], 1, info);
  expect(stats.frames).toBe(4);
  expect(stats.worstMs).toBe(33);
  // Sorted: 8, 12, 16, 33 - nearest rank for p50 is index 1, for p95 index 3.
  expect(stats.p50Ms).toBe(12);
  expect(stats.p95Ms).toBe(33);
  expect(stats.computeP95Ms).toBe(3);
  expect(stats.dropped).toBe(1);
  expect(stats.tiles).toBe(42);
  expect(stats.planes).toBe(2);
  expect(stats.images).toBe(43);
  expect(stats.pendingLoads).toBe(1);
  expect(stats.cacheBytes).toBe(1024);
  expect(stats.z).toBe(1.5);
  expect(stats.phase).toBe("pinching");
});

test("an empty window summarizes to zeroes, not NaN", () => {
  const stats = summarize([], [], 0, { ...info, tiles: 0, planes: 0, images: 0 });
  expect(stats.frames).toBe(0);
  expect(stats.p50Ms).toBe(0);
  expect(stats.p95Ms).toBe(0);
  expect(stats.worstMs).toBe(0);
  expect(stats.computeP95Ms).toBe(0);
  expect(EMPTY_STATS.dropped).toBe(0);
  // A dropped frame is one that missed a 60 Hz vsync.
  expect(DROPPED_FRAME_MS).toBeGreaterThan(1000 / 60);
});
