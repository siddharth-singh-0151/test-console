/** Screenshot comparison against a case's approved baseline, done when the file arrives. */
import type { Env } from "../../../env";
import { diffImages } from "../../../lib/diff";
import { MB } from "../../../lib/http";
import { decodePng, encodePng, isPng, PngError, pngSize } from "../../../lib/png";

export const COMPARE_MAX_BYTES = 10 * MB;
export const COMPARE_MAX_PIXELS = 4_000_000;

export interface ScreenshotCase {
  id: string;
  diff_threshold: number | null;
  baseline_key: string | null;
}

export interface Comparison {
  compare_status: "match" | "differs" | "no_baseline" | "size_mismatch" | "too_large" | "invalid";
  diff_ratio: number | null;
  diff_key: string | null;
  width: number | null;
  height: number | null;
}

export async function compareScreenshot(
  env: Env,
  c: ScreenshotCase,
  bytes: Uint8Array,
  diffKey: string,
): Promise<Comparison> {
  const none = { diff_ratio: null, diff_key: null, width: null, height: null };
  if (bytes.byteLength > COMPARE_MAX_BYTES) return { compare_status: "too_large", ...none };
  if (!isPng(bytes)) return { compare_status: "invalid", ...none };
  let size: { width: number; height: number };
  try {
    size = pngSize(bytes);
  } catch {
    return { compare_status: "invalid", ...none };
  }
  const dims = { width: size.width, height: size.height };
  if (size.width * size.height > COMPARE_MAX_PIXELS) return { compare_status: "too_large", ...none, ...dims };
  const baselineObj = c.baseline_key ? await env.BUCKET.get(c.baseline_key) : null;
  if (!baselineObj) return { compare_status: "no_baseline", ...none, ...dims };
  try {
    const baseline = await decodePng(new Uint8Array(await baselineObj.arrayBuffer()), COMPARE_MAX_PIXELS);
    if (baseline.width !== size.width || baseline.height !== size.height) {
      return { compare_status: "size_mismatch", ...none, ...dims };
    }
    const actual = await decodePng(bytes, COMPARE_MAX_PIXELS);
    const diff = diffImages(baseline, actual);
    await env.BUCKET.put(diffKey, await encodePng(diff.image), { httpMetadata: { contentType: "image/png" } });
    const threshold = c.diff_threshold ?? 0;
    return {
      compare_status: diff.ratio <= threshold ? "match" : "differs",
      diff_ratio: diff.ratio,
      diff_key: diffKey,
      ...dims,
    };
  } catch (err) {
    if (err instanceof PngError) return { compare_status: "invalid", ...none, ...dims };
    throw err;
  }
}
