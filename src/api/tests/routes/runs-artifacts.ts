import { hashToken } from "../../../lib/auth";
import { ApiError, conflict, isoTime, json, MB, newId, nowIso, readLimited, tooLarge } from "../../../lib/http";
import { PATTERNS } from "../../../lib/validate";
import { route } from "../route";
import { COMPARE_MAX_BYTES, compareScreenshot, type Comparison, type ScreenshotCase } from "../services/compare";
import { agentRun, caseKey } from "../services/runs";
import { normaliseName } from "./runs-results";
import { recheckScreenshot } from "../services/coverage";

const MAX_FILE = 50 * MB;
const MAX_FILES_PER_RUN = 1000;
/** Files may still arrive this long after the results (AT-08b's agent uploads them afterwards). */
export const LATE_FILES_MS = 10 * 60 * 1000;

/** Content type without parameters, or application/octet-stream if it looks wrong. */
export function safeContentType(header: string | null): string {
  const essence = (header ?? "").split(";")[0]!.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/.test(essence)
    ? essence
    : "application/octet-stream";
}

/** POST /v1/runs/{runId}/artifacts?name=…[&test=…&file=…&project=…&case=…] */
export default route({
  method: "POST",
  path: "/v1/runs/:runId/artifacts",
  auth: "agent",
  async handler({ request, env, url, params, auth: agent }) {
    const q = url.searchParams;
    const name = q.get("name") ?? "";
    if (!PATTERNS.artifactName.pattern.test(name)) {
      throw new ApiError("invalid_request", `name ${PATTERNS.artifactName.patternHint}`);
    }
    const named = normaliseName(q.get("test") ?? "", q.get("file") ?? "");
    const test = named.name;
    const file = named.file;
    const project = q.get("project") ?? "";
    // Case IDs the test reports (repeat case=); the first screenshot case among them takes the file.
    const caseRefs = q.getAll("case");
    if (caseRefs.length > 20 || caseRefs.some((r) => !PATTERNS.caseId.pattern.test(r))) {
      throw new ApiError("invalid_request", `case must be at most 20 case IDs that ${PATTERNS.caseId.patternHint.replace(/^must /, "")}`);
    }
    if (test.length > 1000 || file.length > 500 || project.length > 100) {
      throw new ApiError("invalid_request", "test, file or project is too long");
    }
    if ((file || project) && !test) throw new ApiError("invalid_request", "file and project need test");
    const lengthHeader = request.headers.get("Content-Length");
    if (lengthHeader === null || !/^\d+$/.test(lengthHeader)) {
      throw new ApiError("invalid_request", "Content-Length is required");
    }
    const size = Number(lengthHeader);
    if (size > MAX_FILE) throw tooLarge("files are limited to 50 MB");

    const run = await agentRun(env, params.runId!, agent.id);
    const open = run.status === "running" && !run.results_at;
    const late = Boolean(run.results_at) && run.status !== "error" && Date.now() - Date.parse(run.results_at!) <= LATE_FILES_MS;
    if (!open && !late) throw conflict(`run ${run.id} has ended`);
    const lateCutoff = isoTime(new Date(Date.now() - LATE_FILES_MS));

    const existing = await env.DB.prepare(
      "SELECT id, r2_key, diff_key FROM tc_artifacts WHERE run_id = ? AND test_file = ? AND test_name = ? AND test_project = ? AND name = ?",
    )
      .bind(run.id, file, test, project, name)
      .first<{ id: string; r2_key: string; diff_key: string | null }>();
    if (!existing) {
      const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM tc_artifacts WHERE run_id = ?")
        .bind(run.id)
        .first<{ n: number }>();
      if ((count?.n ?? 0) >= MAX_FILES_PER_RUN) throw tooLarge(`a run can have at most ${MAX_FILES_PER_RUN} files`);
    }

    // Is this the comparison screenshot of a screenshot-comparison case? By case ID first, then by key.
    const shotSql = `SELECT id, diff_threshold, baseline_key FROM tc_cases
      WHERE application_id = ? AND type = 'screenshot' AND COALESCE(screenshot_name, 'screenshot.png') = ? AND`;
    let shotCase: ScreenshotCase | null = null;
    if (test && caseRefs.length) {
      shotCase = await env.DB.prepare(`${shotSql} ref IN (${caseRefs.map(() => "?").join(", ")}) ORDER BY ref LIMIT 1`)
        .bind(run.application_id, name, ...caseRefs).first<ScreenshotCase>();
    }
    if (test && !shotCase) {
      shotCase = await env.DB.prepare(`${shotSql} key = ?`).bind(run.application_id, name, caseKey(file, test)).first<ScreenshotCase>();
    }

    const id = existing?.id ?? newId("art");
    const slot = (await hashToken(`${file}\n${test}\n${project}\n${name}`)).slice(0, 24);
    const uploadId = newId("up");
    const r2Key = `tests/runs/${run.id}/files/${slot}/${uploadId}/${name}`;
    const contentType = safeContentType(request.headers.get("Content-Type"));
    const uploadedKeys: string[] = [];
    let actualSize = size;
    let writeChanges = 0;
    let comparison: Comparison | null = null;
    try {
      if (shotCase && size <= COMPARE_MAX_BYTES) {
        const bytes = await readLimited(request.body, COMPARE_MAX_BYTES);
        await env.BUCKET.put(r2Key, bytes, { httpMetadata: { contentType } });
        uploadedKeys.push(r2Key);
        actualSize = bytes.byteLength;
        comparison = await compareScreenshot(env, shotCase, bytes, `tests/runs/${run.id}/files/${slot}/${uploadId}/diff.png`);
        if (comparison.diff_key) uploadedKeys.push(comparison.diff_key);
      } else {
        if (!request.body) throw new ApiError("invalid_request", "body is empty");
        // Store exactly what arrived and record its real byte count rather than trusting
        // Content-Length; readLimited refuses anything over the 50 MB cap.
        const bytes = await readLimited(request.body, MAX_FILE);
        await env.BUCKET.put(r2Key, bytes, { httpMetadata: { contentType } });
        uploadedKeys.push(r2Key);
        actualSize = bytes.byteLength;
        if (shotCase) comparison = { compare_status: "too_large", diff_ratio: null, diff_key: null, width: null, height: null };
      }

      const c = comparison;
      const write = await env.DB.prepare(
        `INSERT INTO tc_artifacts (id, run_id, name, test_name, test_file, test_project, content_type, size, r2_key,
           case_id, compare_status, diff_ratio, diff_key, width, height, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM tc_runs WHERE id = ? AND ((status = 'running' AND results_at IS NULL)
                         OR (results_at IS NOT NULL AND status != 'error' AND results_at >= ?)))
         ON CONFLICT (run_id, test_file, test_name, test_project, name) DO UPDATE SET
           content_type = excluded.content_type, size = excluded.size, r2_key = excluded.r2_key,
           case_id = excluded.case_id, compare_status = excluded.compare_status, diff_ratio = excluded.diff_ratio,
           diff_key = excluded.diff_key, width = excluded.width, height = excluded.height, created_at = excluded.created_at`,
      )
        .bind(
          id, run.id, name, test, file, project, contentType, actualSize, r2Key,
          shotCase?.id ?? null, c?.compare_status ?? null, c?.diff_ratio ?? null, c?.diff_key ?? null,
          c?.width ?? null, c?.height ?? null, nowIso(), run.id, lateCutoff,
        )
        .run();
      writeChanges = write.meta.changes;
    } catch (err) {
      if (uploadedKeys.length) await env.BUCKET.delete(uploadedKeys);
      throw err;
    }
    if (writeChanges === 0) {
      await env.BUCKET.delete(uploadedKeys);
      throw conflict(`run ${run.id} has ended`);
    }
    if (existing) {
      const stale = [existing.r2_key, existing.diff_key].filter((k): k is string => typeof k === "string" && !uploadedKeys.includes(k));
      if (stale.length) await env.BUCKET.delete(stale);
    }
    // A screenshot that arrives after the results changes that case's result: check it again.
    if (late && shotCase) await recheckScreenshot(env, run.id, shotCase.id);
    return json({ ok: true }, 201);
  },
});
