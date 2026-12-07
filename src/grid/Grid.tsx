// The plane / tile / focal / ring views that replace the canvas.
//
// Each style object reads the frame signal inline, so NSH rebuilds it and sends
// only the properties that changed: no View is recreated while the grid moves.

import { Image, View, type ImageStyle } from "nsh";
import { frameSignal } from "./engine";
import type { Focal, Plane, Ring, Tile } from "./frame";
import { assets, photos, sizes } from "./photos";

/** The drawImage crop (a source rect scaled to the tile), as an image box. */
function cropStyle(index: number, w: number, h: number): ImageStyle {
  const photo = photos[index];
  const size = photo ? sizes[photo.source] : undefined;
  if (!photo || !size || !size.width || !size.height || w <= 0 || h <= 0) {
    return { position: "absolute", left: 0, top: 0, width: 0, height: 0 };
  }
  const iw = size.width;
  const ih = size.height;
  const cropRatio = w / h;
  let sw = iw;
  let sh = ih;
  if (iw / ih > cropRatio) sw = ih * cropRatio;
  else sh = iw / cropRatio;
  const sx0 = (iw - sw) * photo.cropX;
  const sy0 = (ih - sh) * photo.cropY;
  const k = w / sw;
  return {
    position: "absolute",
    left: -sx0 * k,
    top: -sy0 * k,
    width: iw * k,
    height: ih * k,
    objectFit: "fill",
  };
}

function srcFor(index: number) {
  const photo = photos[index];
  return photo ? assets[photo.source] : undefined;
}

/** One photograph: a clip view plus its oversized, cropped image. */
function TileView(props: { tile: Tile }) {
  return (
    <View
      style={{
        position: "absolute",
        left: props.tile.left,
        top: props.tile.top,
        width: props.tile.width,
        height: props.tile.height,
        overflow: "hidden",
      }}
    >
      <Image
        src={srcFor(props.tile.index)}
        placeholder={srcFor(props.tile.index)}
        fadeDuration={0}
        style={cropStyle(props.tile.index, props.tile.width, props.tile.height)}
      />
    </View>
  );
}

/** One zoom level, scaled and clipped as a single container. */
function PlaneView(props: { plane: Plane }) {
  return (
    <View
      style={{
        position: "absolute",
        left: props.plane.left,
        top: props.plane.top,
        width: props.plane.width,
        height: props.plane.height,
        overflow: "hidden",
        transformOrigin: "0 0",
        transform: [{ scaleX: props.plane.sx }, { scaleY: props.plane.sy }],
        opacity: props.plane.opacity,
      }}
    >
      <Each of={props.plane.tiles} key={(tile: Tile) => tile.key}>
        {(tile: () => Tile) => <TileView tile={tile()} />}
      </Each>
    </View>
  );
}

/** The anchored photograph, shared by both layouts and always opaque. */
function FocalView(props: { focal: Focal }) {
  return (
    <View
      style={{
        position: "absolute",
        left: props.focal.x,
        top: props.focal.y,
        width: props.focal.w,
        height: props.focal.h,
        overflow: "hidden",
      }}
    >
      <Image
        src={srcFor(props.focal.index)}
        placeholder={srcFor(props.focal.index)}
        fadeDuration={0}
        style={cropStyle(props.focal.index, props.focal.w, props.focal.h)}
      />
    </View>
  );
}

/** The white ring a tap leaves on a photograph. */
function RingView(props: { ring: Ring }) {
  return (
    <View
      style={{
        position: "absolute",
        left: props.ring.x,
        top: props.ring.y,
        width: props.ring.w,
        height: props.ring.h,
        borderWidth: 2,
        borderColor: props.ring.color,
        pointerEvents: "none",
      }}
    />
  );
}

/** The mosaic: every plane, then the anchored photograph, then the ring. */
export function Grid() {
  return (
    <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, overflow: "hidden" }}>
      <Each of={frameSignal().planes} key={(plane: Plane) => plane.key}>
        {(plane: () => Plane) => <PlaneView plane={plane()} />}
      </Each>
      <If when={frameSignal().focal}>
        {(focal) => <FocalView focal={focal()} />}
      </If>
      <If when={frameSignal().ring}>
        {(ring) => <RingView ring={ring()} />}
      </If>
    </View>
  );
}
