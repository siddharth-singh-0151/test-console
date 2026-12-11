import { ApiError, conflict, json, MB, newId, notFound, nowIso, readLimited } from "../../../lib/http";
import { PATTERNS } from "../../../lib/validate";
import { route } from "../route";
import { safeContentType } from "./runs-artifacts";

/** A person attaches a screenshot or file to a manual check (10 MB). */
export default route({
  method: "POST", path: "/console/results/:resultId/files", auth: "console",
  async handler({ request, env, params, url }) {
    const row = await env.DB.prepare(
      "SELECT r.id, r.run_id, run.kind, run.status FROM tc_results r JOIN tc_runs run ON run.id = r.run_id WHERE r.id = ?",
    ).bind(params.resultId!).first<{ id: string; run_id: string; kind: string; status: string }>();
    if (!row) throw notFound(`no result ${params.resultId}`);
    if (row.kind !== "manual" || row.status !== "running") throw conflict("files can only be added to an open manual run");
    const name = url.searchParams.get("name") ?? "";
    if (!PATTERNS.artifactName.pattern.test(name)) throw new ApiError("invalid_request", `name ${PATTERNS.artifactName.patternHint}`);
    const bytes = await readLimited(request.body, 10 * MB);
    const contentType = safeContentType(request.headers.get("Content-Type"));
    const id = newId("art");
    const key = `tests/runs/${row.run_id}/manual/${row.id}/${id}/${name}`;
    await env.BUCKET.put(key, bytes, { httpMetadata: { contentType } });
    let inserted = false;
    try {
      const res = await env.DB.prepare(
        `INSERT INTO tc_artifacts (id, run_id, result_id, name, test_name, content_type, size, r2_key, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM tc_runs WHERE id = ? AND kind = 'manual' AND status = 'running')`,
      ).bind(id, row.run_id, row.id, name, `${row.id}/${id}`, contentType, bytes.byteLength, key, nowIso(), row.run_id).run();
      inserted = res.meta.changes === 1;
    } finally {
      if (!inserted) await env.BUCKET.delete(key);
    }
    if (!inserted) throw conflict("files can only be added to an open manual run");
    return json({ id, name, contentType, size: bytes.byteLength }, 201);
  },
});
