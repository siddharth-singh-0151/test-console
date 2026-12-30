import { nextRunIso } from "../../../lib/cron";
import { json, nowIso, readJson } from "../../../lib/http";
import { object } from "../../../lib/validate";
import { route } from "../route";
import { getProfile, getSchedule, scheduleInput, scheduleOut, setClause } from "../services/console";

export default route({
  method: "PATCH", path: "/console/schedules/:scheduleId", auth: "console",
  async handler({ request, env, params }) {
    const s = await getSchedule(env, params.scheduleId!);
    const f = scheduleInput(object(await readJson(request, 16 * 1024)), s);
    const cron = String(f.cron ?? s.cron);
    const enabled = f.enabled === undefined ? s.enabled : Number(f.enabled);
    const fields: Record<string, unknown> = { ...f, updated_at: nowIso() };
    if (!enabled) {
      fields.next_run_at = null;
    } else if (cron !== s.cron || !s.enabled || !s.next_run_at) {
      fields.next_run_at = nextRunIso(cron, new Date());
    }
    const set = setClause(fields);
    await env.DB.prepare(`UPDATE tc_schedules SET ${set.sql} WHERE id = ?`).bind(...set.values, s.id).run();
    const p = await getProfile(env, s.profile_id);
    return json(scheduleOut({ ...(await getSchedule(env, s.id)), profile_name: p.name, application_id: p.application_id }));
  },
});
