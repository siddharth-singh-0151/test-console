/** Creating runs from a profile: agent runs (queued for an agent) and manual-check runs. */
import type { Env } from "../../../env";
import { invalid, newId, nowIso } from "../../../lib/http";
import { getApp, profileCases, profileGrep, profilePaths, type ProfileRow } from "./console";

interface StartOpts {
  kind: "agent" | "manual";
  trigger: "schedule" | "manual";
  by: string | null;
  pool?: string;
  ref?: string | null;
  commit?: string | null;
  buildId?: string | null;
  scheduleId?: string | null;
  /** Site under test for this run; defaults to the application's. */
  targetUrl?: string | null;
  /** The scheduler passes its own time so created_at matches the minute it fired. */
  now?: Date;
}

export async function startRun(env: Env, p: ProfileRow, o: StartOpts): Promise<string> {
  const app = await getApp(env, p.application_id);
  const id = newId("run");
  const now = o.now ? o.now.toISOString().replace(/\.\d{3}Z$/, "Z") : nowIso();
  if (o.kind === "agent") {
    if (!app.repo_url) throw invalid("the application has no repository URL for agents to clone");
    await env.DB.prepare(
      `INSERT INTO tc_runs (id, application_id, profile_id, profile_name, schedule_id, kind, trigger, triggered_by,
         status, pool, repo_url, ref, commit_sha, mode, command, grep, paths, target_url, build_id, timeout_minutes, created_at)
       VALUES (?, ?, ?, ?, ?, 'agent', ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, app.id, p.id, p.name, o.scheduleId ?? null, o.trigger, o.by, o.pool ?? "default", app.repo_url,
      o.commit ? null : (o.ref ?? app.default_ref), o.commit ?? null, p.mode, p.mode === "command" ? p.command : null,
      profileGrep(p), JSON.stringify(profilePaths(p)), o.targetUrl ?? app.target_url, o.buildId ?? null, p.timeout_minutes, now).run();
    return id;
  }
  const cases = await profileCases(env, p, ["manual"]);
  if (!cases.length) throw invalid(`profile ${p.name} selects no manual checks`);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO tc_runs (id, application_id, profile_id, profile_name, kind, trigger, triggered_by, status,
         build_id, commit_sha, target_url, created_at, started_at)
       VALUES (?, ?, ?, ?, 'manual', 'manual', ?, 'running', ?, ?, ?, ?, ?)`,
    ).bind(id, app.id, p.id, p.name, o.by, o.buildId ?? null, o.commit ?? null, o.targetUrl ?? app.target_url, now, now),
    ...cases.map((c, position) =>
      env.DB.prepare(
        `INSERT INTO tc_results (id, run_id, case_id, case_type, case_ref, name, status, position)
         VALUES (?, ?, ?, 'manual', ?, ?, 'pending', ?)`,
      ).bind(newId("res"), id, c.id, c.ref, c.title, position),
    ),
  ]);
  return id;
}
