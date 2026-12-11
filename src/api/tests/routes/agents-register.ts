import { hashToken, newToken } from "../../../lib/auth";
import { ApiError, json, newId, nowIso, readJson } from "../../../lib/http";
import { clientIp, rateLimit } from "../../../lib/rate-limit";
import { object, oneOf, PATTERNS, str } from "../../../lib/validate";
import { route } from "../route";

/** POST /v1/agents/register: trade a one-time registration token for an agent token. */
export default route({
  method: "POST",
  path: "/v1/agents/register",
  auth: "none",
  async handler({ request, env }) {
    // This endpoint is unauthenticated: cap attempts per IP so it can't be hammered or used to
    // brute-force registration tokens. Counted before any work, so failed attempts count too.
    await rateLimit(env, `register:${clientIp(request)}`, { limit: 10, windowMs: 60_000 });
    const body = object(await readJson(request, 64 * 1024));
    const registrationToken = str(body, "registrationToken", { max: 200 });
    const name = str(body, "name", PATTERNS.agentName);
    const os = oneOf(body, "os", ["linux", "macos", "windows", "cloud"] as const);
    const pool = str(body, "pool", PATTERNS.pool);

    const now = nowIso();
    const agentId = newId("agt");
    // Claim the token atomically: only one caller can flip used_at from NULL.
    const claimed = await env.DB.prepare(
      `UPDATE tc_registration_tokens SET used_at = ?, used_by_agent_id = ?
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
    )
      .bind(now, agentId, await hashToken(registrationToken), now)
      .run();
    if (claimed.meta.changes !== 1) {
      throw new ApiError("unauthorized", "registration token unknown, already used or expired");
    }
    const agentToken = newToken("agent");
    await env.DB.prepare(
      `INSERT INTO tc_agents (id, name, os, pool, token_hash, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(agentId, name, os, pool, await hashToken(agentToken), now, now)
      .run();
    return json({ agentId, agentToken }, 201);
  },
});
