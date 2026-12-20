// The plane / tile / focal / ring views backed by native <Image> views.
//
// Zero-flash 4-tier loading guarantees:
// 1. Every <Image> binds strictly `resolveReadyTier(index, desiredTier)` — never an
//    unready Tier 0/1 asset — plus a permanently resident TIER_XS placeholder.
// 2. When background decoding finishes, visible slots upgrade smoothly within a
//    per-frame budget (`UPGRADES_PER_FRAME = 3`) and only when upgrades are allowed
//    (suppressed during high-speed cross-level pinching).
// 3. Every mounted slot tracks retainTier/releaseTier refCounts so active textures
//    can never be evicted by the idle hysteresis LRU sweep.

import {
  Image,
  View,
  cleanup,
  createAnimatedValue,
  token,
  type ImageStyle,
} from "nsh";
import { frameSignal } from "./engine";
import type { Focal, Frame, Plane, Ring, Tile } from "./frame";
import {
  MASK_M,
  MASK_ORIG,
  MASK_S,
  TIER_M,
  TIER_ORIG,
  TIER_XS,
  assetForTier,
  hasFailedTier,
  photos,
  readyMask,
  releaseTier,
  resolveReadyTier,
  retainTier,
  sizes,
  tierForLevel,
} from "./photos";

/** Strict per-VSync upgrade budgets by tier to eliminate Slow bitmap uploads & 24ms spikes:
 * - Tier 0 (full-res): max 1 slot per VSync (and exclusively — no other heavy upgrade in same frame)
 * - Tier 1 (256px WebP): max 2 slots per VSync */
export const TIER0_UPGRADES_PER_FRAME = 1;
export const TIER1_UPGRADES_PER_FRAME = 2;

let upgradeFrameRef: Frame | null = null;
let frameTier0Upgrades = 0;
let frameTier1Upgrades = 0;
let pendingTierUpgrades = false;
let upgradesAllowed = true;
let tier0UpgradesAllowed = true;

export function setAllowTierUpgrades(allowed: boolean, allowTier0: boolean = allowed): void {
  upgradesAllowed = allowed;
  tier0UpgradesAllowed = allowed && allowTier0;
}

/** True when sharper tiers are already ready in memory and waiting on the per-frame upgrade budget. */
export function hasPendingTierUpgrades(): boolean {
  return pendingTierUpgrades;
}

function beginUpgradeFrame(frame: Frame): void {
  if (frame !== upgradeFrameRef) {
    upgradeFrameRef = frame;
    frameTier0Upgrades = 0;
    frameTier1Upgrades = 0;
    pendingTierUpgrades = false;
  }
}

/** Pure helper: checks whether upgrading a slot to `targetTier` fits this frame's budget. */
export function canConsumeTierUpgrade(
  targetTier: number,
  t0Used: number,
  t1Used: number,
  allowAll: boolean,
  allowT0: boolean,
): boolean {
  if (!allowAll) return false;
  if (targetTier === TIER_ORIG) {
    return allowT0 && t0Used < TIER0_UPGRADES_PER_FRAME && t1Used === 0;
  }
  if (targetTier === TIER_M) {
    return t0Used === 0 && t1Used < TIER1_UPGRADES_PER_FRAME;
  }
  return true;
}

function tryConsumeUpgrade(targetTier: number): boolean {
  if (!canConsumeTierUpgrade(targetTier, frameTier0Upgrades, frameTier1Upgrades, upgradesAllowed, tier0UpgradesAllowed)) {
    return false;
  }
  if (targetTier === TIER_ORIG) frameTier0Upgrades++;
  else if (targetTier === TIER_M) frameTier1Upgrades++;
  return true;
}

/** The crop point per record, as CSS object-position. Built once per record. */
const positions: string[] = [];

