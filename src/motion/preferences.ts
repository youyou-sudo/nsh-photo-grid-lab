// The system's motion preference, read from nsh.

import { reduceMotion } from "nsh";

/** Whether the system asks for reduced motion. */
export function prefersReducedMotion(): boolean {
  return reduceMotion();
}
