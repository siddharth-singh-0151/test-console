import type { Env } from "../../../env";

export type ComponentState = "tested" | "untested" | "unchanged";

export function componentState(changed: boolean, testCount: number): ComponentState {
  if (testCount > 0) return "tested";
  return changed ? "untested" : "unchanged";
}

export async function loadBuild(env: Env, applicationId: string, buildId: string) {
  const build = await env.DB.prepare(
    "SELECT build_id, application_id, commit_sha, branch, created_at, updated_at FROM tc_builds WHERE application_id = ? AND build_id = ?",
  )
    .bind(applicationId, buildId)
    .first<{ build_id: string; application_id: string; commit_sha: string; branch: string | null; created_at: string; updated_at: string }>();
  if (!build) return null;
  const comps = await env.DB.prepare(
    "SELECT name, changed, tests FROM tc_build_components WHERE application_id = ? AND build_id = ? ORDER BY name",
  )
    .bind(applicationId, buildId)
    .all<{ name: string; changed: number; tests: string }>();
  return {
    buildId: build.build_id,
    applicationId: build.application_id,
    commit: build.commit_sha,
    branch: build.branch,
    createdAt: build.created_at,
    updatedAt: build.updated_at,
    components: comps.results.map((c) => {
      const tests = JSON.parse(c.tests) as { name: string; status: string }[];
      return { name: c.name, changed: c.changed === 1, state: componentState(c.changed === 1, tests.length), tests };
    }),
  };
}
