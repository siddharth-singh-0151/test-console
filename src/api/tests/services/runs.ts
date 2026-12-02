/** Run lifecycle rules shared by the reporting API, the console and the cron sweep. */
import type { Env } from "../../../env";
import { ApiError, nowIso } from "../../../lib/http";

export type TestStatus = "passed" | "failed" | "skipped";
export type RunStatus = "queued" | "running" | "passed" | "failed" | "skipped" | "error";

/** Key that links a reported test to a case: "file › name", or name alone without a file. */
export function caseKey(file: string | undefined | null, name: string): string {
  return file ? `${file} › ${name}` : name;
}

/** One case, several entries (Playwright projects): failed > passed > skipped. */
export function combine(statuses: TestStatus[]): TestStatus {
  if (statuses.includes("failed")) return "failed";
  if (statuses.includes("passed")) return "passed";
  return "skipped";
}

/**
 * Final status of a finished run: error if the agent said error; failed if the agent said
 * failed or any result failed (screenshot checks can fail a run the agent called passed);
 * passed if anything passed; otherwise skipped.
 */
export function finalStatus(reported: RunStatus | null, results: TestStatus[]): RunStatus {
  if (reported === "error") return "error";
  if (reported === "failed" || results.includes("failed")) return "failed";
  if (reported === "passed" || results.includes("passed")) return "passed";
  return "skipped";
}

/** Ends a queued or running run with error. Returns false if it had already ended. */
export async function endRunWithError(env: Env, runId: string, reason: string): Promise<boolean> {
  const now = nowIso();
  const res = await env.DB.prepare(
    `UPDATE tc_runs SET status = 'error', status_reason = ?, finished_at = COALESCE(finished_at, ?)
     WHERE id = ? AND status IN ('queued', 'running')`,
  )
    .bind(reason, now, runId)
    .run();
  return res.meta.changes > 0;
}

/** Ends every run an agent holds; used by poll, revoke and the offline sweep. */
export async function endAgentRuns(env: Env, agentId: string, reason: string, exceptRunId?: string): Promise<number> {
  const res = await env.DB.prepare(
    `UPDATE tc_runs SET status = 'error', status_reason = ?, finished_at = COALESCE(finished_at, ?)
     WHERE agent_id = ? AND status = 'running' AND results_at IS NULL AND id != ?`,
  )
    .bind(reason, nowIso(), agentId, exceptRunId ?? "")
    .run();
  return res.meta.changes;
}

export interface RunRow {
  id: string;
  application_id: string;
  status: RunStatus;
  kind: "agent" | "manual";
  agent_id: string | null;
  results_at: string | null;
}

/** A run the calling agent may write to, or the right 404/409 for the contract. */
export async function agentRun(env: Env, runId: string, agentId: string): Promise<RunRow> {
  const run = await env.DB.prepare(
    "SELECT id, application_id, status, kind, agent_id, results_at FROM tc_runs WHERE id = ?",
  )
    .bind(runId)
    .first<RunRow>();
  if (!run || run.agent_id !== agentId) throw new ApiError("not_found", `run ${runId} is not assigned to this agent`);
  return run;
}
