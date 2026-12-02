/** Keeps each case's coverage (linked or not) and last result up to date as runs finish. */
import type { Env } from "../../../env";
import { screenshotOutcome, type ShotRow } from "./screenshots";
import { recomputeRunStatus } from "./run-view";
import type { TestStatus } from "./runs";

/**
 * After a run's results are final (or change: a manual check, a baseline approval, a late
 * screenshot), copies each case's combined result in that run onto the case: failed beats passed
 * beats skipped. A run never replaces a newer run's result; runs that finish in the same second
 * go by creation order. Agent results
 * also mark the case as linked, which makes an automated case count as automated, not partial.
 */
export async function refreshCases(env: Env, runId: string): Promise<void> {
  const run = await env.DB.prepare("SELECT kind, results_at, finished_at FROM tc_runs WHERE id = ?")
    .bind(runId).first<{ kind: string; results_at: string | null; finished_at: string | null }>();
  if (!run) return;
  const at = run.kind === "agent" ? run.results_at : run.finished_at;
  if (!at) return;
  const inRun = `SELECT DISTINCT case_id FROM tc_results WHERE run_id = ?1 AND case_id IS NOT NULL AND status != 'pending'`;
  const statements = [
    env.DB.prepare(
      `UPDATE tc_cases SET
         last_status = (SELECT CASE WHEN SUM(r.status = 'failed') > 0 THEN 'failed'
                                    WHEN SUM(r.status = 'passed') > 0 THEN 'passed' ELSE 'skipped' END
                        FROM tc_results r WHERE r.run_id = ?1 AND r.case_id = tc_cases.id AND r.status != 'pending'),
         last_run_id = ?1, last_result_at = ?2
       WHERE id IN (${inRun}) AND (last_result_at IS NULL OR last_run_id = ?1 OR last_result_at < ?2
         OR (last_result_at = ?2 AND COALESCE((SELECT rowid FROM tc_runs WHERE id = tc_cases.last_run_id), 0)
                                    < (SELECT rowid FROM tc_runs WHERE id = ?1)))`,
    ).bind(runId, at),
  ];
  if (run.kind === "agent") {
    statements.push(env.DB.prepare(`UPDATE tc_cases SET linked_at = ?2 WHERE linked_at IS NULL AND id IN (${inRun})`).bind(runId, at));
  }
  await env.DB.batch(statements);
}

/** Re-applies the screenshot rule to one case's results in a finished run, then its run status. */
export async function recheckScreenshot(env: Env, runId: string, caseId: string): Promise<void> {
  const c = await env.DB.prepare("SELECT id, screenshot_name, diff_threshold FROM tc_cases WHERE id = ? AND type = 'screenshot'")
    .bind(caseId).first<{ id: string; screenshot_name: string | null; diff_threshold: number | null }>();
  if (!c) return;
  const rows = await env.DB.prepare("SELECT id, project, reported_status FROM tc_results WHERE run_id = ? AND case_id = ?")
    .bind(runId, caseId).all<{ id: string; project: string; reported_status: TestStatus }>();
  const shots = await env.DB.prepare(
    `SELECT case_id, name, test_project, compare_status, diff_ratio, width, height FROM tc_artifacts
     WHERE run_id = ? AND case_id = ?`,
  ).bind(runId, caseId).all<ShotRow>();
  const updates = rows.results.map((r) => {
    const o = screenshotOutcome(c, { status: r.reported_status, project: r.project }, shots.results);
    return env.DB.prepare("UPDATE tc_results SET status = ?, reason = ? WHERE id = ?").bind(o.status, o.reason, r.id);
  });
  if (updates.length) await env.DB.batch(updates);
  await recomputeRunStatus(env, runId);
  await refreshCases(env, runId);
}
