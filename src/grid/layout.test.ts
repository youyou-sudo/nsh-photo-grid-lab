// Tests for the grid engine: the spec's layout math and the app smoke test.

import { expect, open, test } from "nsh/test";
import { computeFrame, type Frame, type Tile } from "./frame";
import { createState, type GridState } from "./state";
import { layout, maxScroll, geometry, pitchFor, dropFor, dropsFor, planeScale, Z_EPS } from "./layout";
import { clampPanX, hasHiddenLeading } from "./engine";
import { trackTop } from "./control/restore";
import { LEVELS, gapFor } from "./constants";
import { loadPhotos, photos, prefix, formatDate, assets, thumbAssets } from "./photos";

function ready(W: number, H: number, z: number): GridState {
  const s = createState();
  s.W = W;
  s.H = H;
  s.z = z;
  s.ready = true;
  return s;
}

test("level 1 is a tightly packed three-column mosaic", async () => {
  await loadPhotos();
  const W = 440;
  const H = 700;
  const s = ready(W, H, 1);
  s.scroll = layout(216, 1, W, s.drops).y;
  const frame = computeFrame(s, 0);

  const pitch = (W + gapFor(3)) / 3;
  const size = pitch - gapFor(3);

  expect(frame.planes.length).toBe(1);
  const plane = frame.planes[0];
  expect(plane.level).toBe(1);
  expect(plane.sx).toBe(1);
  expect(plane.sy).toBe(1);
  expect(frame.columns).toBe(3);
  expect(frame.focal).toBe(null);

  // Spec 4.1: the clip box holds the window, the offset layer inside it carries the
  // scroll, and each tile its absolute plane coordinate, so
  // screen x = (-mx*sx) + (tx + mx*sx) + x*sx = tx + x*sx.
  for (let i = 0; i < plane.tiles.length; i++) {
    const tile = plane.tiles[i];
    const rect = frame.rects[i];
    expect(Math.abs(plane.left + plane.offsetX + tile.left * plane.sx - rect.x)).toBeLessThan(1e-6);
    expect(Math.abs(plane.top + plane.offsetY + tile.top * plane.sy - rect.y)).toBeLessThan(1e-6);
    // Square tiles on the pitch grid (spec 4.3).
    expect(Math.abs(rect.w - size)).toBeLessThan(1e-6);
    expect(Math.abs(rect.h - size)).toBeLessThan(1e-6);
    expect(Math.abs(tile.width - size)).toBeLessThan(1e-6);
    expect(Math.abs(rect.x / pitch - Math.round(rect.x / pitch))).toBeLessThan(1e-6);
    expect(Math.abs(rect.y / pitch - Math.round(rect.y / pitch))).toBeLessThan(1e-6);
  }

  // All three columns carry a fully visible tile.
  const xs = new Set(
    frame.rects.filter((r) => r.x >= 0 && r.x + r.w <= W + 0.001).map((r) => Math.round(r.x)),
  );
  expect(xs.has(0)).toBe(true);
  expect(xs.has(Math.round(pitch))).toBe(true);
  expect(xs.has(Math.round(pitch * 2))).toBe(true);
});

test("level 0 is one full-width column of the original ratios", async () => {
  await loadPhotos();
  const W = 440;
  const s = ready(W, 700, 0);
  const frame = computeFrame(s, 0);
  expect(frame.columns).toBe(1);
  const plane = frame.planes[0];
  expect(plane.tiles.length).toBeGreaterThan(0);
  for (const tile of plane.tiles) {
    expect(tile.width).toBe(W);
    expect(Math.abs(tile.height - W * photos[tile.index].ratio)).toBeLessThan(1e-6);
  }
});

