// The monotonic clock every gesture and animation timestamp comes from.
//
// Production uses performance.now(). A test replaces it once, advances it by
// hand, and then the real touch path feeds the real velocity tracker with
// timestamps it controls - the host's timer resolution plays no part.

export interface Clock {
  now(): number;
}

const realClock: Clock = { now: () => performance.now() };

let clock: Clock = realClock;

/** The current monotonic time, in ms. */
export function monotonicNow(): number {
  return clock.now();
}

/** Replaces the clock (null: the real one). Tests only. */
export function setClock(next: Clock | null): void {
  clock = next ?? realClock;
}
