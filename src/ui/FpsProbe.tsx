// The probe over the grid: four numbers, refreshed four times a second.
//
// It reads one signal that the engine writes on a 250 ms timer, so its text is never
// rebuilt on a frame. It is drawn opaque and dark on purpose: the first version was
// paper-coloured at 10 pt over a paper-coloured photo wall, which is to say invisible
// on the phones it was written for.
//
// Every signal is read where it is used, inside the style or the child that shows it,
// as every other view in this app does. This one used to keep `readySignal()` in a
// guard that returned null, and its numbers in a local: nothing about it was tracked,
// so it was never woken again and never drew at all.

import { Text, View, type TransformStep } from "nsh";
import { perfSignal, readySignal } from "../grid/engine";

const LABEL = "#b9bcc4";
const VALUE = "#ffffff";
const LAYER_PROMOTE: TransformStep[] = [{ perspective: 1000 }, { translateX: 0 }];

function row(label: string, value: string) {
  return (
    <View style={{ flexDirection: "row", gap: 6, height: 14, alignItems: "center" }}>
      <Text style={{ fontSize: 11, lineHeight: 14, color: LABEL, width: 44, height: 14 }}>{label}</Text>
      <Text
        style={{
          fontSize: 11,
          lineHeight: 14,
          color: VALUE,
          width: 68,
          height: 14,
          fontVariant: ["tabular-nums"],
        }}
      >
        {value}
      </Text>
    </View>
  );
}

/** The engine's own numbers, isolated in a fixed-size hardware layer over the grid. */
export function FpsProbe() {
  return (
    <View
      style={{
        position: "absolute",
        left: 8,
        top: 8,
        width: 134,
        height: 84,
        overflow: "hidden",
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
        opacity: readySignal() ? 1 : 0,
        transform: LAYER_PROMOTE,
        backfaceVisibility: "hidden",
      }}
    >
      {row("fps", perfSignal().fps.toFixed(0))}
      {row("js", perfSignal().js.toFixed(1) + " ms")}
      {row("late", perfSignal().lateCount + " / " + (perfSignal().late * 100).toFixed(0) + "%")}
      {row("tiles", String(perfSignal().tiles))}
      {row("hz", perfSignal().hz.toFixed(0))}
    </View>
  );
}
