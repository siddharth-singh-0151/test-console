import { ok } from "../../../lib/http";
import { route } from "../route";
import { getRun } from "../services/run-view";
import { deletePrefix } from "../services/storage";

/** Deletes a run with its results, logs and files: D1 cascades to child rows, R2 holds the files. */
export default route({
  method: "DELETE", path: "/console/runs/:runId", auth: "console",
  async handler({ env, params }) {
    const run = await getRun(env, params.runId!); // 404 if unknown
    const affected = (await env.DB.prepare("SELECT id FROM tc_cases WHERE last_run_id = ?").bind(run.id).all<{ id: string }>())
      .results.map((r) => r.id);
    // Clear the denormalised coverage pointers that reference this run, then delete it; D1 cascades
    // to its results and artifacts. linked_at stays: the case was automated at some point.
    await env.DB.batch([
      env.DB.prepare("UPDATE tc_cases SET last_status = NULL, last_run_id = NULL, last_result_at = NULL WHERE last_run_id = ?").bind(run.id),
      env.DB.prepare("DELETE FROM tc_runs WHERE id = ?").bind(run.id),
    ]);
    for (let i = 0; i < affected.length; i += 90) {
      const batch = affected.slice(i, i + 90);
      const placeholders = batch.map(() => "?").join(",");
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE tc_cases SET
             last_run_id = (
               SELECT r.run_id FROM tc_results r JOIN tc_runs run ON run.id = r.run_id
               WHERE r.case_id = tc_cases.id AND r.status != 'pending'
                 AND (CASE WHEN run.kind = 'agent' THEN run.results_at ELSE run.finished_at END) IS NOT NULL
               ORDER BY (CASE WHEN run.kind = 'agent' THEN run.results_at ELSE run.finished_at END) DESC, run.rowid DESC
               LIMIT 1
             ),
             last_result_at = (
               SELECT CASE WHEN run.kind = 'agent' THEN run.results_at ELSE run.finished_at END
               FROM tc_results r JOIN tc_runs run ON run.id = r.run_id
               WHERE r.case_id = tc_cases.id AND r.status != 'pending'
                 AND (CASE WHEN run.kind = 'agent' THEN run.results_at ELSE run.finished_at END) IS NOT NULL
               ORDER BY (CASE WHEN run.kind = 'agent' THEN run.results_at ELSE run.finished_at END) DESC, run.rowid DESC
               LIMIT 1
             )
           WHERE id IN (${placeholders})`,
        ).bind(...batch),
        env.DB.prepare(
          `UPDATE tc_cases SET
             last_status = (
               SELECT CASE WHEN SUM(r.status = 'failed') > 0 THEN 'failed'
                           WHEN SUM(r.status = 'passed') > 0 THEN 'passed' ELSE 'skipped' END
               FROM tc_results r WHERE r.run_id = tc_cases.last_run_id AND r.case_id = tc_cases.id AND r.status != 'pending'
             )
           WHERE id IN (${placeholders}) AND last_run_id IS NOT NULL`,
        ).bind(...batch),
      ]);
    }
    await deletePrefix(env, `tests/runs/${run.id}/`);
    return ok();
  },
});
