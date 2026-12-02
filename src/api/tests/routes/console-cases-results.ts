import { json } from "../../../lib/http";
import { route } from "../route";
import { getCase } from "../services/console";

/** GET /console/cases/:caseId/results?limit=20 — the case's results in recent runs, newest first. */
export default route({
  method: "GET", path: "/console/cases/:caseId/results", auth: "console",
  async handler({ env, params, url }) {
    const c = await getCase(env, params.caseId!);
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), 100);
    const rows = await env.DB.prepare(
      `SELECT r.id, r.run_id, r.status, r.reason, r.duration_ms, r.project, r.retries, r.name, r.checked_by,
         run.profile_name, run.kind, run.trigger, run.status AS run_status,
         COALESCE(run.results_at, run.finished_at, run.created_at) AS at
       FROM tc_results r JOIN tc_runs run ON run.id = r.run_id
       WHERE r.case_id = ? AND r.status != 'pending'
       ORDER BY at DESC, run.rowid DESC, r.position LIMIT ?`,
    ).bind(c.id, limit).all<Record<string, unknown>>();
    return json({
      results: rows.results.map((r) => ({
        id: r.id, runId: r.run_id, at: r.at, status: r.status, reason: r.reason, durationMs: r.duration_ms,
        project: r.project || null, retries: r.retries, test: r.name, checkedBy: r.checked_by,
        profileName: r.profile_name, kind: r.kind, trigger: r.trigger, runStatus: r.run_status,
      })),
    });
  },
});
