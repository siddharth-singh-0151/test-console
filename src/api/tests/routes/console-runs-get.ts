import { json } from "../../../lib/http";
import { route } from "../route";
import { DEFAULT_THRESHOLD } from "../services/console";
import { fileOut, getRun, runOut, type ArtifactRow } from "../services/run-view";
import { linkBuildTestResults, loadBuild } from "../services/builds";

/** Run detail: results with their case, files with comparisons, and the build if any. */
export default route({
  method: "GET", path: "/console/runs/:runId", auth: "console",
  async handler({ env, params }) {
    const run = await getRun(env, params.runId!);
    const results = await env.DB.prepare(
      `SELECT r.*, c.title AS case_title, c.type AS current_type, c.steps AS case_steps, c.expected AS case_expected,
         c.feature AS case_feature, c.ref AS current_ref, c.diff_threshold
       FROM tc_results r LEFT JOIN tc_cases c ON c.id = r.case_id WHERE r.run_id = ? ORDER BY r.position`,
    ).bind(run.id).all<Record<string, unknown>>();
    const files = await env.DB.prepare(
      `SELECT f.*, c.diff_threshold FROM tc_artifacts f LEFT JOIN tc_cases c ON c.id = f.case_id
       WHERE f.run_id = ? ORDER BY f.created_at, f.name`,
    ).bind(run.id).all<ArtifactRow & { diff_threshold: number | null }>();
    const fileList = files.results.map((f) => ({ ...fileOut(f, f.case_id ? (f.diff_threshold ?? DEFAULT_THRESHOLD) : null), resultId: f.result_id }));
    const counts: Record<string, number> = {};
    for (const r of results.results) counts[String(r.status)] = (counts[String(r.status)] ?? 0) + 1;
    const build = run.build_id ? await loadBuild(env, String(run.application_id), String(run.build_id)) : null;
    if (build) await linkBuildTestResults(env, String(run.application_id), build);
    return json({
      run: runOut(run, counts),
      results: results.results.map((r) => ({
        id: r.id, caseId: r.case_id, caseRef: r.current_ref ?? r.case_ref ?? null, caseTitle: r.case_title ?? null,
        caseType: r.case_type, feature: r.case_feature ?? null, name: r.name,
        file: r.file || null, project: r.project || null, component: r.component, status: r.status, reason: r.reason,
        reportedStatus: r.reported_status, durationMs: r.duration_ms, error: r.error, hasLog: r.has_log === 1,
        notes: r.notes, steps: r.case_type === "manual" ? (r.case_steps ?? "") : null, expected: r.case_expected || null,
        checks: r.checks ? JSON.parse(String(r.checks)) : [], retries: r.retries ?? 0,
        unknownIds: r.unknown_ids ? JSON.parse(String(r.unknown_ids)) : [],
        checkedBy: r.checked_by, checkedAt: r.checked_at,
        files: fileList.filter((f) => f.resultId === r.id || (f.resultId === null && f.test === r.name &&
          (f.file ?? "") === (r.file || "") && (!f.project || f.project === (r.project || "")))).map((f) => f.id),
      })),
      files: fileList,
      build,
    });
  },
});
