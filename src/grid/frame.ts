// computeFrame(state): the immutable frame the views render. Pure: reads the state, writes nothing.

import { COUNT, LEVELS, clamp, gapFor } from "./constants";
import { Z_EPS, geometry, layout, lowerBound, maxScroll, one, planeScale } from "./layout";
import type { GridState, Rect } from "./state";

/** One tile, in its plane's own coordinates. */
export interface Tile {
  /**
   * The identity of one record at one level. Stable while the window slides under
   * it, and stable across a reflow (a change of `drops`): a record that both frames
   * draw keeps its key, so its view is reused with the image already loaded into it
   * and only records that newly appear have to be built.
   */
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
 * One tile object per record at a level, for as long as the record means the same thing.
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
  // The box follows the viewport width, which changes where a record sits without
  // changing its key, so a stale entry is replaced rather than reused. Keys name
  // records, so the map is bounded by the grid itself.
  const tile: Tile = { key, index, left, top, width, height };
  tileCache.set(key, tile);
  return tile;
}

/** Build one plane from a level, the screen point and scale it is pinned at, and an opacity. */
/**
 * How many new tile views an invisible pre-warm plane (`opacity === 0`) may create per frame.
 *
 * Visible planes (the opaque base `planeB`, the fading `planeA`, and the settled single
 * plane) must never drop on-screen tiles — dropping them leaves visible blank holes during
 * fast zoom-in or scroll. Only invisible background pre-warming is throttled per frame.
 */
const WARM_TILES_PER_FRAME = 16;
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

/** Keeps a plane's horizontal extent covering the viewport [0, W]:
 * - planes at least as wide as the viewport (sx >= 1) must cover [0, W] with no side
 *   gaps (tx <= 0, tx + W*sx >= W)
 * - narrower planes (sx < 1) are not clamped at all: such a plane is only ever the
 *   sparser one on top of the denser planeB, which is opaque and covers the whole
 *   viewport underneath. A strip the sparser plane slides out of therefore shows planeB
 *   — the crossfade in progress — never empty background. Clamping it here is exactly
 *   what made the anchored photograph drift away from the finger: with the anchor pinned
 *   the sparser plane slides out by a fraction of a column (measured over pinches at
 *   every level and every pinch point: at most a third of a column on the square grids,
 *   and under four fifths at the single-column level 0, whose cell is the viewport
 *   width). */
function clampPlaneX(tx: number, W: number, sx: number): number {
  const pw = W * sx;
  return pw >= W ? clamp(tx, W - pw, 0) : tx;
}

/** Keeps a plane's vertical extent pinned to the top/bottom edges during pinch:
 * - taller planes (ph >= H) cover [0, H] with no top/bottom gap (ty <= 0, ty + ph >= H)
 * - shorter planes (ph < H) stay pinned to the top edge (ty = 0) */
function clampPlaneY(
  ty: number, H: number, level: number, W: number, drops: readonly number[], sy: number,
): number {
  const ph = one(W, level, drops) * sy;
  return ph >= H ? clamp(ty, H - ph, 0) : 0;
}

