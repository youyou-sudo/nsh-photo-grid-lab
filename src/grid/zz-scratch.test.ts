// TEMPORARY diagnostic: what a pinch draws at the list's edges. Delete after reading.

import { test } from "nsh/test";
import { computeFrame } from "./frame";
import { createState } from "./state";
import { geometry, maxScroll } from "./layout";
import { loadPhotos } from "./photos";
import { LEVELS, gapFor } from "./constants";

test("scratch: pinch edges", async () => {
  await loadPhotos();
  const W = 412;
  const H = 860;
  const point = { x: W * 0.5, y: H * 0.44 };
  const lines: string[] = [];
  for (const z of [0.3, 0.6, 0.9, 1.1, 1.3, 1.5, 1.7, 1.9, 2.3, 2.6, 2.9, 3.5]) {
    const s = createState();
    s.W = W;
    s.H = H;
    s.z = z;
    s.ready = true;
    s.anchor = { index: 200, u: 0.5, v: 0.5, point };
    const p = geometry(200, z, W, s.drops);
    s.panX = point.x - p.x - 0.5 * p.w;
    s.scroll = Math.max(0, Math.min(maxScroll(W, H, z, s.drops), p.y + 0.5 * p.h - point.y));
    const f = computeFrame(s, 0);
    for (const pl of f.planes) {
      const c = LEVELS[pl.level];
      const gap = gapFor(c);
      const pitch = (W + gap) / c;
      const tx = pl.left + pl.offsetX;
      const ty = pl.top + pl.offsetY;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let wrap = 0;
      let off = 0;
      for (const t of pl.tiles) {
        const x = tx + t.left * pl.sx;
        const y = ty + t.top * pl.sy;
        const w = t.width * pl.sx;
        const h = t.height * pl.sy;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x + w);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y + h);
        if (c > 1) {
          const col = Math.round(t.left / pitch);
          if (col < 0 || col >= c) wrap++;
        }
        if (x < -0.01 || x + w > W + 0.01 || y < -0.01 || y + h > H + 0.01) off++;
      }
      const edgeL = tx;
      const edgeR = tx + (c > 1 ? (c * pitch - gap) * pl.sx : W * pl.sx);
      lines.push(
        "z=" + z + " L" + pl.level + " c=" + c + " a=" + pl.opacity.toFixed(2)
        + " sx=" + pl.sx.toFixed(3) + " sy=" + pl.sy.toFixed(3)
        + " listX:[" + edgeL.toFixed(1) + "," + edgeR.toFixed(1) + "]"
        + " listTop=" + ty.toFixed(1)
        + " drawnX:[" + minX.toFixed(1) + "," + maxX.toFixed(1) + "]"
        + " drawnY:[" + minY.toFixed(1) + "," + maxY.toFixed(1) + "]"
        + " tiles=" + pl.tiles.length + " wrap=" + wrap + " partlyOffscreen=" + off,
      );
    }
  }
  throw new Error("\n" + lines.join("\n"));
});
