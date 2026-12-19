// The title, the summary row, the demo pill and the language toggle.

import { Text, View, token } from "nsh";
import { Button } from "nsh/base";
import { engine, hudSignal, langSignal, playingSignal } from "../grid/engine";
import { currentMotionPolicy } from "../motion/policy";
import { strings } from "../i18n";

/** The play triangle (or the stop square) beside the demo label. */
function PlayIcon() {
  return (
    <If
      when={playingSignal()}
      else={
        <View
          style={{
            width: 0,
            height: 0,
            borderTopWidth: 6,
            borderBottomWidth: 6,
            borderLeftWidth: 10,
            borderTopColor: "transparent",
            borderBottomColor: "transparent",
            borderLeftColor: token("ink"),
          }}
        />
      }
    >
      <View style={{ width: 9, height: 9, borderRadius: 1, backgroundColor: token("brand") }} />
    </If>
  );
}

function DemoButton() {
  // The demo is automatic playback, so reduced motion turns it off.
  const allowed = currentMotionPolicy().autoDemo;
  return (
    <Button
      onPress={() => engine.demo()}
      disabled={!allowed}
      focusable
      accessibilityLabel={strings(langSignal()).demo}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        marginTop: 7,
        paddingTop: 11,
        paddingBottom: 11,
        paddingLeft: 14,
        paddingRight: 14,
        borderRadius: 25,
        borderWidth: 1,
        borderColor: token("thumb"),
        backgroundColor: token("glass-pill"),
        boxShadow: "0 3px 12px " + token("shadow-pill"),
        transitionProperty: "transform",
        transitionDuration: 180,
        opacity: allowed ? 1 : 0.35,
      }}
      activeStyle={{ transform: [{ scaleX: 0.96 }, { scaleY: 0.96 }] }}
    >
      <PlayIcon />
      <Text
        style={{
          fontSize: 13,
          fontWeight: 500,
          color: playingSignal() ? token("brand") : token("ink"),
        }}
      >
        {playingSignal() ? strings(langSignal()).stop : strings(langSignal()).play}
      </Text>
    </Button>
  );
}

function LangToggle() {
  return (
    <Button
      onPress={() => engine.toggleLang()}
      focusable
      accessibilityLabel={langSignal() === "zh" ? "Switch to English" : "切换到中文"}
      style={{ paddingTop: 4, paddingBottom: 4, paddingLeft: 6, paddingRight: 6 }}
    >
      <Text style={{ fontSize: 12, fontWeight: 500, color: token("text-muted") }}>
        {langSignal() === "zh" ? "EN" : "中文"}
      </Text>
    </Button>
  );
}

export function Header() {
  return (
    <View
      style={{
        height: 106,
        paddingTop: 14,
        paddingBottom: 17,
        paddingLeft: 22,
        paddingRight: 22,
        flexDirection: "row",
        alignItems: "flex-start",
        justifyContent: "space-between",
      }}
    >
      <View>
        <Text
          role="header"
          style={{
            fontSize: 34,
            lineHeight: 39,
            letterSpacing: -1.3,
            fontWeight: 600,
            color: token("ink"),
            marginBottom: 6,
          }}
        >
          {strings(langSignal()).heading}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
          <Text style={{ fontSize: 13, color: token("text-muted"), letterSpacing: 0.05 }}>
            {strings(langSignal()).count}
          </Text>
          <View style={{ width: 2, height: 2, borderRadius: 1, backgroundColor: token("dot") }} />
          <Text style={{ fontSize: 13, color: token("text-muted"), letterSpacing: 0.05, width: 100 }}>
            {strings(langSignal()).density(hudSignal().columns)}
          </Text>
        </View>
      </View>
      <View style={{ alignItems: "flex-end", gap: 2 }}>
        <DemoButton />
        <LangToggle />
      </View>
    </View>
  );
}
