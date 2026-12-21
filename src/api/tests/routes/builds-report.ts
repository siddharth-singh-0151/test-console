import { conflict, invalid, json, MB, nowIso, readJson, tooLarge } from "../../../lib/http";
import { arr, bool, int, nullableStr, object, oneOf, PATTERNS, str } from "../../../lib/validate";
import { route } from "../route";

const MAX_COMPONENTS = 500;
const MAX_TESTS = 10_000;
const MAX_CHANGED_FILES = 1000;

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
      // Optional change-coverage for the gaps view. coveredLines needs changedLines and can't exceed it.
      const changedLines = c.changedLines === undefined || c.changedLines === null ? null : int(c, "changedLines", 0, Number.MAX_SAFE_INTEGER, `${p}.changedLines`);
      const coveredLines = c.coveredLines === undefined || c.coveredLines === null ? null
        : int(c, "coveredLines", 0, changedLines ?? Number.MAX_SAFE_INTEGER, `${p}.coveredLines`);
      if (coveredLines !== null && changedLines === null) throw invalid(`${p}.coveredLines needs changedLines`);
      const changedFiles = c.changedFiles === undefined || c.changedFiles === null ? []
        : arr(c, "changedFiles", MAX_CHANGED_FILES, `${p}.changedFiles`).map((f, k) => {
            if (typeof f !== "string" || f.length < 1 || f.length > 500) throw invalid(`${p}.changedFiles[${k}] must be a string of 1-500 characters`);
            return f;
          });
      return { name: str(c, "name", { max: 100 }, `${p}.name`), changed: bool(c, "changed", `${p}.changed`), tests, changedLines, coveredLines, changedFiles };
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
           branch = COALESCE(excluded.branch, tc_builds.branch)
         WHERE tc_builds.commit_sha = excluded.commit_sha`,
      ).bind(app, buildId, commit, branch, now, now),
      ...components.map((c) =>
        env.DB.prepare(
          `INSERT INTO tc_build_components
             (application_id, build_id, name, changed, tests, changed_lines, covered_lines, changed_files, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM tc_builds WHERE application_id = ? AND build_id = ? AND commit_sha = ?)
           ON CONFLICT (application_id, build_id, name) DO UPDATE SET
             changed = excluded.changed, tests = excluded.tests, changed_lines = excluded.changed_lines,
             covered_lines = excluded.covered_lines, changed_files = excluded.changed_files, updated_at = excluded.updated_at`,
        ).bind(app, buildId, c.name, c.changed ? 1 : 0, JSON.stringify(c.tests),
          c.changedLines, c.coveredLines, c.changedFiles.length ? JSON.stringify(c.changedFiles) : null, now,
          app, buildId, commit),
      ),
    ];
    for (let i = 0; i < statements.length; i += 100) {
      await env.DB.batch(statements.slice(i, i + 100));
    }
    // The pre-read above can be stale: a concurrent first report with another commit may have won.
    // The writes are guarded by the stored commit, so in that case none of this call's data landed.
    const stored = await env.DB.prepare("SELECT commit_sha FROM tc_builds WHERE application_id = ? AND build_id = ?")
      .bind(app, buildId)
      .first<{ commit_sha: string }>();
    if (stored && stored.commit_sha !== commit) {
      throw conflict(`build ${buildId} was first reported for commit ${stored.commit_sha}`);
    }
    return json({ ok: true }, existing ? 200 : 201);
  },
});
