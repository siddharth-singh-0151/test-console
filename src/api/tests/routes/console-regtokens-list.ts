import { json } from "../../../lib/http";
import { route } from "../route";

/** Registration tokens from the last 30 days, without the tokens themselves. */
export default route({
  method: "GET", path: "/console/registration-tokens", auth: "console",
  async handler({ env }) {
    const since = new Date(Date.now() - 30 * 86400_000).toISOString();
    const rows = await env.DB.prepare(
      `SELECT t.id, t.note, t.created_by, t.created_at, t.expires_at, t.used_at, t.used_by_agent_id, a.name AS agent_name
       FROM tc_registration_tokens t LEFT JOIN tc_agents a ON a.id = t.used_by_agent_id
       WHERE t.created_at >= ? ORDER BY t.created_at DESC`,
    ).bind(since).all<Record<string, string | null>>();
    const now = Date.now();
    return json({
      tokens: rows.results.map((t) => ({
        id: t.id, note: t.note, createdBy: t.created_by, createdAt: t.created_at, expiresAt: t.expires_at,
        state: t.used_at ? "used" : Date.parse(String(t.expires_at)) <= now ? "expired" : "unused",
        usedAt: t.used_at, agentId: t.used_by_agent_id, agentName: t.agent_name,
      })),
    });
  },
});
