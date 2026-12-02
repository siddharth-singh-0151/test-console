import { json, newId, nowIso, readJson } from "../../../lib/http";
import { object } from "../../../lib/validate";
import { route } from "../route";
import { appInput, appOut, getApp, unique } from "../services/console";

export default route({
  method: "POST", path: "/console/applications", auth: "console",
  async handler({ request, env }) {
    const f = appInput(object(await readJson(request, 64 * 1024)), false);
    const id = newId("app");
    const now = nowIso();
    await unique(env.DB.prepare(
      "INSERT INTO tc_applications (id, name, repo_url, default_ref, owner, target_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, f.name, f.repo_url, f.default_ref ?? null, f.owner, f.target_url ?? null, now, now).run(), `an application called ${f.name} already exists`);
    return json(appOut(await getApp(env, id)), 201);
  },
});
