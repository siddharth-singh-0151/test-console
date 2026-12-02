import { conflict, json } from "../../../lib/http";
import { route } from "../route";
import { getRun, runOut } from "../services/run-view";
import { endRunWithError } from "../services/runs";

/** Ends a queued or running agent run. The agent learns through 409 on its next heartbeat. */
export default route({
  method: "POST", path: "/console/runs/:runId/cancel", auth: "console",
  async handler({ env, params, auth: user }) {
    const run = await getRun(env, params.runId!);
    if (run.kind !== "agent" || run.results_at || !(await endRunWithError(env, String(run.id), `cancelled by ${user.email}`))) {
      throw conflict("only queued or running agent runs can be cancelled");
    }
    return json(runOut(await getRun(env, String(run.id))));
  },
});
