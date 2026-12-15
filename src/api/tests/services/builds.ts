import type { Env } from "../../../env";
import { fileOut, type ArtifactRow } from "./run-view";

export type ComponentState = "tested" | "untested" | "unchanged";

export function componentState(changed: boolean, testCount: number): ComponentState {
  if (testCount > 0) return "tested";
  return changed ? "untested" : "unchanged";
}

/** A changed component is a "gap" when its tests cover less than this share of its changed lines. */
export const COVERAGE_MIN = 0.8;

export type GapReason = "no_tests" | "failing" | "only_skipped" | "low_coverage";

/**
 * Why a changed component's testing looks insufficient, or null if it's fine. Only changed
 * components can be gaps; low_coverage needs both line numbers. This is a quality lens separate
 * from the structural tested/untested/unchanged state, so the two can overlap.
 */
export function gapReason(
  changed: boolean,
  total: number,
  failed: number,
  skipped: number,
  changedLines: number | null,
  coveredLines: number | null,
): GapReason | null {
  if (!changed) return null;
  if (total === 0) return "no_tests";
  if (failed > 0) return "failing";
  if (skipped === total) return "only_skipped";
  if (changedLines && changedLines > 0 && coveredLines !== null && coveredLines / changedLines < COVERAGE_MIN) return "low_coverage";
  return null;
}

/** A build-report test linked to the agent-run result that actually executed it (if any). */
export interface BuildTestResult {
  runId: string;
  resultId: string;
  status: string;
  hasLog: boolean;
  files: ReturnType<typeof fileOut>[];
}
export interface BuildTest {
  name: string;
  status: string;
  result?: BuildTestResult;
}

export async function loadBuild(env: Env, applicationId: string, buildId: string) {
  const build = await env.DB.prepare(
    "SELECT build_id, application_id, commit_sha, branch, created_at, updated_at FROM tc_builds WHERE application_id = ? AND build_id = ?",
  )
    .bind(applicationId, buildId)
    .first<{ build_id: string; application_id: string; commit_sha: string; branch: string | null; created_at: string; updated_at: string }>();
  if (!build) return null;
  const comps = await env.DB.prepare(
    "SELECT name, changed, tests, changed_lines, covered_lines, changed_files FROM tc_build_components WHERE application_id = ? AND build_id = ? ORDER BY name",
  )
    .bind(applicationId, buildId)
    .all<{ name: string; changed: number; tests: string; changed_lines: number | null; covered_lines: number | null; changed_files: string | null }>();
  return {
    buildId: build.build_id,
    applicationId: build.application_id,
    commit: build.commit_sha,
    branch: build.branch,
    createdAt: build.created_at,
    updatedAt: build.updated_at,
    components: comps.results.map((c) => {
      const tests = JSON.parse(c.tests) as BuildTest[];
      const changed = c.changed === 1;
      const failed = tests.filter((t) => t.status === "failed").length;
      const skipped = tests.filter((t) => t.status === "skipped").length;
      const changedFiles = c.changed_files ? (JSON.parse(c.changed_files) as string[]) : [];
      return {
        name: c.name,
        changed,
        state: componentState(changed, tests.length),
        gap: gapReason(changed, tests.length, failed, skipped, c.changed_lines, c.covered_lines),
        changedLines: c.changed_lines,
        coveredLines: c.covered_lines,
        changedFiles,
        tests,
      };
    }),
  };
}

/**
 * Links each build-component test to the agent-run result that actually ran it, so the console can
 * show a test's status, log and files even though the build report itself carries only name and
 * status. Matches on build id + test name (the agent reports names in the build report's form) and
 * takes the most recent matching agent run; tests with no agent run yet are left without a result.
 */
export async function linkBuildTestResults(
  env: Env,
  applicationId: string,
  build: NonNullable<Awaited<ReturnType<typeof loadBuild>>>,
): Promise<void> {
  const rows = await env.DB.prepare(
    `SELECT r.id, r.run_id, r.name, r.status, r.has_log, r.file, r.project
     FROM tc_results r JOIN tc_runs run ON run.id = r.run_id
     WHERE run.application_id = ? AND run.build_id = ? AND run.kind = 'agent'
     ORDER BY run.created_at DESC, run.rowid DESC, r.position`,
  )
    .bind(applicationId, build.buildId)
    .all<{ id: string; run_id: string; name: string; status: string; has_log: number; file: string; project: string }>();
  if (!rows.results.length) return;

  // Most recent agent-run result per test name (rows are newest-run first).
  const byName = new Map<string, (typeof rows.results)[number]>();
  for (const r of rows.results) if (!byName.has(r.name)) byName.set(r.name, r);

  const runIds = [...new Set([...byName.values()].map((r) => r.run_id))];
  const arts = (
    await env.DB.prepare(`SELECT * FROM tc_artifacts WHERE run_id IN (${runIds.map(() => "?").join(", ")})`)
      .bind(...runIds)
      .all<ArtifactRow>()
  ).results;
  // A result's files: linked by result_id, or (agent uploads) by matching test name, file and project.
  const filesFor = (r: { id: string; run_id: string; name: string; file: string; project: string }) =>
    arts
      .filter(
        (f) =>
          f.run_id === r.run_id &&
          (f.result_id === r.id ||
            (f.result_id === null &&
              f.test_name === r.name &&
              f.test_file === (r.file ?? "") &&
              (!f.test_project || f.test_project === (r.project ?? "")))),
      )
      .map((f) => fileOut(f));

  for (const c of build.components) {
    for (const t of c.tests) {
      const r = byName.get(t.name);
      if (r) t.result = { runId: r.run_id, resultId: r.id, status: r.status, hasLog: r.has_log === 1, files: filesFor(r) };
    }
  }
}