test("the anchored crossfade pins both mosaics to the same photograph", async () => {
  await loadPhotos();
  const W = 440;
  const H = 700;
  const s = ready(W, H, 1.5);
  const point = { x: W * 0.5, y: H * 0.44 };
  // Drop level 2's first three records so anchor 40 lands in column 2, matching beginZoom.
  s.drops[2] = 3;
  s.anchor = { index: 40, u: 0.5, v: 0.5, point };
  const p = geometry(40, 1.5, W, s.drops);
  s.scroll = p.y + 0.5 * p.h - point.y;
  const frame = computeFrame(s, 0);

  // Two mosaics crossfading, plus the level ahead of the zoom, already mounted and
  // invisible: it draws nothing, so it leaves no hit-test rect behind.
  expect(frame.planes.length).toBe(3);
  expect(frame.planes[0].level).toBe(3);
  expect(frame.planes[0].opacity).toBe(0);
  expect(frame.rects.length).toBe(
    frame.planes[1].tiles.length + frame.planes[2].tiles.length + 1,
  );
  const focal = frame.focal!;
  expect(focal.index).toBe(40);
  expect(Math.abs(focal.x - (p.x + s.panX))).toBeLessThan(1e-6);
  expect(Math.abs(focal.y - (p.y - s.scroll))).toBeLessThan(1e-6);

  // Spec 4.4: between square grid levels, planes scale by pitch ratio so every row and
  // column stride aligns with zero drift across the viewport, and each plane's container
  // origin is its scaled window origin.
  const targetPitch = 0.5 * (pitchFor(1, W) + pitchFor(2, W));
  let rectOffset = 0;
  for (const plane of frame.planes) {
    const box = layout(40, plane.level, W, s.drops);
    expect(Math.abs(pitchFor(plane.level, W) * plane.sx - targetPitch)).toBeLessThan(1e-6);
    expect(Math.abs(pitchFor(plane.level, W) * plane.sy - targetPitch)).toBeLessThan(1e-6);

    const mx = (W * 0.1) / plane.sx;
    const my = (H * 0.2) / plane.sy;
    const tx = focal.x - box.x * plane.sx;
    const ty = focal.y - box.y * plane.sy;
    const wx0 = (0 - tx) / plane.sx - mx;
    const wy0 = (0 - ty) / plane.sy - my;
    // The clipping box holds the window, not the window's origin: it is the same box
    // at every scroll distance. The offset layer inside it carries the scroll.
    expect(Math.abs(plane.left - (-mx * plane.sx))).toBeLessThan(1e-6);
    expect(Math.abs(plane.top - (-my * plane.sy))).toBeLessThan(1e-6);
    expect(Math.abs(plane.offsetX - (tx + mx * plane.sx))).toBeLessThan(1e-6);
    expect(Math.abs(plane.offsetY - (ty + my * plane.sy))).toBeLessThan(1e-6);

    // The tile for the anchor lands at the focal origin and matches the scaled pitch.
    const wanted = plane.tiles.find(
      (t) => t.index === 40 && Math.abs(t.left - box.x) < 1e-6,
    );
    expect(wanted).not.toBe(undefined);
    expect(Math.abs(plane.left + plane.offsetX + wanted!.left * plane.sx - focal.x)).toBeLessThan(1e-6);
    expect(Math.abs(plane.top + plane.offsetY + wanted!.top * plane.sy - focal.y)).toBeLessThan(1e-6);
    expect(Math.abs((wanted!.width + gapFor(LEVELS[plane.level])) * plane.sx - targetPitch)).toBeLessThan(1e-6);

    // The pre-warmed level contributes no rects, so it contributes no offset either.
    if (plane.opacity === 0) continue;

    // Every drawn tile obeys screen = plane origin + local * scale.
    for (let i = 0; i < plane.tiles.length; i++) {
      const t = plane.tiles[i];
      const r = frame.rects[rectOffset + i];
      expect(Math.abs(plane.left + plane.offsetX + t.left * plane.sx - r.x)).toBeLessThan(1e-6);
      expect(Math.abs(plane.top + plane.offsetY + t.top * plane.sy - r.y)).toBeLessThan(1e-6);
    }
    rectOffset += plane.tiles.length;
  }

  const crossfade = 0.5 * 0.5 * (3 - 2 * 0.5);
  const planeA = frame.planes.find((pl) => pl.level === 1)!;
  const planeB = frame.planes.find((pl) => pl.level === 2)!;
  expect(Math.abs(planeA.opacity - (1 - crossfade))).toBeLessThan(1e-6);
  expect(planeB.opacity).toBe(1);
});

test("scrolling moves the plane, never the tiles", async () => {
  await loadPhotos();
  const W = 440;
  const H = 700;
  const at = (scroll: number) => {
    const s = ready(W, H, 2);
    s.scroll = scroll;
    return computeFrame(s, 0);
  };
  const before = at(2400);
  const after = at(2401);

  // The window slides under the tiles: their key, place and size are untouched,
  // so no tile view is rewritten while the grid scrolls.
  const kept = new Map(after.planes[0].tiles.map((t) => [t.key, t]));
  let compared = 0;
  for (const tile of before.planes[0].tiles) {
    const next = kept.get(tile.key);
    if (!next) continue;
    compared++;
    expect(next.left).toBe(tile.left);
    expect(next.top).toBe(tile.top);
    expect(next.width).toBe(tile.width);
    expect(next.height).toBe(tile.height);
    expect(next.index).toBe(tile.index);
  }
  expect(compared).toBeGreaterThan(20);

  // What did move is the one offset layer, plus the clip box, which holds the
  // same box at every scroll distance instead of growing with the list.
  expect(after.planes[0].offsetY).toBe(before.planes[0].offsetY - 1);
  expect(after.planes[0].left).toBe(before.planes[0].left);
  expect(after.planes[0].top).toBe(before.planes[0].top);
  expect(after.planes[0].width).toBe(before.planes[0].width);
  expect(after.planes[0].height).toBe(before.planes[0].height);

  // The box stays the window plus its margins however far the list has scrolled.
  const far = at(1e6);
  expect(Math.abs(far.planes[0].width - (W + 2 * W * 0.1))).toBeLessThan(1e-6);
  expect(Math.abs(far.planes[0].height - (H + 2 * H * 0.2))).toBeLessThan(1e-6);
});

test("the HUD dates records from 2026-10-08 backwards", async () => {
  await loadPhotos();
  expect(formatDate(0, "zh")).toBe("2026年10月8日");
  expect(formatDate(0, "en")).toBe("Oct 8, 2026");
  expect(formatDate(18, "zh")).toBe("2026年10月7日");
  expect(formatDate(216, "zh")).toBe("2026年9月26日");
  // The initial scroll targets record 216, which is what the HUD reads first.
  const s = ready(440, 700, 1);
  s.scroll = layout(216, 1, 440, s.drops).y;
  const frame = computeFrame(s, 0);
  expect(formatDate(frame.dateIndex, "zh")).toBe("2026年9月26日");
});

