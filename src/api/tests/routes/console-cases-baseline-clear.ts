import { conflict, json, nowIso } from "../../../lib/http";
import { route } from "../route";
import { caseOut, getCase } from "../services/console";

/** Removes a screenshot case's baseline, so future runs have nothing to compare against yet. */
export default route({
  method: "DELETE", path: "/console/cases/:caseId/baseline", auth: "console",
  async handler({ env, params }) {
    const c = await getCase(env, params.caseId!);
    if (c.type !== "screenshot") throw conflict("only screenshot-comparison cases have a baseline");
    const res = await env.DB.prepare(
      `UPDATE tc_cases SET baseline_key = NULL, baseline_width = NULL, baseline_height = NULL, baseline_by = NULL,
         baseline_at = NULL, updated_at = ? WHERE id = ? AND type = 'screenshot'`,
    ).bind(nowIso(), c.id).run();
    if (res.meta.changes === 0) throw conflict("only screenshot-comparison cases have a baseline");
    if (c.baseline_key) await env.BUCKET.delete(c.baseline_key);
    return json(caseOut(await getCase(env, c.id)));
  },
});
