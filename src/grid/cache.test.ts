// Unit tests for the 4-tier ready bitmask, fallback chain, velocity gate,
// center-first epoch decode queue, and ref-counted hysteresis LRU cache.

import { expect, test } from "nsh/test";
import { computeFrame } from "./frame";
import { canConsumeTierUpgrade, createSlotPool, parkedStyle } from "./Grid";
import { createState } from "./state";
import { geometry, maxScroll } from "./layout";
import {
  HIGH_PINCH_VELOCITY,
  buildCenterFirstRequests,
  computeInteractionPhase,
  isHighSpeedPinch,
} from "./engine";
import {
  HIGH_WATERMARK_BYTES,
  MASK_M,
  MASK_ORIG,
  MASK_S,
  MASK_XS,
  MAX_CONCURRENT_LOADS,
  MAX_LOAD_ATTEMPTS,
  PRIORITY_NEAR,
  PRIORITY_VISIBLE,
  TIER_M,
  TIER_ORIG,
  TIER_S,
  TIER_XS,
  advanceLoadEpoch,
  detectMemoryTier,
  estimateTierBytes,
  getHeavyLruBytes,
  getTierRefCount,
  hasFailedTier,
  loadPhotos,
  memoryBudget,
  photoCacheTestApi,
  photos,
  readyMask,
  releaseTier,
  requestTierNow,
  resolveReadyTier,
  retainTier,
  scheduleTierLoads,
  sourceOf,
  bundledCollection,
  sweepHeavyLru,
} from "./photos";

test("resolveReadyTier never returns unready heavy tiers and borrows ready higher tier on zoom-out", async () => {
  await loadPhotos();
  photoCacheTestApi.resetHeavyCache();

  // Base tiers (XS & S) are ready; Tier 0 (ORIG) and Tier 1 (M) are not ready yet.
  expect(resolveReadyTier(0, TIER_ORIG)).toBe(TIER_S);
  expect(resolveReadyTier(0, TIER_M)).toBe(TIER_S);
  expect(resolveReadyTier(0, TIER_S)).toBe(TIER_S);
  expect(resolveReadyTier(0, TIER_XS)).toBe(TIER_XS);

  // Once Tier 0 (ORIG) is cached (e.g. user was at 1-col), requesting Tier 1 (3-col)
  // borrows already-ready Tier 0 instead of downgrading or flashing.
  photoCacheTestApi.markReadyForTest(0, TIER_ORIG);
  expect(resolveReadyTier(0, TIER_ORIG)).toBe(TIER_ORIG);
  expect(resolveReadyTier(0, TIER_M, true)).toBe(TIER_ORIG);
  expect(resolveReadyTier(0, TIER_M, false)).toBe(TIER_S);

  photoCacheTestApi.resetHeavyCache();
});

test("pinch velocity gate blocks heavy decode during fast pinch and orders center-first on settle", async () => {
  await loadPhotos();

  const fastPinch = computeInteractionPhase(true, false, false);
  expect(fastPinch).toBe("pinching");
  expect(isHighSpeedPinch(fastPinch, HIGH_PINCH_VELOCITY + 0.5)).toBe(true);
  expect(isHighSpeedPinch(fastPinch, HIGH_PINCH_VELOCITY * 0.5)).toBe(false);

  const settling = computeInteractionPhase(false, true, false);
  expect(settling).toBe("settling");
  expect(isHighSpeedPinch(settling, 10)).toBe(false);

  const W = 412;
  const H = 860;
  const drops = [0, 0, 0, 0, 0];
  // Level 1 (3 cols -> TIER_M) requests: visible tiles first, then the preload
  // pages; within a band, nearer the viewport center comes first.
  const reqs = buildCenterFirstRequests(1, 2000, W, H, drops);
  expect(reqs.length).toBeGreaterThan(10);
  for (let i = 1; i < reqs.length; i++) {
    expect(reqs[i].priority).toBeGreaterThanOrEqual(reqs[i - 1].priority);
    if (reqs[i].priority === reqs[i - 1].priority) {
      expect(reqs[i].dist).toBeGreaterThanOrEqual(reqs[i - 1].dist);
    }
    expect(reqs[i].tier).toBe(TIER_M);
  }
  // The window really has both bands: on-screen tiles and the preload pages.
  expect(reqs[0].priority).toBe(PRIORITY_VISIBLE);
  expect(reqs.some((r) => r.priority === PRIORITY_NEAR)).toBe(true);
  // Dense levels (9/13 cols -> TIER_XS) need no heavy decode requests.
  expect(buildCenterFirstRequests(3, 2000, W, H, drops).length).toBe(0);
  expect(buildCenterFirstRequests(4, 2000, W, H, drops).length).toBe(0);
});

