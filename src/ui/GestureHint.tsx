// The one-time gesture hint above the dock.

import { Text, View } from "nsh";
import { hintSignal, langSignal } from "../grid/engine";
import { strings } from "../i18n";

export function GestureHint(props: { bottom: number }) {
  return (
    <View
      style={{
        position: "absolute",
        bottom: props.bottom,
        left: 0,
        right: 0,
        alignItems: "center",
        pointerEvents: "none",
        opacity: hintSignal() ? 1 : 0,
        transform: [{ translateY: hintSignal() ? 0 : 5 }],
        transitionProperty: "opacity, transform",
        transitionDuration: 450,
      }}
    >
      <View
        style={{
          paddingTop: 7,
          paddingBottom: 7,
          paddingLeft: 12,
          paddingRight: 12,
          borderRadius: 18,
          backgroundColor: "rgba(255,255,255,0.76)",
        }}
      >
        <Text style={{ fontSize: 11, color: "#62656c" }}>{strings(langSignal()).hint}</Text>
      </View>
    </View>
  );
}
