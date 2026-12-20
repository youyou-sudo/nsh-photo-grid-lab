// The 28 bundled photographs (4 quality tiers), ready bitmask, fallback chain,
// epoch-guarded center-first decode queue, and ref-counted hysteresis LRU cache.

import { Image, signal, type ImageAsset, type PixelSize } from "nsh";
import { COUNT, DAY_SIZE, clamp, mod } from "./constants";

import photo00 from "../../assets/photos/photo-00.jpg";
import photo02 from "../../assets/photos/photo-02.jpg";
import photo03 from "../../assets/photos/photo-03.jpg";
import photo04 from "../../assets/photos/photo-04.jpg";
import photo05 from "../../assets/photos/photo-05.jpg";
import photo06 from "../../assets/photos/photo-06.jpg";
import photo07 from "../../assets/photos/photo-07.jpg";
import photo08 from "../../assets/photos/photo-08.jpg";
import photo09 from "../../assets/photos/photo-09.jpg";
import photo11 from "../../assets/photos/photo-11.jpg";
import photo12 from "../../assets/photos/photo-12.jpg";
import photo13 from "../../assets/photos/photo-13.jpg";
import photo15 from "../../assets/photos/photo-15.jpg";
import photo16 from "../../assets/photos/photo-16.jpg";
import photo17 from "../../assets/photos/photo-17.jpg";
import photo18 from "../../assets/photos/photo-18.jpg";
import photo19 from "../../assets/photos/photo-19.jpg";
import photo20 from "../../assets/photos/photo-20.jpg";
import photo21 from "../../assets/photos/photo-21.jpg";
import photo22 from "../../assets/photos/photo-22.jpg";
import photo23 from "../../assets/photos/photo-23.jpg";
import photo24 from "../../assets/photos/photo-24.jpg";
import photo25 from "../../assets/photos/photo-25.jpg";
import photo26 from "../../assets/photos/photo-26.jpg";
import photo27 from "../../assets/photos/photo-27.jpg";
import photo29 from "../../assets/photos/photo-29.jpg";
import photo30 from "../../assets/photos/photo-30.jpg";
import photo31 from "../../assets/photos/photo-31.jpg";

import m00 from "../../assets/photos/thumbs/m/photo-00.webp";
import m02 from "../../assets/photos/thumbs/m/photo-02.webp";
import m03 from "../../assets/photos/thumbs/m/photo-03.webp";
import m04 from "../../assets/photos/thumbs/m/photo-04.webp";
import m05 from "../../assets/photos/thumbs/m/photo-05.webp";
import m06 from "../../assets/photos/thumbs/m/photo-06.webp";
import m07 from "../../assets/photos/thumbs/m/photo-07.webp";
import m08 from "../../assets/photos/thumbs/m/photo-08.webp";
import m09 from "../../assets/photos/thumbs/m/photo-09.webp";
import m11 from "../../assets/photos/thumbs/m/photo-11.webp";
import m12 from "../../assets/photos/thumbs/m/photo-12.webp";
import m13 from "../../assets/photos/thumbs/m/photo-13.webp";
import m15 from "../../assets/photos/thumbs/m/photo-15.webp";
import m16 from "../../assets/photos/thumbs/m/photo-16.webp";
import m17 from "../../assets/photos/thumbs/m/photo-17.webp";
import m18 from "../../assets/photos/thumbs/m/photo-18.webp";
import m19 from "../../assets/photos/thumbs/m/photo-19.webp";
import m20 from "../../assets/photos/thumbs/m/photo-20.webp";
import m21 from "../../assets/photos/thumbs/m/photo-21.webp";
import m22 from "../../assets/photos/thumbs/m/photo-22.webp";
import m23 from "../../assets/photos/thumbs/m/photo-23.webp";
import m24 from "../../assets/photos/thumbs/m/photo-24.webp";
import m25 from "../../assets/photos/thumbs/m/photo-25.webp";
import m26 from "../../assets/photos/thumbs/m/photo-26.webp";
import m27 from "../../assets/photos/thumbs/m/photo-27.webp";
import m29 from "../../assets/photos/thumbs/m/photo-29.webp";
import m30 from "../../assets/photos/thumbs/m/photo-30.webp";
import m31 from "../../assets/photos/thumbs/m/photo-31.webp";

