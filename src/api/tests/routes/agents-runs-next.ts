import { ApiError, json, nowIso } from "../../../lib/http";
import { PATTERNS } from "../../../lib/validate";
import { endAgentRuns } from "../services/runs";
import { route } from "../route";

interface Assigned {
  id: string;
  repo_url: string | null;
  ref: string | null;
  commit_sha: string | null;
  mode: "playwright" | "command";
  command: string | null;
  grep: string | null;
  paths: string;
  target_url: string | null;
  build_id: string | null;
  timeout_minutes: number | null;
}

/** GET /v1/agents/runs/next: assign the oldest queued run in the agent's pool. */
export default route({
  method: "GET",
  path: "/v1/agents/runs/next",
  auth: "agent",
  async handler({ env, url, auth: agent }) {
    const pool = url.searchParams.get("pool");
    if (pool !== null) {
      if (!PATTERNS.pool.pattern.test(pool)) throw new ApiError("invalid_request", `pool ${PATTERNS.pool.patternHint}`);
      if (pool !== agent.pool) throw new ApiError("forbidden", `this agent is in pool ${agent.pool}`);
    }
    // Polling means the agent is idle: it has lost any run it still holds.
    await endAgentRuns(env, agent.id, "agent asked for new work before reporting this run");

    const now = nowIso();
    // D1 runs one statement at a time, so this UPDATE ... WHERE status = 'queued' gives each
    // run to exactly one agent.
    const run = await env.DB.prepare(
      `UPDATE tc_runs SET status = 'running', agent_id = ?, assigned_at = ?
       WHERE id = (SELECT id FROM tc_runs WHERE status = 'queued' AND kind = 'agent' AND pool = ?
                   ORDER BY created_at, rowid LIMIT 1)
         AND status = 'queued'
       RETURNING id, repo_url, ref, commit_sha, mode, command, grep, paths, target_url, build_id, timeout_minutes`,
    )
      .bind(agent.id, now, agent.pool)
      .first<Assigned>();
    await env.DB.prepare("UPDATE tc_agents SET reported_status = ? WHERE id = ?")
      .bind(run ? "running" : "idle", agent.id)
      .run();
    if (!run) return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    return json({
      runId: run.id,
      repoUrl: run.repo_url ?? "",
      ref: run.ref,
      commit: run.commit_sha,
      mode: run.mode,
      command: run.mode === "command" ? run.command : null,
      grep: run.mode === "playwright" ? run.grep : null,
      paths: run.mode === "playwright" ? (JSON.parse(run.paths) as string[]) : [],
      baseUrl: run.target_url,
      buildId: run.build_id,
      timeoutMinutes: run.timeout_minutes ?? 60,
    });
  },
});
