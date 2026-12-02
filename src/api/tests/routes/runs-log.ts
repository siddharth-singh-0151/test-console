import { conflict, invalid, KB, nowIso, ok, readLimited, stripAnsi } from "../../../lib/http";
import { route } from "../route";
import { agentRun } from "../services/runs";

/** The console keeps this much of the newest output for the run page. */
export const LIVE_LOG_MAX = 64 * KB;

/**
 * POST /v1/runs/{runId}/log (optional, v1.1): output while the run is going, as plain text.
 * Each call appends; the console keeps the newest 64 KB. The full log still comes with the results.
 */
export default route({
  method: "POST",
  path: "/v1/runs/:runId/log",
  auth: "agent",
  async handler({ request, env, params, auth: agent }) {
    const type = (request.headers.get("Content-Type") ?? "").toLowerCase();
    if (!type.startsWith("text/plain")) throw invalid("Content-Type must be text/plain");
    const run = await agentRun(env, params.runId!, agent.id);
    if (run.status !== "running" || run.results_at) throw conflict(`run ${run.id} has ended`);
    const bytes = await readLimited(request.body, LIVE_LOG_MAX);
    const text = stripAnsi(new TextDecoder().decode(bytes));
    if (!text) return ok();
    const res = await env.DB.prepare(
      `UPDATE tc_runs SET live_log = substr(COALESCE(live_log, '') || ?, -${LIVE_LOG_MAX}), live_log_at = ?
       WHERE id = ? AND agent_id = ? AND status = 'running' AND results_at IS NULL`,
    ).bind(text, nowIso(), run.id, agent.id).run();
    if (res.meta.changes === 0) throw conflict(`run ${run.id} has ended`);
    return ok();
  },
});
