// The one mutable object every gesture and animation writes to.

export interface Point {
  x: number;
  y: number;
}

/** What a zoom keeps fixed: a photograph and the point inside it. */
export interface Anchor {
  index: number;
  u: number;
  v: number;
  point: Point;
}

export interface ZoomSession {
  start: number;
  kind: string;
}

export interface Animation {
  from: number;
  to: number;
  start: number;
  duration: number;
  resolve: (() => void) | null;
}

export interface Drag {
  x: number;
  y: number;
  scroll: number;
  time: number;
  moved: boolean;
}

export interface Pinch {
  distance: number;
  z: number;
}

/** A drawn tile's rect on screen, for hit testing. */
export interface Rect {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GridState {
  /** Viewport size in points. */
  W: number;
  H: number;
  /** Zoom: 0 .. 4, fractional while animating; the level index it rounds to. */
  z: number;
  scroll: number;
  panX: number;
  /** Leading records each level hides so the anchored point lands under the pinch center. */
  drops: number[];
  ready: boolean;
  anchor: Anchor | null;
  zoomSession: ZoomSession | null;
  animation: Animation | null;
  /** The coast: `v` is the current velocity, `release` the raw one at the finger's lift. */
  fling: { v: number; release: number } | null;
  selection: { index: number | null; time: number };
  announcedLevel: number;
  demoPlaying: boolean;
  demoToken: number;
  pointers: Map<number, Point>;
  drag: Drag | null;
  pinch: Pinch | null;
  rects: Rect[];
  wheelTimer: number;
  raf: number;
  lastFrame: number;
  /** The viewport's top left corner in the surface, from `measure()`. */
  originX: number;
  originY: number;
  /** A measure() has been asked for since the last layout. */
  originPending: boolean;
  /** measure() has answered at least once. */
  originKnown: boolean;
  /** The last tap, for the double tap. */
  lastTap: { x: number; y: number; time: number } | null;
  /** Time-smoothed opacity of planeA during morphing (null when idle or in pure tests). */
  fadeAlpha: number | null;
  /** The lower level `a` that `fadeAlpha` currently tracks (-1 when inactive). */
  fadeLevel: number;
  /** Whether the list is inside the top zone (entered at TOP_ENTER, left past TOP_LEAVE). */
  atTop: boolean;
  /** The user's scroll intent: true while they are heading for the top. */
  topIntent: boolean;
}

export function createState(): GridState {
  return {
    W: 440,
    H: 700,
    z: 1,
    scroll: 0,
    panX: 0,
    drops: [0, 0, 0, 0, 0],
    ready: false,
    anchor: null,
    zoomSession: null,
    animation: null,
    fling: null,
    selection: { index: null, time: 0 },
    announcedLevel: 1,
    demoPlaying: false,
    demoToken: 0,
    pointers: new Map<number, Point>(),
    drag: null,
    pinch: null,
    rects: [],
    wheelTimer: 0,
    raf: 0,
    lastFrame: 0,
    originX: 0,
    originY: 0,
    originPending: false,
    originKnown: false,
    lastTap: null,
    fadeAlpha: null,
    fadeLevel: -1,
    atTop: false,
    topIntent: false,
  };
}
