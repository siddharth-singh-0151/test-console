import { notFound } from "../../../lib/http";
import { route } from "../route";
import { getRun, serveObject } from "../services/run-view";

export default route({
  method: "GET", path: "/console/runs/:runId/log", auth: "console",
  async handler({ env, params }) {
    const run = await getRun(env, params.runId!);
    if (!run.log_key) throw notFound("this run has no log");
    return serveObject(env, String(run.log_key), `${run.id}.log`, "text/plain; charset=utf-8", { inlineText: true });
  },
});