import s00 from "../../assets/photos/thumbs/s/photo-00.webp";
import s02 from "../../assets/photos/thumbs/s/photo-02.webp";
import s03 from "../../assets/photos/thumbs/s/photo-03.webp";
import s04 from "../../assets/photos/thumbs/s/photo-04.webp";
import s05 from "../../assets/photos/thumbs/s/photo-05.webp";
import s06 from "../../assets/photos/thumbs/s/photo-06.webp";
import s07 from "../../assets/photos/thumbs/s/photo-07.webp";
import s08 from "../../assets/photos/thumbs/s/photo-08.webp";
import s09 from "../../assets/photos/thumbs/s/photo-09.webp";
import s11 from "../../assets/photos/thumbs/s/photo-11.webp";
import s12 from "../../assets/photos/thumbs/s/photo-12.webp";
import s13 from "../../assets/photos/thumbs/s/photo-13.webp";
import s15 from "../../assets/photos/thumbs/s/photo-15.webp";
import s16 from "../../assets/photos/thumbs/s/photo-16.webp";
import s17 from "../../assets/photos/thumbs/s/photo-17.webp";
import s18 from "../../assets/photos/thumbs/s/photo-18.webp";
import s19 from "../../assets/photos/thumbs/s/photo-19.webp";
import s20 from "../../assets/photos/thumbs/s/photo-20.webp";
import s21 from "../../assets/photos/thumbs/s/photo-21.webp";
import s22 from "../../assets/photos/thumbs/s/photo-22.webp";
import s23 from "../../assets/photos/thumbs/s/photo-23.webp";
import s24 from "../../assets/photos/thumbs/s/photo-24.webp";
import s25 from "../../assets/photos/thumbs/s/photo-25.webp";
import s26 from "../../assets/photos/thumbs/s/photo-26.webp";
import s27 from "../../assets/photos/thumbs/s/photo-27.webp";
import s29 from "../../assets/photos/thumbs/s/photo-29.webp";
import s30 from "../../assets/photos/thumbs/s/photo-30.webp";
import s31 from "../../assets/photos/thumbs/s/photo-31.webp";

import xs00 from "../../assets/photos/thumbs/xs/photo-00.webp";
import xs02 from "../../assets/photos/thumbs/xs/photo-02.webp";
import xs03 from "../../assets/photos/thumbs/xs/photo-03.webp";
import xs04 from "../../assets/photos/thumbs/xs/photo-04.webp";
import xs05 from "../../assets/photos/thumbs/xs/photo-05.webp";
import xs06 from "../../assets/photos/thumbs/xs/photo-06.webp";
import xs07 from "../../assets/photos/thumbs/xs/photo-07.webp";
import xs08 from "../../assets/photos/thumbs/xs/photo-08.webp";
import xs09 from "../../assets/photos/thumbs/xs/photo-09.webp";
import xs11 from "../../assets/photos/thumbs/xs/photo-11.webp";
import xs12 from "../../assets/photos/thumbs/xs/photo-12.webp";
import xs13 from "../../assets/photos/thumbs/xs/photo-13.webp";
import xs15 from "../../assets/photos/thumbs/xs/photo-15.webp";
import xs16 from "../../assets/photos/thumbs/xs/photo-16.webp";
import xs17 from "../../assets/photos/thumbs/xs/photo-17.webp";
import xs18 from "../../assets/photos/thumbs/xs/photo-18.webp";
import xs19 from "../../assets/photos/thumbs/xs/photo-19.webp";
import xs20 from "../../assets/photos/thumbs/xs/photo-20.webp";
import xs21 from "../../assets/photos/thumbs/xs/photo-21.webp";
import xs22 from "../../assets/photos/thumbs/xs/photo-22.webp";
import xs23 from "../../assets/photos/thumbs/xs/photo-23.webp";
import xs24 from "../../assets/photos/thumbs/xs/photo-24.webp";
import xs25 from "../../assets/photos/thumbs/xs/photo-25.webp";
import xs26 from "../../assets/photos/thumbs/xs/photo-26.webp";
import xs27 from "../../assets/photos/thumbs/xs/photo-27.webp";
import xs29 from "../../assets/photos/thumbs/xs/photo-29.webp";
import xs30 from "../../assets/photos/thumbs/xs/photo-30.webp";
import xs31 from "../../assets/photos/thumbs/xs/photo-31.webp";

