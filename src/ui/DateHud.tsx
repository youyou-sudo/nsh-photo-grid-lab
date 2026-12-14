// The floating date pill over the grid; isolated in its own fixed-size hardware layer
// so date text updates never trigger measure/layout on the main photo grid tree.

import { Text, token, View } from "nsh";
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
        backgroundColor: token("glass-hud"),
        borderWidth: 1,
        borderColor: token("hairline-pill"),
        boxShadow: "0 3px 16px " + token("shadow-hud"),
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
          color: token("ink"),
        }}
      >
        {hudSignal().dateText}
      </Text>
    </View>
  );
}
