// The drops: keeping the anchored point under the pinch, and giving the hidden
// leading records back at the top of the list.

import { Z_EPS, dropsFor } from "../layout";

/** The per-level drops for a zoom that keeps the anchor point at pivotX.
 *
 * `current` is the drops in force: the currently visible integer level's drop is
 * kept untouched so starting a zoom never shifts the grid horizontally on frame 0.
 */
export function dropsForZoom(
  index: number,
  u: number,
  pivotX: number,
  z: number,
  current: readonly number[],
  W: number,
): number[] {
  const next = dropsFor(index, u, pivotX, W);
  const settled = Math.round(z);
  if (Math.abs(z - settled) <= Z_EPS && settled >= 0 && settled < next.length) {
    next[settled] = current[settled];
  }
  return next;
}

/** Once a zoom settles at an integer level, only that level's drop is actually
 * hiding photos on screen. Zero out inactive levels so a phantom update is never
 * triggered when nothing is hidden at the current level. */
export function normalizedDrops(drops: readonly number[], level: number): number[] {
  const active = level >= 0 && level < drops.length ? drops[level] : 0;
  const next = [0, 0, 0, 0, 0];
  if (active > 0) next[level] = active;
  return next;
}

/** Whether the current settled level still hides leading photos from the last zoom. */
export function hasHiddenLeading(drops: readonly number[], level: number): boolean {
  return level >= 0 && level < drops.length && drops[level] > 0;
}

/**
 * Whether scrolling upward into/at the top (`scroll <= 0`, `scrollDelta < 0`)
 * should restore the leading photos hidden to keep the previous pinch centered.
 *
 * Triggers deterministically regardless of scroll speed (fast fling, slow drag,
 * wheel, or keyboard) whenever the current level actually has hidden leading photos.
 * Once restored, `drops` is zeroed so subsequent upward scrolls never update the list
 * again until a later zoom hides photos.
 */
export function shouldRestoreAtTop(
  drops: readonly number[],
  level: number,
  scroll: number,
  scrollDelta: number,
): boolean {
  if (scroll > 0) return false;
  if (scrollDelta >= 0) return false;
  return hasHiddenLeading(drops, level);
}