/** Tier 0 (1 col): full-res bundled photographs (640-960px). */
export const assets: ImageAsset[] = [
  photo00, photo02, photo03, photo04, photo05, photo06, photo07, photo08, photo09,
  photo11, photo12, photo13, photo15, photo16, photo17, photo18, photo19, photo20,
  photo21, photo22, photo23, photo24, photo25, photo26, photo27, photo29, photo30,
  photo31,
];

/** Tier 1 (3 cols): 256px WebP q=78 (~7.6 KB/file). */
export const thumbM: ImageAsset[] = [
  m00, m02, m03, m04, m05, m06, m07, m08, m09,
  m11, m12, m13, m15, m16, m17, m18, m19, m20,
  m21, m22, m23, m24, m25, m26, m27, m29, m30,
  m31,
];

/** Tier 2 (5 cols): 144px WebP q=72 (~2.5 KB/file). */
export const thumbS: ImageAsset[] = [
  s00, s02, s03, s04, s05, s06, s07, s08, s09,
  s11, s12, s13, s15, s16, s17, s18, s19, s20,
  s21, s22, s23, s24, s25, s26, s27, s29, s30,
  s31,
];

/** Tier 3 (9 & 13 cols): 72px WebP q=64 (~0.78 KB/file, ~14 KB RGBA each). */
export const thumbXS: ImageAsset[] = [
  xs00, xs02, xs03, xs04, xs05, xs06, xs07, xs08, xs09,
  xs11, xs12, xs13, xs15, xs16, xs17, xs18, xs19, xs20,
  xs21, xs22, xs23, xs24, xs25, xs26, xs27, xs29, xs30,
  xs31,
];

/** Default dense thumbnail export (kept for test compatibility). */
export const thumbAssets: ImageAsset[] = thumbXS;

const TIERS: readonly (readonly ImageAsset[])[] = [assets, thumbM, thumbS, thumbXS];

export const TIER_ORIG = 0;
export const TIER_M = 1;
export const TIER_S = 2;
export const TIER_XS = 3;

export const MASK_XS = 1;
export const MASK_S = 2;
export const MASK_M = 4;
export const MASK_ORIG = 8;

/** The device's memory class, decided once at startup. */
export type MemoryTier = "low" | "normal" | "high";

/** The heavy-tier cache budget for one memory class. */
export interface MemoryBudget {
  highWatermark: number;
  lowWatermark: number;
}

/** Hysteresis byte watermarks for heavy tiers (Tier 0 full-res + Tier 1 256px WebP),
 * per memory class. These are decode-cache budgets, not limits on the whole app. */
const MEMORY_BUDGETS: Record<MemoryTier, MemoryBudget> = {
  low: { highWatermark: 24 * 1024 * 1024, lowWatermark: 16 * 1024 * 1024 },
  normal: { highWatermark: 48 * 1024 * 1024, lowWatermark: 32 * 1024 * 1024 },
  high: { highWatermark: 96 * 1024 * 1024, lowWatermark: 64 * 1024 * 1024 },
};

/** The normal-class watermarks (kept as the documented defaults). */
export const HIGH_WATERMARK_BYTES = MEMORY_BUDGETS.normal.highWatermark;
export const LOW_WATERMARK_BYTES = MEMORY_BUDGETS.normal.lowWatermark;

let memoryTier: MemoryTier = "normal";

export function getMemoryTier(): MemoryTier {
  return memoryTier;
}

export function setMemoryTier(tier: MemoryTier): void {
  memoryTier = tier;
}

/** The budget in force (or one class's), read by the sweep. */
export function memoryBudget(tier: MemoryTier = memoryTier): MemoryBudget {
  return MEMORY_BUDGETS[tier];
}

/** Picks a class from the device's total memory in bytes (0 or unknown: normal). */
export function detectMemoryTier(deviceMemoryBytes: number): MemoryTier {
  if (deviceMemoryBytes <= 0) return "normal";
  if (deviceMemoryBytes < 2 * 1024 * 1024 * 1024) return "low";
  if (deviceMemoryBytes >= 8 * 1024 * 1024 * 1024) return "high";
  return "normal";
}