function positionOf(index: number, photo: { cropX: number; cropY: number }): string {
  const cached = positions[index];
  if (cached !== undefined) return cached;
  const value = (photo.cropX * 100).toFixed(2) + "% " + (photo.cropY * 100).toFixed(2) + "%";
  positions[index] = value;
  return value;
}

/** Fixed layout box for FocalView so pinching scales it on the compositor via transform
 * instead of mutating width/height (which triggers Android requestLayout() every frame). */
const FOCAL_BASE = 200;

/** Parked pool slots move offscreen at opacity 0 instead of display: "none" (View.GONE),
 * because Android native <Image> views parked with display: "none" can stay stuck invisible
 * when later recycled for newly appearing tiles (e.g. restored leading photos at row 0).
 *
 * Parked slots also preserve their laid-out tile `width`/`height` instead of shrinking to
 * `1x1`: Android's native image loader downsamples newly bound `src` bitmaps to the view's
 * current laid-out size, so recycling a `1x1` parked view before relayout causes newly
 * appearing perimeter tiles during pinch to decode at ~3x3 px and stay blurry. */
const parkedStyleCache = new Map<string, ImageStyle>();

export function parkedStyle(width: number, height: number): ImageStyle {
  const w = width > 0 ? width : FOCAL_BASE;
  const h = height > 0 ? height : FOCAL_BASE;
  const key = w + "x" + h;
  let cached = parkedStyleCache.get(key);
  if (cached === undefined) {
    if (parkedStyleCache.size >= 64) parkedStyleCache.clear();
    cached = {
      position: "absolute",
      left: 0,
      top: 0,
      width: w,
      height: h,
      opacity: 0,
      transform: [{ translateX: -9999 }, { translateY: -9999 }],
    };
    parkedStyleCache.set(key, cached);
  }
  return cached;
}

const FOCAL_PARKED_STYLE = parkedStyle(FOCAL_BASE, FOCAL_BASE);

/** The focal photograph's style, positioned and scaled purely on the compositor. */
function focalStyle(focal: Focal): ImageStyle {
  const photo = photos[focal.index];
  const size = photo ? sizes[photo.sourceId] : undefined;
  if (!photo || !size || !size.width || !size.height || focal.w <= 0 || focal.h <= 0) {
    return FOCAL_PARKED_STYLE;
  }
  return {
    position: "absolute",
    left: 0,
    top: 0,
    width: FOCAL_BASE,
    height: FOCAL_BASE,
    opacity: 1,
    transformOrigin: "0 0",
    transform: [
      { translateX: focal.x },
      { translateY: focal.y },
      { scaleX: focal.w / FOCAL_BASE },
      { scaleY: focal.h / FOCAL_BASE },
    ],
    objectFit: "cover",
    objectPosition: positionOf(focal.index, photo),
  };
}

export function srcFor(index: number, tier: number) {
  const photo = photos[index];
  if (!photo) return undefined;
  return assetForTier(photo.sourceId, tier);
}

/** Permanently resident 72px WebP placeholder so native <Image> never flashes white on src swap. */
export function placeholderFor(index: number) {
  const photo = photos[index];
  if (!photo) return undefined;
  return assetForTier(photo.sourceId, TIER_XS);
}

/** Cached AnimatedValue channel that skips redundant native writes when unchanged. */
function makeChannel(initial: number) {
  const anim = createAnimatedValue(initial);
  let last = initial;
  return {
    anim,
    set(v: number) {
      if (v !== last) {
        last = v;
        anim.set(v);
      }
    },
  };
}

export interface PooledSlot {
  slotKey: string;
  tile: Tile | null;
  /** Last bound photo index, kept when parked so ImageView never clears to white. */
  lastIndex: number;
  /** Last laid-out tile dimensions, kept when parked so Android never downsamples recycled slots to 1x1. */
  lastWidth: number;
  lastHeight: number;
  /** Bound READY quality tier (0=full, 1=256px WebP, 2=144px WebP, 3=72px WebP). */
  tier: number;
  /** Whether this slot currently holds a refCount on `(lastIndex, tier)`. */
  retained: boolean;
}