test("loadEpoch discards stale queued decode tasks before decoding", async () => {
  await loadPhotos();
  photoCacheTestApi.resetHeavyCache();

  const resolvers: Array<() => void> = [];
  let startedCount = 0;
  photoCacheTestApi.setPrefetchImpl(() => {
    startedCount++;
    return new Promise<void>((resolve) => { resolvers.push(resolve); });
  });

  // Find 8 records with distinct sources so none deduplicate.
  const distinctIndices: number[] = [];
  const seenSrc = new Set<number>();
  for (let i = 0; i < photos.length && distinctIndices.length < 8; i++) {
    if (!seenSrc.has(photos[i].sourceId)) {
      seenSrc.add(photos[i].sourceId);
      distinctIndices.push(i);
    }
  }

  const epoch1 = advanceLoadEpoch();
  scheduleTierLoads(
    epoch1,
    distinctIndices.map((photoIndex, idx) => ({ photoIndex, tier: TIER_M, dist: idx, priority: PRIORITY_VISIBLE })),
  );
  // Up to MAX_CONCURRENT_LOADS start immediately; remaining sit in pendingQueue.
  expect(startedCount).toBe(MAX_CONCURRENT_LOADS);
  expect(photoCacheTestApi.getPendingQueue().length).toBe(distinctIndices.length - MAX_CONCURRENT_LOADS);

  // Bump epoch before finishing the first batch -> queued stale tasks must be dropped, not decoded.
  advanceLoadEpoch();
  while (resolvers.length > 0) resolvers.shift()!();
  await new Promise<void>((resolve) => { setTimeout(resolve, 0); });

  expect(startedCount).toBe(MAX_CONCURRENT_LOADS);
  expect(photoCacheTestApi.getDroppedStaleTasks()).toBe(distinctIndices.length - MAX_CONCURRENT_LOADS);

  photoCacheTestApi.setPrefetchImpl(null);
  photoCacheTestApi.resetHeavyCache();
});

test("hysteresis LRU protects refCount > 0 entries and evicts oldest unreferenced entries to low watermark", async () => {
  await loadPhotos();
  photoCacheTestApi.resetHeavyCache();

  // Pick 6 distinct sources and mark their Tier 0 (ORIG) as ready in LRU order.
  const distinctIndices: number[] = [];
  const seenSrc = new Set<number>();
  for (let i = 0; i < photos.length && distinctIndices.length < 6; i++) {
    if (!seenSrc.has(photos[i].sourceId)) {
      seenSrc.add(photos[i].sourceId);
      distinctIndices.push(i);
    }
  }

  for (const idx of distinctIndices) {
    photoCacheTestApi.markReadyForTest(idx, TIER_ORIG);
  }
  const totalBytes = getHeavyLruBytes();
  const oneEntryBytes = estimateTierBytes(photos[distinctIndices[0]].sourceId, TIER_ORIG);
  expect(totalBytes).toBeGreaterThan(oneEntryBytes * 3);

  // Below high watermark -> no eviction.
  expect(sweepHeavyLru(totalBytes + 1024, totalBytes / 2)).toBe(0);

  // Retain the oldest entry (index 0) so it is protected despite being LRU head.
  retainTier(distinctIndices[0], TIER_ORIG);
  expect(getTierRefCount(distinctIndices[0], TIER_ORIG)).toBe(1);

  // Sweep with low watermark around half totalBytes -> evicts oldest unreferenced entries (1, 2, ...),
  // but NEVER evicts protected entry 0 or permanent base tiers (MASK_XS | MASK_S).
  const evicted = sweepHeavyLru(totalBytes - 1, totalBytes * 0.45);
  expect(evicted).toBeGreaterThan(0);
  expect(getHeavyLruBytes()).toBeLessThanOrEqual(totalBytes * 0.45);

  const src0 = photos[distinctIndices[0]].sourceId;
  const src1 = photos[distinctIndices[1]].sourceId;
  expect((readyMask[src0] & MASK_ORIG) !== 0).toBe(true);
  expect((readyMask[src1] & MASK_ORIG) === 0).toBe(true);
  expect((readyMask[src1] & (MASK_XS | MASK_S)) === (MASK_XS | MASK_S)).toBe(true);
  expect((readyMask[src1] & MASK_M) === 0).toBe(true);

  // Release refCount -> now entry 0 can be evicted on a subsequent idle sweep.
  releaseTier(distinctIndices[0], TIER_ORIG);
  expect(getTierRefCount(distinctIndices[0], TIER_ORIG)).toBe(0);
  sweepHeavyLru(0, 0);
  expect((readyMask[src0] & MASK_ORIG) === 0).toBe(true);
  expect(getHeavyLruBytes()).toBe(0);

  photoCacheTestApi.resetHeavyCache();
});

