/** Small input validators. Each throws a 400 whose message names the field. */
import { invalid } from "./http";

export type Obj = Record<string, unknown>;

export function object(value: unknown, field = "body"): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid(`${field} must be an object`);
  }
  return value as Obj;
}

interface StrOpts {
  min?: number;
  max?: number;
  pattern?: RegExp;
  patternHint?: string;
}

export function str(o: Obj, field: string, opts: StrOpts = {}, path = field): string {
  const v = o[field];
  if (typeof v !== "string") throw invalid(`${path} must be a string`);
  const { min = 1, max = 10_000, pattern, patternHint } = opts;
  if (v.length < min) throw invalid(min === 1 ? `${path} must not be empty` : `${path} must be at least ${min} characters`);
  if (v.length > max) throw invalid(`${path} must be at most ${max} characters`);
  if (pattern && !pattern.test(v)) throw invalid(`${path} ${patternHint ?? "has an invalid format"}`);
  return v;
}

export function optStr(o: Obj, field: string, opts: StrOpts = {}, path = field): string | undefined {
  if (o[field] === undefined) return undefined;
  return str(o, field, opts, path);
}

/** A string, null, or absent; empty strings become null. */
export function nullableStr(o: Obj, field: string, opts: StrOpts = {}, path = field): string | null {
  const v = o[field];
  if (v === undefined || v === null || v === "") return null;
  return str(o, field, opts, path);
}

export function oneOf<T extends string>(o: Obj, field: string, allowed: readonly T[], path = field): T {
  const v = o[field];
  if (typeof v !== "string" || !allowed.includes(v as T)) {
    throw invalid(`${path} must be ${listOr(allowed)}`);
  }
  return v as T;
}

export function optOneOf<T extends string>(o: Obj, field: string, allowed: readonly T[], path = field): T | undefined {
  if (o[field] === undefined) return undefined;
  return oneOf(o, field, allowed, path);
}

export function int(o: Obj, field: string, min: number, max: number, path = field): number {
  const v = o[field];
  if (typeof v !== "number" || !Number.isInteger(v)) throw invalid(`${path} must be a whole number`);
  if (v < min || v > max) throw invalid(`${path} must be between ${min} and ${max}`);
  return v;
}

export function num(o: Obj, field: string, min: number, max: number, path = field): number {
  const v = o[field];
  if (typeof v !== "number" || !Number.isFinite(v)) throw invalid(`${path} must be a number`);
  if (v < min || v > max) throw invalid(`${path} must be between ${min} and ${max}`);
  return v;
}

export function bool(o: Obj, field: string, path = field): boolean {
  const v = o[field];
  if (typeof v !== "boolean") throw invalid(`${path} must be true or false`);
  return v;
}

export function arr(o: Obj, field: string, max: number, path = field): unknown[] {
  const v = o[field];
  if (!Array.isArray(v)) throw invalid(`${path} must be an array`);
  if (v.length > max) throw invalid(`${path} must have at most ${max} items`);
  return v;
}

/** ISO 8601 UTC ending in Z, for example 2026-12-01T10:00:00Z. */
export function utcTime(o: Obj, field: string, path = field): string {
  const v = str(o, field, { max: 40 }, path);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(v) || Number.isNaN(Date.parse(v))) {
    throw invalid(`${path} must be an ISO 8601 UTC time ending in Z`);
  }
  return v;
}

export function tagList(value: unknown, path = "tags"): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50) throw invalid(`${path} must be an array of at most 50 tags`);
  const out = new Set<string>();
  for (const [i, t] of value.entries()) {
    if (typeof t !== "string") throw invalid(`${path}[${i}] must be a string`);
    const tag = normaliseTag(t);
    if (!TAG.test(tag)) throw invalid(`${path}[${i}] must be 1-64 characters from a-z 0-9 . _ : -`);
    out.add(tag);
  }
  return [...out];
}

/** A stored tag: 1-64 characters from a-z 0-9 . _ : - , starting with a letter or digit. */
export const TAG = /^[a-z0-9][a-z0-9._:-]{0,63}$/;

/** "@Smoke " -> "smoke". Playwright tags start with @; the console stores them without it. */
export function normaliseTag(t: string): string {
  return t.trim().replace(/^@/, "").toLowerCase();
}

function listOr(items: readonly string[]): string {
  return items.length <= 2 ? items.join(" or ") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`;
}

export const PATTERNS = {
  pool: { pattern: /^[a-z0-9][a-z0-9-]{0,31}$/, max: 32, patternHint: "must be 1-32 characters from a-z 0-9 -, starting with a letter or digit" },
  agentName: { pattern: /^[A-Za-z0-9._-]{1,64}$/, max: 64, patternHint: "must be 1-64 characters from A-Z a-z 0-9 . _ -" },
  artifactName: { pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/, max: 200, patternHint: "must be 1-200 characters from A-Z a-z 0-9 . _ -, starting with a letter or digit" },
  buildId: { pattern: /^[A-Za-z0-9._-]{1,100}$/, max: 100, patternHint: "must be 1-100 characters from A-Z a-z 0-9 . _ -" },
  caseId: { pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/, max: 40, patternHint: "must be 1-40 characters from A-Z a-z 0-9 . _ -, starting with a letter or digit" },
  pollToken: { pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/, max: 128, patternHint: "must be 1-128 characters from A-Z a-z 0-9 . _ -, starting with a letter or digit" },
} satisfies Record<string, StrOpts>;

/** An http(s) address without user name or password, for example the site under test. */
export function httpUrl(o: Obj, field: string, path = field): string | null {
  const v = o[field];
  if (v === undefined || v === null || v === "") return null;
  const s = str(o, field, { max: 500 }, path).trim();
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw invalid(`${path} must be an http or https address`);
  }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || /\s/.test(s)) throw invalid(`${path} must be an http or https address`);
  if (u.username || u.password) throw invalid(`${path} must not contain a user name or password`);
  return s;
}

/** Test files or folders to pass to the runner, for example tests/e2e/dashboard. */
export function testPaths(value: unknown, path = "paths"): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 50) throw invalid(`${path} must be an array of at most 50 test paths`);
  const out: string[] = [];
  for (const [i, v] of value.entries()) {
    if (typeof v !== "string") throw invalid(`${path}[${i}] must be a string`);
    const t = v.trim();
    if (!t) continue;
    // Paths go to the runner as arguments: refuse anything it could read as an option.
    if (t.length > 300 || t.startsWith("-") || /[\u0000-\u001f]/.test(t)) {
      throw invalid(`${path}[${i}] must be a test file or folder of at most 300 characters, not starting with -`);
    }
    if (!out.includes(t)) out.push(t);
  }
  return out;
}
