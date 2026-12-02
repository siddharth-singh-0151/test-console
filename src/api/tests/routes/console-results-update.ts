import { conflict, invalid, json, notFound, nowIso, readJson } from "../../../lib/http";
import { object, optOneOf, str } from "../../../lib/validate";
import { route } from "../route";

/** A person ticks a manual check: status passed, failed, skipped or back to pending; notes. */
export default route({
  method: "PATCH", path: "/console/results/:resultId", auth: "console",
  async handler({ request, env, params, auth: user }) {
    const row = await env.DB.prepare(
      "SELECT r.id, r.case_type, run.kind, run.status AS run_status FROM tc_results r JOIN tc_runs run ON run.id = r.run_id WHERE r.id = ?",
    ).bind(params.resultId!).first<{ id: string; case_type: string; kind: string; run_status: string }>();
    if (!row) throw notFound(`no result ${params.resultId}`);
    if (row.kind !== "manual") throw conflict("only manual checks can be edited");
    if (row.run_status !== "running") throw conflict("this manual run is finished");
    const b = object(await readJson(request, 64 * 1024));
    const status = optOneOf(b, "status", ["pending", "passed", "failed", "skipped"] as const);
    const notes = b.notes === undefined ? undefined : str(b, "notes", { min: 0, max: 10_000 });
    if (status === undefined && notes === undefined) throw invalid("send status, notes or both");
    const checked = status && status !== "pending";
    await env.DB.prepare(
      `UPDATE tc_results SET status = COALESCE(?, status), notes = COALESCE(?, notes),
         checked_by = CASE WHEN ? IS NULL THEN checked_by WHEN ? THEN ? ELSE NULL END,
         checked_at = CASE WHEN ? IS NULL THEN checked_at WHEN ? THEN ? ELSE NULL END
       WHERE id = ?`,
    ).bind(status ?? null, notes ?? null, status ?? null, checked ? 1 : 0, user.email, status ?? null, checked ? 1 : 0, nowIso(), row.id).run();
    const after = await env.DB.prepare("SELECT id, status, notes, checked_by, checked_at FROM tc_results WHERE id = ?").bind(row.id)
      .first<{ id: string; status: string; notes: string | null; checked_by: string | null; checked_at: string | null }>();
    return json({ id: after!.id, status: after!.status, notes: after!.notes, checkedBy: after!.checked_by, checkedAt: after!.checked_at });
  },
});
