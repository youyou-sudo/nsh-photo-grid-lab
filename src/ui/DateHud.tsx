// The floating date pill over the grid; isolated in its own fixed-size hardware layer
// so date text updates never trigger measure/layout on the main photo grid tree.

import { Text, View } from "nsh";
import { hudSignal } from "../grid/engine";

export function DateHud() {
  return (
    <View
      style={{
        position: "absolute",
        top: 13,
        left: 16,
        width: 118,
        height: 34,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 20,
        overflow: "hidden",
        backgroundColor: "rgba(255,255,255,0.84)",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,0.72)",
        boxShadow: "0 3px 16px rgba(17,17,17,0.031)",
        pointerEvents: "none",
        opacity: hudSignal().morphing ? 0 : 1,
        transform: [{ perspective: 1000 }, { translateY: hudSignal().morphing ? -5 : 0 }],
        backfaceVisibility: "hidden",
        transitionProperty: "opacity, transform",
        transitionDuration: 200,
      }}
    >
      <Text
        style={{
          width: 102,
          height: 18,
          lineHeight: 18,
          textAlign: "center",
          fontSize: 13,
          fontWeight: 600,
          letterSpacing: -0.2,
          fontVariant: ["tabular-nums"],
          color: "#17191e",
        }}
      >
        {hudSignal().dateText}
      </Text>
    </View>
  );
}
