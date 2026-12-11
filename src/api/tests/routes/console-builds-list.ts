import { json } from "../../../lib/http";
import { route } from "../route";
import { getApp } from "../services/console";
import { componentState } from "../services/builds";

/** Latest builds with how many components were tested, untested and unchanged. */
export default route({
  method: "GET", path: "/console/applications/:appId/builds", auth: "console",
  async handler({ env, params }) {
    const app = await getApp(env, params.appId!);
    const builds = await env.DB.prepare(
      "SELECT build_id, commit_sha, branch, created_at, updated_at FROM tc_builds WHERE application_id = ? ORDER BY updated_at DESC LIMIT 50",
    ).bind(app.id).all<{ build_id: string; commit_sha: string; branch: string | null; created_at: string; updated_at: string }>();
    const comps = await env.DB.prepare(
      "SELECT build_id, changed, json_array_length(tests) AS n FROM tc_build_components WHERE application_id = ?",
    ).bind(app.id).all<{ build_id: string; changed: number; n: number }>();
    return json({
      builds: builds.results.map((b) => {
        const counts = { tested: 0, untested: 0, unchanged: 0 };
        for (const c of comps.results) if (c.build_id === b.build_id) counts[componentState(c.changed === 1, c.n)]++;
        return { buildId: b.build_id, commit: b.commit_sha, branch: b.branch, createdAt: b.created_at, updatedAt: b.updated_at, components: counts };
      }),
    });
  },
});
