// Zoom control constants: the demo's playlist.
//
// (The horizontal residual bound once lived here as clampPanX; the engine now
// pins panX to 0 on purpose - see applyZoom - so it had no runtime caller left.)

/** The demo's zoom targets, in order: out to one photo, then back in. */
export const DEMO_TARGETS: readonly number[] = [2, 3, 4, 3, 2, 1, 0, 1];
/** How long one demo zoom takes, in ms. */
export const DEMO_ZOOM_MS = 760;
/** How long the demo rests between zooms, in ms. */
export const DEMO_REST_MS = 400;
