import { notFound } from "../../../lib/http";
import { route } from "../route";
import { getCase } from "../services/console";
import { serveObject } from "../services/run-view";

export default route({
  method: "GET", path: "/console/cases/:caseId/baseline", auth: "console",
  async handler({ env, params }) {
    const c = await getCase(env, params.caseId!);
    if (!c.baseline_key) throw notFound("this case has no approved baseline");
    return serveObject(env, c.baseline_key, "baseline.png", "image/png");
  },
});
