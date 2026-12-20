// What the app may animate, under the system's motion preference.
//
// The policy never cancels geometry the user's finger drives: pinching still
// zooms continuously, dragging still moves the list. What it turns off is the
// automatic motion around it: release inertia, settling animations, the demo.
//
// The preference is read whenever a decision is made (as the master code did),
// so toggling the OS setting applies immediately, with no polling and no
// restart.

import { prefersReducedMotion } from "./preferences";

export type MotionMode = "normal" | "reduced";

export interface MotionPolicy {
  mode: MotionMode;
  /** Zoom settling after a pinch, wheel or button: animate (normal) or snap. */
  settle: boolean;
  /** Release inertia. */
  fling: boolean;
  /** The demo's automatic playback. */
  autoDemo: boolean;
  /** A chrome transition's duration in ms (0 when reduced). */
  chromeMs: (ms: number) => number;
}

export function motionPolicy(mode: MotionMode): MotionPolicy {
  const reduced = mode === "reduced";
  return {
    mode,
    settle: !reduced,
    fling: !reduced,
    autoDemo: !reduced,
    chromeMs: (ms) => (reduced ? 0 : ms),
  };
}

let current = motionPolicy("normal");

/** The policy in force, re-read from the system setting on every access. */
export function currentMotionPolicy(): MotionPolicy {
  const mode: MotionMode = prefersReducedMotion() ? "reduced" : "normal";
  if (mode !== current.mode) current = motionPolicy(mode);
  return current;
}
