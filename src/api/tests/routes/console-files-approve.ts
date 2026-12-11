import { conflict, json, newId, notFound, nowIso } from "../../../lib/http";
import { decodePng, PngError } from "../../../lib/png";
import { route } from "../route";
import { COMPARE_MAX_BYTES, COMPARE_MAX_PIXELS } from "../services/compare";
import { caseOut, getCase } from "../services/console";
import { refreshCases } from "../services/coverage";
import { recomputeRunStatus, type ArtifactRow } from "../services/run-view";

/**
 * Approves a run's screenshot as its case's new baseline. Future runs compare against it, and
 * this run's result for the case passes, recorded as approved by the person.
 */
export default route({
  method: "POST", path: "/console/files/:fileId/approve", auth: "console",
  async handler({ env, params, auth: user }) {
    const f = await env.DB.prepare("SELECT * FROM tc_artifacts WHERE id = ?").bind(params.fileId!).first<ArtifactRow>();
    if (!f) throw notFound(`no file ${params.fileId}`);
    if (!f.case_id) throw conflict("this file is not a screenshot-comparison screenshot");
    const c = await getCase(env, f.case_id);
    if (c.type !== "screenshot") throw conflict("the case is no longer a screenshot-comparison case");
    const obj = await env.BUCKET.get(f.r2_key);
    if (!obj) throw notFound("file not found");
    if (obj.size > COMPARE_MAX_BYTES) throw conflict("the screenshot is over 10 MB, so it can't be a baseline");
    const bytes = new Uint8Array(await obj.arrayBuffer());
    let size: { width: number; height: number };
    try {
      size = await decodePng(bytes, COMPARE_MAX_PIXELS);
    } catch (err) {
      if (err instanceof PngError) throw conflict(`this screenshot can't be a baseline: ${err.message}`);
      throw err;
    }
    const key = `tests/baselines/${c.id}/${newId("bl")}.png`;
    await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: "image/png" } });
    const now = nowIso();
    let committed = false;
    try {
      await env.DB.batch([
        env.DB.prepare("UPDATE tc_cases SET baseline_key = ?, baseline_width = ?, baseline_height = ?, baseline_by = ?, baseline_at = ?, updated_at = ? WHERE id = ?")
          .bind(key, size.width, size.height, user.email, now, now, c.id),
        env.DB.prepare("UPDATE tc_artifacts SET compare_status = 'match', diff_ratio = 0, diff_key = NULL WHERE id = ?").bind(f.id),
        env.DB.prepare(
          `UPDATE tc_results SET status = CASE WHEN reported_status = 'passed' THEN 'passed' ELSE status END,
             reason = CASE WHEN reported_status = 'passed' THEN 'screenshot approved as the new baseline by ' || ? ELSE reason END
           WHERE run_id = ? AND case_id = ? AND (project = ? OR ? = '')`,
        ).bind(user.email, f.run_id, c.id, f.test_project, f.test_project),
      ]);
      committed = true;
    } finally {
      if (!committed) await env.BUCKET.delete(key);
    }
    const stale = [c.baseline_key, f.diff_key].filter((k): k is string => Boolean(k));
    if (stale.length) await env.BUCKET.delete(stale);
    await recomputeRunStatus(env, f.run_id);
    await refreshCases(env, f.run_id);
    return json(caseOut(await getCase(env, c.id)));
  },
});
