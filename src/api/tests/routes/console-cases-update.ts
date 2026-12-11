import { json, nowIso, readJson } from "../../../lib/http";
import { object } from "../../../lib/validate";
import { route } from "../route";
import { caseInput, caseOut, getCase, setClause, unique } from "../services/console";

export default route({
  method: "PATCH", path: "/console/cases/:caseId", auth: "console",
  async handler({ request, env, params }) {
    const existing = await getCase(env, params.caseId!);
    const set = setClause({ ...caseInput(object(await readJson(request, 256 * 1024)), existing), updated_at: nowIso() });
    await unique(env.DB.prepare(`UPDATE tc_cases SET ${set.sql} WHERE id = ?`).bind(...set.values, existing.id).run(),
      "a case with this key or case ID already exists in the application");
    const updated = await getCase(env, existing.id);
    if (existing.baseline_key && !updated.baseline_key) await env.BUCKET.delete(existing.baseline_key);
    return json(caseOut(updated));
  },
});
