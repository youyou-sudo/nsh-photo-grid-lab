// Chrome transition durations under the motion policy.

import { currentMotionPolicy } from "./policy";

/** A CSS transition duration, 0 when the system asks for reduced motion. */
export function chromeMs(ms: number): number {
  return currentMotionPolicy().chromeMs(ms);
}
