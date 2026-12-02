import { hashToken, newToken } from "../../../lib/auth";
import { json, newId, nowIso, readJson } from "../../../lib/http";
import { object, str } from "../../../lib/validate";
import { route } from "../route";
import { getApp } from "../services/console";

/** New build token for one application. The token is shown only in this response. */
export default route({
  method: "POST", path: "/console/applications/:appId/build-tokens", auth: "console",
  async handler({ request, env, params, auth: user }) {
    const app = await getApp(env, params.appId!);
    const name = str(object(await readJson(request, 16 * 1024)), "name", { max: 100 });
    const token = newToken("build");
    const id = newId("btk");
    await env.DB.prepare(
      "INSERT INTO tc_build_tokens (id, application_id, name, token_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(id, app.id, name, await hashToken(token), user.email, nowIso()).run();
    return json({ id, name, buildToken: token }, 201);
  },
});
