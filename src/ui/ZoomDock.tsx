// The zoom dock: the two step buttons and the density slider between them.

import { Text, View } from "nsh";
import { Slider } from "nsh/base";
import { engine, hudSignal, langSignal, zoomFillScale, zoomValueSignal } from "../grid/engine";
import { strings } from "../i18n";

const ICON = "#33363c";

function StepButton(props: { cross: boolean; disabled: boolean; label: string; onPress: () => void }) {
  return (
    <View
      onPress={props.onPress}
      disabled={props.disabled}
      role="button"
      focusable
      accessibilityLabel={props.label}
      style={{
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: "center",
        justifyContent: "center",
        opacity: props.disabled ? 0.27 : 1,
        transitionProperty: "opacity",
        transitionDuration: 180,
      }}
    >
      <View style={{ width: 19, height: 19, alignItems: "center", justifyContent: "center" }}>
        <View
          style={{ position: "absolute", width: 14, height: 1.6, borderRadius: 1, backgroundColor: ICON }}
        />
        <If when={props.cross}>
          <View
            style={{ position: "absolute", width: 1.6, height: 14, borderRadius: 1, backgroundColor: ICON }}
          />
        </If>
      </View>
    </View>
  );
}

export function ZoomDock(props: { bottom: number }) {
  return (
    <View
      role="group"
      accessibilityLabel={strings(langSignal()).dock}
      style={{
        position: "absolute",
        bottom: props.bottom,
        left: 0,
        right: 0,
        alignItems: "center",
        pointerEvents: "box-none",
      }}
    >
      <View
        style={{
          width: 246,
          height: 52,
          borderRadius: 29,
          flexDirection: "row",
          alignItems: "center",
          paddingTop: 5,
          paddingBottom: 5,
          paddingLeft: 6,
          paddingRight: 6,
          gap: 8,
          borderWidth: 1,
          borderColor: "rgba(255,255,255,0.9)",
          backgroundColor: "rgba(255,255,255,0.82)",
          boxShadow: "0 6px 20px rgba(34,39,45,0.075)",
        }}
      >
        <StepButton
          cross={false}
          disabled={!hudSignal().canZoomOut}
          onPress={() => engine.step(1)}
          label={strings(langSignal()).zoomOut}
        />
        <View style={{ flex: 1, height: 40, justifyContent: "center" }}>
          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: 18.5,
              height: 3,
              borderRadius: 4,
              backgroundColor: "#d6d9df",
              pointerEvents: "none",
            }}
          >
            <View
              style={{
                width: "100%",
                height: 3,
                borderRadius: 4,
                backgroundColor: "#646c77",
                transformOrigin: "0 50%",
                transform: [{ scaleX: zoomFillScale }],
              }}
            />
          </View>
          <View
            style={{
              position: "absolute",
              left: 3,
              right: 3,
              top: 17.5,
              height: 5,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              pointerEvents: "none",
            }}
          >
            <View style={{ width: 1, height: 5, borderRadius: 2, backgroundColor: "#878d96", opacity: 0.5 }} />
            <View style={{ width: 1, height: 5, borderRadius: 2, backgroundColor: "#878d96", opacity: 0.5 }} />
            <View style={{ width: 1, height: 5, borderRadius: 2, backgroundColor: "#878d96", opacity: 0.5 }} />
            <View style={{ width: 1, height: 5, borderRadius: 2, backgroundColor: "#878d96", opacity: 0.5 }} />
            <View style={{ width: 1, height: 5, borderRadius: 2, backgroundColor: "#878d96", opacity: 0.5 }} />
          </View>
          <Slider
            value={zoomValueSignal()}
            min={0}
            max={4}
            step={0.001}
            accessibilityLabel={strings(langSignal()).size}
            onChange={(e) => {
              const v = Array.isArray(e.value) ? e.value[0] : e.value;
              engine.onRangeChange(v);
            }}
            onChangeEnd={() => engine.onRangeEnd()}
            trackStyle={{ height: 40, justifyContent: "center" }}
            indicatorStyle={{ height: 3, backgroundColor: "transparent" }}
            rangeStyle={{ backgroundColor: "transparent" }}
            thumbStyle={{
              width: 24,
              height: 24,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: "#ffffff",
              backgroundColor: "#ffffff",
              boxShadow: "0 1px 5px rgba(17,17,17,0.267), 0 2px 7px rgba(51,51,51,0.067)",
            }}
          />
        </View>
        <StepButton
          cross
          disabled={!hudSignal().canZoomIn}
          onPress={() => engine.step(-1)}
          label={strings(langSignal()).zoomIn}
        />
      </View>
    </View>
  );
}
