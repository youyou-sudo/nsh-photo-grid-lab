// computeFrame(state): the immutable frame the views render. Pure: reads the state, writes nothing.

import { COUNT, LEVELS, clamp, gapFor, mod } from "./constants";
import { Z_EPS, geometry, layout, lowerBound } from "./layout";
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
function makePlane(
  level: number, tx: number, ty: number, sx: number, sy: number, alpha: number,
  W: number, H: number, pads: readonly number[], rects: Rect[],
): Plane | null {
  // A mosaic that has faded to nothing is not drawn. One asked for at zero opacity on
  // purpose is: that is how a level is mounted ahead of the zoom that needs it.
  if (alpha > 0 && alpha < 0.001) return null;
  const c = LEVELS[level];
  const gap = gapFor(c);

  // The visible window, in the level's own coordinates, with a margin around it.
  const x0 = (0 - tx) / sx;
  const x1 = (W - tx) / sx;
  const y0 = (0 - ty) / sy;
  const y1 = (H - ty) / sy;
  const mx = (W * 0.1) / sx;
  const my = (H * 0.2) / sy;
  const wx0 = x0 - mx;
  const wy0 = y0 - my;
  const ww = (x1 - x0) + 2 * mx;
  const wh = (y1 - y0) + 2 * my;

  const tiles: Tile[] = [];
  // The key names the cell in the level's own coordinates, and a tile's left/top are
  // those same absolute coordinates (bx, by): neither changes while the window slides
  // under it, so a tile that stays in the window keeps its view, its Image, and its
  // geometry, and only the plane's offset moves.
  //
  // The box is the window, sized ww * sx by wh * sy, which is W + 2 * W * 0.1 by
  // H + 2 * H * 0.2 at every scale: it does not grow with the scroll distance. The
  // offset layer inside it carries the scroll, so the screen mapping still reads
  //   screenX = plane.left + plane.offsetX + tile.left * sx
  //           = (-mx * sx) + (tx + mx * sx) + bx * sx
  //           = tx + bx * sx,
  // exactly what a single layer with tile.left = bx - wx0 drew before.
  const push = (i: number, key: string, bx: number, by: number, bw: number, bh: number) => {
    const screenX = tx + bx * sx;
    const screenY = ty + by * sy;
    const screenW = bw * sx;
    const screenH = bh * sy;
    if (screenY + screenH < -2 || screenY > H + 2) return;
    if (screenX + screenW < -2 || screenX > W + 2) return;
    tiles.push(tileFor(key, i, bx, by, bw, bh));
    rects.push({ index: i, x: screenX, y: screenY, w: screenW, h: screenH });
  };

  if (c === 1) {
    const start = lowerBound(wy0, W);
    const end = lowerBound(wy0 + wh, W) + 2;
    const first = Math.max(0, start);
    const last = Math.min(COUNT, end);
    for (let i = first; i < last; i++) {
      const p = layout(i, level, W, pads);
      push(i, "L" + level + ":i" + i, p.x, p.y, p.w, p.h);
    }
  } else {
    const pitch = (W + gap) / c;
    const r0 = Math.floor(wy0 / pitch);
    const r1 = Math.floor((wy0 + wh) / pitch);
    const c0 = Math.floor(wx0 / pitch);
    const c1 = Math.floor((wx0 + ww) / pitch);
    const size = pitch - gap;
    for (let row = r0; row <= r1; row++) {
      for (let col = c0; col <= c1; col++) {
        const i = row * c + col - pads[level];
        if (i < 0 || i >= COUNT) continue;
        push(i, "L" + level + ":r" + row + ":c" + col, col * pitch, row * pitch, size, size);
      }
    }
  }

  return {
    key: "plane-" + level,
    level,
    left: -mx * sx,
    top: -my * sy,
    width: ww * sx,
    height: wh * sy,
    offsetX: tx + mx * sx,
    offsetY: ty + my * sy,
    sx,
    sy,
    opacity: alpha,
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

  const a = Math.floor(z);
  const b = Math.min(a + 1, 4);
  const t = z - a;

  if (anchor && t > Z_EPS && t < 1 - Z_EPS) {
    const p = geometry(anchor.index, z, W, pads);
    const fx = p.x + panX;
    const fy = p.y - scroll;
    const crossfade = t * t * (3 - 2 * t);

    // The level this zoom is heading for, mounted before it is needed. Left to itself
    // a level appears in the one frame the zoom crosses into it, and on a phone that
    // is two or three hundred tiles at once. Entering early it sits at the scale the
    // anchor gives it, which is larger than the one it settles at, so it shows a few
    // dozen tiles and grows into the rest over the whole crossfade. It is painted
    // first, under both mosaics, and its rects are dropped: nothing invisible is
    // hit-testable.
    if (b < LEVELS.length - 1) {
      const mark = rects.length;
      const h = layout(anchor.index, b + 1, W, pads);
      const sxW = p.w / h.w;
      const syW = p.h / h.h;
      const warm = makePlane(b + 1, fx - h.x * sxW, fy - h.y * syW, sxW, syW, 0, W, H, pads, rects);
      if (warm) planes.push(warm);
      rects.length = mark;
    }

    const f = layout(anchor.index, b, W, pads);
    const sxB = p.w / f.w;
    const syB = p.h / f.h;
    const planeB = makePlane(b, fx - f.x * sxB, fy - f.y * syB, sxB, syB, 1, W, H, pads, rects);
    if (planeB) planes.push(planeB);

    const g = layout(anchor.index, a, W, pads);
    const sxA = p.w / g.w;
    const syA = p.h / g.h;
    // An opacity under one costs the mosaic an offscreen pass of its own, so the
    // first frames of a crossfade, which are all but opaque, are drawn at one.
    const alphaA = 1 - crossfade > 0.999 ? 1 : 1 - crossfade;
    const planeA = makePlane(a, fx - g.x * sxA, fy - g.y * syA, sxA, syA, alphaA, W, H, pads, rects);
    if (planeA) planes.push(planeA);

    focal = { index: anchor.index, x: fx, y: fy, w: p.w, h: p.h };
    rects.push({ index: anchor.index, x: fx, y: fy, w: p.w, h: p.h });
  } else {
    const level = Math.round(z);
    const plane = makePlane(level, panX, -scroll, 1, 1, 1, W, H, pads, rects);
    if (plane) planes.push(plane);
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
    ring = {
      index: state.selection.index,
      x: p.x + panX + 1,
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
