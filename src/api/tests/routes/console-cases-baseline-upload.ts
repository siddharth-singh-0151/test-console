import { conflict, json, newId, nowIso, readLimited } from "../../../lib/http";
import { decodePng, PngError } from "../../../lib/png";
import { route } from "../route";
import { COMPARE_MAX_BYTES, COMPARE_MAX_PIXELS } from "../services/compare";
import { caseOut, getCase } from "../services/console";

/** Uploads a PNG as a screenshot case's baseline directly, without going through a run's approval. */
export default route({
  method: "POST", path: "/console/cases/:caseId/baseline", auth: "console",
  async handler({ request, env, params, auth: user }) {
    const c = await getCase(env, params.caseId!);
    if (c.type !== "screenshot") throw conflict("only screenshot-comparison cases have a baseline");
    const bytes = await readLimited(request.body, COMPARE_MAX_BYTES);
    let size: { width: number; height: number };
    try {
      size = await decodePng(bytes, COMPARE_MAX_PIXELS);
    } catch (err) {
      if (err instanceof PngError) throw conflict(`not a usable baseline PNG: ${err.message}`);
      throw err;
    }
    const key = `tests/baselines/${c.id}/${newId("bl")}.png`;
    await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: "image/png" } });
    const now = nowIso();
    let updated = 0;
    try {
      const res = await env.DB.prepare(
        `UPDATE tc_cases SET baseline_key = ?, baseline_width = ?, baseline_height = ?, baseline_by = ?, baseline_at = ?, updated_at = ?
         WHERE id = ? AND type = 'screenshot' AND baseline_key IS ?`,
      ).bind(key, size.width, size.height, user.email, now, now, c.id, c.baseline_key).run();
      updated = res.meta.changes;
    } catch (err) {
      await env.BUCKET.delete(key);
      throw err;
    }
    if (updated === 0) {
      await env.BUCKET.delete(key);
      const latest = await getCase(env, c.id);
      throw conflict(latest.type !== "screenshot"
        ? "only screenshot-comparison cases have a baseline"
        : "another baseline was saved at the same time; retry");
    }
    if (c.baseline_key) await env.BUCKET.delete(c.baseline_key);
    return json(caseOut(await getCase(env, c.id)));
  },
});