/** Decides the memory class once at startup from `navigator.deviceMemory` (GB, web)
 * when the host reports it, and from nothing on the native targets, which keep the
 * normal class. */
export function initMemoryBudget(): MemoryTier {
  const nav = (globalThis as unknown as { navigator?: { deviceMemory?: number } }).navigator;
  const gb = nav && typeof nav.deviceMemory === "number" ? nav.deviceMemory : 0;
  memoryTier = detectMemoryTier(gb * 1024 * 1024 * 1024);
  return memoryTier;
}
/** Idle delay before running an LRU eviction sweep (frozen during active gestures). */
export const IDLE_SWEEP_DELAY_MS = 400;
/** Maximum concurrent heavy-tier prefetches to prevent decode/upload bursts. */
export const MAX_CONCURRENT_LOADS = 2;
/** Max heavy-tier entries evicted per idle sweep slice so UI thread never stalls. */
export const MAX_EVICTIONS_PER_SWEEP = 4;

const SOURCE_COUNT = assets.length;

function tierBit(tier: number): number {
  if (tier === TIER_XS) return MASK_XS;
  if (tier === TIER_S) return MASK_S;
  if (tier === TIER_M) return MASK_M;
  return MASK_ORIG;
}

/** Maps grid zoom level (0..4) to quality tier (0=full, 1=256px, 2=144px, 3=72px). */
export function tierForLevel(level: number): number {
  if (level <= 0) return TIER_ORIG;
  if (level === 1) return TIER_M;
  if (level === 2) return TIER_S;
  return TIER_XS;
}

/** Returns the ImageAsset for a photo source at the requested quality tier (0..3). */
export function assetForTier(source: number, tier: number): ImageAsset | undefined {
  return TIERS[clamp(tier, 0, 3)][source];
}

/**
 * The model view of one bundled image: its four tiers and decoded size. Built on
 * demand (not cached): the hot path keeps using the flat TIERS arrays above.
 */
export function sourceOf(sourceId: number): PhotoSource | undefined {
  if (sourceId < 0 || sourceId >= SOURCE_COUNT) return undefined;
  const size = sizes[sourceId];
  const asset = assets[sourceId];
  return {
    id: sourceId,
    tiers: [asset, thumbM[sourceId], thumbS[sourceId], thumbXS[sourceId]],
    width: size && size.width > 0 ? size.width : asset.size.width,
    height: size && size.height > 0 ? size.height : asset.size.height,
  };
}

/** One record of the wall: a cell, not an image. Many records share a source. */
export interface PhotoRecord {
  /** Its index in the wall (a stable id). */
  id: number;
  /** Index into the bundled sources (see PhotoSource). */
  sourceId: number;
  /** Height over width, clamped to .66 .. 1.3. */
  ratio: number;
  cropX: number;
  cropY: number;
  /** The date group the HUD shows for it: 18 records a day. */
  dateIndex: number;
}

/** One real image, with its four quality tiers. */
export interface PhotoSource {
  id: number;
  /** [original, 256px, 144px, 72px] */
  tiers: readonly ImageAsset[];
  width: number;
  height: number;
}

/** One record per grid cell (COUNT of them once loaded). */
export const photos: PhotoRecord[] = [];

/** A named set of records shown as one wall. */
export interface PhotoCollection {
  id: string;
  name: string;
  photos: PhotoRecord[];
}

/** The bundled wall: COUNT records over the bundled photographs. */
export function bundledCollection(): PhotoCollection {
  return { id: "bundled", name: "Bundled photos", photos };
}

/** prefix[0] = 0, prefix[i + 1] = prefix[i] + photos[i].ratio. */
export const prefix: number[] = [0];

/** Decoded pixel size per bundled photograph. */
export const sizes: PixelSize[] = [];

/** Synchronous readiness bitmask per source (MASK_XS | MASK_S | MASK_M | MASK_ORIG). */
export const readyMask = new Uint8Array(SOURCE_COUNT);
/** Bumped whenever a heavy tier becomes ready: views read it to swap in sharper images. */
export const tierReadySignal = signal(0);
/** In-flight decode bitmask per source. */
const loadingMask = new Uint8Array(SOURCE_COUNT);
/** Active view binding refCount per (source * 4 + tier). Entries with refCount > 0 cannot be evicted. */
const refCounts = new Int32Array(SOURCE_COUNT * 4);
/** Heavy-tier decode attempts per (source * 4 + tier), capped by MAX_LOAD_ATTEMPTS. */
const loadAttempts = new Uint8Array(SOURCE_COUNT * 4);
/** Heavy tiers whose last attempt failed; the fallback chain steps down past them. */
const failedMask = new Uint8Array(SOURCE_COUNT);
/** The most times one (source, tier) heavy decode is attempted before it is given up. */
export const MAX_LOAD_ATTEMPTS = 2;

