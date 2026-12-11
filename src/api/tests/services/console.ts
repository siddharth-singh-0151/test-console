/** Loading and validating console entities. */
import type { Env } from "../../../env";
import { parseCron, CronError } from "../../../lib/cron";
import { ApiError, invalid, notFound } from "../../../lib/http";
import {
  bool, httpUrl, int, normaliseTag, nullableStr, num, oneOf, optOneOf, PATTERNS, str, TAG, tagList, testPaths, type Obj,
} from "../../../lib/validate";

export const CASE_TYPES = ["manual", "screenshot", "playwright", "automated"] as const;
export type CaseType = (typeof CASE_TYPES)[number];
export const AUTOMATED_TYPES: CaseType[] = ["screenshot", "playwright", "automated"];
export const PRIORITIES = ["P0", "P1", "P2"] as const;
export const DEFAULT_SCREENSHOT = "screenshot.png";
export const DEFAULT_THRESHOLD = 0.001;

export async function getApp(env: Env, id: string) {
  const app = await env.DB.prepare("SELECT * FROM tc_applications WHERE id = ?").bind(id).first<AppRow>();
  if (!app) throw notFound(`no application ${id}`);
  return app;
}
export async function getCase(env: Env, id: string) {
  const row = await env.DB.prepare("SELECT * FROM tc_cases WHERE id = ?").bind(id).first<CaseRow>();
  if (!row) throw notFound(`no case ${id}`);
  return row;
}
export async function getProfile(env: Env, id: string) {
  const row = await env.DB.prepare("SELECT * FROM tc_profiles WHERE id = ?").bind(id).first<ProfileRow>();
  if (!row) throw notFound(`no profile ${id}`);
  return row;
}
export async function getSchedule(env: Env, id: string) {
  const row = await env.DB.prepare("SELECT * FROM tc_schedules WHERE id = ?").bind(id).first<ScheduleRow>();
  if (!row) throw notFound(`no schedule ${id}`);
  return row;
}

export interface AppRow {
  id: string; name: string; repo_url: string; default_ref: string | null; owner: string; target_url: string | null;
  created_at: string; updated_at: string;
}
export interface CaseRow {
  id: string; application_id: string; type: CaseType; ref: string | null; title: string; key: string | null;
  feature: string; priority: string | null; description: string; steps: string; expected: string;
  script_ref: string; tags: string; source: string;
  linked_at: string | null; last_status: string | null; last_run_id: string | null; last_result_at: string | null;
  screenshot_name: string | null; diff_threshold: number | null;
  baseline_key: string | null; baseline_width: number | null; baseline_height: number | null;
  baseline_by: string | null; baseline_at: string | null; created_at: string; updated_at: string;
}
export interface ProfileRow {
  id: string; application_id: string; name: string; kind: "simple" | "comprehensive"; tag: string | null;
  mode: "playwright" | "command"; command: string | null; paths: string; timeout_minutes: number;
  created_at: string; updated_at: string;
}
export interface ScheduleRow {
  id: string; profile_id: string; cron: string; pool: string; ref: string | null; enabled: number;
  next_run_at: string | null; last_run_at: string | null; created_at: string; updated_at: string;
}

export function appOut(a: AppRow) {
  return { id: a.id, name: a.name, repoUrl: a.repo_url, defaultRef: a.default_ref, owner: a.owner, targetUrl: a.target_url,
    createdAt: a.created_at, updatedAt: a.updated_at };
}

export type Coverage = "automated" | "partial" | "manual";

/**
 * Synapse's coverage states, worked out from results instead of a code scan. A case is automated
 * once an agent result has linked to it, whatever its type (as in Synapse, where a linked test
 * makes even a manual-layer case automated). Otherwise a manual check is manual and an automated
 * case is partial: it should be automated but no test has reported it yet.
 */
export function coverageOf(c: Pick<CaseRow, "type" | "linked_at">): Coverage {
  if (c.linked_at) return "automated";
  return c.type === "manual" ? "manual" : "partial";
}

const lastResult = (c: CaseRow) =>
  c.last_status ? { status: c.last_status, runId: c.last_run_id, at: c.last_result_at } : null;

/** The short form used by the cases list, which can hold thousands of cases. */
export function caseSlim(c: CaseRow) {
  return {
    id: c.id, ref: c.ref, title: c.title, type: c.type, feature: c.feature, priority: c.priority,
    key: c.key, scriptRef: c.script_ref, tags: JSON.parse(c.tags) as string[], coverage: coverageOf(c), lastResult: lastResult(c),
    hasBaseline: Boolean(c.baseline_key),
  };
}

