// The fling: how a coasting list slows down and how far one step travels.

/** How fast a coasting list slows down, per millisecond: the velocity is multiplied
 * by this for every millisecond that passes. 0.998 is what UIScrollView's normal
 * deceleration rate amounts to. Tunable: 0.990 stops in about a fifth of the
 * distance, 0.999 keeps going for ten times as long. */
export const DECELERATION_RATE = 0.998;
/** A release slower than this was not a flick, and the list does not coast. */
export const MIN_FLING_VELOCITY = 50;
/** A release faster than this is a finger that outran the digitizer. */
export const MAX_FLING_VELOCITY = 16000;
/** The coast is over below this: the list stops and the velocity is dropped. */
export const STOP_VELOCITY = 15;

/**
 * How far a coasting list travels in one step, in dp.
 *
 * The velocity is v(t) = v0 · rate^t with t in milliseconds, so the distance over a
 * step is the integral of that curve, v0 · (rate^dt − 1) / ln(rate). Taking v · dt
 * instead would answer almost the same question, but not quite: it makes the
 * distance depend on how long the step was, by about 2% between 60 Hz and 120 Hz.
 * This form does not, so a flick travels the same distance on either display.
 */
export function coastDistance(v: number, dtMs: number, rate: number = DECELERATION_RATE): number {
  return (v * (Math.pow(rate, dtMs) - 1)) / (Math.log(rate) * 1000);
}

/** The velocity left after `dtMs` of coasting. */
export function decayedVelocity(v: number, dtMs: number, rate: number = DECELERATION_RATE): number {
  return v * Math.pow(rate, dtMs);
}

/** The release velocity a raw tracker reading becomes: clamped, or 0 below the flick threshold. */
export function flingVelocity(raw: number): number {
  if (Math.abs(raw) < MIN_FLING_VELOCITY) return 0;
  return Math.max(-MAX_FLING_VELOCITY, Math.min(MAX_FLING_VELOCITY, raw));
}