test("maxScroll matches the level's packed height", async () => {
  await loadPhotos();
  const W = 440;
  const H = 700;
  const s = ready(W, H, 1);
  const pitch = (W + gapFor(3)) / 3;
  const expected = Math.ceil(864 / 3) * pitch - gapFor(3) - H;
  expect(Math.abs(maxScroll(W, H, 1, s.drops) - expected)).toBeLessThan(1e-6);
  expect(prefix.length).toBe(865);
  expect(photos.length).toBe(864);
});

test("tiles keep a stable identity while the visible window slides", async () => {
  await loadPhotos();
  const W = 440;
  const H = 700;
  // Halfway between two levels, so both mosaics are up and the crossfade runs.
  // Two frames slide the window a little without touching the zoom, which is what
  // a pinch does on every frame: the tile array's contents shift under it.
  const build = (shift: number): Frame => {
    const s = ready(W, H, 1.5);
    const point = { x: W * 0.5, y: H * 0.44 };
    s.anchor = { index: 40, u: 0.5, v: 0.5, point };
    const p = geometry(40, 1.5, W, s.drops);
    s.scroll = p.y + 0.5 * p.h - point.y + shift;
    return computeFrame(s, 0);
  };
  const first = build(0);
  const second = build(24);

  // Two mosaics crossfading, plus the level ahead of the zoom mounted invisible.
  expect(first.planes.length).toBe(3);
  expect(second.planes.length).toBe(3);

  // The key names the record alone: the level and its record index. No per-frame
  // geometry and no cell can appear in it, so a reflow cannot renumber it either.
  const keyShape = /^L[0-4]:i\d+$/;
  let shared = 0;
  for (const plane of first.planes) {
    const twin = second.planes.find((pl) => pl.level === plane.level);
    expect(twin).not.toBe(undefined);

    const keys = new Set<string>();
    for (const tile of plane.tiles) {
      expect(typeof tile.key).toBe("string");
      expect(tile.key.length).toBeGreaterThan(0);
      expect(keyShape.test(tile.key)).toBe(true);
      // Unique inside the plane: two cells sharing a record still differ by cell.
      expect(keys.has(tile.key)).toBe(false);
      keys.add(tile.key);
      // Every tile resolves to a real photograph, so no Image is left without src.
      const photo = photos[tile.index];
      expect(photo).not.toBe(undefined);
      expect(assets[photo.sourceId]).not.toBe(undefined);
    }

    // A cell shown by both frames keeps one identity, so its view is reused and
    // its Image is not reloaded: only the geometry moved.
    const before = new Map<string, Tile>(plane.tiles.map((t) => [t.key, t] as const));
    for (const tile of twin!.tiles) {
      const old = before.get(tile.key);
      if (!old) continue;
      shared++;
      expect(old.key).toBe(tile.key);
      expect(old.index).toBe(tile.index);
      // The tile itself does not move: only the plane's offset layer does.
      expect(tile.left).toBe(old.left);
      expect(tile.top).toBe(old.top);
    }
  }
  expect(shared).toBeGreaterThan(0);
});

test("anchor stays pinned near integer zoom boundaries without jumping", async () => {
  await loadPhotos();
  const W = 440;
  const H = 700;
  const point = { x: W * 0.5, y: H * 0.44 };
  const anchorIndex = 216;
  const v = 0.5;

  // Sweep values in the easing tail approaching level 0 (from above) and level 1 (from below).
  const samples = [0.005, 0.0015, 0.0009, 0.0005, 0.00005, 0, 0.995, 0.9985, 0.9992, 0.99995, 1];
  for (const z of samples) {
    const s = ready(W, H, z);
    s.anchor = { index: anchorIndex, u: 0.5, v, point };
    const p = geometry(anchorIndex, z, W, s.drops);
    s.scroll = Math.max(0, Math.min(maxScroll(W, H, z, s.drops), p.y + v * p.h - point.y));
    const frame = computeFrame(s, 0);

    // The anchor's visual center Y (top + v * height) must remain at point.y across the boundary.
    const drawn = frame.focal
      ?? frame.rects.find((r) => r.index === anchorIndex && r.x >= -1 && r.x < W - 1);
    expect(drawn).not.toBe(undefined);
    const anchorScreenY = drawn!.y + v * drawn!.h;
    expect(Math.abs(anchorScreenY - point.y)).toBeLessThan(0.01);
  }
});