export function caseOut(c: CaseRow) {
  return {
    id: c.id, applicationId: c.application_id, type: c.type, ref: c.ref, title: c.title, key: c.key,
    feature: c.feature, priority: c.priority, description: c.description, steps: c.steps, expected: c.expected,
    scriptRef: c.script_ref, tags: JSON.parse(c.tags) as string[], source: c.source,
    coverage: coverageOf(c), linkedAt: c.linked_at, lastResult: lastResult(c),
    screenshotName: c.type === "screenshot" ? (c.screenshot_name ?? DEFAULT_SCREENSHOT) : null,
    diffThreshold: c.type === "screenshot" ? (c.diff_threshold ?? DEFAULT_THRESHOLD) : null,
    baseline: c.baseline_key
      ? { width: c.baseline_width, height: c.baseline_height, approvedBy: c.baseline_by, approvedAt: c.baseline_at }
      : null,
    createdAt: c.created_at, updatedAt: c.updated_at,
  };
}
export function profileOut(p: ProfileRow) {
  return { id: p.id, applicationId: p.application_id, name: p.name, kind: p.kind, tag: p.tag, mode: p.mode,
    command: p.command, paths: JSON.parse(p.paths) as string[], timeoutMinutes: p.timeout_minutes,
    createdAt: p.created_at, updatedAt: p.updated_at };
}
export function scheduleOut(s: ScheduleRow & { profile_name?: string; application_id?: string }) {
  return { id: s.id, profileId: s.profile_id, profileName: s.profile_name, applicationId: s.application_id,
    cron: s.cron, pool: s.pool, ref: s.ref, enabled: s.enabled === 1, nextRunAt: s.next_run_at,
    lastRunAt: s.last_run_at, createdAt: s.created_at, updatedAt: s.updated_at };
}

const REPO = /^(https:\/\/|ssh:\/\/|git@)[^\s]{3,500}$/;

/** Fields for create (all required ones) or update (only those present). */
export function appInput(b: Obj, partial: boolean) {
  const out: Partial<{ name: string; repo_url: string; default_ref: string | null; owner: string; target_url: string | null }> = {};
  if (!partial || b.name !== undefined) out.name = str(b, "name", { max: 100 }).trim();
  if (!partial || b.repoUrl !== undefined) {
    const repo = b.repoUrl === undefined || b.repoUrl === "" ? "" : str(b, "repoUrl", { max: 500 });
    if (repo && !REPO.test(repo)) throw invalid("repoUrl must start with https://, ssh:// or git@");
    out.repo_url = repo;
  }
  if (!partial || b.defaultRef !== undefined) out.default_ref = nullableStr(b, "defaultRef", { max: 200 });
  if (!partial || b.owner !== undefined) out.owner = b.owner === undefined || b.owner === "" ? "" : str(b, "owner", { max: 200 });
  if (!partial || b.targetUrl !== undefined) out.target_url = httpUrl(b, "targetUrl");
  return out;
}

function optText(b: Obj, field: string, max: number): string {
  return b[field] === undefined || b[field] === null ? "" : str(b, field, { min: 0, max });
}

export function caseInput(b: Obj, existing: CaseRow | null) {
  const type = existing && b.type === undefined ? existing.type : oneOf(b, "type", CASE_TYPES);
  const out: Record<string, unknown> = { type };
  if (!existing || b.title !== undefined) out.title = str(b, "title", { max: 300 }).trim();
  const ref = b.ref === undefined ? (existing?.ref ?? null) : nullableStr(b, "ref", PATTERNS.caseId);
  if (!existing || b.ref !== undefined) out.ref = ref;
  let key = b.key === undefined ? (existing?.key ?? null) : nullableStr(b, "key", { max: 1600 });
  if (type === "manual") key = null;
  else if (!key && !ref) throw invalid(`${type} cases need a key or a case ID: it is how results find the case`);
  if (!existing || b.key !== undefined || b.type !== undefined) out.key = key;
  if (!existing || b.feature !== undefined) out.feature = optText(b, "feature", 100).trim();
  if (!existing || b.priority !== undefined) {
    out.priority = b.priority === undefined || b.priority === null || b.priority === "" ? null : oneOf(b, "priority", PRIORITIES);
  }
  if (!existing || b.description !== undefined) out.description = optText(b, "description", 20_000);
  if (!existing || b.steps !== undefined) out.steps = optText(b, "steps", 20_000);
  if (!existing || b.expected !== undefined) out.expected = optText(b, "expected", 20_000);
  if (!existing || b.scriptRef !== undefined) out.script_ref = optText(b, "scriptRef", 500);
  if (!existing || b.tags !== undefined) out.tags = JSON.stringify(tagList(b.tags));
  if (type === "screenshot") {
    if (b.screenshotName !== undefined) out.screenshot_name = str(b, "screenshotName", PATTERNS.artifactName);
    if (b.diffThreshold !== undefined) out.diff_threshold = num(b, "diffThreshold", 0, 1);
  } else if (existing?.type === "screenshot" || b.type !== undefined) {
    Object.assign(out, { screenshot_name: null, diff_threshold: null });
    if (existing?.type === "screenshot") {
      Object.assign(out, { baseline_key: null, baseline_width: null, baseline_height: null, baseline_by: null, baseline_at: null });
    }
  }
  return out;
}

