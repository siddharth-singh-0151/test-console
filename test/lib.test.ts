import { describe, expect, it } from "vitest";
import { nextRunIso, parseCron } from "../src/lib/cron";
import { diffImages } from "../src/lib/diff";
import { stripAnsi, truncateUtf8 } from "../src/lib/http";
import { decodePng, encodePng, pngSize, type Rgba } from "../src/lib/png";
import { files, H, pixels, W } from "./fixtures/png-fixtures";

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const at = (iso: string) => new Date(iso);

describe("cron", () => {
  it.each([
    ["*/15 * * * *", "2026-12-01T10:07:30Z", "2026-12-01T10:15:00Z"],
    ["0 2 * * *", "2026-12-01T02:00:00Z", "2026-12-02T02:00:00Z"],
    ["30 9 * * MON-FRI", "2026-12-04T10:00:00Z", "2026-12-07T09:30:00Z"], // Fri after 9:30 -> Mon
    ["0 0 1 * *", "2026-12-15T00:00:00Z", "2027-01-01T00:00:00Z"],
    ["0 0 29 2 *", "2026-03-01T00:00:00Z", "2028-02-29T00:00:00Z"], // next leap day
    ["0 12 * * 7", "2026-12-01T00:00:00Z", "2026-12-06T12:00:00Z"], // 7 = Sunday
    ["0 0 13 * 5", "2026-12-01T00:00:00Z", "2026-12-04T00:00:00Z"], // 13th OR Friday
    ["5,35 */6 * JAN,DEC *", "2026-12-31T18:40:00Z", "2027-01-01T00:05:00Z"],
  ])("%s after %s is %s", (expr, after, expected) => {
    expect(nextRunIso(expr, at(after))).toBe(expected);
  });

  it.each([
    "* * * *",
    "60 * * * *",
    "* 24 * * *",
    "*/0 * * * *",
    "5-1 * * * *",
    "* * * FOO *",
    "*/5/2 * * * *", // extra "/" step segment
    "1-5-10 * * * *", // extra "-" range bound
    "0 0 31 2 *", // impossible: February has no 31st
    "0 0 30 2 *", // impossible: February has no 30th
    "0 0 31 4 *", // impossible: April has no 31st
  ])("rejects %s", (expr) => expect(() => parseCron(expr)).toThrow());
});

describe("png", () => {
  it.each(Object.keys(files))("decodes %s written by another encoder", async (name) => {
    const img = await decodePng(b64(files[name]!), 1e6);
    expect([img.width, img.height]).toEqual([W, H]);
    const got = Array.from({ length: W * H }, (_, i) => Array.from(img.data.subarray(i * 4, i * 4 + 4)));
    expect(got).toEqual(pixels[name]);
  });

  it("round-trips through the encoder and reads the size without decoding", async () => {
    const img: Rgba = { width: 3, height: 2, data: Uint8Array.from({ length: 24 }, (_, i) => (i * 29) % 256) };
    const bytes = await encodePng(img);
    expect(pngSize(bytes)).toEqual({ width: 3, height: 2 });
    expect((await decodePng(bytes, 100)).data).toEqual(img.data);
  });

  it("refuses images over the pixel limit, corrupt data and non-PNGs", async () => {
    await expect(decodePng(b64(files.rgba8!), W * H - 1)).rejects.toThrow(/over/);
    const broken = b64(files.rgba8!);
    broken.fill(0, 60, 80);
    await expect(decodePng(broken, 1e6)).rejects.toThrow();
    await expect(decodePng(new TextEncoder().encode("<svg/>"), 1e6)).rejects.toThrow(/not a PNG/);
  });
});

describe("diff", () => {
  const solid = (w: number, h: number, rgb: [number, number, number]): Rgba => {
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < data.length; i += 4) data.set([...rgb, 255], i);
    return { width: w, height: h, data };
  };

  it("counts changed pixels and marks them red", () => {
    const a = solid(10, 10, [255, 255, 255]);
    const b = solid(10, 10, [255, 255, 255]);
    for (const p of [0, 11, 99]) b.data.set([0, 0, 0, 255], p * 4);
    const r = diffImages(a, b);
    expect(r.differing).toBe(3);
    expect(r.ratio).toBeCloseTo(0.03);
    expect(Array.from(r.image.data.subarray(44, 48))).toEqual([255, 0, 0, 255]);
  });

  it("ignores changes below the per-pixel threshold", () => {
    expect(diffImages(solid(4, 4, [200, 200, 200]), solid(4, 4, [203, 202, 201])).differing).toBe(0);
  });

  it("refuses images of different sizes", () => {
    expect(() => diffImages(solid(2, 2, [0, 0, 0]), solid(2, 3, [0, 0, 0]))).toThrow(/size/);
  });
});

describe("truncateUtf8", () => {
  it("keeps the end within the byte limit without splitting characters", () => {
    const out = truncateUtf8("é".repeat(100), 51, "end");
    expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(51);
    expect(out.startsWith("[truncated]\n")).toBe(true);
    expect(out).not.toContain("\uFFFD");
  });

  it("handles maxBytes smaller than or equal to the truncation marker", () => {
    expect(truncateUtf8("hello", 0)).toBe("");
    const smallStart = truncateUtf8("é".repeat(10), 5, "start");
    expect(new TextEncoder().encode(smallStart).length).toBeLessThanOrEqual(5);
    expect(smallStart).not.toContain("\uFFFD");
    const smallEnd = truncateUtf8("é".repeat(10), 5, "end");
    expect(new TextEncoder().encode(smallEnd).length).toBeLessThanOrEqual(5);
    expect(smallEnd).not.toContain("\uFFFD");
  });
});

describe("stripAnsi", () => {
  it("removes colour and cursor codes and keeps the text", () => {
    expect(stripAnsi("footer links: \u001b[33m2\u001b[39m\n")).toBe("footer links: 2\n");
    expect(stripAnsi("\u001b[1m\u001b[31mError:\u001b[0m boom \u001b[2K\u001b]8;;https://x\u0007link\u001b]8;;\u0007")).toBe("Error: boom link");
  });
});
