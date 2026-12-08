// The 28 bundled photographs, the 864 generated records and their prefix sums.

import { Image, type ImageAsset, type PixelSize } from "nsh";
import { COUNT, clamp, mod } from "./constants";

import photo00 from "../../assets/photos/photo-00.jpg";
import photo02 from "../../assets/photos/photo-02.jpg";
import photo03 from "../../assets/photos/photo-03.jpg";
import photo04 from "../../assets/photos/photo-04.jpg";
import photo05 from "../../assets/photos/photo-05.jpg";
import photo06 from "../../assets/photos/photo-06.jpg";
import photo07 from "../../assets/photos/photo-07.jpg";
import photo08 from "../../assets/photos/photo-08.jpg";
import photo09 from "../../assets/photos/photo-09.jpg";
import photo11 from "../../assets/photos/photo-11.jpg";
import photo12 from "../../assets/photos/photo-12.jpg";
import photo13 from "../../assets/photos/photo-13.jpg";
import photo15 from "../../assets/photos/photo-15.jpg";
import photo16 from "../../assets/photos/photo-16.jpg";
import photo17 from "../../assets/photos/photo-17.jpg";
import photo18 from "../../assets/photos/photo-18.jpg";
import photo19 from "../../assets/photos/photo-19.jpg";
import photo20 from "../../assets/photos/photo-20.jpg";
import photo21 from "../../assets/photos/photo-21.jpg";
import photo22 from "../../assets/photos/photo-22.jpg";
import photo23 from "../../assets/photos/photo-23.jpg";
import photo24 from "../../assets/photos/photo-24.jpg";
import photo25 from "../../assets/photos/photo-25.jpg";
import photo26 from "../../assets/photos/photo-26.jpg";
import photo27 from "../../assets/photos/photo-27.jpg";
import photo29 from "../../assets/photos/photo-29.jpg";
import photo30 from "../../assets/photos/photo-30.jpg";
import photo31 from "../../assets/photos/photo-31.jpg";

import thumb00 from "../../assets/photos/thumbs/photo-00.jpg";
import thumb02 from "../../assets/photos/thumbs/photo-02.jpg";
import thumb03 from "../../assets/photos/thumbs/photo-03.jpg";
import thumb04 from "../../assets/photos/thumbs/photo-04.jpg";
import thumb05 from "../../assets/photos/thumbs/photo-05.jpg";
import thumb06 from "../../assets/photos/thumbs/photo-06.jpg";
import thumb07 from "../../assets/photos/thumbs/photo-07.jpg";
import thumb08 from "../../assets/photos/thumbs/photo-08.jpg";
import thumb09 from "../../assets/photos/thumbs/photo-09.jpg";
import thumb11 from "../../assets/photos/thumbs/photo-11.jpg";
import thumb12 from "../../assets/photos/thumbs/photo-12.jpg";
import thumb13 from "../../assets/photos/thumbs/photo-13.jpg";
import thumb15 from "../../assets/photos/thumbs/photo-15.jpg";
import thumb16 from "../../assets/photos/thumbs/photo-16.jpg";
import thumb17 from "../../assets/photos/thumbs/photo-17.jpg";
import thumb18 from "../../assets/photos/thumbs/photo-18.jpg";
import thumb19 from "../../assets/photos/thumbs/photo-19.jpg";
import thumb20 from "../../assets/photos/thumbs/photo-20.jpg";
import thumb21 from "../../assets/photos/thumbs/photo-21.jpg";
import thumb22 from "../../assets/photos/thumbs/photo-22.jpg";
import thumb23 from "../../assets/photos/thumbs/photo-23.jpg";
import thumb24 from "../../assets/photos/thumbs/photo-24.jpg";
import thumb25 from "../../assets/photos/thumbs/photo-25.jpg";
import thumb26 from "../../assets/photos/thumbs/photo-26.jpg";
import thumb27 from "../../assets/photos/thumbs/photo-27.jpg";
import thumb29 from "../../assets/photos/thumbs/photo-29.jpg";
import thumb30 from "../../assets/photos/thumbs/photo-30.jpg";
import thumb31 from "../../assets/photos/thumbs/photo-31.jpg";