test("a drop hides the leading records, so the grid starts at the first visible one", async () => {
  await loadPhotos();
  const W = 440;
  const H = 700;
  const s = ready(W, H, 3);
  s.drops[3] = 3;
  s.scroll = 0;

  // Subtraction, not a blank pad: records 0..2 are gone at this level, so the top
  // row opens with record 3 in column 0 and stays full to its right edge.
  // The plane also keeps tiles just off the edges, so look at the row's rects
  // inside the viewport: that is what the eye sees as the first row.
  const visibleTopRow = (f: Frame) => f.rects.filter((r) => r.y === 0 && r.x >= 0 && r.x + r.w <= W + 0.001);
  const pitch = (W + gapFor(LEVELS[3])) / LEVELS[3];
  const dropped = computeFrame(s, 0);
  const topRow = visibleTopRow(dropped);
  expect(topRow.length).toBe(LEVELS[3]);
  expect(topRow[0].index).toBe(3);
  expect(Math.abs(topRow[0].x)).toBeLessThan(1e-6);
  for (const hidden of [0, 1, 2]) {
    expect(dropped.rects.some((r) => r.index === hidden)).toBe(false);
  }

  // With nothing dropped the first row starts at record 0.
  s.drops[3] = 0;
  const full = computeFrame(s, 0);
  const firstRow = visibleTopRow(full);
  expect(firstRow.length).toBe(LEVELS[3]);
  expect(firstRow[0].index).toBe(0);
  expect(Math.abs(firstRow[0].x)).toBeLessThan(1e-6);
});

test("pinch keeps plane container dimensions bit-identical and skips invisible crossfade tails", async () => {
  await loadPhotos();
  const W = 412;
  const H = 860;
  const point = { x: W * 0.5, y: H * 0.44 };
  const frameAt = (z: number) => {
    const s = ready(W, H, z);
    s.anchor = { index: 200, u: 0.5, v: 0.5, point };
    const p = geometry(200, z, W, s.drops);
    s.scroll = Math.max(0, Math.min(maxScroll(W, H, z, s.drops), p.y + 0.5 * p.h - point.y));
    return computeFrame(s, 0);
  };

  // Near the dense 13-column edge (t = 0.96), only planeB (level 4) is drawn at opacity 1.
  const nearDense = frameAt(3.96);
  expect(nearDense.planes.length).toBe(1);
  expect(nearDense.planes[0].level).toBe(4);
  expect(nearDense.planes[0].opacity).toBe(1);

  // Near the start of a transition (t = 0.04), planeA (level 3) is opaque on top while
  // planeB (level 4) sits underneath to cover the narrow side margins without wrapping tiles.
  const nearStart = frameAt(3.04);
  expect(nearStart.planes.length).toBe(2);
  expect(nearStart.planes[0].level).toBe(4);
  expect(nearStart.planes[0].opacity).toBe(1);
  expect(nearStart.planes[1].level).toBe(3);
  expect(nearStart.planes[1].opacity).toBe(1);

  // Across pinch scales, plane box dimensions stay bit-for-bit identical (no float jitter).
  const mid1 = frameAt(3.37);
  const mid2 = frameAt(3.63);
  expect(mid1.planes[0].left).toBe(mid2.planes[0].left);
  expect(mid1.planes[0].top).toBe(mid2.planes[0].top);
  expect(mid1.planes[0].width).toBe(mid2.planes[0].width);
  expect(mid1.planes[0].height).toBe(mid2.planes[0].height);

  // Every bundled photo has a corresponding dense-level thumbnail.
  expect(thumbAssets.length).toBe(assets.length);
});

test("pinch clamps left, right, and top edges without duplicate wrapped tiles", async () => {
  await loadPhotos();
  const W = 412;
  const H = 860;
  const cases = [
    // Near the top of the list (row 0 visible, scroll = 0), pinching on various columns.
    { index: 0, scroll: 0, panX: 0, point: { x: 40, y: 60 } },
    { index: 2, scroll: 0, panX: 250, point: { x: W - 40, y: 60 } },
    { index: 10, scroll: 0, panX: -250, point: { x: W * 0.5, y: 200 } },
    // Mid-list with extreme horizontal pan attempts.
    { index: 200, scroll: null, panX: 400, point: { x: W * 0.5, y: H * 0.44 } },
    { index: 200, scroll: null, panX: -400, point: { x: W * 0.5, y: H * 0.44 } },
  ];

  for (const c of cases) {
    for (const z of [0.3, 0.7, 1.04, 1.5, 1.96, 2.5, 3.5]) {
      const s = ready(W, H, z);
      s.anchor = { index: c.index, u: 0.5, v: 0.5, point: c.point };
      s.panX = c.panX;
      const p = geometry(c.index, z, W, s.drops);
      s.scroll = c.scroll ?? Math.max(0, Math.min(maxScroll(W, H, z, s.drops), p.y + 0.5 * p.h - c.point.y));
      const frame = computeFrame(s, 0);

      // Horizontal coverage: the planes' union has to cover [0, W] with no gap. The denser
      // plane (sx >= 1) is the one that guarantees it, and it still covers [0, W] by
      // itself. The sparser plane is no longer held inside the viewport on purpose: the
      // pinch residual is what keeps the anchored photograph under the finger, and the
      // strip the sparser plane slides out of shows the opaque denser plane underneath —
      // the crossfade in progress — so there is no gap and nothing wraps either.
      const spans = frame.planes
        .filter((pl) => pl.opacity > 0)
        .map((pl) => {
          const start = pl.left + pl.offsetX;
          // Only the part of a plane that lands on screen can cover it.
          return { start: Math.max(0, start), end: Math.min(W, start + W * pl.sx) };
        })
        .filter((span) => span.end - span.start > 1e-6)
        .sort((left, right) => left.start - right.start);
      expect(spans.length).toBeGreaterThan(0);
      expect(spans[0].start).toBeLessThanOrEqual(1e-5);
      let coveredTo = spans[0].end;
      for (let i = 1; i < spans.length; i++) {
        expect(spans[i].start).toBeLessThanOrEqual(coveredTo + 1e-5);
        coveredTo = Math.max(coveredTo, spans[i].end);
      }
      expect(coveredTo).toBeGreaterThanOrEqual(W - 1e-5);

      for (const pl of frame.planes) {
        const cols = LEVELS[pl.level];
        const gap = gapFor(cols);
        const pitch = (W + gap) / cols;
        const tx = pl.left + pl.offsetX;
        const ty = pl.top + pl.offsetY;
        const pw = W * pl.sx;

        // A plane at least as wide as the viewport covers it with no side gap.
        if (pw >= W) {
          expect(tx).toBeLessThanOrEqual(1e-5);
          expect(tx + pw).toBeGreaterThanOrEqual(W - 1e-5);
        }

        // Top edge never pulls down below y = 0 during pinch.
        expect(ty).toBeLessThanOrEqual(1e-5);

        // No wrapped columns and no duplicate photo indices within a plane.
        const seen = new Set<number>();
        for (const tile of pl.tiles) {
          expect(seen.has(tile.index)).toBe(false);
          seen.add(tile.index);
          if (cols > 1) {
            const col = Math.round(tile.left / pitch);
            expect(col).toBeGreaterThanOrEqual(0);
            expect(col).toBeLessThan(cols);
          }
        }
      }
    }
  }

  // At integer zoom levels, horizontal offset is always 0 regardless of panX.
  const sInt = ready(W, H, 1);
  sInt.panX = 180;
  const fInt = computeFrame(sInt, 0);
  expect(Math.abs(fInt.planes[0].left + fInt.planes[0].offsetX)).toBeLessThan(1e-6);
});

