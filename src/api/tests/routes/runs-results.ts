import type { Env } from "../../../env";
import { ApiError, conflict, KB, MB, newId, nowIso, ok, readJson, stripAnsi, tooLarge, truncateUtf8 } from "../../../lib/http";
import { arr, bool, int, object, oneOf, optStr, PATTERNS, str, utcTime, type Obj } from "../../../lib/validate";
import { route } from "../route";
import { refreshCases } from "../services/coverage";
import { screenshotOutcome, type ShotRow } from "../services/screenshots";
import { agentRun, caseKey, finalStatus, type TestStatus } from "../services/runs";

const MAX_TESTS = 5000;
const MAX_CASE_IDS = 20;
const MAX_ROWS = 20_000;
const MAX_CHECKS = 100;
const RUN_LOG_MAX = 5 * MB;
const TEST_ERROR_MAX = 16 * KB;
const TEST_LOG_MAX = 256 * KB;
const CHECKS_MAX = 64 * KB;
/** Marks a per-test log entry that points to another row's log (NUL never starts real output). */
export const SHARED_LOG = "\u0000";

export interface Check {
  claim: string;
  expected?: string;
  actual?: string;
  pass: boolean;
  file?: string;
}

interface Entry {
  name: string;
  file: string;
  project: string;
  status: TestStatus;
  durationMs: number | null;
  retries: number;
  caseIds: string[];
  checks: Check[];
  component?: string;
  error?: string;
  log?: string;
}

interface CaseRow {
  id: string;
  ref: string | null;
  key: string | null;
  type: string;
  tags: string;
  screenshot_name: string | null;
  diff_threshold: number | null;
}


