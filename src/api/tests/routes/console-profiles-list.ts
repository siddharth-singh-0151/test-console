import { json } from "../../../lib/http";
import { route } from "../route";
import { AUTOMATED_TYPES, getApp, profileCases, profileOut, type ProfileRow } from "../services/console";

/** Profiles with how many automated and manual cases each selects. */
export default route({
  method: "GET", path: "/console/applications/:appId/profiles", auth: "console",
  async handler({ env, params }) {
    const app = await getApp(env, params.appId!);
    const rows = await env.DB.prepare("SELECT * FROM tc_profiles WHERE application_id = ? ORDER BY kind DESC, name").bind(app.id).all<ProfileRow>();
    const profiles = [];
    for (const p of rows.results) {
      profiles.push({ ...profileOut(p), automatedCases: (await profileCases(env, p, AUTOMATED_TYPES)).length,
        manualCases: (await profileCases(env, p, ["manual"])).length });
    }
    return json({ profiles });
  },
});
