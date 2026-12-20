// Wheel input: one notch arrives in different units per platform, normalized to points.

/** How many points one line of a wheel's `deltaMode: "lines"` delta is worth.
 *
 * A notch of a mouse wheel is reported in lines, not points: on the Windows backend a
 * notch is 120 raw units, which the platform turns into 3 lines (its `lines_per_notch`,
 * 3 by default). A line is worth a different number of points to a scroll and to a zoom:
 *
 * - Scrolling keeps the platform's own convention, 16 points a line, so a notch moves
 *   the list as far as the platform's own scrolling would.
 * - Zooming reads a line as 33 points, which is nsh's own web runtime's rule for
 *   Ctrl + wheel (`e.deltaY * 33`). A Windows notch is then 3 * 33 = 99 points, and a
 *   browser reports one notch of a wheel as roughly 100 points, so one notch adds the
 *   same zoom level on the desktop as on the web (~0.6).
 */
export const SCROLL_POINTS_PER_LINE = 16;
export const ZOOM_POINTS_PER_LINE = 33;
/** Zoom levels a point of wheel delta adds. */
export const ZOOM_PER_POINT = 0.006;
/** The largest zoom one wheel event may add, in points before ZOOM_PER_POINT. */
export const MAX_ZOOM_POINTS = 120;

/** A wheel delta in points, for scrolling (lines use the platform's 16). */
export function scrollPoints(deltaY: number, deltaMode: string): number {
  return deltaMode === "lines" ? deltaY * SCROLL_POINTS_PER_LINE : deltaY;
}

/** A wheel delta in points, for zooming (lines use nsh's web runtime's 33). */
export function zoomPoints(deltaY: number, deltaMode: string): number {
  return deltaMode === "lines" ? deltaY * ZOOM_POINTS_PER_LINE : deltaY;
}

/** The zoom change one wheel event asks for, clamped like the engine always did. */
export function zoomDelta(deltaY: number, deltaMode: string): number {
  const points = zoomPoints(deltaY, deltaMode);
  return Math.max(-MAX_ZOOM_POINTS, Math.min(MAX_ZOOM_POINTS, points)) * ZOOM_PER_POINT;
}
