// The debug overlay: the sampling window in the corner, only while sampling is on.
//
// Enable it with the "d" key or `globalThis.__photoGridDebug = true`; the flag is
// read at runtime, so a release build shows nothing and pays almost nothing.

import { Text, View } from "nsh";
import { debugSignal, statsSignal, type FrameStats } from "./metrics";

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

/** The overlay's text, one line per concern. */
export function formatStats(s: FrameStats): string {
  return (
    "frame p50 " + s.p50Ms.toFixed(1) + " · p95 " + s.p95Ms.toFixed(1) + " · max " + s.worstMs.toFixed(1) + " ms\n" +
    "compute p95 " + s.computeP95Ms.toFixed(1) + " ms · dropped " + s.dropped + " / " + s.frames + "\n" +
    "tiles " + s.tiles + " · planes " + s.planes + " · images " + s.images + "\n" +
    "loads " + s.pendingLoads + " · cache " + megabytes(s.cacheBytes) + "\n" +
    "z " + s.z.toFixed(2) + " · " + s.phase
  );
}

export function PerformanceOverlay() {
  return (
    <If when={debugSignal()}>
      <View
        style={{
          position: "absolute",
          top: 8,
          right: 8,
          paddingTop: 6,
          paddingBottom: 6,
          paddingLeft: 8,
          paddingRight: 8,
          borderRadius: 8,
          backgroundColor: "rgba(17,17,17,0.72)",
          pointerEvents: "none",
        }}
      >
        <Text
          style={{
            fontSize: 9,
            lineHeight: 13,
            color: "#ffffff",
            fontVariant: ["tabular-nums"],
          }}
        >
          {formatStats(statsSignal())}
        </Text>
      </View>
    </If>
  );
}
