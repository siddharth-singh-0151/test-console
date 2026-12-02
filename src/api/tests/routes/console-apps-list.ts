import { json } from "../../../lib/http";
import { route } from "../route";
import { appOut, type AppRow } from "../services/console";

/** Applications with case counts by type and the latest run. */
export default route({
  method: "GET", path: "/console/applications", auth: "console",
  async handler({ env }) {
    const apps = await env.DB.prepare("SELECT * FROM tc_applications ORDER BY name").all<AppRow>();
    const counts = await env.DB.prepare("SELECT application_id, type, COUNT(*) AS n FROM tc_cases GROUP BY application_id, type")
      .all<{ application_id: string; type: string; n: number }>();
    const coverage = await env.DB.prepare(
      `SELECT application_id, SUM(linked_at IS NULL AND type = 'manual') AS manual,
         SUM(linked_at IS NOT NULL) AS automated, SUM(linked_at IS NULL AND type != 'manual') AS partial,
         SUM(last_status = 'failed') AS failed
       FROM tc_cases GROUP BY application_id`,
    ).all<{ application_id: string; manual: number; automated: number; partial: number; failed: number }>();
    const latest = await env.DB.prepare(
      `SELECT r.application_id, r.id, r.status, r.created_at, r.profile_name FROM tc_runs r
       WHERE r.rowid = (SELECT x.rowid FROM tc_runs x WHERE x.application_id = r.application_id ORDER BY x.created_at DESC, x.rowid DESC LIMIT 1)`,
    ).all<{ application_id: string; id: string; status: string; created_at: string; profile_name: string }>();
    return json({
      applications: apps.results.map((a) => {
        const byType: Record<string, number> = {};
        for (const c of counts.results) if (c.application_id === a.id) byType[c.type] = c.n;
        const last = latest.results.find((l) => l.application_id === a.id);
        const cov = coverage.results.find((c) => c.application_id === a.id);
        return {
          ...appOut(a), caseCounts: byType,
          coverage: { automated: cov?.automated ?? 0, partial: cov?.partial ?? 0, manual: cov?.manual ?? 0, failing: cov?.failed ?? 0 },
          lastRun: last ? { id: last.id, status: last.status, createdAt: last.created_at, profileName: last.profile_name } : null,
        };
      }),
    });
  },
});
