// The release velocity tracker: the finger's last 80 ms, fitted by least squares.
//
// A ring of numbers, so a drag allocates nothing. The window is what a release
// reads its speed from, so one stalled sample just before the finger lifts
// cannot take the fling away.

/** How far back a release looks for the finger's speed. */
export const VELOCITY_WINDOW_MS = 80;
/** A finger that has not moved for this long before it lifts is at rest. */
export const STALE_RELEASE_MS = 50;
/** Two events closer together than this are one event: their distance says nothing. */
export const MIN_SAMPLE_GAP_MS = 2;

/** The ring's capacity: 64 samples is far more than 80 ms of touch events. */
const HISTORY_ROOM = 64;
const historyAt = new Float64Array(HISTORY_ROOM);
const historyY = new Float64Array(HISTORY_ROOM);
let historyStart = 0;
let historyLength = 0;

export function historyReset(): void {
  historyStart = 0;
  historyLength = 0;
}

/** Records one move, dropping the ones that arrived too close to the one before. */
export function historyRecord(at: number, y: number): void {
  if (historyLength > 0) {
    const last = (historyStart + historyLength - 1) % HISTORY_ROOM;
    if (at - historyAt[last] < MIN_SAMPLE_GAP_MS) return;
  }
  const slot = (historyStart + historyLength) % HISTORY_ROOM;
  historyAt[slot] = at;
  historyY[slot] = y;
  if (historyLength < HISTORY_ROOM) historyLength++;
  else historyStart = (historyStart + 1) % HISTORY_ROOM;
}

/** The finger's speed in dp per second, in the direction the list scrolls, at a
 * release. Zero when the finger had stopped, or when the window holds too little to
 * tell a direction from a jitter. */
export function releaseVelocity(now: number): number {
  // Only the window counts: older samples say nothing about the release.
  while (historyLength > 0 && now - historyAt[historyStart] > VELOCITY_WINDOW_MS) {
    historyStart = (historyStart + 1) % HISTORY_ROOM;
    historyLength--;
  }
  if (historyLength < 2) return 0;
  const newest = (historyStart + historyLength - 1) % HISTORY_ROOM;
  if (now - historyAt[newest] > STALE_RELEASE_MS) return 0;

  // Least squares: the slope of y against time over the window. Times are taken from
  // the newest sample so the sums stay small.
  const t0 = historyAt[newest];
  let sumT = 0;
  let sumY = 0;
  let sumTT = 0;
  let sumTY = 0;
  for (let i = 0; i < historyLength; i++) {
    const k = (historyStart + i) % HISTORY_ROOM;
    const t = historyAt[k] - t0;
    const y = historyY[k];
    sumT += t;
    sumY += y;
    sumTT += t * t;
    sumTY += t * y;
  }
  const n = historyLength;
  const spread = n * sumTT - sumT * sumT;
  if (spread <= 0) return 0;
  // Milliseconds to seconds, and the list moves the other way from the finger.
  return -((n * sumTY - sumT * sumY) / spread) * 1000;
}

/** The velocity tracker, so a test can drive it without a touch screen. */
export const velocityTracker = {
  reset: historyReset,
  record: historyRecord,
  release: releaseVelocity,
};
