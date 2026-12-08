// The probe over the grid: four numbers, refreshed four times a second.
//
// It reads one signal that the engine writes on a 250 ms timer, so its text is never
// rebuilt on a frame. It is drawn opaque and dark on purpose: the first version was
// paper-coloured at 10 pt over a paper-coloured photo wall, which is to say invisible
// on the phones it was written for.

import { Text, View, fpsEnabled, perfStats } from "nsh";
import { perfSignal, readySignal } from "../grid/engine";

const LABEL = "#b9bcc4";
const VALUE = "#ffffff";

function row(label: string, value: string) {
  return (
    <View style={{ flexDirection: "row", gap: 6 }}>
      <Text style={{ fontSize: 11, color: LABEL, width: 44 }}>{label}</Text>
      <Text style={{ fontSize: 11, color: VALUE, fontVariant: ["tabular-nums"] }}>{value}</Text>
    </View>
  );
}

/** The engine's own numbers, plus the platform's where it has a monitor. */
export function FpsProbe() {
  if (!readySignal()) return null;
  const p = perfSignal();
  const stats = fpsEnabled() ? perfStats() : null;
  return (
    <View
      style={{
        position: "absolute",
        left: 8,
        top: 8,
        // Above the grid, the date pill, the shade and the loading overlay alike.
        zIndex: 9999,
        paddingTop: 5,
        paddingBottom: 5,
        paddingLeft: 8,
        paddingRight: 8,
        borderRadius: 6,
        backgroundColor: "rgba(16,17,20,0.82)",
        pointerEvents: "none",
        gap: 1,
      }}
    >
      {row("fps", p.fps.toFixed(0))}
      {row("js", p.js.toFixed(1) + " ms")}
      {row("late", p.lateCount + " / " + (p.late * 100).toFixed(0) + "%")}
      {row("tiles", String(p.tiles))}
      {row("hz", p.hz.toFixed(0))}
      {stats === null ? null : row("host", stats.fps.toFixed(0) + " fps")}
    </View>
  );
}
