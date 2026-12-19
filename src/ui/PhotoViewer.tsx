// The photo detail layer: one photo, its date and place in the wall, and the way
// back. It sits over the wall without touching its state, so closing it returns
// to the exact zoom, scroll, drops and anchor of the viewer's opening.

import { Image, Text, View, cleanup, token } from "nsh";
import { Button } from "nsh/base";
import { engine, langSignal, viewerSignal } from "../grid/engine";
import {
  TIER_ORIG,
  TIER_XS,
  formatDate,
  hasFailedTier,
  photos,
  releaseTier,
  resolveReadyTier,
  retainTier,
  tierReadySignal,
} from "../grid/photos";
import { placeholderFor, srcFor } from "../grid/Grid";
import { chromeMs } from "../motion/transitions";
import { strings } from "../i18n";

/** The largest box the photo may use: the wall minus its chrome. */
function viewerBox(): { w: number; h: number } {
  return {
    w: Math.max(120, engine.state.W - 32),
    h: Math.max(160, engine.state.H - 230),
  };
}

/** One photo at its sharpest ready tier, keeping that tier retained while shown. */
function ViewerPhoto(props: { index: number }) {
  let heldIndex = -1;
  let heldTier = -1;
  cleanup(() => {
    if (heldIndex >= 0) releaseTier(heldIndex, heldTier);
  });

  const photo = photos[props.index];
  if (!photo) return <View style={{ width: 0, height: 0 }} />;

  if (hasFailedTier(photo.sourceId, TIER_XS)) {
    return (
      <View style={{ alignItems: "center", justifyContent: "center" }}>
        <Text style={{ fontSize: 13, color: token("text-muted") }}>
          {strings(langSignal()).imageFailed}
        </Text>
      </View>
    );
  }

  /** Binds the sharpest ready tier and keeps it retained. Reads the decode signal
   * so a tier that finishes while the viewer is open swaps in. */
  function bindTier(): number {
    tierReadySignal();
    const ready = resolveReadyTier(props.index, TIER_ORIG, true);
    if (props.index !== heldIndex || ready !== heldTier) {
      if (heldIndex >= 0) releaseTier(heldIndex, heldTier);
      retainTier(props.index, ready);
      heldIndex = props.index;
      heldTier = ready;
    }
    return ready;
  }

  const box = viewerBox();
  const height = Math.min(box.h, box.w * photo.ratio);
  return (
    <Image
      src={srcFor(props.index, bindTier())}
      placeholder={placeholderFor(props.index)}
      fadeDuration={0}
      style={{
        width: box.w,
        height,
        objectFit: "cover",
        objectPosition: "50% 50%",
      }}
    />
  );
}

function ViewerBody(props: { index: number }) {
  return (
    <View
      // Claim the touches: the wall underneath must not zoom or scroll while open.
      onStartShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      accessibilityLabel={strings(langSignal()).viewer}
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        backgroundColor: token("paper"),
        transitionProperty: "opacity",
        transitionDuration: chromeMs(160),
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingTop: 14,
          paddingBottom: 8,
          paddingLeft: 16,
          paddingRight: 16,
        }}
      >
        <Button
          onPress={() => engine.closeViewer()}
          focusable
          accessibilityLabel={strings(langSignal()).back}
          style={{ paddingTop: 6, paddingBottom: 6, paddingLeft: 8, paddingRight: 8 }}
        >
          <Text style={{ fontSize: 13, fontWeight: 500, color: token("ink") }}>
            ← {strings(langSignal()).back}
          </Text>
        </Button>
        <Text style={{ fontSize: 12, color: token("text-muted") }}>
          {formatDate(props.index, langSignal())}
        </Text>
      </View>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <ViewerPhoto index={props.index} />
      </View>
      <Text
        style={{
          textAlign: "center",
          paddingBottom: 18,
          fontSize: 12,
          color: token("text-muted"),
          fontVariant: ["tabular-nums"],
        }}
      >
        {strings(langSignal()).photoOf(props.index + 1, photos.length)}
      </Text>
    </View>
  );
}

export function PhotoViewer() {
  return (
    <If when={viewerSignal()}>
      {(index) => <ViewerBody index={index()} />}
    </If>
  );
}
