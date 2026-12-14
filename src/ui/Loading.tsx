// The overlay covering the grid until the photographs are measured.

import { Text, token, View } from "nsh";
import { langSignal, readySignal } from "../grid/engine";
import { strings } from "../i18n";

export function Loading() {
  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        alignItems: "center",
        justifyContent: "center",
        flexDirection: "row",
        gap: 10,
        backgroundColor: token("paper"),
        pointerEvents: "none",
        display: readySignal() ? "none" : "flex",
        opacity: readySignal() ? 0 : 1,
        transitionProperty: "opacity",
        transitionDuration: 250,
      }}
    >
      <View
        style={{
          width: 14,
          height: 14,
          borderRadius: 7,
          borderWidth: 1.5,
          borderColor: token("spinner-track"),
          borderTopColor: token("spinner"),
          animationName: readySignal() ? "none" : "spin",
          animationDuration: "0.9s",
          animationTimingFunction: "linear",
          animationIterationCount: "infinite",
        }}
      />
      <Text style={{ fontSize: 13, color: token("text-loading") }}>{strings(langSignal()).loading}</Text>
    </View>
  );
}
