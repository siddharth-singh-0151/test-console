import { ok } from "../../../lib/http";
import { route } from "../route";
import { getApp } from "../services/console";
import { deletePrefixes } from "../services/storage";

/** Deletes an application with its cases, profiles, schedules, runs, builds and files. */
export default route({
  method: "DELETE", path: "/console/applications/:appId", auth: "console",
  async handler({ env, params, exec }) {
    const app = await getApp(env, params.appId!);
    // One transaction captures the run and case ids and removes the application (cascading to its
    // rows). A run or case created concurrently can't slip past this snapshot and orphan its files:
    // once the application is gone, foreign keys reject any new child row.
    const batched = await env.DB.batch<{ id: string }>([
      env.DB.prepare("SELECT id FROM tc_runs WHERE application_id = ?").bind(app.id),
      env.DB.prepare("SELECT id FROM tc_cases WHERE application_id = ?").bind(app.id),
      env.DB.prepare("DELETE FROM tc_applications WHERE id = ?").bind(app.id),
    ]);
    const prefixes = [
      ...batched[0]!.results.map((r) => `tests/runs/${r.id}/`),
      ...batched[1]!.results.map((c) => `tests/baselines/${c.id}/`),
    ];
    // The rows are already gone; clean their R2 objects with retries. Anything a flaky bucket still
    // refuses is finished in the background so the delete neither fails nor hangs.
    const failed = await deletePrefixes(env, prefixes);
    if (failed.length) exec.waitUntil(deletePrefixes(env, failed, 5));
    return ok();
  },
});
