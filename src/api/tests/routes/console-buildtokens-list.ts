import { json } from "../../../lib/http";
import { route } from "../route";
import { getApp } from "../services/console";

export default route({
  method: "GET", path: "/console/applications/:appId/build-tokens", auth: "console",
  async handler({ env, params }) {
    const app = await getApp(env, params.appId!);
    const rows = await env.DB.prepare(
      "SELECT id, name, created_by, created_at, last_used_at, revoked_at FROM tc_build_tokens WHERE application_id = ? ORDER BY created_at DESC",
    ).bind(app.id).all<Record<string, string | null>>();
    return json({ tokens: rows.results.map((t) => ({ id: t.id, name: t.name, createdBy: t.created_by, createdAt: t.created_at,
      lastUsedAt: t.last_used_at, revokedAt: t.revoked_at })) });
  },
});