/**
 * Per-plane tile slot pool with zero-flash ready-tier binding, per-frame upgrade
 * budgeting, and LRU refCount lifecycle management.
 */
export function createSlotPool() {
  let slots: PooledSlot[] = [];
  let nextId = 0;

  function releaseSlot(slot: PooledSlot): void {
    if (slot.retained) {
      releaseTier(slot.lastIndex, slot.tier);
      slot.retained = false;
    }
  }

  function releaseAll(): void {
    for (let i = 0; i < slots.length; i++) releaseSlot(slots[i]);
  }

  function sync(plane: Plane, frame: Frame): PooledSlot[] {
    beginUpgradeFrame(frame);
    const incoming = plane.tiles;
    const desiredTier = tierForLevel(plane.level);

    // Fast path: when every tile object is unchanged and no slot needs an upgrade right now,
    // return the exact same array reference so <Each> skips reconciliation completely.
    if (incoming.length === slots.length) {
      let same = true;
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        if (slot.tile !== incoming[i]) {
          same = false;
          break;
        }
        const readyTier = resolveReadyTier(incoming[i].index, desiredTier, true);
        if (readyTier < slot.tier) {
          if (canConsumeTierUpgrade(readyTier, frameTier0Upgrades, frameTier1Upgrades, upgradesAllowed, tier0UpgradesAllowed)) {
            same = false;
            break;
          }
          pendingTierUpgrades = true;
        }
      }
      if (same) return slots;
    }

    const incomingMap = new Map<string, Tile>();
    for (let i = 0; i < incoming.length; i++) {
      incomingMap.set(incoming[i].key, incoming[i]);
    }

    const next: PooledSlot[] = [];
    const freeIdx: number[] = [];
    const seen = new Set<string>();

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const match = slot.tile !== null ? incomingMap.get(slot.tile.key) : undefined;
      if (match !== undefined) {
        seen.add(match.key);
        const readyTier = resolveReadyTier(match.index, desiredTier, true);
        let nextTier = slot.tier;
        if (slot.tile === match) {
          // Surviving tile: only upgrade smoothly within tier-specific per-frame budget.
          if (readyTier < slot.tier) {
            if (tryConsumeUpgrade(readyTier)) {
              nextTier = readyTier;
            } else {
              pendingTierUpgrades = true;
            }
          }
        } else {
          nextTier = readyTier;
        }

        if (slot.tile === match && nextTier === slot.tier && slot.retained) {
          next.push(slot);
        } else {
          releaseSlot(slot);
          retainTier(match.index, nextTier);
          next.push({
            slotKey: slot.slotKey,
            tile: match,
            lastIndex: match.index,
            lastWidth: match.width,
            lastHeight: match.height,
            tier: nextTier,
            retained: true,
          });
        }
      } else {
        freeIdx.push(next.length);
        next.push(slot);
      }
    }

    let freeCursor = 0;
    for (let i = 0; i < incoming.length; i++) {
      const tile = incoming[i];
      if (seen.has(tile.key)) continue;
      const readyTier = resolveReadyTier(tile.index, desiredTier, true);
      if (freeCursor < freeIdx.length) {
        const idx = freeIdx[freeCursor++];
        const old = next[idx];
        releaseSlot(old);
        retainTier(tile.index, readyTier);
        next[idx] = {
          slotKey: old.slotKey,
          tile,
          lastIndex: tile.index,
          lastWidth: tile.width,
          lastHeight: tile.height,
          tier: readyTier,
          retained: true,
        };
      } else {
        retainTier(tile.index, readyTier);
        next.push({
          slotKey: "s" + (nextId++),
          tile,
          lastIndex: tile.index,
          lastWidth: tile.width,
          lastHeight: tile.height,
          tier: readyTier,
          retained: true,
        });
      }
    }

    if (freeCursor < freeIdx.length) {
      if (plane.promoted) {
        // Park unused slots offscreen at opacity 0 (preserving tile size) and release their LRU refCounts.
        for (let i = freeCursor; i < freeIdx.length; i++) {
          const idx = freeIdx[i];
          const old = next[idx];
          releaseSlot(old);
          if (old.tile !== null) {
            next[idx] = {
              slotKey: old.slotKey,
              tile: null,
              lastIndex: old.lastIndex,
              lastWidth: old.tile.width,
              lastHeight: old.tile.height,
              tier: old.tier,
              retained: false,
            };
          }
        }
        slots = next;
        return next;
      }
      const unused = new Set<number>();
      for (let i = freeCursor; i < freeIdx.length; i++) {
        releaseSlot(next[freeIdx[i]]);
        unused.add(freeIdx[i]);
      }
      const compacted: PooledSlot[] = [];
      for (let i = 0; i < next.length; i++) {
        if (!unused.has(i)) compacted.push(next[i]);
      }
      slots = compacted;
      return compacted;
    }

    slots = next;
    return next;
  }

  return { sync, releaseAll };
}

