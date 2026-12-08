// The plane / tile / focal / ring views that replace the canvas.
//
// Each style object reads the frame signal inline, so NSH rebuilds it and sends
// only the properties that changed: no View is recreated while the grid moves.

import { Image, View, type ImageStyle } from "nsh";
import { frameSignal } from "./engine";
import type { Focal, Plane, Ring, Tile } from "./frame";
import { assets, photos, sizes } from "./photos";

/** The crop point per record, as CSS object-position. It depends on nothing but the
 * record, so it is built once: the grid asks for it on every tile, every frame. */
const positions: string[] = [];

function positionOf(index: number, photo: { cropX: number; cropY: number }): string {
  const cached = positions[index];
  if (cached !== undefined) return cached;
  const value = (photo.cropX * 100).toFixed(2) + "% " + (photo.cropY * 100).toFixed(2) + "%";
  positions[index] = value;
  return value;
}

/** The tile's photograph, cropped to the tile by the image's own fit and position. */
function cropStyle(index: number, w: number, h: number): ImageStyle {
  const photo = photos[index];
  const size = photo ? sizes[photo.source] : undefined;
  if (!photo || !size || !size.width || !size.height || w <= 0 || h <= 0) {
    return { position: "absolute", left: 0, top: 0, width: 0, height: 0 };
  }
  // The image box is the tile itself. The old crop scaled the whole photograph into an
  // over-sized box and pushed it out with negative offsets: width iw*k against a tile of
  // area w*h, with k = w/sw, so the box covered about 1.5x the tile. Cover scales the
  // photograph by that same factor (each takes the larger of the two ratios), and
  // objectPosition keeps the same part of the leftover width and height that the source
  // rect's cropX/cropY kept, so the picture drawn inside the tile is unchanged.
  return {
    position: "absolute",
    left: 0,
    top: 0,
    width: w,
    height: h,
    objectFit: "cover",
    objectPosition: positionOf(index, photo),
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
        fadeDuration={0}
        style={cropStyle(props.tile.index, props.tile.width, props.tile.height)}
      />
    </View>
  );
}

/** One zoom level: a clipping box that never moves, and the scaled, offset mosaic
 * inside it. Only the inner view's left/top change as the grid scrolls; the tiles
 * keep their absolute coordinates, so no tile view is rewritten while it scrolls. */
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
        opacity: props.plane.opacity,
      }}
    >
      <View
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          // The offset layer's box is the clipping box's, in screen points, and it
          // never changes: it used to be that box divided by the scale, which moved on
          // every frame of a pinch. Nothing inside is laid out by it — every tile is
          // absolutely positioned against the layer's origin and carries its own
          // geometry — so the box only has to not clip them. It does not: this view
          // does not clip, the one around it does, and that one is the same size at
          // every scale. If a host ever did clip a layer to its own bounds, tiles
          // would go missing at the edges while zoomed out; restoring the two
          // divisions by sx and sy below puts them back.
          width: props.plane.width,
          height: props.plane.height,
          transformOrigin: "0 0",
          // The offset is a transform, not left/top: scrolling and pinching then move
          // the mosaic on the compositor, with no layout pass and no repaint of the
          // few hundred tiles inside it. translate comes before scale in the list, so
          // a point still maps to (sx * x + offsetX, sy * y + offsetY), what the
          // left/top pair gave.
          transform: [
            { translateX: props.plane.offsetX },
            { translateY: props.plane.offsetY },
            { scaleX: props.plane.sx },
            { scaleY: props.plane.sy },
          ],
        }}
      >
        <Each of={props.plane.tiles} key={(tile: Tile) => tile.key}>
          {(tile: () => Tile) => <TileView tile={tile()} />}
        </Each>
      </View>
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
