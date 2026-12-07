import { mount, platform, View } from "nsh";
import { Window } from "nsh/desktop";
import { Frame, Surface } from "./src/ui/Surface";

/** The photo grid, in a phone frame on a desktop and full screen on a phone. */
function App() {
  return (
    <Frame>
      <Surface />
    </Frame>
  );
}

mount(() =>
  platform.desktop
    ? <Window id="main">{App}</Window>
    : <View style={{ flex: 1 }}>{App}</View>
);
