// The floating date pill over the grid; it hides while the grid morphs.

import { Text, View } from "nsh";
import { hudSignal } from "../grid/engine";

export function DateHud() {
  return (
    <View
      style={{
        position: "absolute",
        top: 13,
        left: 16,
        paddingTop: 8,
        paddingBottom: 9,
        paddingLeft: 13,
        paddingRight: 13,
        borderRadius: 20,
        backgroundColor: "rgba(255,255,255,0.84)",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,0.72)",
        boxShadow: "0 3px 16px rgba(17,17,17,0.031)",
        pointerEvents: "none",
        opacity: hudSignal().morphing ? 0 : 1,
        transform: [{ translateY: hudSignal().morphing ? -5 : 0 }],
        transitionProperty: "opacity, transform",
        transitionDuration: 200,
      }}
    >
      <Text style={{ fontSize: 13, fontWeight: 600, letterSpacing: -0.2, color: "#17191e" }}>
        {hudSignal().dateText}
      </Text>
    </View>
  );
}