/** Cached tile style per Tile object (opacity === 1 fast path). */
const tileStyleCache = new WeakMap<Tile, ImageStyle>();

function tileStyle(tile: Tile, opacity: number): ImageStyle {
  let base = tileStyleCache.get(tile);
  if (base === undefined) {
    const photo = photos[tile.index];
    const size = photo ? sizes[photo.sourceId] : undefined;
    if (!photo || !size || !size.width || !size.height || tile.width <= 0 || tile.height <= 0) {
      // Never cache parked style for a Tile: on cold start before loadPhotos() finishes,
      // tiles 0..17 are built in tileCache before sizes[] is ready; caching it
      // would permanently hide them once scrolled back to the top.
      return parkedStyle(tile.width, tile.height);
    }
    base = {
      position: "absolute",
      left: 0,
      top: 0,
      width: tile.width,
      height: tile.height,
      opacity: 1,
      transform: [{ translateX: tile.left }, { translateY: tile.top }],
      objectFit: "cover",
      objectPosition: positionOf(tile.index, photo),
    };
    tileStyleCache.set(tile, base);
  }
  if (opacity >= 0.995) return base;
  // Disjoint leaf ImageView alpha: Android applies Paint.setAlpha() directly with ZERO
  // full-screen Scratch RenderTarget saveLayer FBO. Quantize to 64 steps to skip micro-diffs.
  const alpha = opacity <= 0.005 ? 0 : Math.round(opacity * 64) / 64;
  return { ...base, opacity: alpha };
}

/** One photograph: a single leaf Image view with permanent TIER_XS placeholder,
 * or a flat placeholder box when even that tier failed to load. */
function TileView(props: { slot: PooledSlot; opacity: number }) {
  const index = props.slot.tile ? props.slot.tile.index : props.slot.lastIndex;
  const photo = photos[index];
  // The flat placeholder is the last resort: only when no tier at all is ready.
  if (
    photo !== undefined
    && hasFailedTier(photo.sourceId, TIER_XS)
    && (readyMask[photo.sourceId] & (MASK_ORIG | MASK_M | MASK_S)) === 0
  ) {
    const tile = props.slot.tile;
    const w = tile ? tile.width : props.slot.lastWidth;
    const h = tile ? tile.height : props.slot.lastHeight;
    return (
      <View
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: w > 0 ? w : FOCAL_BASE,
          height: h > 0 ? h : FOCAL_BASE,
          backgroundColor: token("secondary"),
          opacity: props.opacity,
          transform: [
            { translateX: tile ? tile.left : -9999 },
            { translateY: tile ? tile.top : -9999 },
          ],
        }}
      />
    );
  }
  return (
    <Image
      src={srcFor(index, props.slot.tier)}
      placeholder={placeholderFor(index)}
      fadeDuration={0}
      style={
        props.slot.tile
          ? tileStyle(props.slot.tile, props.opacity)
          : parkedStyle(props.slot.lastWidth, props.slot.lastHeight)
      }
    />
  );
}

