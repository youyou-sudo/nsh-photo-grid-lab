// Pure numbers from the source prototype (demo/source.html).

/** Columns per row, by zoom level. */
export const LEVELS: readonly number[] = [1, 3, 5, 9, 13];

/** Photos in the grid. */
export const COUNT = 864;

/** Gap between tiles, by column count. */
export function gapFor(c: number): number {
  return c >= 9 ? 1 : 1.7;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function mod(a: number, b: number): number {
  return ((a % b) + b) % b;
}