interface LruEntry {
  src: number;
  tier: number;
  bytes: number;
}

/** Heavy-tier (Tier 0 + Tier 1) LRU pool ordered from oldest (head) to newest (tail). */
const heavyLru = new Map<number, LruEntry>();
let heavyLruBytes = 0;

/** Decoded RGBA byte estimate for a (source, tier) entry. */
export function estimateTierBytes(src: number, tier: number): number {
  const s = sizes[src];
  const baseW = s && s.width > 0 ? s.width : (assets[src]?.size.width || 640);
  const baseH = s && s.height > 0 ? s.height : (assets[src]?.size.height || 480);
  if (tier === TIER_ORIG) return baseW * baseH * 4;
  if (tier === TIER_M) {
    const scale = 256 / Math.max(baseW, baseH);
    const w = Math.max(1, Math.round(baseW * scale));
    const h = Math.max(1, Math.round(baseH * scale));
    return w * h * 4;
  }
  if (tier === TIER_S) {
    const scale = 144 / Math.max(baseW, baseH);
    return Math.max(1, Math.round(baseW * scale)) * Math.max(1, Math.round(baseH * scale)) * 4;
  }
  const scale = 72 / Math.max(baseW, baseH);
  return Math.max(1, Math.round(baseW * scale)) * Math.max(1, Math.round(baseH * scale)) * 4;
}

function lruKey(src: number, tier: number): number {
  return (src << 2) | tier;
}

function touchHeavyLru(src: number, tier: number): void {
  if (tier > TIER_M) return;
  const key = lruKey(src, tier);
  const existing = heavyLru.get(key);
  if (existing) {
    heavyLru.delete(key);
    heavyLru.set(key, existing);
  }
}

function markHeavyReady(src: number, tier: number): void {
  const bit = tierBit(tier);
  readyMask[src] |= bit;
  failedMask[src] &= ~bit;
  // A success ends the retry streak: the attempt cap is for failing decodes only,
  // so a tier that decodes, is evicted and is asked for again can decode again.
  loadAttempts[lruKey(src, tier)] = 0;
  tierReadySignal.set(tierReadySignal() + 1);
  if (tier <= TIER_M) {
    const key = lruKey(src, tier);
    const existing = heavyLru.get(key);
    if (existing) {
      heavyLru.delete(key);
      heavyLru.set(key, existing);
    } else {
      const bytes = estimateTierBytes(src, tier);
      heavyLru.set(key, { src, tier, bytes });
      heavyLruBytes += bytes;
    }
  }
}

/**
 * Resolves the best READY tier for `photoIndex` when `desiredTier` is requested.
 * Never returns an unready heavy tier (Tier 0 / Tier 1):
 * 1. If `desiredTier` is ready -> returns `desiredTier`.
 * 2. If `allowHigherFallback` and a sharper heavy tier (e.g. Tier 0 when zooming 1 -> 3)
 *    is already cached -> borrows that ready higher tier to avoid unnecessary downgrade/swap.
 * 3. Otherwise falls back downward (`desiredTier + 1 .. TIER_XS`) to the nearest ready tier
 *    (guaranteed non-empty because Tier 2/3 are permanently resident).
 */
export function resolveReadyTier(
  photoIndex: number,
  desiredTier: number,
  allowHigherFallback = true,
): number {
  const photo = photos[photoIndex];
  if (!photo) return TIER_XS;
  const src = photo.sourceId;
  const mask = readyMask[src];

  if (mask & tierBit(desiredTier)) {
    touchHeavyLru(src, desiredTier);
    return desiredTier;
  }

  if (allowHigherFallback) {
    for (let t = desiredTier - 1; t >= TIER_ORIG; t--) {
      if (mask & tierBit(t)) {
        touchHeavyLru(src, t);
        return t;
      }
    }
  }

  for (let t = desiredTier + 1; t <= TIER_XS; t++) {
    if (mask & tierBit(t)) {
      touchHeavyLru(src, t);
      return t;
    }
  }

  return TIER_XS;
}

