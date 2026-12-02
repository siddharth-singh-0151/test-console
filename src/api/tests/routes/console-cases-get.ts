import { json } from "../../../lib/http";
import { route } from "../route";
import { caseOut, getCase } from "../services/console";

export default route({
  method: "GET", path: "/console/cases/:caseId", auth: "console",
  async handler({ env, params }) {
    return json(caseOut(await getCase(env, params.caseId!)));
  },
});
