import { conflict, json, nowIso } from "../../../lib/http";
import { route } from "../route";
import { refreshCases } from "../services/coverage";
import { getRun, recomputeRunStatus, runOut } from "../services/run-view";

/** Finishes a manual run. Checks still pending are recorded as skipped ("not checked"). */
export default route({
  method: "POST", path: "/console/runs/:runId/finish", auth: "console",
  async handler({ env, params }) {
    const run = await getRun(env, params.runId!);
    if (run.kind !== "manual" || run.status !== "running") throw conflict("only an open manual run can be finished");
    await env.DB.batch([
      env.DB.prepare("UPDATE tc_results SET status = 'skipped', reason = 'not checked' WHERE run_id = ? AND status = 'pending'").bind(run.id),
      env.DB.prepare("UPDATE tc_runs SET finished_at = ?, status = 'skipped' WHERE id = ?").bind(nowIso(), run.id),
    ]);
    await recomputeRunStatus(env, String(run.id));
    await refreshCases(env, String(run.id));
    return json(runOut(await getRun(env, String(run.id))));
  },
});
