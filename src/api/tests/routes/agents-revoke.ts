import { notFound, nowIso, ok } from "../../../lib/http";
import { route } from "../route";
import { endAgentRuns } from "../services/runs";

/** POST /v1/agents/{agentId}/revoke: the token stops working and assigned runs end. */
export default route({
  method: "POST",
  path: "/v1/agents/:agentId/revoke",
  auth: "console",
  async handler({ env, params, auth: user }) {
    const agent = await env.DB.prepare("SELECT id FROM tc_agents WHERE id = ?").bind(params.agentId!).first();
    if (!agent) throw notFound(`no agent ${params.agentId}`);
    await env.DB.prepare("UPDATE tc_agents SET revoked_at = COALESCE(revoked_at, ?), revoked_by = COALESCE(revoked_by, ?) WHERE id = ?")
      .bind(nowIso(), user.email, params.agentId!)
      .run();
    await endAgentRuns(env, params.agentId!, `agent revoked by ${user.email}`);
    return ok();
  },
});
