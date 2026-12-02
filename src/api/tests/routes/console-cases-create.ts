import { json, newId, nowIso, readJson } from "../../../lib/http";
import { object } from "../../../lib/validate";
import { route } from "../route";
import { caseInput, caseOut, getApp, getCase, setClause, unique } from "../services/console";

export default route({
  method: "POST", path: "/console/applications/:appId/cases", auth: "console",
  async handler({ request, env, params }) {
    const app = await getApp(env, params.appId!);
    const f = caseInput(object(await readJson(request, 256 * 1024)), null);
    const id = newId("case");
    const now = nowIso();
    const cols = { id, application_id: app.id, ...f, created_at: now, updated_at: now };
    const names = Object.keys(cols);
    await unique(env.DB.prepare(`INSERT INTO tc_cases (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`)
      .bind(...setClause(cols).values).run(), "a case with this key or case ID already exists in the application");
    return json(caseOut(await getCase(env, id)), 201);
  },
});
