import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { hashToken, newToken } from "../src/lib/auth";
import { encodePng, type Rgba } from "../src/lib/png";

export const ORIGIN = "https://tools.example";
let seq = 0;
export const uid = (p: string) => `${p}_t${Date.now().toString(36)}${(seq++).toString(36)}`;
export const iso = (ms = Date.now()) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

export function api(path: string, init: RequestInit = {}) {
  return exports.default.fetch(`${ORIGIN}/tests/api${path}`, init);
}

export function postJson(path: string, body: unknown, token?: string, extra: Record<string, string> = {}) {
  return api(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra },
    body: JSON.stringify(body),
  });
}

export function agentGet(path: string, token: string) {
  return api(path, { headers: { Authorization: `Bearer ${token}` } });
}

/** Console calls: signed in through DEV_CONSOLE_USER, plus the CSRF header. */
export function consoleCall(path: string, method = "GET", body?: unknown) {
  const headers: Record<string, string> = { "X-Tests-Console": "1" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return api(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

export async function seedApp(name = uid("App")) {
  const id = uid("app");
  await env.DB.prepare(
    "INSERT INTO tc_applications (id, name, repo_url, owner, created_at, updated_at) VALUES (?, ?, 'https://git.example/app-tests.git', 'eng', ?, ?)",
  ).bind(id, name, iso(), iso()).run();
  return id;
}

export async function seedRegistrationToken(expiresInMs = 3600_000) {
  const token = newToken("registration");
  await env.DB.prepare(
    "INSERT INTO tc_registration_tokens (id, token_hash, created_by, created_at, expires_at) VALUES (?, ?, 'tester', ?, ?)",
  ).bind(uid("reg"), await hashToken(token), iso(), iso(Date.now() + expiresInMs)).run();
  return token;
}

export async function registerAgent(pool = "default", name = "linux-01") {
  const registrationToken = await seedRegistrationToken();
  const res = await postJson("/v1/agents/register", { registrationToken, name, os: "linux", pool });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as { agentId: string; agentToken: string };
}

export async function seedBuildToken(applicationId: string) {
  const token = newToken("build");
  await env.DB.prepare(
    "INSERT INTO tc_build_tokens (id, application_id, name, token_hash, created_by, created_at) VALUES (?, ?, 'CI', ?, 'tester', ?)",
  ).bind(uid("btk"), applicationId, await hashToken(token), iso()).run();
  return token;
}

interface RunOpts {
  pool?: string;
  mode?: "playwright" | "command";
  command?: string | null;
  grep?: string | null;
  ref?: string | null;
  createdAt?: string;
}

export async function queueRun(applicationId: string, o: RunOpts = {}) {
  const id = uid("run");
  await env.DB.prepare(
    `INSERT INTO tc_runs (id, application_id, kind, trigger, status, pool, repo_url, ref, mode, command, grep, timeout_minutes, created_at)
     VALUES (?, ?, 'agent', 'manual', 'queued', ?, 'https://git.example/app-tests.git', ?, ?, ?, ?, 60, ?)`,
  ).bind(id, applicationId, o.pool ?? "default", o.ref === undefined ? "main" : o.ref, o.mode ?? "playwright", o.command ?? null,
    o.grep === undefined ? "@smoke" : o.grep, o.createdAt ?? iso()).run();
  return id;
}

interface CaseOpts {
  type?: "manual" | "screenshot" | "playwright" | "automated";
  key?: string | null;
  tags?: string[];
  screenshotName?: string | null;
  threshold?: number | null;
  baseline?: Rgba;
}

export async function seedCase(applicationId: string, title: string, o: CaseOpts = {}) {
  const id = uid("case");
  let baselineKey: string | null = null;
  if (o.baseline) {
    baselineKey = `tests/baselines/${id}/test.png`;
    await env.BUCKET.put(baselineKey, await encodePng(o.baseline));
  }
  await env.DB.prepare(
    `INSERT INTO tc_cases (id, application_id, type, title, key, tags, screenshot_name, diff_threshold, baseline_key,
       baseline_width, baseline_height, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, applicationId, o.type ?? "playwright", title, o.key === undefined ? title : o.key,
    JSON.stringify(o.tags ?? []), o.screenshotName ?? null, o.threshold ?? null, baselineKey,
    o.baseline?.width ?? null, o.baseline?.height ?? null, iso(), iso()).run();
  return id;
}

export function solid(width: number, height: number, rgb: [number, number, number]): Rgba {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([...rgb, 255], i);
  return { width, height, data };
}

export async function uploadFile(runId: string, token: string, query: Record<string, string>, bytes: Uint8Array, type = "image/png") {
  return api(`/v1/runs/${runId}/artifacts?${new URLSearchParams(query)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": type, "Content-Length": String(bytes.byteLength) },
    body: bytes,
  });
}

export function results(tests: unknown[], extra: Record<string, unknown> = {}) {
  return { status: "passed", startedAt: "2026-12-01T10:00:00Z", finishedAt: "2026-12-01T10:03:00Z", tests, log: "run log", ...extra };
}

export async function runRow(id: string) {
  return env.DB.prepare("SELECT * FROM tc_runs WHERE id = ?").bind(id).first<Record<string, unknown>>();
}

export async function resultRows(runId: string) {
  return (await env.DB.prepare("SELECT * FROM tc_results WHERE run_id = ? ORDER BY position").bind(runId).all<Record<string, unknown>>()).results;
}
