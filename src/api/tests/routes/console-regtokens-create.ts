import { hashToken, newToken } from "../../../lib/auth";
import { json, newId, nowIso, readJson } from "../../../lib/http";
import { object, str } from "../../../lib/validate";
import { route } from "../route";

const LIFETIME_MS = 24 * 3600 * 1000;

/** New one-time registration token, valid 24 hours. The token is shown only in this response. */
export default route({
  method: "POST", path: "/console/registration-tokens", auth: "console",
  async handler({ request, env, auth: user }) {
    const b = object(await readJson(request, 16 * 1024));
    const note = b.note === undefined ? "" : str(b, "note", { min: 0, max: 200 });
    const token = newToken("registration");
    const id = newId("reg");
    const expiresAt = new Date(Date.now() + LIFETIME_MS).toISOString().replace(/\.\d{3}Z$/, "Z");
    await env.DB.prepare(
      "INSERT INTO tc_registration_tokens (id, token_hash, note, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(id, await hashToken(token), note, user.email, nowIso(), expiresAt).run();
    return json({ id, registrationToken: token, expiresAt }, 201);
  },
});