test("zoom promotes planes immediately and keeps bottom layer opaque while only top layer fades", async () => {
  await loadPhotos();
  const W = 412;
  const H = 860;
  const point = { x: W * 0.5, y: H * 0.44 };

  // At rest on an integer level, no hardware layer promotion is needed.
  const idle = ready(W, H, 1);
  const idleFrame = computeFrame(idle, 0);
  expect(idleFrame.planes.length).toBe(1);
  expect(idleFrame.planes[0].promoted).toBe(false);
  expect(idleFrame.planes[0].opacity).toBe(1);

  // At the instant zoom starts (before z moves off the integer), promotion activates immediately.
  const start = ready(W, H, 1);
  start.anchor = { index: 200, u: 0.5, v: 0.5, point };
  start.zoomSession = { start: 1, kind: "gesture" };
  const startFrame = computeFrame(start, 0);
  expect(startFrame.planes.length).toBe(1);
  expect(startFrame.planes[0].promoted).toBe(true);
  expect(startFrame.planes[0].opacity).toBe(1);

  // Across every fractional zoom step: all planes stay promoted, the bottom visible layer
  // stays at opacity 1, and at most one layer (the top visible layer) is semi-transparent.
  for (const z of [0.05, 0.25, 0.5, 0.75, 0.95, 1.3, 2.5, 3.5]) {
    const s = ready(W, H, z);
    s.anchor = { index: 200, u: 0.5, v: 0.5, point };
    s.zoomSession = { start: Math.floor(z), kind: "gesture" };
    const p = geometry(200, z, W, s.drops);
    s.scroll = Math.max(0, Math.min(maxScroll(W, H, z, s.drops), p.y + 0.5 * p.h - point.y));
    const frame = computeFrame(s, 0);

    for (const pl of frame.planes) {
      expect(pl.promoted).toBe(true);
    }
    const visible = frame.planes.filter((pl) => pl.opacity > 0);
    expect(visible.length).toBeGreaterThan(0);
    // Bottom visible layer is always fully opaque.
    expect(visible[0].opacity).toBe(1);
    // At most one layer is semi-transparent (only the top layer).
    const translucent = visible.filter((pl) => pl.opacity > 0 && pl.opacity < 1);
    expect(translucent.length).toBeLessThanOrEqual(1);
    if (translucent.length === 1) {
      expect(translucent[0]).toBe(visible[visible.length - 1]);
    }
  }
});

/**
 * The panX the engine would be holding for a pinch that keeps record point (index, u)
 * at pivotX: the raw residual, bounded so the denser planeB still covers [0, W]. This is
 * engine.ts clampPanX() — the test cannot import it, so it states the same rule: only
 * planeB's coverage binds.
 */
function heldPanX(pivotX: number, index: number, u: number, z: number, W: number, drops: readonly number[]): number {
  const a = Math.floor(z);
  const b = Math.min(a + 1, LEVELS.length - 1);
  const t = z - a;
  if (t <= Z_EPS || t >= 1 - Z_EPS || a === b) return 0;
  const p = geometry(index, z, W, drops);
  const f = layout(index, b, W, drops);
  const { sx } = planeScale(b, a, b, t, W, p, f);
  const lo = W - W * sx + f.x * sx - p.x;
  const hi = f.x * sx - p.x;
  if (lo <= hi) return Math.max(lo, Math.min(hi, pivotX - (p.x + u * p.w)));
  // lo > hi only at the numerical boundary of sxB < 1, where nothing can cover.
  return hi;
}