/** POST /v1/runs/{runId}/results: finishes the run. The first accepted results are final. */
export default route({
  method: "POST",
  path: "/v1/runs/:runId/results",
  auth: "agent",
  async handler({ request, env, params, auth: agent }) {
    const body = object(await readJson(request, 10 * MB));
    const reported = oneOf(body, "status", ["passed", "failed", "skipped", "error"] as const);
    const startedAt = utcTime(body, "startedAt");
    const finishedAt = utcTime(body, "finishedAt");
    if (Date.parse(finishedAt) < Date.parse(startedAt)) throw new ApiError("invalid_request", "finishedAt is before startedAt");
    const commit = optStr(body, "commit", { max: 64 });
    const runLog = body.log === undefined ? undefined : str(body, "log", { min: 0, max: Number.MAX_SAFE_INTEGER });
    if (!Array.isArray(body.tests)) throw new ApiError("invalid_request", "tests must be an array");
    if (body.tests.length > MAX_TESTS) throw tooLarge(`at most ${MAX_TESTS} tests per results call`);
    const entries = arr(body, "tests", MAX_TESTS).map((t, i) => parseEntry(t, i));

    const run = await agentRun(env, params.runId!, agent.id);
    if (run.results_at) return ok(); // already reported: retries are safe
    if (run.status !== "running") throw conflict(`run ${run.id} has ended`);

    const cases = await env.DB.prepare(
      `SELECT id, ref, key, type, tags, screenshot_name, diff_threshold FROM tc_cases
       WHERE application_id = ? AND (key IS NOT NULL OR ref IS NOT NULL)`,
    )
      .bind(run.application_id)
      .all<CaseRow>();
    const byKey = new Map(cases.results.filter((c) => c.key).map((c) => [c.key!, c]));
    const byRef = new Map(cases.results.filter((c) => c.ref).map((c) => [c.ref!, c]));
    const shots = await env.DB.prepare(
      `SELECT case_id, name, test_project, compare_status, diff_ratio, width, height
       FROM tc_artifacts WHERE run_id = ? AND case_id IS NOT NULL`,
    )
      .bind(run.id)
      .all<ShotRow>();

    const claim = newId("claim");
    const now = nowIso();
    const rows: Record<string, unknown>[] = [];
    const testLogs: Record<string, string> = {};
    for (const e of entries) {
      // Case IDs the test reports come first (Synapse's qaTag), then the test's key.
      const linked = e.caseIds.map((id) => byRef.get(id)).filter((c): c is CaseRow => Boolean(c));
      const unknown = e.caseIds.filter((id) => !byRef.has(id));
      const byName = byKey.get(caseKey(e.file, e.name));
      const targets: (CaseRow | null)[] = linked.length ? linked : [byName ?? null];
      let firstId: string | null = null;
      for (const c of targets) {
        if (rows.length >= MAX_ROWS) throw tooLarge(`at most ${MAX_ROWS.toLocaleString("en")} case results per results call`);
        const id = newId("res");
        let status: TestStatus = e.status;
        let reason: string | null = e.retries > 0 && e.status === "passed" ? `passed on retry ${e.retries}` : null;
        if (c?.type === "screenshot") ({ status, reason } = screenshotOutcome(c, e, shots.results));
        // A test linked to several cases stores its log once; the other rows point to it.
        if (e.log) testLogs[id] = firstId ? `${SHARED_LOG}${firstId}` : truncateUtf8(stripAnsi(e.log), TEST_LOG_MAX);
        firstId ??= id;
        rows.push({
          id,
          case_id: c?.id ?? null,
          case_type: c?.type ?? null,
          case_ref: c?.ref ?? null,
          unknown_ids: unknown.length ? JSON.stringify(unknown) : null,
          name: e.name,
          file: e.file,
          project: e.project,
          component: e.component ?? componentTag(c ?? undefined),
          status,
          reason,
          reported_status: e.status,
          duration_ms: e.durationMs,
          error: e.error ? truncateUtf8(stripAnsi(e.error), TEST_ERROR_MAX) : null,
          checks: e.checks.length ? checksJson(e.checks) : null,
          retries: e.retries,
          has_log: e.log ? 1 : 0,
          position: rows.length,
        });
      }
    }
    const status = finalStatus(reported, rows.map((r) => r.status as TestStatus));

    // Logs go to R2 first under claim-specific keys, so a losing retry can't overwrite them.
    const prefix = `tests/runs/${run.id}/${claim}`;
    const logKey = runLog ? `${prefix}/run.log` : null;
    const testLogsKey = Object.keys(testLogs).length ? `${prefix}/test-logs.json` : null;
    let wonClaim = false;
    try {
      if (logKey) {
        await env.BUCKET.put(logKey, truncateUtf8(stripAnsi(runLog!), RUN_LOG_MAX, "end"), {
          httpMetadata: { contentType: "text/plain; charset=utf-8" },
        });
      }
      if (testLogsKey) {
        await env.BUCKET.put(testLogsKey, JSON.stringify(testLogs), { httpMetadata: { contentType: "application/json" } });
      }

      // One transaction: claim, insert results, set the final status. Inserts and the final
      // update only take effect for the call whose claim won.
      const won = "EXISTS (SELECT 1 FROM tc_runs WHERE id = ? AND results_claim = ?)";
      const statements = [
        env.DB.prepare(
          `UPDATE tc_runs SET results_at = ?, results_claim = ?
           WHERE id = ? AND agent_id = ? AND status = 'running' AND results_at IS NULL`,
        ).bind(now, claim, run.id, agent.id),
        ...chunkJson(rows, 900 * KB).map((chunk) =>
          env.DB.prepare(
            `INSERT INTO tc_results (id, run_id, case_id, case_type, case_ref, unknown_ids, name, file, project, component,
               status, reason, reported_status, duration_ms, error, checks, retries, has_log, position)
             SELECT value ->> 'id', ?, value ->> 'case_id', value ->> 'case_type', value ->> 'case_ref',
               value ->> 'unknown_ids', value ->> 'name', value ->> 'file', value ->> 'project', value ->> 'component',
               value ->> 'status', value ->> 'reason', value ->> 'reported_status', value ->> 'duration_ms',
               value ->> 'error', value ->> 'checks', value ->> 'retries', value ->> 'has_log', value ->> 'position'
             FROM json_each(?) WHERE ${won}`,
          ).bind(run.id, chunk, run.id, claim),
        ),
        // The full log replaces the live output; keep the live output if the agent sent no log.
        env.DB.prepare(
          `UPDATE tc_runs SET status = ?, reported_status = ?, started_at = ?, finished_at = ?,
             tested_commit = ?, log_key = ?, test_logs_key = ?, live_log = CASE WHEN ? IS NULL THEN live_log END
           WHERE id = ? AND results_claim = ?`,
        ).bind(status, reported, startedAt, finishedAt, commit ?? null, logKey, testLogsKey, logKey, run.id, claim),
      ];
      const results = await env.DB.batch(statements);
      wonClaim = results[0]!.meta.changes === 1;
    } finally {
      if (!wonClaim) await cleanup(env, [logKey, testLogsKey]);
    }
    if (wonClaim) {
      await env.DB.prepare("UPDATE tc_agents SET reported_status = 'idle' WHERE id = ?").bind(agent.id).run();
      await refreshCases(env, run.id);
      return ok();
    }

    // Another call won, or the run ended meanwhile.
    const after = await env.DB.prepare("SELECT results_at FROM tc_runs WHERE id = ?").bind(run.id).first<{ results_at: string | null }>();
    if (after?.results_at) return ok();
    throw conflict(`run ${run.id} has ended`);
  },
});

const SPEC_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/i;

/**
 * Accepts AT-08b's current name format, "login.spec.ts > Login > works" with no file, as well
 * as the spec's: name "Login › works" plus file "login.spec.ts".
 */