test("tier-specific per-frame upgrade budgets and strict opacity boundary snapping", async () => {
  await loadPhotos();

  // Tier 0: max 1/frame, exclusive with Tier 1, and gated by allowT0.
  expect(canConsumeTierUpgrade(TIER_ORIG, 0, 0, true, true)).toBe(true);
  expect(canConsumeTierUpgrade(TIER_ORIG, 1, 0, true, true)).toBe(false);
  expect(canConsumeTierUpgrade(TIER_ORIG, 0, 1, true, true)).toBe(false);
  expect(canConsumeTierUpgrade(TIER_ORIG, 0, 0, true, false)).toBe(false);

  // Tier 1: max 2/frame, blocked if Tier 0 already upgraded this frame.
  expect(canConsumeTierUpgrade(TIER_M, 0, 0, true, false)).toBe(true);
  expect(canConsumeTierUpgrade(TIER_M, 0, 1, true, false)).toBe(true);
  expect(canConsumeTierUpgrade(TIER_M, 0, 2, true, false)).toBe(false);
  expect(canConsumeTierUpgrade(TIER_M, 1, 0, true, true)).toBe(false);
  expect(canConsumeTierUpgrade(TIER_M, 0, 0, false, false)).toBe(false);

  // Chunked idle sweep respects maxEvictions per slice.
  photoCacheTestApi.resetHeavyCache();
  const seen = new Set<number>();
  for (let i = 0; i < photos.length && seen.size < 5; i++) {
    if (!seen.has(photos[i].sourceId)) {
      seen.add(photos[i].sourceId);
      photoCacheTestApi.markReadyForTest(i, TIER_ORIG);
    }
  }
  expect(sweepHeavyLru(0, 0, 2)).toBe(2);
  expect(getHeavyLruBytes()).toBeGreaterThan(0);
  photoCacheTestApi.resetHeavyCache();

  // Opacity snaps strictly to 1 (>= 0.995) and skips planeA (<= 0.005).
  const W = 412;
  const H = 860;
  const point = { x: W * 0.5, y: H * 0.44 };
  const s = createState();
  s.W = W;
  s.H = H;
  s.z = 2.5;
  s.ready = true;
  s.anchor = { index: 200, u: 0.5, v: 0.5, point };
  const p = geometry(200, 2.5, W, s.drops);
  s.scroll = Math.max(0, Math.min(maxScroll(W, H, 2.5, s.drops), p.y + 0.5 * p.h - point.y));

  s.fadeAlpha = 0.996;
  const fOpaque = computeFrame(s, 0);
  const topOpaque = fOpaque.planes.find((pl) => pl.level === 2)!;
  expect(topOpaque.opacity).toBe(1);

  s.fadeAlpha = 0.004;
  const fHidden = computeFrame(s, 0);
  expect(fHidden.planes.find((pl) => pl.level === 2)).toBe(undefined);
});

