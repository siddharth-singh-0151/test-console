import { json } from "../../../lib/http";
import { route } from "../route";
import { getApp, scheduleOut, type ScheduleRow } from "../services/console";

export default route({
  method: "GET", path: "/console/applications/:appId/schedules", auth: "console",
  async handler({ env, params }) {
    const app = await getApp(env, params.appId!);
    const rows = await env.DB.prepare(
      `SELECT s.*, p.name AS profile_name, p.application_id FROM tc_schedules s JOIN tc_profiles p ON p.id = s.profile_id
       WHERE p.application_id = ? ORDER BY p.name, s.cron`,
    ).bind(app.id).all<ScheduleRow & { profile_name: string; application_id: string }>();
    return json({ schedules: rows.results.map(scheduleOut) });
  },
});
