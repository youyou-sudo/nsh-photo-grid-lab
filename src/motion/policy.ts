// What the app may animate, decided once at startup.
//
// The policy never cancels geometry the user's finger drives: pinching still
// zooms continuously, dragging still moves the list. What it turns off is the
// automatic motion around it: release inertia, settling animations, the demo.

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

/** The policy in force. */
export function currentMotionPolicy(): MotionPolicy {
  return current;
}

/** Reads the system setting and rebuilds the policy. Called at startup and at
 * lifecycle points that can observe a change; never polled per frame. */
export function refreshMotionPolicy(): MotionPolicy {
  current = motionPolicy(prefersReducedMotion() ? "reduced" : "normal");
  return current;
}
