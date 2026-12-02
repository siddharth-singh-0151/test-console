import { ok } from "../../../lib/http";
import { route } from "../route";
import { getApp } from "../services/console";
import { deletePrefix } from "../services/storage";

/** Deletes an application with its cases, profiles, schedules, runs, builds and files. */
export default route({
  method: "DELETE", path: "/console/applications/:appId", auth: "console",
  async handler({ env, params }) {
    const app = await getApp(env, params.appId!);
    const runs = await env.DB.prepare("SELECT id FROM tc_runs WHERE application_id = ?").bind(app.id).all<{ id: string }>();
    const cases = await env.DB.prepare("SELECT id FROM tc_cases WHERE application_id = ?").bind(app.id).all<{ id: string }>();
    await env.DB.prepare("DELETE FROM tc_applications WHERE id = ?").bind(app.id).run();
    for (const r of runs.results) await deletePrefix(env, `tests/runs/${r.id}/`);
    for (const c of cases.results) await deletePrefix(env, `tests/baselines/${c.id}/`);
    return ok();
  },
});
