// The decorative home indicator.

import { token, View } from "nsh";

export function HomeIndicator(props: { bottom: number }) {
  return (
    <View
      style={{
        position: "absolute",
        bottom: props.bottom,
        left: 0,
        right: 0,
        alignItems: "center",
        pointerEvents: "none",
      }}
    >
      <View style={{ width: 124, height: 5, borderRadius: 10, backgroundColor: token("ink-strong") }} />
    </View>
  );
}
