// The app surface: header, the gesture viewport and the chrome over it.

import { platform, safeAreaInsets, Text, token, View } from "nsh";
import { DateHud } from "./DateHud";
import { GestureHint } from "./GestureHint";
import { Header } from "./Header";
import { HomeIndicator } from "./HomeIndicator";
import { Loading } from "./Loading";
import { Shade } from "./Shade";
import { ZoomDock } from "./ZoomDock";
import { Grid } from "../grid/Grid";
import { announceSignal, emptySignal, engine, langSignal } from "../grid/engine";
import { PerformanceOverlay } from "../debug/PerformanceOverlay";
import { PhotoViewer } from "./PhotoViewer";
import { strings } from "../i18n";

/** The prototype's media query: each bottom offset lifted by the safe area. */
function bottomOffset(base: number, inset: number, extra: number): number {
  return Math.max(base, inset + extra);
}

/** The gesture surface: the mosaic, the date pill and the loading overlay. */
function Viewport() {
  return (
    <View
      ref={engine.attachMeasure}
      style={{ flex: 1, position: "relative", overflow: "hidden", backgroundColor: token("paper") }}
      onLayout={(e) => {
        engine.setViewport(e.bounds.size.width, e.bounds.size.height);
        engine.measureNow();
      }}
      onStartShouldSetResponder={() => true}
      onResponderGrant={() => true}
      onResponderTerminationRequest={() => false}
      onTouchStart={engine.touchStart}
      onTouchMove={engine.touchMove}
      onTouchEnd={engine.touchEnd}
      onTouchCancel={engine.touchCancel}
      onWheel={engine.onWheel}
      onPinch={engine.onPinch}
      role="image"
      accessibilityLabel={strings(langSignal()).viewport}
    >
      <Grid />
      <Loading />
    </View>
  );
}

/** Announces the density as it changes. */
function LiveRegion() {
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ position: "absolute", left: -1000, top: 0, width: 1, height: 1, overflow: "hidden" }}
    >
      <Text>{announceSignal()}</Text>
    </View>
  );
}

/** The whole app inside its surface. */
export function Surface() {
  engine.start();
  const insets = safeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: token("paper") }}>
      <View style={{ flex: 1, backgroundColor: token("paper"), paddingTop: insets().top }}>
        <Header />
        <View style={{ flex: 1, position: "relative" }}>
          <Viewport />
          <Shade />
          <GestureHint bottom={bottomOffset(98, insets().bottom, 81)} />
          <ZoomDock bottom={bottomOffset(34, insets().bottom, 17)} />
          <HomeIndicator bottom={bottomOffset(11, insets().bottom, 0)} />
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
            <DateHud />
          </View>
          <If when={emptySignal()}>
            <View
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
                alignItems: "center",
                justifyContent: "center",
                pointerEvents: "none",
              }}
            >
              <Text style={{ fontSize: 13, color: token("text-muted") }}>
                {strings(langSignal()).empty}
              </Text>
            </View>
          </If>
          <PhotoViewer />
          <LiveRegion />
          <PerformanceOverlay />
        </View>
      </View>
    </View>
  );
}

/** The phone-shaped surface on a desktop, the whole screen on a phone. */
export function Frame(props: { children?: import("nsh").JSX.Element }) {
  if (!platform.desktop) return <View style={{ flex: 1, backgroundColor: token("paper") }}>{props.children}</View>;
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: token("backdrop"),
        alignItems: "center",
        justifyContent: "center",
        paddingTop: 22,
        paddingBottom: 14,
        paddingLeft: 16,
        paddingRight: 16,
        gap: 13,
      }}
    >
      <View
        style={{
          width: "100%",
          maxWidth: 440,
          flex: 1,
          maxHeight: 908,
          borderRadius: 26,
          overflow: "hidden",
          backgroundColor: token("paper"),
          boxShadow:
            "0 16px 55px " + token("shadow-frame") + ", 0 1px 0 " + token("frame-highlight"),
        }}
      >
        {props.children}
      </View>
      <Text
        style={{
          fontSize: 11,
          color: token("text-help"),
          letterSpacing: 0.08,
          lineHeight: 20,
          textAlign: "center",
        }}
      >
        {strings(langSignal()).help}
      </Text>
    </View>
  );
}

