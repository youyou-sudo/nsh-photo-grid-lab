// The floating date pill over the grid; tapping it opens the date navigator.
// Isolated in its own fixed-size hardware layer so date text updates never
// trigger measure/layout on the main photo grid tree.

import { Text, View, token } from "nsh";
import { Button } from "nsh/base";
import { hudSignal, langSignal } from "../grid/engine";
import { chromeMs } from "../motion/transitions";
import { strings } from "../i18n";
import { DatePicker, datePanelSignal } from "./DatePicker";

export function DateHud() {
  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        pointerEvents: "box-none",
      }}
    >
      <Button
        onPress={() => datePanelSignal.set(!datePanelSignal())}
        focusable
        accessibilityLabel={strings(langSignal()).datePicker}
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
          borderWidth: 1,
          borderColor: token("hairline-pill"),
          backgroundColor: token("glass-hud"),
          boxShadow: "0 3px 16px " + token("shadow-hud"),
          opacity: hudSignal().morphing ? 0 : 1,
          transform: [{ perspective: 1000 }, { translateY: hudSignal().morphing ? -5 : 0 }],
          backfaceVisibility: "hidden",
          transitionProperty: "opacity, transform",
          transitionDuration: chromeMs(200),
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
      </Button>
      <If when={datePanelSignal()}>
        <DatePicker />
      </If>
    </View>
  );
}
