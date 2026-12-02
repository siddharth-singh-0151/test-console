import { json, nowIso, readJson } from "../../../lib/http";
import { object } from "../../../lib/validate";
import { route } from "../route";
import { getProfile, profileInput, profileOut, setClause, unique } from "../services/console";

export default route({
  method: "PATCH", path: "/console/profiles/:profileId", auth: "console",
  async handler({ request, env, params }) {
    const p = await getProfile(env, params.profileId!);
    const set = setClause({ ...profileInput(object(await readJson(request, 64 * 1024)), p), updated_at: nowIso() });
    await unique(env.DB.prepare(`UPDATE tc_profiles SET ${set.sql} WHERE id = ?`).bind(...set.values, p.id).run(),
      "another profile already has that name");
    return json(profileOut(await getProfile(env, p.id)));
  },
});
