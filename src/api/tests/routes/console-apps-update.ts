import { json, nowIso, readJson } from "../../../lib/http";
import { object } from "../../../lib/validate";
import { route } from "../route";
import { appInput, appOut, getApp, setClause, unique } from "../services/console";

export default route({
  method: "PATCH", path: "/console/applications/:appId", auth: "console",
  async handler({ request, env, params }) {
    const app = await getApp(env, params.appId!);
    const set = setClause({ ...appInput(object(await readJson(request, 64 * 1024)), true), updated_at: nowIso() });
    await unique(env.DB.prepare(`UPDATE tc_applications SET ${set.sql} WHERE id = ?`).bind(...set.values, app.id).run(),
      "another application already has that name");
    return json(appOut(await getApp(env, app.id)));
  },
});