/** Increments active view binding reference count for `(photoIndex, tier)`. */
export function retainTier(photoIndex: number, tier: number): void {
  const photo = photos[photoIndex];
  if (!photo) return;
  const src = photo.sourceId;
  refCounts[lruKey(src, tier)]++;
  touchHeavyLru(src, tier);
}

/** Decrements active view binding reference count for `(photoIndex, tier)`. Does NOT evict immediately. */
export function releaseTier(photoIndex: number, tier: number): void {
  const photo = photos[photoIndex];
  if (!photo) return;
  const key = lruKey(photo.sourceId, tier);
  if (refCounts[key] > 0) refCounts[key]--;
}

export function getTierRefCount(photoIndex: number, tier: number): number {
  const photo = photos[photoIndex];
  if (!photo) return 0;
  return refCounts[lruKey(photo.sourceId, tier)];
}

export function getHeavyLruBytes(): number {
  return heavyLruBytes;
}

/** Heavy-tier decodes waiting in the queue or running (the debug overlay reads it). */
export function getPendingLoadCount(): number {
  return pendingQueue.length + activeLoads;
}

/** Whether the last attempt at a (source, tier) heavy decode failed. The ready-tier
 * fallback chain already steps down past it; a UI could show a placeholder instead. */
export function hasFailedTier(source: number, tier: number): boolean {
  return (failedMask[source] & tierBit(tier)) !== 0;
}

/**
 * Hysteresis LRU sweep for heavy tiers (Tier 0 + Tier 1).
 * Must only be invoked when gestures/animations are idle:
 * - No-op when `heavyLruBytes <= highWatermark`.
 * - Evicts oldest entries with `refCount === 0` until `heavyLruBytes <= lowWatermark`.
 * - Never evicts any entry with `refCount > 0` or permanent base tiers (Tier 2 / Tier 3).
 */
export function sweepHeavyLru(
  highWatermark: number = HIGH_WATERMARK_BYTES,
  lowWatermark: number = LOW_WATERMARK_BYTES,
  maxEvictions: number = Number.POSITIVE_INFINITY,
): number {
  if (heavyLruBytes <= highWatermark) return 0;
  let evicted = 0;
  for (const [key, entry] of heavyLru) {
    if (heavyLruBytes <= lowWatermark || evicted >= maxEvictions) break;
    if (refCounts[key] > 0) continue;
    heavyLru.delete(key);
    heavyLruBytes = Math.max(0, heavyLruBytes - entry.bytes);
    readyMask[entry.src] &= ~tierBit(entry.tier);
    // The entry is gone, so its retry streak is too: a later request may decode it again.
    loadAttempts[key] = 0;
    evicted++;
  }
  return evicted;
}

// ---------------------------------------------------------------------------
// Epoch-guarded, center-first async decode scheduler for heavy tiers (0 & 1)
// ---------------------------------------------------------------------------

/**
 * The decode queue's priority bands: what is on screen decodes before what is
 * about to be. The lower-urgency work lives in its own budgets instead of this
 * queue: sharp-tier upgrades in Grid.tsx (the per-frame upgrade budget) and
 * next-level prewarm in frame.ts (WARM_TILES_PER_FRAME).
 */
export const PRIORITY_VISIBLE = 0;
export const PRIORITY_NEAR = 1;

export interface TierLoadRequest {
  photoIndex: number;
  tier: number;
  /** Distance from viewport center (smaller = higher priority). */
  dist: number;
  /** PRIORITY_VISIBLE for tiles on screen, PRIORITY_NEAR for the preload pages. */
  priority: number;
}

interface QueuedTask {
  epoch: number;
  src: number;
  tier: number;
  dist: number;
  priority: number;
  /** Explicit high-priority ask (e.g. detail viewer) that survives grid reschedules/epoch bumps. */
  pinned?: boolean;
}

type PrefetchFn = (asset: ImageAsset) => Promise<void>;

let prefetchImpl: PrefetchFn = (asset) => Image.prefetch(asset);
let currentEpoch = 0;
let pendingQueue: QueuedTask[] = [];
let activeLoads = 0;
let onReadyListener: (() => void) | null = null;
let droppedStaleTasks = 0;

