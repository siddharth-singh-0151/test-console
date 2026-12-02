/**
 * Minimal PNG decode/encode for screenshot comparison, using the runtime's zlib streams.
 * Decodes non-interlaced PNGs of any colour type and bit depth to 8-bit RGBA.
 */

export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array; // width * height * 4
}

export class PngError extends Error {}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && SIGNATURE.every((b, i) => bytes[i] === b);
}

/** Width and height from the IHDR chunk, without decoding. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  if (!isPng(bytes) || bytes.length < 33) throw new PngError("not a PNG");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") throw new PngError("PNG has no IHDR");
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export async function decodePng(bytes: Uint8Array, maxPixels: number): Promise<Rgba> {
  if (!isPng(bytes)) throw new PngError("not a PNG");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  let width = 0, height = 0, depth = 0, colour = 0, interlace = 0;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (pos + 8 <= bytes.length) {
    const length = view.getUint32(pos);
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    const start = pos + 8;
    if (start + length + 4 > bytes.length) throw new PngError("PNG is truncated");
    const chunk = bytes.subarray(start, start + length);
    if (type === "IHDR") {
      width = view.getUint32(start);
      height = view.getUint32(start + 4);
      depth = chunk[8]!;
      colour = chunk[9]!;
      interlace = chunk[12]!;
    } else if (type === "PLTE") palette = chunk;
    else if (type === "tRNS") transparency = chunk;
    else if (type === "IDAT") idat.push(chunk);
    else if (type === "IEND") break;
    pos = start + length + 4;
  }
  if (!width || !height) throw new PngError("PNG has no size");
  if (width * height > maxPixels) throw new PngError(`PNG is over ${maxPixels} pixels`);
  if (interlace !== 0) throw new PngError("interlaced PNGs are not supported");
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth)) throw new PngError("unsupported PNG format");
  if (colour === 3 && !palette) throw new PngError("palette PNG has no palette");

  const bitsPerPixel = channels * depth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const raw = await inflate(concat(idat), (stride + 1) * height);
  if (raw.length < (stride + 1) * height) throw new PngError("PNG image data is short");

  unfilter(raw, stride, height, bpp);
  const out = new Uint8Array(width * height * 4);
  const sample = makeSampler(raw, stride, depth);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const s = (i: number) => sample(row, x * channels + i);
      if (colour === 0) {
        const g = s(0);
        out[o] = out[o + 1] = out[o + 2] = g;
        out[o + 3] = 255;
      } else if (colour === 2) {
        out[o] = s(0); out[o + 1] = s(1); out[o + 2] = s(2); out[o + 3] = 255;
      } else if (colour === 3) {
        const idx = sampleIndex(raw, row, x, depth);
        out[o] = palette![idx * 3] ?? 0;
        out[o + 1] = palette![idx * 3 + 1] ?? 0;
        out[o + 2] = palette![idx * 3 + 2] ?? 0;
        out[o + 3] = transparency?.[idx] ?? 255;
      } else if (colour === 4) {
        const g = s(0);
        out[o] = out[o + 1] = out[o + 2] = g;
        out[o + 3] = s(1);
      } else {
        out[o] = s(0); out[o + 1] = s(1); out[o + 2] = s(2); out[o + 3] = s(3);
      }
    }
  }
  return { width, height, data: out };
}

/** Sample i of a row scaled to 0-255. */
function makeSampler(raw: Uint8Array, _stride: number, depth: number) {
  if (depth === 8) return (row: number, i: number) => raw[row + i]!;
  if (depth === 16) return (row: number, i: number) => raw[row + i * 2]!;
  const max = (1 << depth) - 1;
  return (row: number, i: number) => {
    const bit = i * depth;
    const byte = raw[row + (bit >> 3)]!;
    const value = (byte >> (8 - depth - (bit & 7))) & max;
    return Math.round((value * 255) / max);
  };
}

function sampleIndex(raw: Uint8Array, row: number, x: number, depth: number): number {
  if (depth === 8) return raw[row + x]!;
  const bit = x * depth;
  return (raw[row + (bit >> 3)]! >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
}

function unfilter(raw: Uint8Array, stride: number, height: number, bpp: number) {
  for (let y = 0; y < height; y++) {
    const f = y * (stride + 1);
    const type = raw[f];
    const cur = f + 1;
    const prev = cur - (stride + 1);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? raw[cur + i - bpp]! : 0;
      const b = y > 0 ? raw[prev + i]! : 0;
      const c = y > 0 && i >= bpp ? raw[prev + i - bpp]! : 0;
      let add = 0;
      if (type === 1) add = a;
      else if (type === 2) add = b;
      else if (type === 3) add = (a + b) >> 1;
      else if (type === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (type !== 0) throw new PngError("bad PNG filter");
      raw[cur + i] = (raw[cur + i]! + add) & 255;
    }
  }
}

export async function encodePng(img: Rgba): Promise<Uint8Array> {
  const { width, height, data } = img;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const compressed = await deflate(raw);
  return concat([
    new Uint8Array(SIGNATURE),
    chunk("IHDR", ihdr),
    chunk("IDAT", compressed),
    chunk("IEND", new Uint8Array()),
  ]);
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  v.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

let CRC_TABLE: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** zlib inflate, stopping early if the output passes maxBytes (zip-bomb guard). */
async function inflate(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes + 1024) {
        await reader.cancel();
        throw new PngError("PNG image data is larger than its size says");
      }
      parts.push(value);
    }
  } catch (err) {
    if (err instanceof PngError) throw err;
    throw new PngError("PNG image data is corrupt");
  }
  return concat(parts);
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
