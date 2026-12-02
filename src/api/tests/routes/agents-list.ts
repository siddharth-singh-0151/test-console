import { json } from "../../../lib/http";
import { route } from "../route";
import { listAgents } from "../services/agents";

/** GET /v1/agents (console and operators). */
export default route({
  method: "GET",
  path: "/v1/agents",
  auth: "console",
  async handler({ env }) {
    return json({ agents: await listAgents(env) });
  },
});
