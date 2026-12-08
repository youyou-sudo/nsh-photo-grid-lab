// The plane / tile / focal / ring views that replace the canvas.
//
// Each style object reads the frame signal inline, so NSH rebuilds it and sends
// only the properties that changed: no View is recreated while the grid moves.

import { Image, View, type ImageStyle } from "nsh";
import { frameSignal } from "./engine";
import type { Focal, Plane, Ring, Tile } from "./frame";
import { assets, photos, sizes, thumbAssets } from "./photos";

/** The crop point per record, as CSS object-position. It depends on nothing but the
 * record, so it is built once: the grid asks for it on every tile, every frame. */
const positions: string[] = [];

function positionOf(index: number, photo: { cropX: number; cropY: number }): string {
  const cached = positions[index];
  if (cached !== undefined) return cached;
  const value = (photo.cropX * 100).toFixed(2) + "% " + (photo.cropY * 100).toFixed(2) + "%";
  positions[index] = value;
  return value;
}

/** The tile's photograph, positioned on the compositor via transform and cropped by
 * Image's own cover fit — no wrapper View or per-tile overflow clip needed. */
const tileStyleCache = new WeakMap<Tile, ImageStyle>();

function tileStyle(tile: Tile): ImageStyle {
  const cached = tileStyleCache.get(tile);
  if (cached !== undefined) return cached;
  const photo = photos[tile.index];
  const size = photo ? sizes[photo.source] : undefined;
  let style: ImageStyle;
  if (!photo || !size || !size.width || !size.height || tile.width <= 0 || tile.height <= 0) {
    style = { position: "absolute", left: 0, top: 0, width: 0, height: 0 };
  } else {
    style = {
      position: "absolute",
      left: 0,
      top: 0,
      width: tile.width,
      height: tile.height,
      transform: [{ translateX: tile.left }, { translateY: tile.top }],
      objectFit: "cover",
      objectPosition: positionOf(tile.index, photo),
    };
  }
  tileStyleCache.set(tile, style);
  return style;
}

/** Fixed layout box for FocalView so pinching scales it on the compositor via transform
 * instead of mutating width/height (which triggers Android requestLayout() every frame). */
const FOCAL_BASE = 200;

/** The focal photograph's style, positioned and scaled purely on the compositor. */
function focalStyle(focal: Focal): ImageStyle {
  const photo = photos[focal.index];
  const size = photo ? sizes[photo.source] : undefined;
  if (!photo || !size || !size.width || !size.height || focal.w <= 0 || focal.h <= 0) {
    return PARKED_STYLE;
  }
  return {
    position: "absolute",
    left: 0,
    top: 0,
    width: FOCAL_BASE,
    height: FOCAL_BASE,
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

function srcFor(index: number, dense = false) {
  const photo = photos[index];
  if (!photo) return undefined;
  return dense ? thumbAssets[photo.source] : assets[photo.source];
}

const PARKED_STYLE: ImageStyle = { position: "absolute", left: 0, top: 0, width: 0, height: 0 };

interface PooledSlot {
  slotKey: string;
  tile: Tile | null;
  dense: boolean;
}

/**
 * Per-plane tile slot pool.
 *
 * Surviving tiles keep their exact slot key, array position, and PooledSlot object
 * reference so <Each> skips them completely. Entering tiles recycle the slot keys of
 * exiting tiles in-place, updating only compositor transform + src + objectPosition
 * with zero native view creation, destruction, or container relayout.
 */
function createSlotPool() {
  let slots: PooledSlot[] = [];
  let nextId = 0;

  return function sync(plane: Plane): PooledSlot[] {
    const incoming = plane.tiles;
    // Use 160px thumbnails at 5/9/13 columns (levels 2/3/4) to cut GPU texture bandwidth
    // by 16x during dual-plane pinch scaling while keeping 1/3 columns at full 640px.
    const dense = plane.level >= 2;

    // Fast path: when every tile object and density is unchanged (most scroll frames),
    // return the exact same array reference so <Each> skips reconciliation completely.
    if (incoming.length === slots.length) {
      let same = true;
      for (let i = 0; i < slots.length; i++) {
        if (slots[i].tile !== incoming[i] || slots[i].dense !== dense) {
          same = false;
          break;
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
        next.push(
          slot.tile === match && slot.dense === dense
            ? slot
            : { slotKey: slot.slotKey, tile: match, dense },
        );
      } else {
        freeIdx.push(next.length);
        next.push(slot);
      }
    }

    let freeCursor = 0;
    for (let i = 0; i < incoming.length; i++) {
      const tile = incoming[i];
      if (seen.has(tile.key)) continue;
      if (freeCursor < freeIdx.length) {
        const idx = freeIdx[freeCursor++];
        next[idx] = { slotKey: next[idx].slotKey, tile, dense };
      } else {
        next.push({ slotKey: "s" + (nextId++), tile, dense });
      }
    }

    if (freeCursor < freeIdx.length) {
      if (plane.promoted) {
        // While zooming/pinching, park unused slots at 0x0 instead of removing native
        // views (which triggers ViewGroup.removeView -> requestLayout on every pinch-in frame).
        for (let i = freeCursor; i < freeIdx.length; i++) {
          const idx = freeIdx[i];
          if (next[idx].tile !== null) {
            next[idx] = { slotKey: next[idx].slotKey, tile: null, dense };
          }
        }
        slots = next;
        return next;
      }
      const unused = new Set<number>();
      for (let i = freeCursor; i < freeIdx.length; i++) unused.add(freeIdx[i]);
      const compacted: PooledSlot[] = [];
      for (let i = 0; i < next.length; i++) {
        if (!unused.has(i)) compacted.push(next[i]);
      }
      slots = compacted;
      return compacted;
    }

    slots = next;
    return next;
  };
}

/** One photograph: a single Image view (half the native views, zero per-tile clip). */
function TileView(props: { slot: PooledSlot }) {
  return (
    <Image
      src={props.slot.tile ? srcFor(props.slot.tile.index, props.slot.dense) : undefined}
      fadeDuration={0}
      style={props.slot.tile ? tileStyle(props.slot.tile) : PARKED_STYLE}
    />
  );
}

/** One zoom level: a fixed W x H opacity container around a compositor-transformed
 * mosaic whose tiles are recycled via slot pooling. Keeping opacity on the outer View
 * separate from the inner translate/scale transform ensures Android applies group
 * alpha reliably without flashing. */
function PlaneView(props: { plane: Plane }) {
  const syncPool = createSlotPool();
  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        opacity: props.plane.opacity,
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
            { translateX: props.plane.left + props.plane.offsetX },
            { translateY: props.plane.top + props.plane.offsetY },
            { scaleX: props.plane.sx },
            { scaleY: props.plane.sy },
          ],
        }}
      >
        <Each of={syncPool(props.plane)} key={(slot: PooledSlot) => slot.slotKey}>
          {(slot: () => PooledSlot) => <TileView slot={slot()} />}
        </Each>
      </View>
    </View>
  );
}

/** The anchored photograph, shared by both layouts and always opaque. */
function FocalView(props: { focal: Focal }) {
  return (
    <Image
      src={srcFor(props.focal.index, false)}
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
