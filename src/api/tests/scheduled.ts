/**
 * Runs every minute (wrangler.jsonc triggers): starts due schedules and ends runs that can no
 * longer finish. Safe to run twice for the same minute: each schedule is claimed atomically.
 */
import type { Env } from "../../env";
import { nextRunIso } from "../../lib/cron";
import { newId } from "../../lib/http";
import type { ProfileRow, ScheduleRow } from "./services/console";
import { startRun } from "./services/start-run";

export const AGENT_OFFLINE_END_MS = 10 * 60 * 1000;
export const QUEUE_EXPIRY_MS = 24 * 3600 * 1000;

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export async function runScheduled(env: Env, now: Date): Promise<{ started: string[]; ended: number }> {
  const started = await fireSchedules(env, now);
  const ended = await sweep(env, now);
  return { started, ended };
}

async function fireSchedules(env: Env, now: Date): Promise<string[]> {
  const due = await env.DB.prepare(
    `SELECT s.*, p.id AS p_id FROM tc_schedules s JOIN tc_profiles p ON p.id = s.profile_id
     WHERE s.enabled = 1 AND s.next_run_at IS NOT NULL AND s.next_run_at <= ? ORDER BY s.next_run_at LIMIT 50`,
  ).bind(iso(now)).all<ScheduleRow>();
  const started: string[] = [];
  for (const s of due.results) {
    const next = nextRunIso(s.cron, now);
    const claim = await env.DB.prepare(
      "UPDATE tc_schedules SET next_run_at = ?, last_run_at = ? WHERE id = ? AND next_run_at = ?",
    ).bind(next, iso(now), s.id, s.next_run_at).run();
    if (claim.meta.changes !== 1) continue; // another invocation took it
    const profile = await env.DB.prepare("SELECT * FROM tc_profiles WHERE id = ?").bind(s.profile_id).first<ProfileRow>();
    if (!profile) continue;
    try {
      started.push(await startRun(env, profile, { kind: "agent", trigger: "schedule", by: null, pool: s.pool, ref: s.ref, scheduleId: s.id, now }));
    } catch (err) {
      // Record the failure as a run so it shows in the history instead of vanishing.
      const id = newId("run");
      await env.DB.prepare(
        `INSERT INTO tc_runs (id, application_id, profile_id, profile_name, schedule_id, kind, trigger, status, status_reason,
           pool, created_at, finished_at)
         VALUES (?, ?, ?, ?, ?, 'agent', 'schedule', 'error', ?, ?, ?, ?)`,
      ).bind(id, profile.application_id, profile.id, profile.name, s.id, `could not start: ${(err as Error).message}`,
        s.pool, iso(now), iso(now)).run();
      started.push(id);
    }
  }
  return started;
}

async function sweep(env: Env, now: Date): Promise<number> {
  const n = iso(now);
  const offlineBefore = iso(new Date(now.getTime() - AGENT_OFFLINE_END_MS));
  const queuedBefore = iso(new Date(now.getTime() - QUEUE_EXPIRY_MS));
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE tc_runs SET status = 'error', finished_at = ?,
         status_reason = 'no results within ' || timeout_minutes || ' minutes'
       WHERE status = 'running' AND kind = 'agent' AND results_at IS NULL
         AND datetime(assigned_at, '+' || timeout_minutes || ' minutes') <= datetime(?)`,
    ).bind(n, n),
    env.DB.prepare(
      `UPDATE tc_runs SET status = 'error', finished_at = ?, status_reason = 'agent offline for 10 minutes'
       WHERE status = 'running' AND kind = 'agent' AND results_at IS NULL
         AND agent_id IN (SELECT id FROM tc_agents WHERE last_seen_at IS NULL OR last_seen_at <= ?)`,
    ).bind(n, offlineBefore),
    env.DB.prepare(
      `UPDATE tc_runs SET status = 'error', finished_at = ?, status_reason = 'no agent in pool ' || pool || ' took this run within 24 hours'
       WHERE status = 'queued' AND created_at <= ?`,
    ).bind(n, queuedBefore),
  ]);
  return results.reduce((sum, r) => sum + r.meta.changes, 0);
}
