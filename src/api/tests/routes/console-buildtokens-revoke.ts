import { notFound, nowIso, ok } from "../../../lib/http";
import { route } from "../route";

export default route({
  method: "POST", path: "/console/build-tokens/:tokenId/revoke", auth: "console",
  async handler({ env, params }) {
    const res = await env.DB.prepare("UPDATE tc_build_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?")
      .bind(nowIso(), params.tokenId!).run();
    if (!res.meta.changes) throw notFound(`no build token ${params.tokenId}`);
    return ok();
  },
});