export function profileInput(b: Obj, existing: ProfileRow | null) {
  const kind = existing && b.kind === undefined ? existing.kind : oneOf(b, "kind", ["simple", "comprehensive"] as const);
  const mode = existing && b.mode === undefined ? existing.mode : (optOneOf(b, "mode", ["playwright", "command"] as const) ?? "playwright");
  const out: Record<string, unknown> = { kind, mode };
  if (!existing || b.name !== undefined) out.name = str(b, "name", { max: 100 }).trim();
  const paths = b.paths === undefined ? (existing ? (JSON.parse(existing.paths) as string[]) : []) : testPaths(b.paths);
  if (kind === "comprehensive" && paths.length) throw invalid("a comprehensive profile runs everything, so it can't list test paths");
  if (mode === "command" && paths.length) throw invalid("test paths only apply to Playwright profiles");
  out.paths = JSON.stringify(paths);
  // A simple profile is a subset: by tag (default smoke), by test paths, or both.
  const tagRaw = b.tag === undefined
    ? (existing ? existing.tag : kind === "simple" && !paths.length ? "smoke" : null)
    : nullableStr(b, "tag", { max: 64 });
  out.tag = kind === "simple" && tagRaw ? normaliseTag(tagRaw) : null;
  if (kind === "simple") {
    if (!out.tag && !paths.length) throw invalid("a simple profile needs a tag, test paths, or both");
    if (out.tag && !TAG.test(out.tag as string)) throw invalid("tag must be 1-64 characters from a-z 0-9 . _ : -");
  }
  const command = b.command === undefined ? (existing?.command ?? null) : nullableStr(b, "command", { max: 2000 });
  if (mode === "command" && !command) throw invalid("command is required when mode is command");
  out.command = mode === "command" ? command : null;
  if (!existing || b.timeoutMinutes !== undefined) out.timeout_minutes = b.timeoutMinutes === undefined ? 60 : int(b, "timeoutMinutes", 1, 1440);
  return out;
}

export function scheduleInput(b: Obj, existing: ScheduleRow | null) {
  const out: Record<string, unknown> = {};
  if (!existing || b.cron !== undefined) {
    const cron = str(b, "cron", { max: 100 }).trim().replace(/\s+/g, " ");
    try {
      parseCron(cron);
    } catch (err) {
      if (err instanceof CronError) throw invalid(`cron: ${err.message}`);
      throw err;
    }
    out.cron = cron;
  }
  if (!existing || b.pool !== undefined) out.pool = b.pool === undefined ? "default" : str(b, "pool", PATTERNS.pool);
  if (!existing || b.ref !== undefined) out.ref = nullableStr(b, "ref", { max: 200 });
  if (!existing || b.enabled !== undefined) out.enabled = b.enabled === undefined ? 1 : bool(b, "enabled") ? 1 : 0;
  return out;
}

/** Builds "SET a = ?, b = ?" from a field map. Column names come from our code, never input. */
export function setClause(fields: Record<string, unknown>) {
  const cols = Object.keys(fields);
  return { sql: cols.map((c) => `${c} = ?`).join(", "), values: cols.map((c) => fields[c] ?? null) };
}

/** Turns a UNIQUE violation into a 409 with a readable message. */
export async function unique<T>(p: Promise<T>, message: string): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (String(err).includes("UNIQUE constraint failed")) throw new ApiError("conflict", message);
    throw err;
  }
}

/**
 * Cases a profile selects: comprehensive = all; simple = the cases tagged with its tag. A simple
 * profile defined only by test paths selects tests, not cases, so it lists none here.
 */
export async function profileCases(env: Env, p: ProfileRow, types: CaseType[]) {
  if (p.kind === "simple" && !p.tag) return [];
  const marks = types.map(() => "?").join(", ");
  const rows = await env.DB.prepare(
    `SELECT * FROM tc_cases WHERE application_id = ? AND type IN (${marks}) ORDER BY feature, COALESCE(ref, ''), title`,
  ).bind(p.application_id, ...types).all<CaseRow>();
  return p.kind === "comprehensive" ? rows.results : rows.results.filter((c) => (JSON.parse(c.tags) as string[]).includes(p.tag!));
}

/** Playwright --grep for a profile: @tag for a simple profile with a tag, otherwise null (everything). */
export function profileGrep(p: ProfileRow): string | null {
  if (p.mode !== "playwright" || p.kind === "comprehensive" || !p.tag) return null;
  return `@${p.tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
}

/** Test paths a profile limits a Playwright run to; empty means all tests. */
export function profilePaths(p: ProfileRow): string[] {
  return p.mode === "playwright" ? (JSON.parse(p.paths) as string[]) : [];
}