test("parked pinch pool slots preserve tile dimensions so recycled perimeter tiles never decode at 1x1", async () => {
  await loadPhotos();

  const W = 412;
  const H = 860;
  const point = { x: W * 0.5, y: H * 0.44 };
  const s = createState();
  s.W = W;
  s.H = H;
  s.ready = true;
  s.anchor = { index: 200, u: 0.5, v: 0.5, point };
  s.zoomSession = { start: 3, kind: "pinch" };

  // Frame 1: level 3 (9 cols) at z = 2.95 (full perimeter visible on plane-3).
  s.z = 2.95;
  let p = geometry(200, s.z, W, s.drops);
  s.scroll = Math.max(0, Math.min(maxScroll(W, H, s.z, s.drops), p.y + 0.5 * p.h - point.y));
  const fWide = computeFrame(s, 0);
  const planeWide = fWide.planes.find((pl) => pl.level === 3)!;
  expect(planeWide.promoted).toBe(true);
  expect(planeWide.tiles.length).toBeGreaterThan(100);
  const tileW = planeWide.tiles[0].width;
  const tileH = planeWide.tiles[0].height;
  expect(tileW).toBeGreaterThan(30);
  expect(tileH).toBeGreaterThan(30);

  const pool = createSlotPool();
  const slotsWide = pool.sync(planeWide, fWide);
  expect(slotsWide.length).toBe(planeWide.tiles.length);

  // Frame 2: pinch in to z = 2.5 — perimeter tiles leave viewport and get parked.
  s.z = 2.5;
  p = geometry(200, s.z, W, s.drops);
  s.scroll = Math.max(0, Math.min(maxScroll(W, H, s.z, s.drops), p.y + 0.5 * p.h - point.y));
  const fZoomed = computeFrame(s, 16);
  const planeZoomed = fZoomed.planes.find((pl) => pl.level === 3)!;
  expect(planeZoomed.tiles.length).toBeLessThan(planeWide.tiles.length);

  const slotsParked = pool.sync(planeZoomed, fZoomed);
  const parked = slotsParked.filter((slot) => slot.tile === null);
  expect(parked.length).toBeGreaterThan(0);
  for (const slot of parked) {
    expect(slot.lastWidth).toBe(tileW);
    expect(slot.lastHeight).toBe(tileH);
    const style = parkedStyle(slot.lastWidth, slot.lastHeight);
    expect(style.width).toBe(tileW);
    expect(style.height).toBe(tileH);
    expect(style.opacity).toBe(0);
  }

  // Frame 3: pinch back out to z = 2.95 — parked slots recycle for perimeter tiles without growing pool.
  const slotsBack = pool.sync(planeWide, computeFrame({ ...s, z: 2.95 }, 32));
  expect(slotsBack.length).toBe(slotsWide.length);
  expect(slotsBack.every((slot) => slot.tile !== null && slot.lastWidth === tileW && slot.lastHeight === tileH)).toBe(true);

  pool.releaseAll();
});

test("the memory tier picks decode-cache watermarks, normal when unknown", () => {
  expect(detectMemoryTier(0)).toBe("normal");
  expect(detectMemoryTier(1024 * 1024 * 1024)).toBe("low");
  expect(detectMemoryTier(4 * 1024 * 1024 * 1024)).toBe("normal");
  expect(detectMemoryTier(16 * 1024 * 1024 * 1024)).toBe("high");

  expect(memoryBudget("low").highWatermark).toBeLessThan(memoryBudget("normal").highWatermark);
  expect(memoryBudget("high").highWatermark).toBeGreaterThan(memoryBudget("normal").highWatermark);
  expect(memoryBudget("low").lowWatermark).toBeLessThan(memoryBudget("low").highWatermark);
  // The published defaults are the normal class.
  expect(HIGH_WATERMARK_BYTES).toBe(memoryBudget("normal").highWatermark);
});

test("a failing heavy decode is retried a bounded number of times, then given up", async () => {
  await loadPhotos();
  photoCacheTestApi.resetHeavyCache();

  let calls = 0;
  photoCacheTestApi.setPrefetchImpl(() => {
    calls++;
    return Promise.reject(new Error("broken asset"));
  });

  try {
    const index = 0;
    const src = photos[index].sourceId;
    const request = () => {
      scheduleTierLoads(advanceLoadEpoch(), [
        { photoIndex: index, tier: TIER_M, dist: 0, priority: PRIORITY_VISIBLE },
      ]);
    };

    request();
    for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    expect(calls).toBe(1);
    expect(hasFailedTier(src, TIER_M)).toBe(true);

    // A second ask spends the second attempt...
    request();
    for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    expect(calls).toBe(MAX_LOAD_ATTEMPTS);

    // ...and every later ask is refused: a broken asset is not hammered.
    request();
    request();
    for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    expect(calls).toBe(MAX_LOAD_ATTEMPTS);
  } finally {
    photoCacheTestApi.setPrefetchImpl(null);
    photoCacheTestApi.resetHeavyCache();
  }
});