/** One zoom level:
 * - Outer container stays strictly at opacity 1 (never triggers Android's 11.63 MB
 *   full-screen Scratch RenderTarget saveLayer) and uses display: "none" when opacity <= 0.
 * - Crossfade opacity is applied per disjoint leaf TileView (zero offscreen FBO).
 * - Inner container drives translate/scale through native AnimatedValues. */
function PlaneView(props: { plane: Plane }) {
  const pool = createSlotPool();
  cleanup(() => pool.releaseAll());

  const tx = makeChannel(0);
  const ty = makeChannel(0);
  const sx = makeChannel(1);
  const sy = makeChannel(1);

  function syncPlane(plane: Plane): PooledSlot[] {
    tx.set(plane.left + plane.offsetX);
    ty.set(plane.top + plane.offsetY);
    sx.set(plane.sx);
    sy.set(plane.sy);
    return pool.sync(plane, frameSignal());
  }

  return (
    <View
      style={{
        display: props.plane.opacity <= 0 ? "none" : "flex",
        position: "absolute",
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
      }}
    >
      <View
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          transformOrigin: "0 0",
          transform: [
            { translateX: tx.anim },
            { translateY: ty.anim },
            { scaleX: sx.anim },
            { scaleY: sy.anim },
          ],
        }}
      >
        <Each of={syncPlane(props.plane)} key={(slot: PooledSlot) => slot.slotKey}>
          {(slot: () => PooledSlot) => <TileView slot={slot()} opacity={props.plane.opacity} />}
        </Each>
      </View>
    </View>
  );
}

/** The anchored photograph, always bound strictly to a ready tier + resident placeholder. */
function FocalView(props: { focal: Focal }) {
  let heldIndex = -1;
  let heldTier = -1;
  cleanup(() => {
    if (heldIndex >= 0) releaseTier(heldIndex, heldTier);
  });

  function resolveFocalTier(focal: Focal): number {
    const desired = focal.w >= 240 ? 0 : focal.w >= 100 ? 1 : focal.w >= 60 ? 2 : 3;
    const ready = resolveReadyTier(focal.index, desired, true);
    if (focal.index !== heldIndex || ready !== heldTier) {
      if (heldIndex >= 0) releaseTier(heldIndex, heldTier);
      retainTier(focal.index, ready);
      heldIndex = focal.index;
      heldTier = ready;
    }
    return ready;
  }

  return (
    <Image
      src={srcFor(props.focal.index, resolveFocalTier(props.focal))}
      placeholder={placeholderFor(props.focal.index)}
      fadeDuration={0}
      style={focalStyle(props.focal)}
    />
  );
}

/** The white ring a tap leaves on a photograph. */
function RingView(props: { ring: Ring }) {
  return (
    <View
      style={{
        position: "absolute",
        left: props.ring.x,
        top: props.ring.y,
        width: props.ring.w,
        height: props.ring.h,
        borderWidth: 2,
        borderColor: props.ring.color,
        pointerEvents: "none",
      }}
    />
  );
}

/** The mosaic: every plane, then the anchored photograph, then the ring. */
export function Grid() {
  return (
    <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, overflow: "hidden" }}>
      <Each of={frameSignal().planes} key={(plane: Plane) => plane.key}>
        {(plane: () => Plane) => <PlaneView plane={plane()} />}
      </Each>
      <If when={frameSignal().focal}>
        {(focal) => <FocalView focal={focal()} />}
      </If>
      <If when={frameSignal().ring}>
        {(ring) => <RingView ring={ring()} />}
      </If>
    </View>
  );
}
