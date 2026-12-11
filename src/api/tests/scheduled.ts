/**
 * Runs every minute (wrangler.jsonc triggers): starts due schedules and ends runs that can no
 * longer finish. Safe to run twice for the same minute: each schedule is claimed atomically.
 */
import type { Env } from "../../env";
import { nextRunIso } from "../../lib/cron";
import { isoTime as iso, newId } from "../../lib/http";
import type { ProfileRow, ScheduleRow } from "./services/console";
import { startRun } from "./services/start-run";

export const AGENT_OFFLINE_END_MS = 10 * 60 * 1000;
export const QUEUE_EXPIRY_MS = 24 * 3600 * 1000;
/** How long a used or expired registration token, and a stale rate-limit counter, are kept. */
export const REG_TOKEN_RETENTION_MS = 7 * 24 * 3600 * 1000;
export const RATE_LIMIT_RETENTION_MS = 60 * 60 * 1000;

const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export async function runScheduled(env: Env, now: Date): Promise<{ started: string[]; ended: number; purged: number }> {
  const started = await fireSchedules(env, now);
  const ended = await sweep(env, now);
  const purged = await purge(env, now);
  return { started, ended, purged };
}

/**
 * Retention clean-up: drop registration tokens used or expired past the retention window, and stale
 * rate-limit counters. Runs, results, logs and files are removed on demand via DELETE
 * /console/runs/:runId; this keeps the small housekeeping tables from growing without bound.
 */
async function purge(env: Env, now: Date): Promise<number> {
  const tokenCutoff = iso(new Date(now.getTime() - REG_TOKEN_RETENTION_MS));
  const results = await env.DB.batch([
    env.DB.prepare("DELETE FROM tc_registration_tokens WHERE (used_at IS NOT NULL AND used_at < ?) OR expires_at < ?")
      .bind(tokenCutoff, tokenCutoff),
    env.DB.prepare("DELETE FROM tc_rate_limits WHERE window_start < ?").bind(now.getTime() - RATE_LIMIT_RETENTION_MS),
  ]);
  return results.reduce((sum, r) => sum + r.meta.changes, 0);
}

async function fireSchedules(env: Env, now: Date): Promise<string[]> {
  const started: string[] = [];
  // Drain every due schedule this minute, not just the first 50; claimed rows get next_run_at
  // advanced so they never re-appear. The batch cap bounds work per tick against a pathological
  // backlog, and we stop early once a full page yields no claims or a page comes back short.
  for (let batch = 0; batch < 20; batch++) {
    const due = await env.DB.prepare(
      `SELECT s.*, p.id AS p_id FROM tc_schedules s JOIN tc_profiles p ON p.id = s.profile_id
       WHERE s.enabled = 1 AND s.next_run_at IS NOT NULL AND s.next_run_at <= ? ORDER BY s.next_run_at LIMIT 50`,
    ).bind(iso(now)).all<ScheduleRow>();
    if (due.results.length === 0) break;
    let claimed = 0;
    for (const s of due.results) {
      const next = nextRunIso(s.cron, now);
      const claim = await env.DB.prepare(
        "UPDATE tc_schedules SET next_run_at = ?, last_run_at = ? WHERE id = ? AND next_run_at = ?",
      ).bind(next, iso(now), s.id, s.next_run_at).run();
      if (claim.meta.changes !== 1) continue; // another invocation took it
      claimed++;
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
        ).bind(id, profile.application_id, profile.id, profile.name, s.id, `could not start: ${errMessage(err)}`,
          s.pool, iso(now), iso(now)).run();
        started.push(id);
      }
    }
    if (claimed === 0 || due.results.length < 50) break;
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