export function normaliseName(name: string, file: string): { name: string; file: string } {
  if (file || !name.includes(" > ")) return { name, file };
  const parts = name.split(" > ").map((s) => s.trim()).filter(Boolean);
  if (parts.length > 1 && SPEC_FILE.test(parts[0]!)) return { file: parts[0]!, name: parts.slice(1).join(" › ") };
  return { name: parts.join(" › "), file };
}

function parseEntry(value: unknown, i: number): Entry {
  const path = `tests[${i}]`;
  const t = object(value, path) as Obj;
  const named = normaliseName(
    str(t, "name", { max: 1000 }, `${path}.name`),
    optStr(t, "file", { max: 500 }, `${path}.file`) ?? "",
  );
  const entry: Entry = {
    ...named,
    status: oneOf(t, "status", ["passed", "failed", "skipped"] as const, `${path}.status`),
    // Optional, so agents that leave it out (AT-08b's command mode) aren't refused.
    durationMs: t.durationMs === undefined || t.durationMs === null ? null : int(t, "durationMs", 0, Number.MAX_SAFE_INTEGER, `${path}.durationMs`),
    project: optStr(t, "project", { max: 100 }, `${path}.project`) ?? "",
    retries: t.retries === undefined ? 0 : int(t, "retries", 0, 100, `${path}.retries`),
    caseIds: caseIds(t.caseIds, `${path}.caseIds`),
    checks: checks(t.checks, `${path}.checks`),
  };
  const component = optStr(t, "component", { max: 100 }, `${path}.component`);
  if (component) entry.component = component;
  const error = optStr(t, "error", { min: 0, max: Number.MAX_SAFE_INTEGER }, `${path}.error`);
  if (error) entry.error = error;
  const log = optStr(t, "log", { min: 0, max: Number.MAX_SAFE_INTEGER }, `${path}.log`);
  if (log) entry.log = log;
  return entry;
}

function caseIds(value: unknown, path: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_CASE_IDS) throw new ApiError("invalid_request", `${path} must be an array of at most ${MAX_CASE_IDS} case IDs`);
  const out: string[] = [];
  for (const [i, v] of value.entries()) {
    if (typeof v !== "string" || !PATTERNS.caseId.pattern.test(v)) throw new ApiError("invalid_request", `${path}[${i}] ${PATTERNS.caseId.patternHint}`);
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

const cut = (v: string, max: number) => (v.length > max ? `${v.slice(0, max - 1)}…` : v);

function checks(value: unknown, path: string): Check[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ApiError("invalid_request", `${path} must be an array`);
  return value.slice(0, MAX_CHECKS).map((v, i) => {
    const p = `${path}[${i}]`;
    const c = object(v, p);
    const check: Check = { claim: cut(str(c, "claim", { max: 100_000 }, `${p}.claim`), 500), pass: bool(c, "pass", `${p}.pass`) };
    for (const f of ["expected", "actual"] as const) {
      if (c[f] !== undefined && c[f] !== null) check[f] = cut(typeof c[f] === "string" ? (c[f] as string) : JSON.stringify(c[f]), 2000);
    }
    if (c.file !== undefined && c.file !== null) {
      const file = str(c, "file", PATTERNS.artifactName, `${p}.file`);
      check.file = file;
    }
    return check;
  });
}

const UTF8 = new TextEncoder();

function checksJson(list: Check[]): string {
  let json = JSON.stringify(list);
  while (UTF8.encode(json).byteLength > CHECKS_MAX && list.length > 1) {
    list = list.slice(0, Math.floor(list.length / 2));
    json = JSON.stringify(list);
  }
  return json;
}

function componentTag(c: CaseRow | undefined): string | null {
  if (!c) return null;
  const tag = (JSON.parse(c.tags) as string[]).find((t) => t.startsWith("component:"));
  return tag ? tag.slice("component:".length) : null;
}

/** Splits rows into JSON arrays of at most maxBytes UTF-8 each (D1 limits one value to 2 MB). */
function chunkJson(rows: unknown[], maxBytes: number): string[] {
  const chunks: string[] = [];
  let current: string[] = [];
  let size = 2;
  for (const row of rows) {
    const s = JSON.stringify(row);
    const len = UTF8.encode(s).byteLength;
    if (current.length && size + len + 1 > maxBytes) {
      chunks.push(`[${current.join(",")}]`);
      current = [];
      size = 2;
    }
    current.push(s);
    size += len + 1;
  }
  if (current.length) chunks.push(`[${current.join(",")}]`);
  return chunks;
}

async function cleanup(env: Env, keys: (string | null)[]) {
  const real = keys.filter((k): k is string => k !== null);
  if (real.length) await env.BUCKET.delete(real);
}
