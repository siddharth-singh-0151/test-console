import { nextRunIso } from "../../../lib/cron";
import { json, newId, nowIso, readJson } from "../../../lib/http";
import { object } from "../../../lib/validate";
import { route } from "../route";
import { getProfile, getSchedule, scheduleInput, scheduleOut } from "../services/console";

export default route({
  method: "POST", path: "/console/profiles/:profileId/schedules", auth: "console",
  async handler({ request, env, params }) {
    const p = await getProfile(env, params.profileId!);
    const f = scheduleInput(object(await readJson(request, 16 * 1024)), null);
    const id = newId("sch");
    const now = nowIso();
    const next = f.enabled ? nextRunIso(String(f.cron), new Date()) : null;
    await env.DB.prepare(
      `INSERT INTO tc_schedules (id, profile_id, cron, pool, ref, enabled, next_run_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, p.id, f.cron, f.pool, f.ref ?? null, f.enabled, next, now, now).run();
    return json(scheduleOut({ ...(await getSchedule(env, id)), profile_name: p.name, application_id: p.application_id }), 201);
  },
});
