import { conflict, invalid, KB, nowIso, ok, readLimited, stripAnsi, tailUtf8 } from "../../../lib/http";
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
    // Keep the newest 64 KB measured in UTF-8 bytes. SQLite's substr counts characters, so doing the
    // trim there let multi-byte output grow past the cap; compute the tail here instead. Only the one
    // agent assigned this run writes its log, so a guarded read-modify-write is safe.
    const current = await env.DB.prepare(
      "SELECT live_log FROM tc_runs WHERE id = ? AND agent_id = ? AND status = 'running' AND results_at IS NULL",
    ).bind(run.id, agent.id).first<{ live_log: string | null }>();
    if (!current) throw conflict(`run ${run.id} has ended`);
    const next = tailUtf8((current.live_log ?? "") + text, LIVE_LOG_MAX);
    const res = await env.DB.prepare(
      `UPDATE tc_runs SET live_log = ?, live_log_at = ?
       WHERE id = ? AND agent_id = ? AND status = 'running' AND results_at IS NULL`,
    ).bind(next, nowIso(), run.id, agent.id).run();
    if (res.meta.changes === 0) throw conflict(`run ${run.id} has ended`);
    return ok();
  },
});
