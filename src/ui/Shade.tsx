// The gradient that fades the grid's bottom edge into the paper.

import { View } from "nsh";

const PAPER = "248,247,244";

export function Shade() {
  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: 124,
        pointerEvents: "none",
        backgroundImage:
          "linear-gradient(to bottom, rgba(" + PAPER + ",0), rgba(" + PAPER + ",0.2) 35%, rgba(" + PAPER + ",0.85))",
      }}
    />
  );
}