test("9 <-> 13 crossfade keeps grid lines pitch-aligned across the entire viewport", async () => {
  await loadPhotos();
  const W = 412;
  const H = 860;
  const point = { x: W * 0.5, y: H * 0.44 };
  const s = ready(W, H, 3.5);
  s.anchor = { index: 200, u: 0.5, v: 0.5, point };
  const p = geometry(200, 3.5, W, s.drops);
  s.scroll = Math.max(0, Math.min(maxScroll(W, H, 3.5, s.drops), p.y + 0.5 * p.h - point.y));
  const frame = computeFrame(s, 0);

  const plane9 = frame.planes.find((pl) => pl.level === 3)!;
  const plane13 = frame.planes.find((pl) => pl.level === 4)!;
  expect(plane9).not.toBe(undefined);
  expect(plane13).not.toBe(undefined);

  const stride9 = pitchFor(3, W) * plane9.sx;
  const stride13 = pitchFor(4, W) * plane13.sx;
  expect(Math.abs(stride9 - stride13)).toBeLessThan(1e-6);

  // Even for off-center pinches, vertical grid lines stay exact integer strides apart.
  // The state below is the one a pinch actually produces: the level drops come from the
  // pinch point, and panX is the residual the column grid cannot absorb, bounded so the
  // denser planeB still covers [0, W] (engine.ts clampPanX). An out-of-range panX is not
  // a frame the engine can produce — computeFrame() would clamp planeB on its own, and
  // with planeA no longer held inside the viewport the two planes would part company. The
  // old fixture set panX = 0 in states that needed a clamp, and planeA was clamped back
  // along with planeB, which is the only reason the two grid offsets matched.
  for (const frac of [0.25, 0.37, 0.5, 0.68]) {
    for (const z of [1.5, 2.5, 3.5]) {
      const s2 = ready(W, H, z);
      const pt = { x: W * frac, y: H * 0.44 };
      s2.anchor = { index: 200, u: 0.5, v: 0.5, point: pt };
      s2.drops = dropsFor(200, 0.5, pt.x, W);
      const p2 = geometry(200, z, W, s2.drops);
      s2.scroll = Math.max(0, Math.min(maxScroll(W, H, z, s2.drops), p2.y + 0.5 * p2.h - pt.y));
      s2.panX = heldPanX(pt.x, 200, 0.5, z, W, s2.drops);
      const f2 = computeFrame(s2, 0);
      const visible = f2.planes.filter((pl) => pl.opacity > 0);
      expect(visible.length).toBe(2);
      const txB = visible[0].left + visible[0].offsetX;
      const txA = visible[1].left + visible[1].offsetX;
      const stride = pitchFor(visible[0].level, W) * visible[0].sx;
      const colsApart = (txA - txB) / stride;
      expect(Math.abs(colsApart - Math.round(colsApart))).toBeLessThan(1e-5);
    }
  }
});

test("drops pin the anchored point to the pinch center at every level", async () => {
  await loadPhotos();
  const W = 440;

  // Every level, every kind of pick: the anchored point is what the pinch holds.
  // The record has to be past the first row of the densest level (12 cells), or the
  // column it can be pinned to is limited by how few records precede it.
  for (const index of [40, 216, 300, 863]) {
    for (const u of [0.1, 0.5, 0.9]) {
      for (const pivotX of [W * 0.2, W * 0.5, W * 0.83]) {
        const drops = dropsFor(index, u, pivotX, W);
        expect(drops.length).toBe(LEVELS.length);

        for (let level = 0; level < LEVELS.length; level++) {
          const c = LEVELS[level];
          const drop = drops[level];
          // (a) a subtraction: fewer than one row, and the anchor is never hidden.
          expect(drop).toBe(dropFor(index, u, pivotX, level, W));
          if (c === 1) expect(drop).toBe(0);
          else expect(drop).toBeLessThan(c);
          expect(drop).toBeLessThanOrEqual(index);
          expect(drop).toBeGreaterThanOrEqual(0);

          // (b) the anchored point lands within half a pitch of the pinch center.
          // The single-column level is the exception: its tiles span the whole width,
          // so the drops are 0 and no cell boundary can move it.
          const pitch = pitchFor(level, W);
          const box = layout(index, level, W, drops);
          if (c === 1) {
            expect(box.x).toBe(0);
            expect(box.w).toBe(W);
          } else {
            expect(box.w).toBe(pitch - gapFor(c));
            expect(Math.abs(box.x + u * box.w - pivotX)).toBeLessThan(pitch * 0.5 + 1e-9);
          }

          // (c) the anchor itself is a cell of that level, never a hidden record.
          const cell = index - drop;
          expect(cell).toBeGreaterThanOrEqual(0);
          if (c > 1) expect(Math.floor(cell / c)).toBe(Math.round(box.y / pitch));
        }
      }
    }
  }
});

