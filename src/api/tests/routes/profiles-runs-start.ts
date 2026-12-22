import { invalid, json, KB, notFound, readJson } from "../../../lib/http";
import { rateLimit } from "../../../lib/rate-limit";
import { httpUrl, nullableStr, object, optStr, PATTERNS } from "../../../lib/validate";
import { route } from "../route";
import type { ProfileRow } from "../services/console";
import { startRun } from "../services/start-run";

/** Triggers per build token per minute. Fixed window and best-effort, as in lib/rate-limit.ts. */
const TRIGGER_LIMIT = { limit: 20, windowMs: 60_000 };

// ref and commit end up on the agent's git command line, so they are held to stricter formats than
// the console's: a name can't start with "-" (an option) and can't contain spaces or git's special characters.
const REF = {
  max: 200,
  pattern: /^[A-Za-z0-9][A-Za-z0-9._\/-]*$/,
  patternHint: "must be a branch or tag name: letters, digits and . _ / - only, starting with a letter or digit",
};
const COMMIT = { max: 64, pattern: /^[0-9a-fA-F]{7,64}$/, patternHint: "must be 7-64 hexadecimal characters" };

/**
 * POST /v1/profiles/:profileId/runs (CI, build token). Queues an agent run of one of the token's
 * application's profiles. Send {} for the defaults.
 *
 * What the caller can't choose: the repository (always the application's repo_url), and the command,
 * test paths and timeout (always the profile's). The profile must belong to the application the
 * token is scoped to; one that doesn't answers 404, exactly like one that doesn't exist.
 *
 * Limitation: agents are shared by every application (tc_agents has no application link). This keeps
 * application A's CI from running B's profiles or repository, not from using agents B also uses.
 */
export default route({
  method: "POST",
  path: "/v1/profiles/:profileId/runs",
  auth: "build",
  async handler({ request, env, params, auth: token }) {
    await rateLimit(env, `trigger:${token.id}`, TRIGGER_LIMIT);
    const body = object(await readJson(request, 16 * KB));
    const ref = nullableStr(body, "ref", REF);
    const commit = nullableStr(body, "commit", COMMIT);
    if (ref && commit) throw invalid("send ref or commit, not both");
    if (ref?.includes("..")) throw invalid("ref must not contain ..");
    // An empty or null pool means no preference, like an absent one.
    const pool = body.pool === "" || body.pool === null ? undefined : optStr(body, "pool", PATTERNS.pool);
    const buildId = nullableStr(body, "buildId", PATTERNS.buildId);
    const targetUrl = httpUrl(body, "targetUrl") ?? undefined;

    // Scoped in the query itself, so another application's profile is never loaded.
    const profile = await env.DB.prepare("SELECT * FROM tc_profiles WHERE id = ? AND application_id = ?")
      .bind(params.profileId!, token.application_id)
      .first<ProfileRow>();
    if (!profile) throw notFound(`no profile ${params.profileId}`);

    const id = await startRun(env, profile, {
      kind: "agent", trigger: "manual", by: `build-token:${token.id}`,
      pool: pool ?? "default", ref, commit, buildId, targetUrl,
    });
    return json({ runId: id, status: "queued" }, 201);
  },
});
