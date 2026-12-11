import { conflict, json, MB, nowIso, readJson, tooLarge } from "../../../lib/http";
import { arr, bool, nullableStr, object, oneOf, PATTERNS, str } from "../../../lib/validate";
import { route } from "../route";

const MAX_COMPONENTS = 500;
const MAX_TESTS = 10_000;

/** POST /v1/builds (SDK). Same buildId again adds or replaces components by name. */
export default route({
  method: "POST",
  path: "/v1/builds",
  auth: "build",
  async handler({ request, env, auth: token }) {
    const body = object(await readJson(request, 10 * MB));
    const buildId = str(body, "buildId", PATTERNS.buildId);
    const commit = str(body, "commit", { max: 64 });
    const branch = nullableStr(body, "branch", { max: 200 });
    if (Array.isArray(body.components) && body.components.length > MAX_COMPONENTS) {
      throw tooLarge(`at most ${MAX_COMPONENTS} components per build`);
    }
    let total = 0;
    const components = arr(body, "components", MAX_COMPONENTS).map((value, i) => {
      const p = `components[${i}]`;
      const c = object(value, p);
      const tests = arr(c, "tests", MAX_TESTS, `${p}.tests`).map((t, j) => {
        const tp = `${p}.tests[${j}]`;
        const to = object(t, tp);
        return {
          name: str(to, "name", { max: 1000 }, `${tp}.name`),
          status: oneOf(to, "status", ["passed", "failed", "skipped"] as const, `${tp}.status`),
        };
      });
      total += tests.length;
      return { name: str(c, "name", { max: 100 }, `${p}.name`), changed: bool(c, "changed", `${p}.changed`), tests };
    });
    if (total > MAX_TESTS) throw tooLarge(`at most ${MAX_TESTS} tests per build`);
    const names = new Set<string>();
    for (const c of components) {
      if (names.has(c.name)) throw conflict(`component ${c.name} appears twice`);
      names.add(c.name);
    }

    const app = token.application_id;
    const now = nowIso();
    const existing = await env.DB.prepare("SELECT commit_sha FROM tc_builds WHERE application_id = ? AND build_id = ?")
      .bind(app, buildId)
      .first<{ commit_sha: string }>();
    if (existing && existing.commit_sha !== commit) {
      throw conflict(`build ${buildId} was first reported for commit ${existing.commit_sha}`);
    }
    const statements = [
      env.DB.prepare(
        `INSERT INTO tc_builds (application_id, build_id, commit_sha, branch, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (application_id, build_id) DO UPDATE SET updated_at = excluded.updated_at,
           branch = COALESCE(excluded.branch, tc_builds.branch)`,
      ).bind(app, buildId, commit, branch, now, now),
      ...components.map((c) =>
        env.DB.prepare(
          `INSERT INTO tc_build_components (application_id, build_id, name, changed, tests, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (application_id, build_id, name) DO UPDATE SET
             changed = excluded.changed, tests = excluded.tests, updated_at = excluded.updated_at`,
        ).bind(app, buildId, c.name, c.changed ? 1 : 0, JSON.stringify(c.tests), now),
      ),
    ];
    for (let i = 0; i < statements.length; i += 100) {
      await env.DB.batch(statements.slice(i, i + 100));
    }
    return json({ ok: true }, existing ? 200 : 201);
  },
});
