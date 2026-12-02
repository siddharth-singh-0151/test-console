import { ok } from "../../../lib/http";
import { route } from "../route";
import { getProfile } from "../services/console";

/** Deletes the profile and its schedules; past runs keep the profile's name. */
export default route({
  method: "DELETE", path: "/console/profiles/:profileId", auth: "console",
  async handler({ env, params }) {
    const p = await getProfile(env, params.profileId!);
    await env.DB.prepare("DELETE FROM tc_profiles WHERE id = ?").bind(p.id).run();
    return ok();
  },
});