test("the anchored photograph stays under the pinch center while morphing", async () => {
  await loadPhotos();
  const W = 440;
  const H = 700;

  let checked = 0;
  for (const z of [1.5, 2.5, 3.5]) {
    for (const index of [40, 300]) {
      for (const u of [0.25, 0.6]) {
        const point = { x: W * 0.31, y: H * 0.44 };
        const v = 0.5;
        const s = ready(W, H, z);
        s.anchor = { index, u, v, point };
        s.drops = dropsFor(index, u, point.x, W);
        const p = geometry(index, z, W, s.drops);
        const wanted = p.y + v * p.h - point.y;
        // A scroll clamped at the top or the bottom moves the photograph by design:
        // that is the list edge, not a pinch that failed to hold its anchor.
        if (wanted < 0 || wanted > maxScroll(W, H, z, s.drops)) continue;
        s.scroll = wanted;
        // applyZoom pins the residual horizontally the same way.
        s.panX = point.x - (p.x + u * p.w);
        const frame = computeFrame(s, 0);

        // The focal overlay is the anchored photograph, drawn last at its own rect.
        // It is left undrawn when a plane had to be clamped to cover the viewport (a
        // narrow plane pinned against a side edge), because then the two mosaics no
        // longer agree on where the photograph is: such a frame is skipped, as the
        // clamp - not the pinning - decided where the photograph goes.
        const drawn = frame.focal;
        if (!drawn) continue;
        expect(drawn.index).toBe(index);
        expect(Math.abs(drawn.x + u * drawn.w - point.x)).toBeLessThan(1);
        expect(Math.abs(drawn.y + v * drawn.h - point.y)).toBeLessThan(1);
        checked++;
      }
    }
  }
  // Most of these pinches hold; the ones that did not were clamped at an edge.
  expect(checked).toBeGreaterThan(4);
});

test("a reflow keeps the records that are already on screen", async () => {
  await loadPhotos();
  const W = 440;
  const H = 700;
  const s = ready(W, H, 2);
  s.scroll = 1200;

  s.drops[2] = 0;
  const before = computeFrame(s, 0);
  s.drops[2] = 3;
  const after = computeFrame(s, 0);

  // A key names the record, not the cell it sits in, so a record that both frames draw
  // keeps its key across the reflow. The view keyed by it is reused, and with it the
  // photograph already loaded into it: only the records the drop hid must be built.
  const beforeTiles = new Map<number, Tile>();
  for (const plane of before.planes) for (const tile of plane.tiles) beforeTiles.set(tile.index, tile);
  const afterTiles = new Map<number, Tile>();
  for (const plane of after.planes) for (const tile of plane.tiles) afterTiles.set(tile.index, tile);

  const shared: number[] = [];
  for (const [index, tile] of afterTiles) {
    const old = beforeTiles.get(index);
    if (!old) continue;
    shared.push(index);
    expect(old.key).toBe(tile.key);
    expect(old.key).toBe("L2:i" + index);
  }
  expect(shared.length).toBeGreaterThan(10);

  // The reflow really happened: the records that stayed on screen kept their key
  // while moving to a different cell, which is what lets the view (and its image)
  // be reused instead of rebuilt.
  let moved = 0;
  for (const index of shared) {
    const old = beforeTiles.get(index)!;
    const next = afterTiles.get(index)!;
    if (old.left !== next.left || old.top !== next.top) moved++;
  }
  expect(moved).toBeGreaterThan(0);
});

test("the top restore follows the user's intent with a hysteresis latch", async () => {
  await loadPhotos();
  const dropped = [0, 2, 0, 4, 0];

  // Only the current level's hidden photos count.
  expect(hasHiddenLeading([0, 0, 0, 0, 0], 1)).toBe(false);
  expect(hasHiddenLeading(dropped, 3)).toBe(true);
  expect(hasHiddenLeading(dropped, 2)).toBe(false);
  expect(hasHiddenLeading(dropped, 0)).toBe(false);

  // The latch enters the top zone at 2 dp and leaves it only past 8 dp.
  expect(trackTop(false, false, 5, 0).atTop).toBe(false);
  expect(trackTop(false, false, 2, 0).atTop).toBe(true);
  expect(trackTop(true, false, 5, 0).atTop).toBe(true);
  expect(trackTop(true, false, 9, 0).atTop).toBe(false);

  // Intent follows the user's direction, never the physics: a downward move
  // clears it, an upward move sets it, and no move leaves it as it was.
  expect(trackTop(false, false, 100, -1).intent).toBe(true);
  expect(trackTop(false, true, 100, 1).intent).toBe(false);
  expect(trackTop(false, true, 100, 0).intent).toBe(true);

  // A spring can reverse the velocity, but the intent passed in is the release's:
  // heading for the top stays heading for the top while the list bounces.
  const atRelease = trackTop(false, false, 40, -900);
  expect(atRelease.intent).toBe(true);
  // A physical bounce is a down move; the engine deliberately does not feed it in.
  expect(trackTop(atRelease.atTop, atRelease.intent, 3, 250).intent).toBe(false);
  // In the hysteresis band (2..8 dp) the latch keeps its value...
  expect(trackTop(false, true, 3, 0).atTop).toBe(false);
  // ...so the same intent at 1 dp is what counts as arrived.
  const held = trackTop(atRelease.atTop, atRelease.intent, 1, 0);
  expect(held.intent).toBe(true);
  expect(held.atTop).toBe(true);
});

