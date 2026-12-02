import { json } from "../../../lib/http";
import { route } from "../route";
import { getApp } from "../services/console";
import { runOut } from "../services/run-view";

/** GET /console/applications/:appId/runs?limit=50&before=<createdAt> — newest first. */
export default route({
  method: "GET", path: "/console/applications/:appId/runs", auth: "console",
  async handler({ env, params, url }) {
    const app = await getApp(env, params.appId!);
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
    const before = url.searchParams.get("before") ?? "9999";
    const runs = await env.DB.prepare(
      `SELECT r.*, a.name AS agent_name FROM tc_runs r LEFT JOIN tc_agents a ON a.id = r.agent_id
       WHERE r.application_id = ? AND r.created_at < ? ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?`,
    ).bind(app.id, before, limit).all<Record<string, unknown>>();
    const ids = runs.results.map((r) => String(r.id));
    const counts: Record<string, Record<string, number>> = {};
    if (ids.length) {
      const rows = await env.DB.prepare(
        `SELECT run_id, status, COUNT(*) AS n FROM tc_results WHERE run_id IN (${ids.map(() => "?").join(",")}) GROUP BY run_id, status`,
      ).bind(...ids).all<{ run_id: string; status: string; n: number }>();
      for (const r of rows.results) (counts[r.run_id] ??= {})[r.status] = r.n;
    }
    return json({ runs: runs.results.map((r) => runOut(r, counts[String(r.id)] ?? {})) });
  },
});
