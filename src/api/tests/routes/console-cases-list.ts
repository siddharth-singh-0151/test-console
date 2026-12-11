import { json } from "../../../lib/http";
import { route } from "../route";
import { caseSlim, CASE_TYPES, getApp, type CaseRow } from "../services/console";

/**
 * GET /console/applications/:appId/cases?type=&tag=&feature=&coverage=&last=&q=
 * Returns the short form of every matching case plus coverage totals for the whole application.
 * The cases screen filters on the client, so this stays one call however many cases there are.
 */
export default route({
  method: "GET", path: "/console/applications/:appId/cases", auth: "console",
  async handler({ env, params, url }) {
    const app = await getApp(env, params.appId!);
    const p = url.searchParams;
    const type = p.get("type");
    const tag = p.get("tag")?.replace(/^@/, "").toLowerCase();
    const feature = p.get("feature");
    const coverage = p.get("coverage");
    const last = p.get("last");
    const q = p.get("q")?.toLowerCase();
    // Only the columns caseSlim needs: skip the 20 KB description/steps/expected the list never shows.
    const rows = await env.DB.prepare(
      `SELECT id, ref, title, type, feature, priority, key, script_ref, tags, baseline_key,
         linked_at, last_status, last_run_id, last_result_at
       FROM tc_cases WHERE application_id = ? ORDER BY feature, COALESCE(ref, ''), type, title`,
    ).bind(app.id).all<CaseRow>();
    const all = rows.results.map(caseSlim);
    const totals = { cases: all.length, automated: 0, partial: 0, manual: 0, passed: 0, failed: 0, skipped: 0, notRun: 0 };
    for (const c of all) {
      totals[c.coverage]++;
      const s = c.lastResult?.status as "passed" | "failed" | "skipped" | undefined;
      if (s) totals[s]++;
      else totals.notRun++;
    }
    const cases = all.filter((c) =>
      (!type || !(CASE_TYPES as readonly string[]).includes(type) || c.type === type) &&
      (!tag || c.tags.includes(tag)) &&
      (feature === null || c.feature === feature) &&
      (!coverage || c.coverage === coverage) &&
      (!last || (last === "notrun" ? !c.lastResult : c.lastResult?.status === last)) &&
      (!q || [c.ref ?? "", c.title, c.key ?? "", ...c.tags].some((v) => v.toLowerCase().includes(q))));
    return json({ cases, totals });
  },
});
