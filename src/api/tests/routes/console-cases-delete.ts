import { ok } from "../../../lib/http";
import { route } from "../route";
import { getCase } from "../services/console";
import { deletePrefix } from "../services/storage";

/** Past results keep their rows (case_id becomes NULL) so run history stays intact. */
export default route({
  method: "DELETE", path: "/console/cases/:caseId", auth: "console",
  async handler({ env, params }) {
    const c = await getCase(env, params.caseId!);
    await env.DB.prepare("DELETE FROM tc_cases WHERE id = ?").bind(c.id).run();
    await deletePrefix(env, `tests/baselines/${c.id}/`);
    return ok();
  },
});
