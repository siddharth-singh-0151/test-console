import { json } from "../../../lib/http";
import { route } from "../route";
import { getApp } from "../services/console";
import { runOut } from "../services/run-view";

const RESULT_COUNT_BATCH = 90; // stay under D1's 100-parameter limit per query

/** GET /console/applications/:appId/runs?limit=50&before=<createdAt>&beforeId=<runId> — newest first. */
export default route({
  method: "GET", path: "/console/applications/:appId/runs", auth: "console",
  async handler({ env, params, url }) {
    const app = await getApp(env, params.appId!);
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
    const before = url.searchParams.get("before") ?? "9999";
    const beforeId = url.searchParams.get("beforeId");
    const cursor = beforeId
      ? await env.DB.prepare("SELECT rowid FROM tc_runs WHERE id = ? AND application_id = ?").bind(beforeId, app.id).first<{ rowid: number }>()
      : null;
    const runs = cursor
      ? await env.DB.prepare(
        `SELECT r.*, a.name AS agent_name FROM tc_runs r LEFT JOIN tc_agents a ON a.id = r.agent_id
         WHERE r.application_id = ? AND (r.created_at < ? OR (r.created_at = ? AND r.rowid < ?))
         ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?`,
      ).bind(app.id, before, before, cursor.rowid, limit).all<Record<string, unknown>>()
      : await env.DB.prepare(
        `SELECT r.*, a.name AS agent_name FROM tc_runs r LEFT JOIN tc_agents a ON a.id = r.agent_id
         WHERE r.application_id = ? AND r.created_at ${beforeId ? "<=" : "<"} ? ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?`,
      ).bind(app.id, before, limit).all<Record<string, unknown>>();
    const ids = runs.results.map((r) => String(r.id));
    const counts: Record<string, Record<string, number>> = {};
    for (let i = 0; i < ids.length; i += RESULT_COUNT_BATCH) {
      const batch = ids.slice(i, i + RESULT_COUNT_BATCH);
      const rows = await env.DB.prepare(
        `SELECT run_id, status, COUNT(*) AS n FROM tc_results WHERE run_id IN (${batch.map(() => "?").join(",")}) GROUP BY run_id, status`,
      ).bind(...batch).all<{ run_id: string; status: string; n: number }>();
      for (const r of rows.results) (counts[r.run_id] ??= {})[r.status] = r.n;
    }
    return json({ runs: runs.results.map((r) => runOut(r, counts[String(r.id)] ?? {})) });
  },
});