function makePlane(
  level: number, tx: number, ty: number, sx: number, sy: number, alpha: number, promoted: boolean,
  W: number, H: number, drops: readonly number[], rects: Rect[], keep: number,
  budgetLimit: number = Infinity,
  clipMinY?: number,
  clipMaxY?: number,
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
  // so we do not iterate or allocate keys for offscreen margin cells. When `clipMinY/clipMaxY`
  // are supplied (for a sparser plane during pinch morphing), intersect with the target
  // settled screen so tiles that will not appear on the next screen are never mounted or faded.
  const vx0 = (-2 - tx) / sx;
  const vx1 = (W + 2 - tx) / sx;
  const rawVy0 = (-2 - ty) / sy;
  const rawVy1 = (H + 2 - ty) / sy;
  const vy0 = clipMinY !== undefined ? Math.max(rawVy0, clipMinY) : rawVy0;
  const vy1 = clipMaxY !== undefined ? Math.min(rawVy1, clipMaxY) : rawVy1;

  const tiles: Tile[] = [];
  const drawnBefore = drawn.get(level);
  const drawnNow = new Set<string>();
  let localCreated = 0;

  const tryPush = (
    i: number, keyPrefix: string, bx: number, by: number, bw: number, bh: number,
  ) => {
    const screenX = tx + bx * sx;
    const screenY = ty + by * sy;
    const screenW = bw * sx;
    const screenH = bh * sy;
    if (screenY + screenH < -2 || screenY > H + 2) return;
    if (screenX + screenW < -2 || screenX > W + 2) return;
    const key = keyPrefix + i;
    if (drawnBefore === undefined || !drawnBefore.has(key)) {
      if (i !== keep && localCreated >= budgetLimit) {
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

  // A key names a record, not a cell: it is the level and the record index, so
  // scrolling and a reflow (drops changing) leave it alone. The records that stay
  // on screen keep their identity, and with it the images they already hold; only
  // records that newly appear build a tile.
  const keyPrefix = "L" + level + ":i";
  if (c === 1) {
    if (vy1 >= vy0) {
      const start = lowerBound(vy0, W);
      const end = lowerBound(vy1, W) + 2;
      const first = Math.max(0, start);
      const last = Math.min(COUNT, end);
      for (let i = first; i < last; i++) {
        const p = layout(i, level, W, drops);
        if (clipMinY !== undefined && p.y + p.h < clipMinY) continue;
        if (clipMaxY !== undefined && p.y > clipMaxY) continue;
        tryPush(i, keyPrefix, p.x, p.y, p.w, p.h);
      }
    }
  } else if (vy1 >= vy0) {
    const pitch = (W + gap) / c;
    const drop = drops[level];
    const maxRow = Math.ceil((COUNT - drop) / c) - 1;
    const r0 = Math.max(0, Math.floor(vy0 / pitch));
    const r1 = Math.min(maxRow, Math.floor(vy1 / pitch));
    const c0 = Math.max(0, Math.floor(vx0 / pitch));
    const c1 = Math.min(c - 1, Math.floor(vx1 / pitch));
    const size = pitch - gap;
    for (let row = r0; row <= r1; row++) {
      const by = row * pitch;
      if (clipMinY !== undefined && by + size < clipMinY) continue;
      if (clipMaxY !== undefined && by > clipMaxY) continue;
      const screenY = ty + by * sy;
      const screenH = size * sy;
      if (screenY + screenH < -2 || screenY > H + 2) continue;
      const rowBase = row * c + drop;
      for (let col = c0; col <= c1; col++) {
        const i = rowBase + col;
        if (i >= COUNT) continue;
        tryPush(i, keyPrefix, col * pitch, by, size, size);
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
  const { W, H, z, scroll, panX, drops, anchor } = state;
  const rects: Rect[] = [];
  const planes: Plane[] = [];
  let focal: Focal | null = null;
  // The frame's allowance of new tile views, spent by whichever plane reaches it
  // first. The anchored record is exempt: it is what the zoom is pinned to.
  created = 0;
  held = 0;
  // A key names a record, not a size: after the viewport changes the tiles it lists
  // are no longer the ones that are mounted, so the record starts over.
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
    const p = geometry(anchor.index, z, W, drops);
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
    const f = layout(anchor.index, b, W, drops);
    const { sx: sxB, sy: syB } = planeScale(b, a, b, t, W, p, f);
    const g = layout(anchor.index, a, W, drops);
    const { sx: sxA, sy: syA } = planeScale(a, a, b, t, W, p, g);

    // Both planes are pinned by the anchored photograph's left edge, so it stays exactly
    // on the finger instead of drifting with a pinch-center snap. It lands on a column
    // cell of each level, and the two planes share the same scaled stride, so the
    // inter-plane offset is a whole number of strides: the vertical grid lines still
    // line up to the pixel while the photograph keeps its place under the finger.
    const rawTxB = fx - f.x * sxB;
    const rawTxA = fx - g.x * sxA;

    const rawTyB = fy - f.y * syB;
    const txB = clampPlaneX(rawTxB, W, sxB);
    const tyB = clampPlaneY(rawTyB, H, b, W, drops, syB);
    const clampedB = Math.abs(txB - rawTxB) > 0.5 || Math.abs(tyB - rawTyB) > 0.5;
    const planeB = makePlane(b, txB, tyB, sxB, syB, 1, promoteLayers, W, H, drops, rects, keep);
    if (planeB) planes.push(planeB);

    let clampedA = false;
    let txA = 0;
    let hasPlaneA = false;
    if (alphaA >= 0.001) {
      const rawTyA = fy - g.y * syA;
      // Follow planeB's horizontal clamp offset so both planes stay stride-locked on side edges.
      txA = clampPlaneX(rawTxA + (txB - rawTxB), W, sxA);
      const tyA = clampPlaneY(rawTyA, H, a, W, drops, syA);
      clampedA = Math.abs(txA - rawTxA) > 0.5 || Math.abs(tyA - rawTyA) > 0.5;
      // Only mount/fade tiles of planeA that belong to level `a`'s actual settled viewport
      // so zooming in/out never creates or fades off-target tiles above/below the next screen.
      const scrollA = clamp(g.y + anchor.v * g.h - anchor.point.y, 0, maxScroll(W, H, a, drops));
      const planeA = makePlane(
        a, txA, tyA, sxA, syA, alphaA, promoteLayers, W, H, drops, rects, keep, Infinity,
        scrollA - 2, scrollA + H + 2,
      );
      if (planeA) {
        planes.push(planeA);
        hasPlaneA = true;
      }
    }

    // Pre-mount the next level ahead of the zoom (denser `b + 1` when zooming out past
    // the midpoint, or sparser `a - 1` when zooming in toward `a`), painted underneath at
    // opacity 0 with a per-frame tile budget, clipped to that level's settled screen.
    const warmLevel = t >= 0.45
      ? (b < LEVELS.length - 1 ? b + 1 : -1)
      : (t >= 0.06 && a > 0 ? a - 1 : -1);
    if (warmLevel >= 0) {
      const mark = rects.length;
      const h = layout(anchor.index, warmLevel, W, drops);
      const { sx: sxW, sy: syW } = planeScale(warmLevel, a, b, t, W, p, h);
      const txW = clampPlaneX(fx - h.x * sxW, W, sxW);
      const tyW = clampPlaneY(fy - h.y * syW, H, warmLevel, W, drops, syW);
      const scrollW = clamp(h.y + anchor.v * h.h - anchor.point.y, 0, maxScroll(W, H, warmLevel, drops));
      const warm = makePlane(
        warmLevel, txW, tyW, sxW, syW, 0, promoteLayers, W, H, drops, rects, keep, WARM_TILES_PER_FRAME,
        scrollW - 2, scrollW + H + 2,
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
    const plane = makePlane(level, 0, -scroll, 1, 1, 1, promoteLayers, W, H, drops, rects, -1);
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
    const p = geometry(state.selection.index, z, W, drops);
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
