import type { Env } from "../../../env";

export const OFFLINE_AFTER_MS = 2 * 60 * 1000;

export async function listAgents(env: Env, now = Date.now()) {
  const rows = await env.DB.prepare(
    `SELECT a.id, a.name, a.os, a.pool, a.last_seen_at, a.revoked_at, a.reported_status, a.created_at,
       (SELECT r.id FROM tc_runs r WHERE r.agent_id = a.id AND r.status = 'running' AND r.results_at IS NULL
        ORDER BY r.assigned_at DESC LIMIT 1) AS run_id
     FROM tc_agents a ORDER BY a.revoked_at IS NOT NULL, a.name`,
  ).all<{
    id: string; name: string; os: string; pool: string; last_seen_at: string | null;
    revoked_at: string | null; reported_status: string | null; created_at: string; run_id: string | null;
  }>();
  return rows.results.map((a) => ({
    agentId: a.id,
    name: a.name,
    os: a.os,
    pool: a.pool,
    status: a.revoked_at
      ? "revoked"
      : a.last_seen_at && now - Date.parse(a.last_seen_at) < OFFLINE_AFTER_MS
        ? "online"
        : "offline",
    lastSeen: a.last_seen_at,
    runId: a.revoked_at ? null : a.run_id,
  }));
}
