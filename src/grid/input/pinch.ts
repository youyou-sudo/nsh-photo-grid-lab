// Pinch math, shared by the touch path and the trackpad path so both zoom alike.

/** Zoom levels per octave of pinch scale: one doubling of the fingers' separation
 * (or of a trackpad pinch's reported scale) is worth 1.35 zoom levels. */
export const PINCH_GAIN = 1.35;
/** The smallest cumulative scale a pinch may reach, so log2() stays finite when a
 * backend reports a step of -1 or less (the scale would collapse to zero or below). */
export const MIN_PINCH_SCALE = 0.01;

/** The scale between two finger separations (the touch path). */
export function scaleFromDistance(startDistance: number, distance: number): number {
  return Math.max(8, distance) / Math.max(8, startDistance);
}

/** One trackpad step: `delta` is the fractional change since the last event, so the
 * scale since the gesture started is the product of the steps, never their sum. */
export function stepScale(scale: number, delta: number): number {
  return Math.max(scale * Math.max(1 + delta, MIN_PINCH_SCALE), MIN_PINCH_SCALE);
}

/** The zoom a cumulative pinch scale reaches from `startZ`. */
export function zoomForScale(startZ: number, scale: number): number {
  return startZ - Math.log2(Math.max(scale, MIN_PINCH_SCALE)) * PINCH_GAIN;
}
