// computeFrame(state): the immutable frame the views render. Pure: reads the state, writes nothing.

import { COUNT, LEVELS, clamp, gapFor, mod } from "./constants";
import { Z_EPS, geometry, layout, lowerBound, one, pitchFor, planeScale } from "./layout";
import type { GridState, Rect } from "./state";

/** One tile, in its plane's own coordinates. */
export interface Tile {
  /** The identity of the cell, stable while the window slides under it. */
  key: string;
  index: number;
  /** Absolute plane coordinates: they do not change while the window slides. */
  left: number;
  top: number;
  width: number;
  height: number;
}

/** One scaled, clipped mosaic, drawn as a clipping box around an offset layer. */
export interface Plane {
  key: string;
  level: number;
  /** The clipping box, in screen points: it never changes while the window slides. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** The offset of the scaled mosaic inside that box: the only part that scrolls. */
  offsetX: number;
  offsetY: number;
  sx: number;
  sy: number;
  opacity: number;
  /** Whether this plane's outer container is promoted to an independent hardware
   * compositing layer (set immediately when a zoom starts so offscreen caches are
   * not repeatedly created/destroyed across frames). */
  promoted: boolean;
  tiles: Tile[];
}

/** The anchored photograph, painted last and fully opaque, in screen points. */
export interface Focal {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Ring {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

export interface Frame {
  planes: Plane[];
  focal: Focal | null;
  ring: Ring | null;
  /** The hit-test list, in paint order. */
  rects: Rect[];
  /** Which record the date HUD shows. */
  dateIndex: number;
  z: number;
  level: number;
  columns: number;
  morphing: boolean;
  /** The frame loop must keep running while a ring fades. */
  ringAlive: boolean;
}

/**
 * One tile object per cell, for as long as the cell means the same thing.
 *
 * A tile's left/top/width/height are absolute plane coordinates: they follow the
 * cell and the viewport width, never the scroll or the zoom. The values were
 * already stable, but every frame built a new object to hold them, and `<Each>`
 * keeps a row per key whose `item()` is a signal: a new object is a change, so
 * each of the few hundred tiles re-rendered its view and rebuilt both of its
 * style objects on every frame of a pinch. Handing back the same object leaves
 * `item()` unchanged, and a tile that survives a frame costs one identity check
 * instead of a re-render.
 */
const tileCache = new Map<string, Tile>();

function tileFor(
  key: string, index: number, left: number, top: number, width: number, height: number,
): Tile {
  const cached = tileCache.get(key);
  if (
    cached !== undefined
    && cached.index === index
    && cached.left === left
    && cached.top === top
    && cached.width === width
    && cached.height === height
  ) {
    return cached;
  }
  // `index` follows the level's pad and the box follows the viewport width: both
  // change what a cell draws without changing its key, so a stale entry is replaced
  // rather than reused. Keys name cells, so the map is bounded by the grid itself.
  const tile: Tile = { key, index, left, top, width, height };
  tileCache.set(key, tile);
  return tile;
}

/** Build one plane from a level, the screen point and scale it is pinned at, and an opacity. */
/**
 * How many genuinely new tile views one frame may create.
 *
 * At 120 Hz (8.33 ms budget), creating 48+ native views in one frame stalls the
 * mobile UI thread. Capping visible planes at 20/frame (2,400 tiles/sec) and
 * pre-warmed invisible planes at 8/frame keeps every frame well inside budget.
 */
const NEW_TILES_PER_FRAME = 24;
const MORPH_TILES_PER_FRAME = 24;
const WARM_TILES_PER_FRAME = 8;
/** The keys each level drew last frame, and the viewport they were drawn for. */
const drawn = new Map<number, Set<string>>();
let drawnW = 0;
let drawnH = 0;
let created = 0;
let held = 0;

/** True while a frame ran out of its allowance and left tiles undrawn. The frame loop
 * has to keep going until they are in: nothing else would ask for another frame, and a
 * gesture that ended on a full backlog would leave holes in the mosaic for good. */
export function tilesHeldBack(): boolean {
  return held > 0;
}

/** Keeps a plane's horizontal extent bounded by the viewport [0, W]:
 * - wider planes (sx >= 1) must cover [0, W] with no side gaps (tx <= 0, tx + W*sx >= W)
 * - narrower planes (sx < 1) must stay inside [0, W] without spilling off-screen */
function clampPlaneX(tx: number, W: number, sx: number): number {
  const pw = W * sx;
  return pw >= W ? clamp(tx, W - pw, 0) : clamp(tx, 0, W - pw);
}

/** Keeps a plane's vertical extent pinned to the top/bottom edges during pinch:
 * - taller planes (ph >= H) cover [0, H] with no top/bottom gap (ty <= 0, ty + ph >= H)
 * - shorter planes (ph < H) stay pinned to the top edge (ty = 0) */
function clampPlaneY(
  ty: number, H: number, level: number, W: number, pads: readonly number[], sy: number,
): number {
  const ph = one(W, level, pads) * sy;
  return ph >= H ? clamp(ty, H - ph, 0) : 0;
}

function makePlane(
  level: number, tx: number, ty: number, sx: number, sy: number, alpha: number, promoted: boolean,
  W: number, H: number, pads: readonly number[], rects: Rect[], keep: number,
  budgetLimit: number = NEW_TILES_PER_FRAME,
): Plane | null {
  // A mosaic that has faded to nothing is not drawn. One asked for at zero opacity on
  // purpose is: that is how a level is mounted ahead of the zoom that needs it.
  if (alpha > 0 && alpha < 0.001) return null;
  const c = LEVELS[level];
  const gap = gapFor(c);

  // Exact constant clipping box in screen points — computed directly from W/H instead
  // of dividing and multiplying by sx/sy, avoiding IEEE-754 jitter that would trigger
  // container relayout on every frame of a pinch.
  const marginX = W * 0.1;
  const marginY = H * 0.2;

  // Tight visible window in the level's own coordinates (matching the [-2, W+2] screen cull)
  // so we do not iterate or allocate keys for offscreen margin cells.
  const vx0 = (-2 - tx) / sx;
  const vx1 = (W + 2 - tx) / sx;
  const vy0 = (-2 - ty) / sy;
  const vy1 = (H + 2 - ty) / sy;

  const tiles: Tile[] = [];
  const drawnBefore = drawn.get(level);
  const drawnNow = new Set<string>();
  let localCreated = 0;

  const tryPush = (
    i: number, keyPrefix: string, row: number, col: number, isSingle: boolean,
    bx: number, by: number, bw: number, bh: number,
  ) => {
    const screenX = tx + bx * sx;
    const screenY = ty + by * sy;
    const screenW = bw * sx;
    const screenH = bh * sy;
    if (screenY + screenH < -2 || screenY > H + 2) return;
    if (screenX + screenW < -2 || screenX > W + 2) return;
    const key = isSingle ? keyPrefix + i : keyPrefix + row + ":c" + col;
    if (drawnBefore === undefined || !drawnBefore.has(key)) {
      if (i !== keep && (created >= NEW_TILES_PER_FRAME || localCreated >= budgetLimit)) {
        held++;
        return;
      }
      created++;
      localCreated++;
    }
    drawnNow.add(key);
    tiles.push(tileFor(key, i, bx, by, bw, bh));
    rects.push({ index: i, x: screenX, y: screenY, w: screenW, h: screenH });
  };

  if (c === 1) {
    const keyPrefix = "L" + level + ":i";
    const start = lowerBound(vy0, W);
    const end = lowerBound(vy1, W) + 2;
    const first = Math.max(0, start);
    const last = Math.min(COUNT, end);
    for (let i = first; i < last; i++) {
      const p = layout(i, level, W, pads);
      tryPush(i, keyPrefix, 0, 0, true, p.x, p.y, p.w, p.h);
    }
  } else {
    const keyPrefix = "L" + level + ":r";
    const pitch = (W + gap) / c;
    const pad = pads[level];
    const maxRow = Math.ceil((COUNT + pad) / c) - 1;
    const r0 = Math.max(0, Math.floor(vy0 / pitch));
    const r1 = Math.min(maxRow, Math.floor(vy1 / pitch));
    const c0 = Math.max(0, Math.floor(vx0 / pitch));
    const c1 = Math.min(c - 1, Math.floor(vx1 / pitch));
    const size = pitch - gap;
    for (let row = r0; row <= r1; row++) {
      const by = row * pitch;
      const screenY = ty + by * sy;
      const screenH = size * sy;
      if (screenY + screenH < -2 || screenY > H + 2) continue;
      const rowBase = row * c - pad;
      for (let col = c0; col <= c1; col++) {
        const i = rowBase + col;
        if (i < 0 || i >= COUNT) continue;
        tryPush(i, keyPrefix, row, col, false, col * pitch, by, size, size);
      }
    }
  }

  drawn.set(level, drawnNow);

  return {
    key: "plane-" + level,
    level,
    left: -marginX,
    top: -marginY,
    width: W + 2 * marginX,
    height: H + 2 * marginY,
    offsetX: tx + marginX,
    offsetY: ty + marginY,
    sx,
    sy,
    opacity: alpha,
    promoted,
    tiles,
  };
}

/** Hit test the rects: the topmost rect under the point, else the nearest centre. */
export function hitTest(rects: readonly Rect[], x: number, y: number): Rect | null {
  for (let j = rects.length - 1; j >= 0; j--) {
    const p = rects[j];
    if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) return p;
  }
  let best: Rect | null = null;
  let dist = Infinity;
  for (const p of rects) {
    const dx = p.x + p.w * 0.5 - x;
    const dy = p.y + p.h * 0.5 - y;
    const d = dx * dx + dy * dy;
    if (d < dist) { dist = d; best = p; }
  }
  return best;
}

export function computeFrame(state: GridState, now: number): Frame {
  const { W, H, z, scroll, panX, pads, anchor } = state;
  const rects: Rect[] = [];
  const planes: Plane[] = [];
  let focal: Focal | null = null;
  // The frame's allowance of new tile views, spent by whichever plane reaches it
  // first. The anchored record is exempt: it is what the zoom is pinned to.
  created = 0;
  held = 0;
  // A key names a cell, not a size: after the viewport changes the cells it lists are
  // no longer the ones that are mounted, so the record starts over.
  if (W !== drawnW || H !== drawnH) {
    drawnW = W;
    drawnH = H;
    drawn.clear();
  }
  const keep = anchor ? anchor.index : -1;

  const a = Math.floor(z);
  const b = Math.min(a + 1, 4);
  const t = z - a;
  const zooming = state.zoomSession !== null || state.animation !== null;
  const morphing = Boolean(anchor && t > Z_EPS && t < 1 - Z_EPS);
  const promoteLayers = zooming || morphing;

  if (anchor && morphing) {
    const p = geometry(anchor.index, z, W, pads);
    const fx = p.x + panX;
    const fy = p.y - scroll;
    // Remap the crossfade to [0.06, 0.94] (symmetric around 0.5): near either end of
    // a level transition, only one opaque plane is drawn (no offscreen alpha pass and
    // half the tile count, which is critical at 9 -> 13 columns).
    const u = clamp((t - 0.06) / 0.88, 0, 1);
    const crossfade = u * u * (3 - 2 * u);
    const rawAlphaA = 1 - crossfade >= 0.995 ? 1 : (1 - crossfade <= 0.005 ? 0 : 1 - crossfade);
    const alphaA = state.fadeAlpha !== null
      ? (state.fadeAlpha >= 0.995 ? 1 : (state.fadeAlpha <= 0.005 ? 0 : state.fadeAlpha))
      : rawAlphaA;

    // Visible planes run first so they always get priority over the invisible pre-warm
    // plane for the per-frame tile creation budget. planeB (wider, sxB >= 1) always
    // renders underneath at opacity 1 while morphing so only the top layer (planeA)
    // fades 0 <-> 1, halving offscreen compositing and blending bandwidth.
    const f = layout(anchor.index, b, W, pads);
    const { sx: sxB, sy: syB } = planeScale(b, a, b, t, W, p, f);
    const g = layout(anchor.index, a, W, pads);
    const { sx: sxA, sy: syA } = planeScale(a, a, b, t, W, p, g);

    // When pads are 0 (no leading blank cells), zoom horizontally around the pinch X
    // center while snapping the inter-plane offset (txA - txB) to an exact integer
    // multiple of the scaled column stride so vertical grid lines stay 0-px aligned
    // even for off-center pinches.
    const usePadAlign = pads[a] !== 0 || pads[b] !== 0;
    const pivotX = clamp(anchor.pivotX ?? anchor.point.x, 0, W);
    let rawTxB: number;
    let rawTxA: number;
    if (usePadAlign) {
      rawTxB = fx - f.x * sxB;
      rawTxA = fx - g.x * sxA;
    } else if (a >= 1) {
      const dc = LEVELS[b] - LEVELS[a];
      const K = clamp(Math.round((pivotX / W) * dc), 0, dc);
      const r = K / dc;
      const stride = pitchFor(b, W) * sxB;
      const loB = Math.max(W * (1 - sxB), -K * stride);
      const hiB = Math.min(0, W * (1 - sxA) - K * stride);
      rawTxB = loB <= hiB ? clamp(r * W * (1 - sxB), loB, hiB) : r * W * (1 - sxB);
      rawTxA = rawTxB + K * stride;
    } else {
      rawTxB = pivotX * (1 - sxB);
      rawTxA = pivotX * (1 - sxA);
    }

    const rawTyB = fy - f.y * syB;
    const txB = clampPlaneX(rawTxB, W, sxB);
    const tyB = clampPlaneY(rawTyB, H, b, W, pads, syB);
    const clampedB = Math.abs(txB - rawTxB) > 0.5 || Math.abs(tyB - rawTyB) > 0.5;
    const planeB = makePlane(b, txB, tyB, sxB, syB, 1, promoteLayers, W, H, pads, rects, keep, MORPH_TILES_PER_FRAME);
    if (planeB) planes.push(planeB);

    let clampedA = false;
    let txA = 0;
    let hasPlaneA = false;
    if (alphaA >= 0.001) {
      const rawTyA = fy - g.y * syA;
      txA = clampPlaneX(rawTxA, W, sxA);
      const tyA = clampPlaneY(rawTyA, H, a, W, pads, syA);
      clampedA = Math.abs(txA - rawTxA) > 0.5 || Math.abs(tyA - rawTyA) > 0.5;
      const planeA = makePlane(a, txA, tyA, sxA, syA, alphaA, promoteLayers, W, H, pads, rects, keep, MORPH_TILES_PER_FRAME);
      if (planeA) {
        planes.push(planeA);
        hasPlaneA = true;
      }
    }

    // Pre-mount the next denser level only once the zoom is past the midpoint, using
    // only leftover tile budget (capped at WARM_TILES_PER_FRAME), painted underneath.
    if (b < LEVELS.length - 1 && t >= 0.45) {
      const mark = rects.length;
      const h = layout(anchor.index, b + 1, W, pads);
      const { sx: sxW, sy: syW } = planeScale(b + 1, a, b, t, W, p, h);
      const txW = clampPlaneX(usePadAlign ? fx - h.x * sxW : pivotX * (1 - sxW), W, sxW);
      const tyW = clampPlaneY(fy - h.y * syW, H, b + 1, W, pads, syW);
      const warm = makePlane(
        b + 1, txW, tyW, sxW, syW, 0, promoteLayers, W, H, pads, rects, keep, WARM_TILES_PER_FRAME,
      );
      if (warm) planes.unshift(warm);
      rects.length = mark;
    }

    // Only draw the opaque focal overlay when both visible planes agree on the anchor's
    // screen rect; otherwise drawing focal would ghost over the crossfade.
    const anchorScreenXB = txB + f.x * sxB;
    const anchorMatchX = !hasPlaneA || Math.abs(anchorScreenXB - (txA + g.x * sxA)) <= 0.5;
    if (!clampedA && !clampedB && anchorMatchX) {
      focal = { index: anchor.index, x: anchorScreenXB, y: fy, w: p.w, h: p.h };
      rects.push({ index: anchor.index, x: anchorScreenXB, y: fy, w: p.w, h: p.h });
    }
  } else {
    const level = Math.round(z);
    const plane = makePlane(level, 0, -scroll, 1, 1, 1, promoteLayers, W, H, pads, rects, -1);
    if (plane) planes.push(plane);
  }

  // A level that is not in this frame's planes has been unmounted, so its record has
  // to go with it: left behind, its tiles would look free the next time it appears and
  // the whole mosaic would be rebuilt in one frame, which is what the allowance exists
  // to prevent.
  if (drawn.size) {
    for (const level of drawn.keys()) {
      let here = false;
      for (const plane of planes) {
        if (plane.level === level) { here = true; break; }
      }
      if (!here) drawn.delete(level);
    }
  }

  // The date HUD reads the record nearest the middle of the visible area.
  const centre = hitTest(rects, W * 0.5, Math.min(H * 0.42, H - 120));
  const dateIndex = centre
    ? centre.index
    : (rects.length ? rects[Math.floor(rects.length / 2)].index : 0);

  // The selection ring, for 850 ms after a tap.
  let ring: Ring | null = null;
  let ringAlive = false;
  if (state.selection.index !== null && now - state.selection.time < 850) {
    const life = (now - state.selection.time) / 850;
    const p = geometry(state.selection.index, z, W, pads);
    const ringPanX = (anchor && t > Z_EPS && t < 1 - Z_EPS) ? panX : 0;
    ring = {
      index: state.selection.index,
      x: p.x + ringPanX + 1,
      y: p.y - scroll + 1,
      w: p.w - 2,
      h: p.h - 2,
      color: "rgba(255,255,255," + clamp(Math.sin((1 - life) * Math.PI) * 0.85, 0, 1) + ")",
    };
    ringAlive = true;
  }

  const level = Math.round(z);
  return {
    planes,
    focal,
    ring,
    rects,
    dateIndex,
    z,
    level,
    columns: LEVELS[level],
    morphing: planes.length > 1,
    ringAlive,
  };
}
