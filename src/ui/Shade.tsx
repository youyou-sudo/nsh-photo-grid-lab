// The gradient that fades the grid's bottom edge into the paper.
//
// Here the literals stay: token("paper") only gives us `#rrggbbaa`, and these
// stops are written as `rgba(r,g,b,a)` built from an RGB triple. Writing them
// from the token would mean 8-digit-hex stops (`#f8f7f400`, …), which nsh's
// gradient parser is documented to take as CSS colors but no doc sample shows
// spelled that way, and the app was not run to confirm it — so the gradient is
// left exactly as it renders today, to be collapsed onto token("paper") once
// 8-digit-hex stops are confirmed on every platform. `PAPER` is the RGB triple
// of the theme's `paper` (`#f8f7f4`).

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