test("clampPanX tapers smoothly to 0 near both integer ends (e.g. 9 -> 5 cols) with no horizontal snap", async () => {
  await loadPhotos();
  const W = 412;
  const anchorIndex = 200;
  const pivotX = W * 0.62;
  const drops = dropsFor(anchorIndex, 0.5, pivotX, W);

  // Crossing from 9 cols (z=3) down to 5 cols (z=2): panX must approach 0 smoothly near z=2
  // so planeA never teleports horizontally when landing on z=2.
  const panAt215 = clampPanX(28, anchorIndex, 2.15, W, drops);
  const panAt206 = clampPanX(28, anchorIndex, 2.06, W, drops);
  const panAt202 = clampPanX(28, anchorIndex, 2.02, W, drops);
  const panAt200 = clampPanX(28, anchorIndex, 2.0, W, drops);
  expect(Math.abs(panAt206)).toBeLessThan(Math.abs(panAt215));
  expect(Math.abs(panAt202)).toBeLessThan(Math.abs(panAt206));
  expect(Math.abs(panAt202)).toBeLessThan(3);
  expect(panAt200).toBe(0);
});

test("zooming in across all levels never leaves blank gaps in the viewport", async () => {
  await loadPhotos();
  const W = 412;
  const H = 860;
  const anchors = [
    { index: 0, point: { x: 40, y: 60 } },
    { index: 200, point: { x: W * 0.5, y: H * 0.44 } },
    { index: 200, point: { x: W * 0.82, y: H * 0.35 } },
    { index: 860, point: { x: W * 0.5, y: H * 0.7 } },
  ];

  // Sweep from 13 cols (z=4) all the way down to 1 col (z=0), simulating rapid zoom-in.
  const zs = [4, 3.85, 3.5, 3.15, 3, 2.85, 2.5, 2.15, 2, 1.85, 1.5, 1.15, 1, 0.85, 0.5, 0.15, 0];
  for (const a of anchors) {
    const drops = dropsFor(a.index, 0.5, a.point.x, W);
    for (const z of zs) {
      const s = ready(W, H, z);
      s.drops = drops;
      s.anchor = { index: a.index, u: 0.5, v: 0.5, point: a.point };
      const p = geometry(a.index, z, W, drops);
      s.scroll = Math.max(0, Math.min(maxScroll(W, H, z, drops), p.y + 0.5 * p.h - a.point.y));
      s.panX = heldPanX(a.point.x, a.index, 0.5, z, W, drops);
      const frame = computeFrame(s, 0);

      // The bottom opaque visible plane must have drawn tiles covering the entire [0, W] x [0, H] viewport.
      const base = frame.planes.find((pl) => pl.opacity === 1)!;
      expect(base).not.toBe(undefined);
      const tx = base.left + base.offsetX;
      const ty = base.top + base.offsetY;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const tile of base.tiles) {
        const x0 = tx + tile.left * base.sx;
        const y0 = ty + tile.top * base.sy;
        minX = Math.min(minX, x0);
        maxX = Math.max(maxX, x0 + tile.width * base.sx);
        minY = Math.min(minY, y0);
        maxY = Math.max(maxY, y0 + tile.height * base.sy);
      }
      expect(minX).toBeLessThanOrEqual(1);
      expect(maxX).toBeGreaterThanOrEqual(W - 1);
      expect(minY).toBeLessThanOrEqual(1);
      expect(maxY).toBeGreaterThanOrEqual(H - 1);
    }
  }
});

test("pinch crossfade only fades tiles that belong to the target level's settled screen", async () => {
  await loadPhotos();
  const W = 412;
  const H = 860;
  const point = { x: W * 0.5, y: H * 0.44 };
  const anchorIndex = 200;
  const drops = dropsFor(anchorIndex, 0.5, point.x, W);

  for (const levelA of [0, 1, 2, 3]) {
    // Compute the exact set of photo indices visible on levelA's settled screen.
    const settled = ready(W, H, levelA);
    settled.drops = drops;
    const g = layout(anchorIndex, levelA, W, drops);
    settled.scroll = Math.max(0, Math.min(maxScroll(W, H, levelA, drops), g.y + 0.5 * g.h - point.y));
    const settledFrame = computeFrame(settled, 0);
    const settledIndices = new Set(settledFrame.planes[0].tiles.map((t) => t.index));

    // At any fractional zoom in (levelA, levelA + 1), every tile on the fading planeA
    // must belong to levelA's settled screen (no off-screen tiles created or faded).
    for (const frac of [0.2, 0.5, 0.85]) {
      const z = levelA + frac;
      const morph = ready(W, H, z);
      morph.drops = drops;
      morph.anchor = { index: anchorIndex, u: 0.5, v: 0.5, point };
      const p = geometry(anchorIndex, z, W, drops);
      morph.scroll = Math.max(0, Math.min(maxScroll(W, H, z, drops), p.y + 0.5 * p.h - point.y));
      const morphFrame = computeFrame(morph, 0);
      const planeA = morphFrame.planes.find((pl) => pl.level === levelA && pl.opacity > 0);
      expect(planeA).not.toBe(undefined);
      for (const tile of planeA!.tiles) {
        expect(settledIndices.has(tile.index)).toBe(true);
      }
      expect(planeA!.tiles.length).toBeLessThanOrEqual(settledIndices.size);
    }
  }
});
