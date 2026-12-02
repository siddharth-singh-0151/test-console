import { conflict, ok, readJson } from "../../../lib/http";
import { object, oneOf, optStr } from "../../../lib/validate";
import { route } from "../route";

/** POST /v1/agents/heartbeat. 409 tells the agent to drop a run the server has ended. */
export default route({
  method: "POST",
  path: "/v1/agents/heartbeat",
  auth: "agent",
  async handler({ request, env, auth: agent }) {
    const body = object(await readJson(request, 16 * 1024));
    const status = oneOf(body, "status", ["idle", "running"] as const);
    const runId = optStr(body, "runId", { max: 64 });
    await env.DB.prepare("UPDATE tc_agents SET reported_status = ? WHERE id = ?").bind(status, agent.id).run();
    if (runId) {
      const live = await env.DB.prepare(
        "SELECT 1 FROM tc_runs WHERE id = ? AND agent_id = ? AND status = 'running' AND results_at IS NULL",
      )
        .bind(runId, agent.id)
        .first();
      if (!live) throw conflict(`run ${runId} is not running on this agent; stop it`);
    }
    return ok();
  },
});
