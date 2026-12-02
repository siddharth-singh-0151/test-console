/**
 * Pixel comparison in the style of pixelmatch: two pixels differ when their colour distance
 * in YIQ space (alpha-blended on white) is over pixelThreshold (0-1). The diff image shows
 * the baseline faded to grey with differing pixels in red.
 */
import type { Rgba } from "./png";

/** pixelmatch's default per-pixel sensitivity. */
export const PIXEL_THRESHOLD = 0.1;
const MAX_DELTA = 35215; // largest possible YIQ distance

export interface DiffResult {
  differing: number;
  ratio: number; // differing / total pixels
  image: Rgba;
}

export function diffImages(baseline: Rgba, actual: Rgba, pixelThreshold = PIXEL_THRESHOLD): DiffResult {
  if (baseline.width !== actual.width || baseline.height !== actual.height) {
    throw new Error("images differ in size");
  }
  const { width, height } = baseline;
  const a = baseline.data, b = actual.data;
  const out = new Uint8Array(a.length);
  const limit = MAX_DELTA * pixelThreshold * pixelThreshold;
  let differing = 0;
  for (let i = 0; i < a.length; i += 4) {
    const delta = colourDelta(a, b, i);
    if (delta > limit) {
      differing++;
      out[i] = 255; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = 255;
    } else {
      const grey = 255 + ((luma(a, i) - 255) * 0.1 * a[i + 3]!) / 255;
      out[i] = out[i + 1] = out[i + 2] = grey;
      out[i + 3] = 255;
    }
  }
  return { differing, ratio: differing / (width * height), image: { width, height, data: out } };
}

function blend(c: number, alpha: number): number {
  return 255 + (c - 255) * alpha;
}

function luma(d: Uint8Array, i: number): number {
  return d[i]! * 0.29889531 + d[i + 1]! * 0.58662247 + d[i + 2]! * 0.11448223;
}

function colourDelta(a: Uint8Array, b: Uint8Array, i: number): number {
  const aa = a[i + 3]! / 255, ba = b[i + 3]! / 255;
  const r1 = blend(a[i]!, aa), g1 = blend(a[i + 1]!, aa), b1 = blend(a[i + 2]!, aa);
  const r2 = blend(b[i]!, ba), g2 = blend(b[i + 1]!, ba), b2 = blend(b[i + 2]!, ba);
  const y = (r1 - r2) * 0.29889531 + (g1 - g2) * 0.58662247 + (b1 - b2) * 0.11448223;
  const iq = (r1 - r2) * 0.59597799 - (g1 - g2) * 0.2741761 - (b1 - b2) * 0.32180189;
  const q = (r1 - r2) * 0.21147017 - (g1 - g2) * 0.52261711 + (b1 - b2) * 0.31114694;
  return 0.5053 * y * y + 0.299 * iq * iq + 0.1957 * q * q;
}
