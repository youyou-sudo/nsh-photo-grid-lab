// Zoom control helpers: the horizontal residual a pinch holds, and the demo playlist.

import { LEVELS, clamp, mix } from "../constants";
import { Z_EPS, geometry, layout, planeScale } from "../layout";

/**
 * Bounds panX so the denser planeB still covers [0, W] with no side gap, and smoothly
 * tapers panX to 0 as `t -> 0` as well as `t -> 1` so crossing any integer level (e.g.
 * 9 cols -> 5 cols) never snaps horizontally left or right.
 */
export function clampPanX(rawPanX: number, anchorIndex: number, z: number, W: number, drops: readonly number[]): number {
  const a = Math.floor(z);
  const b = Math.min(a + 1, LEVELS.length - 1);
  const t = z - a;
  if (t <= Z_EPS || t >= 1 - Z_EPS || a === b) return 0;
  const p = geometry(anchorIndex, z, W, drops);
  const f = layout(anchorIndex, b, W, drops);
  const { sx: sxB } = planeScale(b, a, b, t, W, p, f);
  const lo = W - W * sxB + f.x * sxB - p.x;
  const hi = f.x * sxB - p.x;
  let bounded: number;
  if (lo <= hi) {
    bounded = clamp(rawPanX, lo, hi);
  } else {
    // lo > hi only at the numerical boundary of sxB < 1, where planeB is narrower than
    // the viewport and no panX can make it cover. Blend across the facing endpoints so
    // panX never teleports at that boundary or at an integer zoom crossing.
    const u = clamp((t - 0.06) / 0.88, 0, 1);
    const crossfade = u * u * (3 - 2 * u);
    bounded = mix(lo, hi, crossfade);
  }
  // Smoothly taper panX to 0 near t = 0 (approaching the sparser level `a`), matching the
  // natural squeeze to 0 near t = 1 so planeA lands flush at tx = 0 with zero horizontal snap.
  if (t < 0.12) {
    const s = t / 0.12;
    const taper = s * s * (3 - 2 * s);
    return bounded * taper;
  }
  return bounded;
}

/** The demo's zoom targets, in order: out to one photo, then back in. */
export const DEMO_TARGETS: readonly number[] = [2, 3, 4, 3, 2, 1, 0, 1];
/** How long one demo zoom takes, in ms. */
export const DEMO_ZOOM_MS = 760;
/** How long the demo rests between zooms, in ms. */
export const DEMO_REST_MS = 400;