/** The bundled photographs, in the order the source's data has them. */
export const assets: ImageAsset[] = [
  photo00, photo02, photo03, photo04, photo05, photo06, photo07, photo08, photo09,
  photo11, photo12, photo13, photo15, photo16, photo17, photo18, photo19, photo20,
  photo21, photo22, photo23, photo24, photo25, photo26, photo27, photo29, photo30,
  photo31,
];

/** Pre-downsampled 160px thumbnails for dense zoom levels (9 and 13 columns), cutting
 * GPU texture memory and sampling bandwidth by ~16x where tiles are 30-45 dp wide. */
export const thumbAssets: ImageAsset[] = [
  thumb00, thumb02, thumb03, thumb04, thumb05, thumb06, thumb07, thumb08, thumb09,
  thumb11, thumb12, thumb13, thumb15, thumb16, thumb17, thumb18, thumb19, thumb20,
  thumb21, thumb22, thumb23, thumb24, thumb25, thumb26, thumb27, thumb29, thumb30,
  thumb31,
];

export interface Photo {
  /** Index into `assets`. */
  source: number;
  /** Height over width, clamped to .66 .. 1.3. */
  ratio: number;
  cropX: number;
  cropY: number;
}

/** One record per grid cell (COUNT of them once loaded). */
export const photos: Photo[] = [];

/** prefix[0] = 0, prefix[i + 1] = prefix[i] + photos[i].ratio. */
export const prefix: number[] = [0];

/** Decoded pixel size per bundled photograph. */
export const sizes: PixelSize[] = [];

let loadPromise: Promise<void> | null = null;

/** Asks each photograph its pixel size, then builds the records and the prefix sums. */
export function loadPhotos(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const measured: PixelSize[] = [];
    for (const asset of assets) {
      let size: PixelSize = { width: asset.size.width, height: asset.size.height };
      try {
        const got = await Image.getSize(asset);
        if (got.width > 0 && got.height > 0) size = got;
      } catch {
        // Keep the asset's own size: the ratio is the same either way.
      }
      measured.push(size);
    }
    sizes.length = 0;
    for (const s of measured) sizes.push(s);

    photos.length = 0;
    for (let i = 0; i < COUNT; i++) {
      const group = Math.floor(i / 9);
      const source = mod(group * 7 + (i % 9) * 3 + Math.floor(group / 5), assets.length);
      const s = sizes[source];
      photos.push({
        source,
        ratio: clamp(s.height / s.width, 0.66, 1.3),
        cropX: 0.3 + mod(i * 7, 11) / 25,
        cropY: 0.3 + mod(i * 3, 9) / 22,
      });
    }

    prefix.length = 0;
    prefix.push(0);
    for (let i = 0; i < COUNT; i++) prefix.push(prefix[i] + photos[i].ratio);

    // Warm the cache: every tile that mounts later has its bytes already decoded.
    await Promise.all([
      ...assets.map((a) => Image.prefetch(a).catch(() => {})),
      ...thumbAssets.map((a) => Image.prefetch(a).catch(() => {})),
    ]);
  })();
  return loadPromise;
}

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The date of record `index`, formatted by hand (no Intl). */
export function formatDate(index: number, lang: "zh" | "en"): string {
  const day = new Date(Date.UTC(2026, 9, 8) - Math.floor(index / 18) * 86400000);
  const y = day.getUTCFullYear();
  const m = day.getUTCMonth();
  const d = day.getUTCDate();
  if (lang === "zh") return y + "年" + (m + 1) + "月" + d + "日";
  return MONTHS_EN[m] + " " + d + ", " + y;
}
