import { ok } from "../../../lib/http";
import { route } from "../route";
import { getSchedule } from "../services/console";

export default route({
  method: "DELETE", path: "/console/schedules/:scheduleId", auth: "console",
  async handler({ env, params }) {
    const s = await getSchedule(env, params.scheduleId!);
    await env.DB.prepare("DELETE FROM tc_schedules WHERE id = ?").bind(s.id).run();
    return ok();
  },
});
