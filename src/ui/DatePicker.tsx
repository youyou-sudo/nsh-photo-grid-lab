// The date navigator: a panel under the date pill that walks the wall day by day.
//
// nsh is fine-grained: a component body runs once, and only signal reads inside
// JSX expressions (or event handlers) update. So the panel reads hudSignal and
// langSignal in the JSX, never into a body-level constant.

import { Text, View, signal, token } from "nsh";
import { Button } from "nsh/base";
import { DAY_COUNT, DAY_SIZE } from "../grid/constants";
import { engine, hudSignal, langSignal } from "../grid/engine";
import { formatDate } from "../grid/photos";
import { strings } from "../i18n";

/** Whether the date navigator panel is open. */
export const datePanelSignal = signal(false);

/** The day the wall's centre record belongs to, read at call time. */
export function currentDay(): number {
  return Math.floor(hudSignal().dateIndex / DAY_SIZE);
}

function NavButton(props: { label: string; disabled: boolean; wide?: boolean; onPress: () => void }) {
  return (
    <Button
      onPress={props.onPress}
      disabled={props.disabled}
      focusable
      accessibilityLabel={props.label}
      style={{
        width: props.wide ? 186 : 90,
        paddingTop: 8,
        paddingBottom: 8,
        borderRadius: 12,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: token("thumb"),
        backgroundColor: token("glass-pill"),
        opacity: props.disabled ? 0.35 : 1,
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: 500, color: token("ink") }}>{props.label}</Text>
    </Button>
  );
}

export function DatePicker() {
  return (
    <View
      role="group"
      accessibilityLabel={strings(langSignal()).datePicker}
      style={{
        position: "absolute",
        top: 55,
        left: 16,
        width: 206,
        paddingTop: 10,
        paddingBottom: 10,
        paddingLeft: 10,
        paddingRight: 10,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: token("hairline-pill"),
        backgroundColor: token("glass-hud"),
        boxShadow: "0 8px 24px " + token("shadow-dock"),
        gap: 8,
      }}
    >
      <Text style={{ fontSize: 13, fontWeight: 600, color: token("ink"), textAlign: "center" }}>
        {formatDate(currentDay() * DAY_SIZE, langSignal())}
      </Text>
      <View style={{ flexDirection: "row", gap: 6 }}>
        {/* Dates run backwards down the list: the previous day is the next records. */}
        <NavButton
          label={strings(langSignal()).previousDay}
          disabled={currentDay() + 1 >= DAY_COUNT}
          onPress={() => engine.jumpToDate(currentDay() + 1)}
        />
        <NavButton
          label={strings(langSignal()).nextDay}
          disabled={currentDay() <= 0}
          onPress={() => engine.jumpToDate(currentDay() - 1)}
        />
      </View>
      <NavButton
        label={strings(langSignal()).done}
        disabled={false}
        wide
        onPress={() => datePanelSignal.set(false)}
      />
    </View>
  );
}
