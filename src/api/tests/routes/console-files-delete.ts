import { conflict, notFound, ok } from "../../../lib/http";
import { route } from "../route";
import type { ArtifactRow } from "../services/run-view";

/** Removes an attachment from an open manual run: its row and its R2 objects. */
export default route({
  method: "DELETE", path: "/console/files/:fileId", auth: "console",
  async handler({ env, params }) {
    const f = await env.DB.prepare(
      `SELECT f.*, run.kind AS run_kind, run.status AS run_status
       FROM tc_artifacts f JOIN tc_runs run ON run.id = f.run_id WHERE f.id = ?`,
    ).bind(params.fileId!).first<ArtifactRow & { run_kind: string; run_status: string }>();
    if (!f) throw notFound(`no file ${params.fileId}`);
    if (f.run_kind !== "manual" || f.run_status !== "running") {
      throw conflict("only an attachment on an open manual run can be deleted");
    }
    const res = await env.DB.prepare(
      `DELETE FROM tc_artifacts WHERE id = ?
       AND EXISTS (SELECT 1 FROM tc_runs WHERE id = tc_artifacts.run_id AND kind = 'manual' AND status = 'running')`,
    ).bind(f.id).run();
    if (res.meta.changes === 0) throw conflict("only an attachment on an open manual run can be deleted");
    const keys = [f.r2_key, f.diff_key].filter((k): k is string => Boolean(k));
    if (keys.length) await env.BUCKET.delete(keys);
    return ok();
  },
});
