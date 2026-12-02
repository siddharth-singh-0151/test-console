import { json, newId, nowIso, readJson } from "../../../lib/http";
import { object } from "../../../lib/validate";
import { route } from "../route";
import { getApp, getProfile, profileInput, profileOut, setClause, unique } from "../services/console";

export default route({
  method: "POST", path: "/console/applications/:appId/profiles", auth: "console",
  async handler({ request, env, params }) {
    const app = await getApp(env, params.appId!);
    const f = profileInput(object(await readJson(request, 64 * 1024)), null);
    const id = newId("prf");
    const now = nowIso();
    const cols = { id, application_id: app.id, ...f, created_at: now, updated_at: now };
    const names = Object.keys(cols);
    await unique(env.DB.prepare(`INSERT INTO tc_profiles (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`)
      .bind(...setClause(cols).values).run(), `a profile called ${f.name} already exists`);
    return json(profileOut(await getProfile(env, id)), 201);
  },
});