test("a decoded tier that the LRU evicts can be decoded again", async () => {
  await loadPhotos();
  photoCacheTestApi.resetHeavyCache();

  let calls = 0;
  const resolvers: Array<() => void> = [];
  photoCacheTestApi.setPrefetchImpl(() => {
    calls++;
    return new Promise<void>((resolve) => { resolvers.push(resolve); });
  });

  try {
    const index = 0;
    const request = () => {
      scheduleTierLoads(advanceLoadEpoch(), [
        { photoIndex: index, tier: TIER_M, dist: 0, priority: PRIORITY_VISIBLE },
      ]);
    };

    // Decode, evict, ask again - three times. The retry cap counts failures, not
    // evictions, so every ask must reach the decoder.
    for (let round = 0; round < 3; round++) {
      request();
      expect(calls).toBe(round + 1);
      resolvers.shift()!();
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
      sweepHeavyLru(0, 0);
      expect(getHeavyLruBytes()).toBe(0);
    }
  } finally {
    photoCacheTestApi.setPrefetchImpl(null);
    photoCacheTestApi.resetHeavyCache();
  }
});

test("records are cells over shared sources, with their date group", async () => {
  await loadPhotos();
  expect(photos[0].id).toBe(0);
  expect(photos[0].dateIndex).toBe(0);
  expect(photos[17].dateIndex).toBe(0);
  expect(photos[18].dateIndex).toBe(1);
  // 864 records over 28 sources: many records share one source.
  const first = photos[0].sourceId;
  expect(photos.some((p) => p.sourceId === first && p.id !== 0)).toBe(true);

  const source = sourceOf(first);
  expect(source).not.toBe(undefined);
  expect(source!.id).toBe(first);
  expect(source!.tiers.length).toBe(4);
  expect(source!.width).toBeGreaterThan(0);
  expect(source!.height).toBeGreaterThan(0);

  // The default collection is the bundled wall itself.
  const collection = bundledCollection();
  expect(collection.id).toBe("bundled");
  expect(collection.photos).toBe(photos);
});

test("requestTierNow survives grid scheduleTierLoads and epoch bumps while concurrency is full", async () => {
  await loadPhotos();
  photoCacheTestApi.resetHeavyCache();

  const resolvers: Array<() => void> = [];
  photoCacheTestApi.setPrefetchImpl(() => new Promise<void>((resolve) => { resolvers.push(resolve); }));

  try {
    const distinctIndices: number[] = [];
    const seenSrc = new Set<number>();
    for (let i = 0; i < photos.length && distinctIndices.length < 4; i++) {
      if (!seenSrc.has(photos[i].sourceId)) {
        seenSrc.add(photos[i].sourceId);
        distinctIndices.push(i);
      }
    }

    // Saturate MAX_CONCURRENT_LOADS (2) with background grid decodes.
    const epoch1 = advanceLoadEpoch();
    scheduleTierLoads(epoch1, [
      { photoIndex: distinctIndices[0], tier: TIER_M, dist: 0, priority: PRIORITY_VISIBLE },
      { photoIndex: distinctIndices[1], tier: TIER_M, dist: 1, priority: PRIORITY_VISIBLE },
    ]);
    expect(resolvers.length).toBe(MAX_CONCURRENT_LOADS);

    // Viewer explicitly asks for TIER_ORIG of photo #2 while slots are full.
    const viewerIdx = distinctIndices[2];
    const viewerSrc = photos[viewerIdx].sourceId;
    requestTierNow(viewerIdx, TIER_ORIG);

    // Grid reschedules with a new epoch and different requests.
    const epoch2 = advanceLoadEpoch();
    scheduleTierLoads(epoch2, [
      { photoIndex: distinctIndices[3], tier: TIER_M, dist: 0, priority: PRIORITY_VISIBLE },
    ]);

    // Pinned viewer request must still be at the head of the queue.
    const queued = photoCacheTestApi.getPendingQueue();
    expect(queued.length).toBeGreaterThan(0);
    expect(queued[0].src).toBe(viewerSrc);
    expect(queued[0].tier).toBe(TIER_ORIG);

    // Even after another epoch bump, completing an active load must start the viewer decode.
    advanceLoadEpoch();
    resolvers.shift()!();
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    resolvers.pop()!();
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    expect((readyMask[viewerSrc] & MASK_ORIG) !== 0).toBe(true);
  } finally {
    while (resolvers.length) resolvers.shift()!();
    photoCacheTestApi.setPrefetchImpl(null);
    photoCacheTestApi.resetHeavyCache();
  }
});