export function setOnTierReadyListener(fn: (() => void) | null): void {
  onReadyListener = fn;
}

/** Increments the decode epoch so older queued tasks are discarded before decoding. */
export function advanceLoadEpoch(): number {
  currentEpoch++;
  return currentEpoch;
}

export function getLoadEpoch(): number {
  return currentEpoch;
}

function pumpDecodeQueue(): void {
  while (activeLoads < MAX_CONCURRENT_LOADS && pendingQueue.length > 0) {
    const task = pendingQueue.shift()!;
    if (!task.pinned && task.epoch !== currentEpoch) {
      droppedStaleTasks++;
      continue;
    }
    const bit = tierBit(task.tier);
    if ((readyMask[task.src] & bit) || (loadingMask[task.src] & bit)) {
      continue;
    }
    const asset = assetForTier(task.src, task.tier);
    if (!asset) continue;
    const attemptKey = lruKey(task.src, task.tier);
    if (loadAttempts[attemptKey] >= MAX_LOAD_ATTEMPTS) continue;

    loadingMask[task.src] |= bit;
    activeLoads++;
    void prefetchImpl(asset)
      .then(() => {
        loadingMask[task.src] &= ~bit;
        markHeavyReady(task.src, task.tier);
        onReadyListener?.();
      })
      .catch(() => {
        loadingMask[task.src] &= ~bit;
        failedMask[task.src] |= bit;
        // Only failures spend the retry budget.
        loadAttempts[attemptKey]++;
        // Let the views fall back to a lower ready tier now, not at the next frame.
        onReadyListener?.();
      })
      .finally(() => {
        activeLoads--;
        pumpDecodeQueue();
      });
  }
}

/**
 * Replaces the pending heavy-tier decode queue with `requests` for `epoch`, sorted
 * center-first (`dist` ascending) and deduplicated by `(source, tier)`.
 * Stale-epoch items are dropped before decoding begins.
 */
export function scheduleTierLoads(
  epoch: number,
  requests: readonly TierLoadRequest[],
): void {
  if (epoch !== currentEpoch || !photos.length) return;
  const bestByKey = new Map<number, QueuedTask>();
  for (let i = 0; i < requests.length; i++) {
    const req = requests[i];
    if (req.tier > TIER_M || req.tier < TIER_ORIG) continue;
    const photo = photos[req.photoIndex];
    if (!photo) continue;
    const src = photo.sourceId;
    const bit = tierBit(req.tier);
    if ((readyMask[src] & bit) || (loadingMask[src] & bit)) continue;
    const key = lruKey(src, req.tier);
    if (loadAttempts[key] >= MAX_LOAD_ATTEMPTS) continue;
    const prev = bestByKey.get(key);
    if (!prev || req.priority < prev.priority || (req.priority === prev.priority && req.dist < prev.dist)) {
      bestByKey.set(key, { epoch, src, tier: req.tier, dist: req.dist, priority: req.priority });
    }
  }
  const pinned = pendingQueue.filter((t) => {
    if (!t.pinned) return false;
    const bit = tierBit(t.tier);
    if ((readyMask[t.src] & bit) || (loadingMask[t.src] & bit)) return false;
    bestByKey.delete(lruKey(t.src, t.tier));
    return true;
  });
  const sorted = Array.from(bestByKey.values());
  sorted.sort((a, b) => a.priority - b.priority || a.dist - b.dist);
  pendingQueue = pinned.length > 0 ? [...pinned, ...sorted] : sorted;
  pumpDecodeQueue();
}

/** Test helpers for deterministic cache/queue/LRU verification. */
export const photoCacheTestApi = {
  setPrefetchImpl(fn: PrefetchFn | null): void {
    prefetchImpl = fn ?? ((asset) => Image.prefetch(asset));
  },
  resetHeavyCache(): void {
    heavyLru.clear();
    heavyLruBytes = 0;
    refCounts.fill(0);
    loadAttempts.fill(0);
    failedMask.fill(0);
    pendingQueue = [];
    activeLoads = 0;
    droppedStaleTasks = 0;
    for (let i = 0; i < SOURCE_COUNT; i++) {
      readyMask[i] &= (MASK_XS | MASK_S);
      loadingMask[i] = 0;
    }
  },
  markReadyForTest(photoIndex: number, tier: number): void {
    const photo = photos[photoIndex];
    if (!photo) return;
    markHeavyReady(photo.sourceId, tier);
  },
  getPendingQueue(): readonly QueuedTask[] {
    return pendingQueue;
  },
  getDroppedStaleTasks(): number {
    return droppedStaleTasks;
  },
};

