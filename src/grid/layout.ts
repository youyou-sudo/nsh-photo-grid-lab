// The layout math, verbatim from the source prototype.

import { COUNT, LEVELS, gapFor, mix, mod } from "./constants";
import { photos, prefix } from "./photos";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where record `i` sits at `level`, in the level's own coordinates. */
export function layout(i: number, level: number, W: number, pads: readonly number[]): Box {
  const c = LEVELS[level];
  const gap = gapFor(c);
  if (c === 1) return { x: 0, y: W * prefix[i] + gap * i, w: W, h: W * photos[i].ratio };
  const pitch = (W + gap) / c;
  const size = pitch - gap;
  const j = i + pads[level];
  return { x: mod(j, c) * pitch, y: Math.floor(j / c) * pitch, w: size, h: size };
}

/** Fraction below which a zoom value is treated as its nearest integer level. */
export const Z_EPS = 1e-6;

/** The interpolated box of `i` at the (fractional) zoom `value`. */
export function geometry(i: number, value: number, W: number, pads: readonly number[]): Box {
  const a = Math.floor(value);
  const b = Math.min(a + 1, 4);
  const t = value - a;
  if (t <= Z_EPS || a === b) return layout(i, a, W, pads);
  if (t >= 1 - Z_EPS) return layout(i, b, W, pads);
  const p = layout(i, a, W, pads);
  const q = layout(i, b, W, pads);
  return { x: mix(p.x, q.x, t), y: mix(p.y, q.y, t), w: mix(p.w, q.w, t), h: mix(p.h, q.h, t) };
}

/** The height of the whole plane at one level. */
export function one(W: number, level: number, pads: readonly number[]): number {
  const c = LEVELS[level];
  if (c === 1) return W * prefix[COUNT] + gapFor(1) * (COUNT - 1);
  return Math.ceil((COUNT + pads[level]) / c) * ((W + gapFor(c)) / c) - gapFor(c);
}

export function totalHeight(W: number, z: number, pads: readonly number[]): number {
  const a = Math.floor(z);
  const b = Math.min(a + 1, 4);
  const t = z - a;
  if (t <= Z_EPS || a === b) return one(W, a, pads);
  if (t >= 1 - Z_EPS) return one(W, b, pads);
  return mix(one(W, a, pads), one(W, b, pads), t);
}

export function maxScroll(W: number, H: number, z: number, pads: readonly number[]): number {
  return Math.max(0, totalHeight(W, z, pads) - H);
}

/**
 * True when the grid rests at the top of an integer level: the pad of that level
 * may be dropped, so its first row is full again. `busy` is a zoom session or
 * an animation still running, during which a pad must stay put.
 */
export function restsAtTop(z: number, scroll: number, busy: boolean): boolean {
  if (busy || scroll > 0.5) return false;
  const level = Math.round(z);
  return level >= 0 && level < LEVELS.length && Math.abs(z - level) <= 1e-6;
}

/** The smallest `lo` with W*prefix[mid] + gapFor(1)*mid >= y, less one. */
export function lowerBound(y: number, W: number): number {
  let lo = 0;
  let hi = COUNT;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (W * prefix[mid] + gapFor(1) * mid < y) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo - 1);
}
