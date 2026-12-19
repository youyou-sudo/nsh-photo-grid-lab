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

/** How close counts as the top when entering it, in dp. */
export const TOP_ENTER = 2;
/** How far the list must leave before the top latch clears: a hysteresis band so a
 *  fling resting on the edge does not chatter in and out of it. */
export const TOP_LEAVE = 8;

/** The top latch and the user's scroll intent after one scroll move.
 *
 * `intent` follows the direction the user asked for (a drag, a wheel, a release):
 * negative `delta` means toward the top, positive away from it. `atTop` follows the
 * actual position, with hysteresis. Keeping them apart is the point: the overscroll
 * spring can reverse the physical velocity while the user's intent is unchanged. */
export function trackTop(
  atTop: boolean,
  intent: boolean,
  scroll: number,
  delta: number,
): { atTop: boolean; intent: boolean } {
  let nextIntent = intent;
  if (delta < 0) nextIntent = true;
  else if (delta > 0) nextIntent = false;
  let nextAtTop = atTop;
  if (scroll > TOP_LEAVE) nextAtTop = false;
  else if (scroll <= TOP_ENTER) nextAtTop = true;
  return { atTop: nextAtTop, intent: nextIntent };
}