/** Puts one decode at the front of the queue, keeping what is already queued.
 * The detail viewer uses it to get the sharpest tier of one photo now, without
 * replacing the grid's own center-first schedule. */
export function requestTierNow(photoIndex: number, tier: number): void {
  const photo = photos[photoIndex];
  if (!photo) return;
  const bit = tierBit(tier);
  if ((readyMask[photo.sourceId] & bit) || (loadingMask[photo.sourceId] & bit)) return;
  const key = lruKey(photo.sourceId, tier);
  // An explicit ask may spend one more attempt on a tier that failed before.
  if (loadAttempts[key] >= MAX_LOAD_ATTEMPTS) loadAttempts[key] = 0;
  const task: QueuedTask = { epoch: currentEpoch, src: photo.sourceId, tier, dist: -1, priority: -1, pinned: true };
  pendingQueue = pendingQueue.filter((queued) => queued.src !== task.src || queued.tier !== task.tier);
  pendingQueue.unshift(task);
  pumpDecodeQueue();
}

let loadPromise: Promise<void> | null = null;

/** Asks each photograph its pixel size, builds records/prefix sums, and preloads base Tier 2/3 WebPs. */
export function loadPhotos(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const measured: PixelSize[] = [];
    for (const asset of assets) {
      let size: PixelSize = { width: asset.size.width, height: asset.size.height };
      try {
        const got = await Image.getSize(asset);
        if (got.width > 0 && got.height > 0) size = got;
      } catch {
        // Keep the asset's own size: the ratio is the same either way.
      }
      measured.push(size);
    }
    sizes.length = 0;
    for (const s of measured) sizes.push(s);

    photos.length = 0;
    for (let i = 0; i < COUNT; i++) {
      const group = Math.floor(i / 9);
      const source = mod(group * 7 + (i % 9) * 3 + Math.floor(group / 5), assets.length);
      const s = sizes[source];
      photos.push({
        id: i,
        sourceId: source,
        ratio: clamp(s.height / s.width, 0.66, 1.3),
        cropX: 0.3 + mod(i * 7, 11) / 25,
        cropY: 0.3 + mod(i * 3, 9) / 22,
        dateIndex: Math.floor(i / DAY_SIZE),
      });
    }

    prefix.length = 0;
    prefix.push(0);
    for (let i = 0; i < COUNT; i++) prefix.push(prefix[i] + photos[i].ratio);

    // Preload permanent base tiers: Tier 3 (72px WebP, ~0.38 MB) + Tier 2 (144px WebP, ~1.5 MB).
    // Heavy tiers (Tier 1 256px & Tier 0 full-res) are loaded on demand via scheduleTierLoads().
    await Promise.all([
      ...thumbXS.map((a, idx) =>
        Image.prefetch(a)
          .then(() => { readyMask[idx] |= MASK_XS; })
          // Ready either way (never retried), but a failure is remembered so the
          // views can draw a placeholder instead of an empty image.
          .catch(() => { failedMask[idx] |= MASK_XS; readyMask[idx] |= MASK_XS; }),
      ),
      ...thumbS.map((a, idx) =>
        Image.prefetch(a)
          .then(() => { readyMask[idx] |= MASK_S; })
          .catch(() => { failedMask[idx] |= MASK_S; readyMask[idx] |= MASK_S; }),
      ),
    ]);
  })();
  return loadPromise;
}

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The date of record `index`, formatted by hand (no Intl). */
export function formatDate(index: number, lang: "zh" | "en"): string {
  const day = new Date(Date.UTC(2026, 9, 8) - Math.floor(index / DAY_SIZE) * 86400000);
  const y = day.getUTCFullYear();
  const m = day.getUTCMonth();
  const d = day.getUTCDate();
  if (lang === "zh") return y + "年" + (m + 1) + "月" + d + "日";
  return MONTHS_EN[m] + " " + d + ", " + y;
}
