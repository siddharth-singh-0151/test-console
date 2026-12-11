import { ok } from "../../../lib/http";
import { route } from "../route";
import { getRun } from "../services/run-view";
import { deletePrefix } from "../services/storage";

/** Deletes a run with its results, logs and files: D1 cascades to child rows, R2 holds the files. */
export default route({
  method: "DELETE", path: "/console/runs/:runId", auth: "console",
  async handler({ env, params }) {
    const run = await getRun(env, params.runId!); // 404 if unknown
    // Clear the denormalised coverage pointers that reference this run, then delete it; D1 cascades
    // to its results and artifacts. linked_at stays: the case was automated at some point.
    await env.DB.batch([
      env.DB.prepare("UPDATE tc_cases SET last_status = NULL, last_run_id = NULL, last_result_at = NULL WHERE last_run_id = ?").bind(run.id),
      env.DB.prepare("DELETE FROM tc_runs WHERE id = ?").bind(run.id),
    ]);
    await deletePrefix(env, `tests/runs/${run.id}/`);
    return ok();
  },
});
