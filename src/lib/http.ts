/** HTTP helpers shared by every route. Errors follow docs/reporting-api.md section 4. */

export type ErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "too_large"
  | "rate_limited"
  | "server_error";

const STATUS: Record<ErrorCode, number> = {
  invalid_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  too_large: 413,
  rate_limited: 429,
  server_error: 500,
};

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    /** Extra response headers, for example Retry-After on a 429. */
    readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
  get status(): number {
    return STATUS[this.code];
  }
}

export const invalid = (message: string) => new ApiError("invalid_request", message);
export const notFound = (message: string) => new ApiError("not_found", message);
export const conflict = (message: string) => new ApiError("conflict", message);
export const tooLarge = (message: string) => new ApiError("too_large", message);

const NO_STORE = { "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin" };

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function ok(status = 200): Response {
  return json({ ok: true }, status);
}

export function errorResponse(err: ApiError): Response {
  const res = json({ error: { code: err.code, message: err.message } }, err.status);
  if (err.headers) for (const [k, v] of Object.entries(err.headers)) res.headers.set(k, v);
  return res;
}

export const MB = 1024 * 1024;
export const KB = 1024;

/** Reads a JSON body, refusing anything over maxBytes before parsing it. */
export async function readJson(request: Request, maxBytes = 10 * MB): Promise<unknown> {
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw invalid("Content-Type must be application/json");
  }
  const declared = Number(request.headers.get("Content-Length") ?? "NaN");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw tooLarge(`body is over ${maxBytes / MB} MB`);
  }
  const bytes = await readLimited(request.body, maxBytes);
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw invalid("body is not valid JSON");
  }
}

/** Collects a stream into memory, failing as soon as it passes maxBytes. */
export async function readLimited(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw tooLarge(`body is over ${Math.round(maxBytes / MB)} MB`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** ISO 8601 UTC without milliseconds, for example 2026-12-01T10:00:00Z: the format stored everywhere. */
export function isoTime(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function nowIso(): string {
  return isoTime(new Date());
}

/** Opaque id with a readable prefix, for example run_k3j2…; 16 random bytes. */
export function newId(prefix: string): string {
  return `${prefix}_${base64url(crypto.getRandomValues(new Uint8Array(16)))}`;
}

export function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Cuts a string to at most maxBytes of UTF-8, keeping the start or the end. */
export function truncateUtf8(value: string, maxBytes: number, keep: "start" | "end" = "start"): string {
  if (maxBytes <= 0) return "";
  const bytes = new TextEncoder().encode(value);
  if (bytes.byteLength <= maxBytes) return value;
  const marker = keep === "start" ? "\n[truncated]" : "[truncated]\n";
  if (maxBytes <= marker.length) {
    const part = keep === "start" ? bytes.subarray(0, maxBytes) : bytes.subarray(bytes.byteLength - maxBytes);
    return new TextDecoder().decode(part).replace(keep === "start" ? /\uFFFD$/ : /^\uFFFD/, "");
  }
  const room = maxBytes - marker.length;
  const part = keep === "start" ? bytes.subarray(0, room) : bytes.subarray(bytes.byteLength - room);
  // fatal: false drops a split multi-byte character at the cut as U+FFFD; strip it.
  const text = new TextDecoder().decode(part).replace(keep === "start" ? /\uFFFD$/ : /^\uFFFD/, "");
  return keep === "start" ? text + marker : marker + text;
}

/**
 * Keeps the last maxBytes of UTF-8 from a string, dropping a split leading multi-byte character so
 * the result stays valid UTF-8. Unlike truncateUtf8 it adds no marker: used for the rolling live
 * log, where SQLite's character-based substr would otherwise let multi-byte output exceed the cap.
 */
export function tailUtf8(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  const bytes = new TextEncoder().encode(value);
  if (bytes.byteLength <= maxBytes) return value;
  const part = bytes.subarray(bytes.byteLength - maxBytes);
  // Skip any continuation bytes (10xxxxxx) at the cut so we start on a whole character.
  let start = 0;
  while (start < part.byteLength && (part[start]! & 0xc0) === 0x80) start++;
  return new TextDecoder().decode(part.subarray(start));
}

/** Removes ANSI escape sequences (colours, cursor moves) so logs are plain text. */
export function stripAnsi(text: string): string {
  // CSI sequences (ESC [ ... final byte), OSC sequences (ESC ] ... BEL or ESC \), and lone ESC pairs.
  return text.replace(/\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g, "");
}
