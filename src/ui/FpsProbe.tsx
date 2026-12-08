// A small readout of what the platform's performance monitor reports, shown only
// while it measures (`nsh run --fps`, `NSH_FPS=1` or `setFpsEnabled(true)`).

import { Text, View, View as Box, fpsEnabled, perfStats, platform } from "nsh";
import { cadenceSignal, frameCostSignal, readySignal } from "../grid/engine";
import { photos } from "../grid/photos";

function row(label: string, value: string) {
  return (
    <View style={{ flexDirection: "row", gap: 6 }}>
      <Text style={{ fontSize: 10, color: "#9a9a94", width: 52 }}>{label}</Text>
      <Text style={{ fontSize: 10, color: "#17191e" }}>{value}</Text>
    </View>
  );
}

/** The monitor's last second, over the app. Nothing at all when it is off. */
export function FpsProbe() {
  if (!readySignal()) return null;
  const stats = fpsEnabled() ? perfStats() : null;
  const memory = stats === null || stats.memory === null ? "n/a" : (stats.memory / 1048576).toFixed(0) + " MB";
  const cadence = cadenceSignal();
  // NSH shows its own panel on macOS and Linux; this is for the platforms it does not.
  const overPanel = platform.os === "macos" || platform.os === "linux";
  return (
    <View
      style={{
        position: "absolute",
        left: 8,
        top: 8,
        paddingTop: 6,
        paddingBottom: 6,
        paddingLeft: 8,
        paddingRight: 8,
        borderRadius: 7,
        backgroundColor: overPanel ? "rgba(255,255,255,0.75)" : "rgba(248,247,244,0.92)",
        borderWidth: 1,
        borderColor: "#e2e0da",
        pointerEvents: "none",
        gap: 1,
      }}
    >
      {row("rAF", cadence.fps.toFixed(1) + " fps")}
      {row("gap", cadence.gap.toFixed(2) + " ms")}
      {row("late", (cadence.late * 100).toFixed(0) + "% of " + cadence.hz.toFixed(0) + " Hz")}
      {row("js", frameCostSignal().toFixed(2) + " ms")}
      {row("photos", String(photos.length))}
      {stats === null ? null : row("fps", stats.fps.toFixed(1) + " / " + (stats.refreshRate === null ? "?" : stats.refreshRate.toFixed(0)) + " Hz")}
      {stats === null ? null : row("dropped", (stats.dropped * 100).toFixed(1) + "%")}
      {stats === null ? null : row("memory", memory)}
    </View>
  );
}
