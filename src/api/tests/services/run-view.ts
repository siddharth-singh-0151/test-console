/** Shapes runs, results and files for the console, and recomputes run status after edits. */
import type { Env } from "../../../env";
import { notFound } from "../../../lib/http";
import { finalStatus, type RunStatus, type TestStatus } from "./runs";

// Raster images that a browser can show in an <img>, and recordings it can play in a <video>.
// SVG and HTML are deliberately excluded: served inline + same-origin they could run script.
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const VIDEO_TYPES = ["video/webm", "video/mp4"];
// Everything safe to serve with an inline Content-Disposition (images and recordings).
export const INLINE_TYPES = [...IMAGE_TYPES, ...VIDEO_TYPES];

/** How the console should render an artifact: a picture, a playable recording, or a plain file. */
export function fileKind(contentType: string): "image" | "video" | "file" {
  if (IMAGE_TYPES.includes(contentType)) return "image";
  if (VIDEO_TYPES.includes(contentType)) return "video";
  return "file";
}

export interface ArtifactRow {
  id: string; run_id: string; result_id: string | null; name: string; test_name: string; test_file: string;
  test_project: string; content_type: string; size: number; r2_key: string; case_id: string | null;
  compare_status: string | null; diff_ratio: number | null; diff_key: string | null; width: number | null;
  height: number | null; created_at: string;
}

export function fileOut(a: ArtifactRow, threshold?: number | null) {
  const kind = fileKind(a.content_type);
  return {
    id: a.id, name: a.name, contentType: a.content_type, size: a.size,
    kind, inline: kind === "image", // inline kept for back-compat: true only for pictures
    test: a.test_name || null, file: a.test_file || null, project: a.test_project || null, createdAt: a.created_at,
    comparison: a.compare_status
      ? { caseId: a.case_id, status: a.compare_status, ratio: a.diff_ratio, threshold: threshold ?? null,
          hasDiff: Boolean(a.diff_key), width: a.width, height: a.height }
      : null,
  };
}

export function runOut(r: Record<string, unknown>, counts?: Record<string, number>) {
  return {
    id: r.id, applicationId: r.application_id, profileId: r.profile_id, profileName: r.profile_name,
    scheduleId: r.schedule_id, kind: r.kind, trigger: r.trigger, triggeredBy: r.triggered_by, status: r.status,
    statusReason: r.status_reason, pool: r.pool, agentId: r.agent_id, agentName: r.agent_name ?? null,
    repoUrl: r.repo_url, ref: r.ref, commit: r.commit_sha, testedCommit: r.tested_commit, mode: r.mode,
    command: r.command, grep: r.grep, paths: JSON.parse(String(r.paths ?? "[]")) as string[], targetUrl: r.target_url ?? null,
    buildId: r.build_id, timeoutMinutes: r.timeout_minutes,
    reportedStatus: r.reported_status, hasLog: Boolean(r.log_key), liveLog: r.live_log ?? null, liveLogAt: r.live_log_at ?? null,
    createdAt: r.created_at,
    assignedAt: r.assigned_at, startedAt: r.started_at, finishedAt: r.finished_at,
    counts: counts ?? null,
  };
}

export async function getRun(env: Env, id: string) {
  const run = await env.DB.prepare(
    "SELECT r.*, a.name AS agent_name FROM tc_runs r LEFT JOIN tc_agents a ON a.id = r.agent_id WHERE r.id = ?",
  ).bind(id).first<Record<string, unknown>>();
  if (!run) throw notFound(`no run ${id}`);
  return run;
}

/** Recomputes a finished run's status from its results (after an approval or a manual check). */
export async function recomputeRunStatus(env: Env, runId: string): Promise<void> {
  const run = await env.DB.prepare("SELECT status, reported_status, kind, results_at, finished_at FROM tc_runs WHERE id = ?")
    .bind(runId).first<{ status: RunStatus; reported_status: RunStatus | null; kind: string; results_at: string | null; finished_at: string | null }>();
  if (!run) return;
  const finished = run.kind === "agent" ? Boolean(run.results_at) : Boolean(run.finished_at);
  if (!finished || run.status === "error") return;
  const rows = await env.DB.prepare("SELECT status FROM tc_results WHERE run_id = ?").bind(runId).all<{ status: TestStatus }>();
  const status = finalStatus(run.reported_status, rows.results.map((r) => r.status));
  await env.DB.prepare("UPDATE tc_runs SET status = ? WHERE id = ?").bind(status, runId).run();
}

/** Streams an R2 object with headers that stop uploaded files from running script here. */
export async function serveObject(env: Env, key: string, name: string, contentType: string, opts: { inlineText?: boolean } = {}): Promise<Response> {
  const obj = await env.BUCKET.get(key);
  if (!obj) throw notFound("file not found");
  // Pictures, recordings (and our own run logs) show inline; any other upload downloads.
  const inline = INLINE_TYPES.includes(contentType) || (opts.inlineText === true && contentType.startsWith("text/plain"));
  return new Response(obj.body, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(obj.size),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": "private, no-store",
    },
  });
}
