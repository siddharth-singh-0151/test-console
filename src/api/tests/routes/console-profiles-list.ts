import { json } from "../../../lib/http";
import { route } from "../route";
import { AUTOMATED_TYPES, getApp, profileOut, type ProfileRow } from "../services/console";

/** Profiles with how many automated and manual cases each selects. */
export default route({
  method: "GET", path: "/console/applications/:appId/profiles", auth: "console",
  async handler({ env, params }) {
    const app = await getApp(env, params.appId!);
    const rows = await env.DB.prepare("SELECT * FROM tc_profiles WHERE application_id = ? ORDER BY kind DESC, name").bind(app.id).all<ProfileRow>();
    // Load the application's cases once, selecting only what the counts need, then classify each
    // profile in memory. The old code ran two SELECT * FROM tc_cases per profile (2*N queries,
    // each pulling the 20 KB description/steps/expected columns it never used).
    const cases = (await env.DB.prepare("SELECT type, tags FROM tc_cases WHERE application_id = ?").bind(app.id).all<{ type: string; tags: string }>())
      .results.map((c) => ({ type: c.type, tags: JSON.parse(c.tags) as string[] }));
    const count = (p: ProfileRow, types: readonly string[]) =>
      p.kind === "simple" && !p.tag
        ? 0
        : cases.filter((c) => types.includes(c.type) && (p.kind === "comprehensive" || c.tags.includes(p.tag!))).length;
    const profiles = rows.results.map((p) => ({
      ...profileOut(p),
      automatedCases: count(p, AUTOMATED_TYPES),
      manualCases: count(p, ["manual"]),
    }));
    return json({ profiles });
  },
});
