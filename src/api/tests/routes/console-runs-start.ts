import { json, readJson } from "../../../lib/http";
import { httpUrl, nullableStr, object, oneOf, optStr, PATTERNS } from "../../../lib/validate";
import { route } from "../route";
import { getProfile } from "../services/console";
import { getRun, runOut } from "../services/run-view";
import { startRun } from "../services/start-run";

/** Run now: kind agent queues a run for an agent; kind manual opens a checklist. */
export default route({
  method: "POST", path: "/console/profiles/:profileId/runs", auth: "console",
  async handler({ request, env, params, auth: user }) {
    const p = await getProfile(env, params.profileId!);
    const b = object(await readJson(request, 16 * 1024));
    const kind = oneOf(b, "kind", ["agent", "manual"] as const);
    // The form sends "" when the pool field is cleared. That means no preference (the default pool), not a 400.
    const pool = b.pool === "" ? undefined : optStr(b, "pool", PATTERNS.pool);
    const id = await startRun(env, p, {
      kind, trigger: "manual", by: user.email,
      pool: pool ?? "default",
      ref: nullableStr(b, "ref", { max: 200 }),
      commit: nullableStr(b, "commit", { max: 64 }),
      buildId: nullableStr(b, "buildId", PATTERNS.buildId),
      targetUrl: httpUrl(b, "targetUrl") ?? undefined,
    });
    return json(runOut(await getRun(env, id)), 201);
  },
});
