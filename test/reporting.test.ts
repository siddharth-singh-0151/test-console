import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { encodePng } from "../src/lib/png";
import {
  agentGet, api, consoleCall, postJson, queueRun, registerAgent, resultRows, results, runRow,
  seedApp, seedBuildToken, seedCase, seedRegistrationToken, solid, uploadFile,
} from "./helpers";

const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string; message: string } }).error;

describe("register", () => {
  it("issues an agent token once per registration token", async () => {
    const registrationToken = await seedRegistrationToken();
    const body = { registrationToken, name: "linux-01", os: "linux", pool: "default" };
    const first = await postJson("/v1/agents/register", body);
    expect(first.status).toBe(201);
    const { agentId, agentToken } = (await first.json()) as { agentId: string; agentToken: string };
    expect(agentId).toMatch(/^agt_/);
    expect(agentToken).toMatch(/^tcagt_[A-Za-z0-9_-]{43}$/);
    const stored = await env.DB.prepare("SELECT token_hash FROM tc_agents WHERE id = ?").bind(agentId).first<{ token_hash: string }>();
    expect(stored!.token_hash).toMatch(/^[0-9a-f]{64}$/); // only the hash is stored
    expect(stored!.token_hash).not.toContain(agentToken);

    const again = await postJson("/v1/agents/register", body);
    expect(again.status).toBe(401);
    expect((await errorOf(again)).code).toBe("unauthorized");
  });

  it("refuses expired tokens and names the bad field", async () => {
    const expired = await seedRegistrationToken(-1000);
    expect((await postJson("/v1/agents/register", { registrationToken: expired, name: "a", os: "linux", pool: "default" })).status).toBe(401);
    const bad = await postJson("/v1/agents/register", { registrationToken: "x", name: "a", os: "beos", pool: "default" });
    expect(bad.status).toBe(400);
    expect((await errorOf(bad)).message).toBe("os must be linux, macos, windows or cloud");
    const notJson = await api("/v1/agents/register", { method: "POST", body: "{}" });
    expect(notJson.status).toBe(400);
  });

  it("rate limits registration per IP and returns 429 with Retry-After", async () => {
    // Avoid straddling a 60 s fixed-window boundary inside workerd.
    const rem = 60_000 - (Date.now() % 60_000);
    if (rem < 5000) await new Promise((r) => setTimeout(r, rem + 50));
    const attempt = async () => {
      const registrationToken = await seedRegistrationToken();
      return postJson("/v1/agents/register", { registrationToken, name: "a", os: "linux", pool: "default" });
    };
    for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(201); // the limit is 10 per window
    const refused = await attempt();
    expect(refused.status).toBe(429);
    expect((await errorOf(refused)).code).toBe("rate_limited");
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});

describe("agent auth", () => {
  it("401 for missing, unknown or revoked tokens; 403 for a build token", async () => {
    expect((await api("/v1/agents/runs/next")).status).toBe(401);
    expect((await agentGet("/v1/agents/runs/next", "tcagt_nope")).status).toBe(401);
    const app = await seedApp();
    expect((await agentGet("/v1/agents/runs/next", await seedBuildToken(app))).status).toBe(403);
    const { agentId, agentToken } = await registerAgent();
    expect((await consoleCall(`/v1/agents/${agentId}/revoke`, "POST")).status).toBe(200);
    expect((await agentGet("/v1/agents/runs/next", agentToken)).status).toBe(401);
  });

  it("never redirects and always answers JSON", async () => {
    const res = await api("/v1/nowhere");
    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Type")).toContain("application/json");
  });
});

describe("poll", () => {
  it("204 when idle; 200 with every field when a run waits; each run goes to one agent", async () => {
    const app = await seedApp();
    const a = await registerAgent("pool-a");
    const b = await registerAgent("pool-a");
    expect((await agentGet("/v1/agents/runs/next", a.agentToken)).status).toBe(204);
    const r1 = await queueRun(app, { pool: "pool-a", createdAt: "2026-12-01T00:00:00Z" });
    const r2 = await queueRun(app, { pool: "pool-a", createdAt: "2026-12-01T00:01:00Z", mode: "command", command: "npm test", grep: null, ref: null });
    const first = await agentGet("/v1/agents/runs/next?pool=pool-a", a.agentToken);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      runId: r1, repoUrl: "https://git.example/app-tests.git", ref: "main", commit: null, mode: "playwright",
      command: null, grep: "@smoke", paths: [], baseUrl: null, buildId: null, timeoutMinutes: 60,
    });
    const second = (await (await agentGet("/v1/agents/runs/next", b.agentToken)).json()) as Record<string, unknown>;
    expect(second).toMatchObject({ runId: r2, mode: "command", command: "npm test", grep: null, ref: null });
    expect((await agentGet("/v1/agents/runs/next", b.agentToken)).status).toBe(204);
  });

  it("403 for another pool; polling again ends the run the agent still holds", async () => {
    const app = await seedApp();
    const a = await registerAgent("pool-b");
    expect((await agentGet("/v1/agents/runs/next?pool=other", a.agentToken)).status).toBe(403);
    const run = await queueRun(app, { pool: "pool-b" });
    await agentGet("/v1/agents/runs/next", a.agentToken);
    await agentGet("/v1/agents/runs/next", a.agentToken);
    expect(await runRow(run)).toMatchObject({ status: "error", status_reason: "agent asked for new work before reporting this run" });
  });

  it("a repeated poll with the same pollToken replays the assignment instead of ending it", async () => {
    const app = await seedApp();
    const a = await registerAgent("pool-retry");
    const run = await queueRun(app, { pool: "pool-retry" });
    const first = await agentGet("/v1/agents/runs/next?pollToken=poll-abc123", a.agentToken);
    expect(first.status).toBe(200);
    expect(((await first.json()) as { runId: string }).runId).toBe(run);
    // The response was lost: the agent retries with the same token, gets the same run back, and
    // the run it still holds is not errored.
    const retry = await agentGet("/v1/agents/runs/next?pollToken=poll-abc123", a.agentToken);
    expect(retry.status).toBe(200);
    expect(((await retry.json()) as { runId: string }).runId).toBe(run);
    expect(await runRow(run)).toMatchObject({ status: "running" });
    // A fresh poll with no token still gives up the held run, as before.
    expect((await agentGet("/v1/agents/runs/next", a.agentToken)).status).toBe(204);
    expect(await runRow(run)).toMatchObject({ status: "error" });
  });
});

describe("heartbeat", () => {
  it("200 for a live run, 409 once the server has ended it", async () => {
    const app = await seedApp();
    const a = await registerAgent("pool-c");
    const run = await queueRun(app, { pool: "pool-c" });
    await agentGet("/v1/agents/runs/next", a.agentToken);
    expect((await postJson("/v1/agents/heartbeat", { status: "running", runId: run }, a.agentToken)).status).toBe(200);
    expect((await postJson("/v1/agents/heartbeat", { status: "idle" }, a.agentToken)).status).toBe(200);
    await env.DB.prepare("UPDATE tc_runs SET status = 'error' WHERE id = ?").bind(run).run();
    const res = await postJson("/v1/agents/heartbeat", { status: "running", runId: run }, a.agentToken);
    expect(res.status).toBe(409);
    expect((await postJson("/v1/agents/heartbeat", { status: "busy" }, a.agentToken)).status).toBe(400);
  });
});

async function assignedRun(pool: string) {
  const app = await seedApp();
  const agent = await registerAgent(pool);
  const runId = await queueRun(app, { pool });
  const res = await agentGet("/v1/agents/runs/next", agent.agentToken);
  expect(res.status).toBe(200);
  return { app, agent, runId };
}

describe("results", () => {
  it("matches cases by key, keeps unmatched tests, combines projects and fails the run", async () => {
    const { app, agent, runId } = await assignedRun("pool-d");
    const works = await seedCase(app, "Login works", { key: "login.spec.ts › Login › works", tags: ["smoke", "component:auth"] });
    const body = results([
      { name: "Login › works", file: "login.spec.ts", project: "chromium", status: "passed", durationMs: 1200 },
      { name: "Login › works", file: "login.spec.ts", project: "firefox", status: "failed", durationMs: 900, error: "boom", log: "stdout" },
      { name: "Not catalogued", status: "skipped", durationMs: 0, component: "billing" },
    ], { status: "passed", commit: "abc123" });
    const res = await postJson(`/v1/runs/${runId}/results`, body, agent.agentToken);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const run = await runRow(runId);
    // The agent said passed, but a test failed: the console's status is failed.
    expect(run).toMatchObject({ status: "failed", reported_status: "passed", tested_commit: "abc123",
      started_at: "2026-12-01T10:00:00Z", finished_at: "2026-12-01T10:03:00Z" });
    const rows = await resultRows(runId);
    expect(rows.map((r) => [r.case_id, r.project, r.status, r.component])).toEqual([
      [works, "chromium", "passed", "auth"], // component from the case's component: tag
      [works, "firefox", "failed", "auth"],
      [null, "", "skipped", "billing"],
    ]);
    expect(rows[1]).toMatchObject({ error: "boom", has_log: 1 });
    const logs = JSON.parse(await (await env.BUCKET.get(String(run!.test_logs_key)))!.text());
    expect(logs[String(rows[1]!.id)]).toBe("stdout");
    expect(await (await env.BUCKET.get(String(run!.log_key)))!.text()).toBe("run log");
  });

  it("first accepted results are final; repeats return 200 and change nothing", async () => {
    const { agent, runId } = await assignedRun("pool-e");
    const url = `/v1/runs/${runId}/results`;
    expect((await postJson(url, results([{ name: "a", status: "passed", durationMs: 1 }]), agent.agentToken)).status).toBe(200);
    expect((await postJson(url, results([{ name: "b", status: "failed", durationMs: 1 }], { status: "failed" }), agent.agentToken)).status).toBe(200);
    expect((await resultRows(runId)).map((r) => r.name)).toEqual(["a"]);
    expect((await runRow(runId))!.status).toBe("passed");
  });

  it("404 for another agent's run, 409 after the run ended, 413 over 5,000 tests, 400 names the field", async () => {
    const { runId, agent } = await assignedRun("pool-f");
    const other = await registerAgent("pool-f");
    const one = results([{ name: "a", status: "passed", durationMs: 1 }]);
    expect((await postJson(`/v1/runs/${runId}/results`, one, other.agentToken)).status).toBe(404);
    const bad = await postJson(`/v1/runs/${runId}/results`, results([{ name: "a", status: "passed", durationMs: 1 }, { name: "b", status: "error", durationMs: 1 }]), agent.agentToken);
    expect(bad.status).toBe(400);
    expect((await errorOf(bad)).message).toBe("tests[1].status must be passed, failed or skipped");
    const tooMany = Array.from({ length: 5001 }, (_, i) => ({ name: `t${i}`, status: "passed", durationMs: 1 }));
    expect((await postJson(`/v1/runs/${runId}/results`, results(tooMany), agent.agentToken)).status).toBe(413);
    await env.DB.prepare("UPDATE tc_runs SET status = 'error' WHERE id = ?").bind(runId).run();
    expect((await postJson(`/v1/runs/${runId}/results`, one, agent.agentToken)).status).toBe(409);
  });

  it("stores 5,000 results and keeps only the last 5 MB of the run log", async () => {
    const { agent, runId } = await assignedRun("pool-g");
    const tests = Array.from({ length: 5000 }, (_, i) => ({ name: `suite › test number ${i}`, file: "big.spec.ts", status: "passed", durationMs: i }));
    const log = "x".repeat(6 * 1024 * 1024 - 100) + "THE END";
    const res = await postJson(`/v1/runs/${runId}/results`, results(tests, { log }), agent.agentToken);
    expect(res.status).toBe(200);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM tc_results WHERE run_id = ?").bind(runId).first<{ n: number }>())!.n).toBe(5000);
    const stored = await (await env.BUCKET.get(String((await runRow(runId))!.log_key)))!.text();
    expect(stored.length).toBeLessThanOrEqual(5 * 1024 * 1024);
    expect(stored.startsWith("[truncated]\n")).toBe(true);
    expect(stored.endsWith("THE END")).toBe(true);
  });
});

describe("artifacts and screenshot comparison", () => {
  const png = (rgb: [number, number, number], w = 20, h = 10) => encodePng(solid(w, h, rgb));

  it("stores files, replaces the same name, validates names and Content-Length", async () => {
    const { agent, runId } = await assignedRun("pool-h");
    const bytes = new TextEncoder().encode("trace");
    expect((await uploadFile(runId, agent.agentToken, { name: "trace.zip", test: "a" }, bytes, "application/zip")).status).toBe(201);
    expect((await uploadFile(runId, agent.agentToken, { name: "trace.zip", test: "a" }, new TextEncoder().encode("trace v2"), "application/zip")).status).toBe(201);
    const rows = await env.DB.prepare("SELECT size, content_type, r2_key FROM tc_artifacts WHERE run_id = ?").bind(runId).all<{ size: number; content_type: string; r2_key: string }>();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0]).toMatchObject({ size: 8, content_type: "application/zip" });
    expect(await (await env.BUCKET.get(rows.results[0]!.r2_key))!.text()).toBe("trace v2");
    expect((await uploadFile(runId, agent.agentToken, { name: "../x.png" }, bytes)).status).toBe(400);
    expect((await uploadFile(runId, agent.agentToken, { name: ".hidden" }, bytes)).status).toBe(400);
    const noLength = await api(`/v1/runs/${runId}/artifacts?name=a.txt`, {
      method: "POST", headers: { Authorization: `Bearer ${agent.agentToken}` },
      body: new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }), duplex: "half",
    } as RequestInit);
    expect(noLength.status).toBe(400);
  });

  it("compares against the baseline and fails over the threshold", async () => {
    const { app, agent, runId } = await assignedRun("pool-i");
    const key = "shots.spec.ts › home";
    const same = await seedCase(app, "Home", { type: "screenshot", key, baseline: solid(20, 10, [255, 255, 255]), threshold: 0.05 });
    const changed = await seedCase(app, "Menu", { type: "screenshot", key: "shots.spec.ts › menu", screenshotName: "menu.png", baseline: solid(20, 10, [255, 255, 255]), threshold: 0.05 });
    const fresh = await seedCase(app, "New", { type: "screenshot", key: "shots.spec.ts › new" });
    const sized = await seedCase(app, "Sized", { type: "screenshot", key: "shots.spec.ts › sized", baseline: solid(20, 10, [0, 0, 0]) });
    await seedCase(app, "Missing", { type: "screenshot", key: "shots.spec.ts › missing", baseline: solid(2, 2, [0, 0, 0]) });

    const menu = solid(20, 10, [255, 255, 255]);
    for (let i = 0; i < 20; i++) menu.data.set([0, 0, 0, 255], i * 4); // 10% of pixels
    const up = (q: Record<string, string>, b: Uint8Array) => uploadFile(runId, agent.agentToken, { file: "shots.spec.ts", ...q }, b);
    expect((await up({ test: "home", name: "screenshot.png" }, await png([255, 255, 255]))).status).toBe(201);
    expect((await up({ test: "menu", name: "menu.png" }, await encodePng(menu))).status).toBe(201);
    expect((await up({ test: "new", name: "screenshot.png" }, await png([1, 2, 3]))).status).toBe(201);
    expect((await up({ test: "sized", name: "screenshot.png" }, await png([0, 0, 0], 21, 10))).status).toBe(201);

    const shots = await env.DB.prepare("SELECT case_id, compare_status, diff_ratio, diff_key FROM tc_artifacts WHERE run_id = ?").bind(runId).all<Record<string, unknown>>();
    const byCase = Object.fromEntries(shots.results.map((s) => [s.case_id, s]));
    expect(byCase[same]).toMatchObject({ compare_status: "match", diff_ratio: 0 });
    expect(byCase[changed]).toMatchObject({ compare_status: "differs", diff_ratio: 0.1 });
    expect(await env.BUCKET.head(String(byCase[changed]!.diff_key))).not.toBeNull();
    expect(byCase[fresh]).toMatchObject({ compare_status: "no_baseline" });
    expect(byCase[sized]).toMatchObject({ compare_status: "size_mismatch" });

    const t = (name: string) => ({ name, file: "shots.spec.ts", status: "passed", durationMs: 5 });
    await postJson(`/v1/runs/${runId}/results`, results([t("home"), t("menu"), t("new"), t("sized"), t("missing")]), agent.agentToken);
    const rows = await resultRows(runId);
    expect(rows.map((r) => [r.name, r.status, r.reason])).toEqual([
      ["home", "passed", "screenshot differs by 0% (threshold 5%)"],
      ["menu", "failed", "screenshot differs by 10% (threshold 5%)"],
      ["new", "failed", "no approved baseline yet; approve this screenshot to set one"],
      ["sized", "failed", "screenshot is 21×10, which differs from the baseline size"],
      ["missing", "failed", "screenshot screenshot.png was not uploaded"],
    ]);
    expect((await runRow(runId))!.status).toBe("failed");
    // Files are still accepted for 10 minutes after the results (AT-08b uploads them afterwards).
    expect((await uploadFile(runId, agent.agentToken, { name: "late.png" }, await png([0, 0, 0]))).status).toBe(201);
    await env.DB.prepare("UPDATE tc_runs SET results_at = ? WHERE id = ?").bind(new Date(Date.now() - 11 * 60_000).toISOString(), runId).run();
    expect((await uploadFile(runId, agent.agentToken, { name: "later.png" }, await png([0, 0, 0]))).status).toBe(409);
  });
});

describe("builds", () => {
  it("creates, merges by component, rejects a different commit and reports component states", async () => {
    const app = await seedApp();
    const token = await seedBuildToken(app);
    const first = await postJson("/v1/builds", { buildId: "build_42", commit: "abc123", components: [
      { name: "auth", changed: true, tests: [{ name: "login works", status: "passed" }] },
      { name: "billing", changed: true, tests: [] },
    ] }, token);
    expect(first.status).toBe(201);
    const second = await postJson("/v1/builds", { buildId: "build_42", commit: "abc123", components: [
      { name: "docs", changed: false, tests: [] },
      { name: "billing", changed: true, tests: [{ name: "invoice", status: "failed" }] },
    ] }, token);
    expect(second.status).toBe(200);
    expect((await postJson("/v1/builds", { buildId: "build_42", commit: "zzz", components: [] }, token)).status).toBe(409);
    const { agentToken } = await registerAgent("pool-j");
    expect((await postJson("/v1/builds", { buildId: "b", commit: "c", components: [] }, agentToken)).status).toBe(403);

    expect((await consoleCall("/v1/builds/build_42")).status).toBe(400);
    const got = (await (await consoleCall(`/v1/builds/build_42?applicationId=${app}`)).json()) as { components: { name: string; state: string }[] };
    expect(got.components.map((c) => [c.name, c.state])).toEqual([["auth", "tested"], ["billing", "tested"], ["docs", "unchanged"]]);
    const untested = await postJson("/v1/builds", { buildId: "build_43", commit: "def", components: [{ name: "auth", changed: true, tests: [] }] }, token);
    expect(untested.status).toBe(201);
    const b43 = (await (await consoleCall(`/v1/builds/build_43?applicationId=${app}`)).json()) as { components: { state: string }[] };
    expect(b43.components[0]!.state).toBe("untested");
  });

  it("chunks >100 components into D1 batches", async () => {
    const app = await seedApp();
    const token = await seedBuildToken(app);
    const components = Array.from({ length: 150 }, (_, i) => ({
      name: `comp-${String(i).padStart(3, "0")}`,
      changed: i % 2 === 0,
      tests: [{ name: "t", status: "passed" }],
    }));
    const res = await postJson("/v1/builds", { buildId: "build_150", commit: "abc150", components }, token);
    expect(res.status).toBe(201);
    const got = (await (await consoleCall(`/v1/builds/build_150?applicationId=${app}`)).json()) as { components: unknown[] };
    expect(got.components).toHaveLength(150);
  });

  it("stores an optional branch, returns it, lists it, and keeps it on re-report", async () => {
    const app = await seedApp();
    const token = await seedBuildToken(app);
    expect((await postJson("/v1/builds", { buildId: "build_b", commit: "c1", branch: "release/9.4", components: [] }, token)).status).toBe(201);
    const got = (await (await consoleCall(`/v1/builds/build_b?applicationId=${app}`)).json()) as { branch: string };
    expect(got.branch).toBe("release/9.4");
    const list = (await (await consoleCall(`/console/applications/${app}/builds`)).json()) as { builds: { buildId: string; branch: string | null }[] };
    expect(list.builds.find((b) => b.buildId === "build_b")!.branch).toBe("release/9.4");
    // Re-reporting the same build without a branch keeps the one already stored.
    expect((await postJson("/v1/builds", { buildId: "build_b", commit: "c1", components: [] }, token)).status).toBe(200);
    const after = (await (await consoleCall(`/v1/builds/build_b?applicationId=${app}`)).json()) as { branch: string };
    expect(after.branch).toBe("release/9.4");
  });

  it("accepts optional change coverage and flags gaps per changed component", async () => {
    const app = await seedApp();
    const token = await seedBuildToken(app);
    // coveredLines needs changedLines and can't exceed it.
    expect((await postJson("/v1/builds", { buildId: "b_c", commit: "c", components: [{ name: "x", changed: true, tests: [], coveredLines: 5 }] }, token)).status).toBe(400);
    expect((await postJson("/v1/builds", { buildId: "b_c", commit: "c", components: [{ name: "x", changed: true, tests: [], changedLines: 10, coveredLines: 20 }] }, token)).status).toBe(400);
    const res = await postJson("/v1/builds", { buildId: "b_gap", commit: "c1", components: [
      { name: "none", changed: true, tests: [] },
      { name: "fail", changed: true, tests: [{ name: "t", status: "failed" }] },
      { name: "skip", changed: true, tests: [{ name: "t", status: "skipped" }] },
      { name: "low", changed: true, tests: [{ name: "t", status: "passed" }], changedLines: 100, coveredLines: 40, changedFiles: ["a.py", "b.py"] },
      { name: "ok", changed: true, tests: [{ name: "t", status: "passed" }], changedLines: 100, coveredLines: 95 },
      { name: "stable", changed: false, tests: [] },
    ] }, token);
    expect(res.status).toBe(201);
    const build = (await (await consoleCall(`/v1/builds/b_gap?applicationId=${app}`)).json()) as {
      components: { name: string; gap: string | null; changedFiles: string[] }[];
    };
    const byName = Object.fromEntries(build.components.map((c) => [c.name, c]));
    expect(byName.none!.gap).toBe("no_tests");
    expect(byName.fail!.gap).toBe("failing");
    expect(byName.skip!.gap).toBe("only_skipped");
    expect(byName.low!.gap).toBe("low_coverage");
    expect(byName.low!.changedFiles).toEqual(["a.py", "b.py"]);
    expect(byName.ok!.gap).toBeNull();
    expect(byName.stable!.gap).toBeNull();
    const list = (await (await consoleCall(`/console/applications/${app}/builds`)).json()) as {
      builds: { buildId: string; components: { gaps: number } }[];
    };
    expect(list.builds.find((x) => x.buildId === "b_gap")!.components.gaps).toBe(4);
  });
});

describe("agents list and revoke", () => {
  it("shows online, offline and revoked agents and ends a revoked agent's run", async () => {
    const app = await seedApp();
    const online = await registerAgent("pool-k", "online-1");
    const offline = await registerAgent("pool-k", "offline-1");
    await env.DB.prepare("UPDATE tc_agents SET last_seen_at = '2020-01-01T00:00:00Z' WHERE id = ?").bind(offline.agentId).run();
    const runId = await queueRun(app, { pool: "pool-k" });
    await agentGet("/v1/agents/runs/next", online.agentToken);

    const list = (await (await consoleCall("/v1/agents")).json()) as { agents: Record<string, unknown>[] };
    const byId = Object.fromEntries(list.agents.map((a) => [a.agentId, a]));
    expect(byId[online.agentId]).toMatchObject({ status: "online", runId, pool: "pool-k", os: "linux" });
    expect(byId[offline.agentId]).toMatchObject({ status: "offline", lastSeen: "2020-01-01T00:00:00Z", runId: null });

    expect((await consoleCall(`/v1/agents/${online.agentId}/revoke`, "POST")).status).toBe(200);
    expect(await runRow(runId)).toMatchObject({ status: "error", status_reason: "agent revoked by tester@net-mon.net" });
    const after = (await (await consoleCall("/v1/agents")).json()) as { agents: Record<string, unknown>[] };
    expect(after.agents.find((a) => a.agentId === online.agentId)).toMatchObject({ status: "revoked", runId: null });
    expect((await consoleCall("/v1/agents/agt_missing/revoke", "POST")).status).toBe(404);
  });

  it("console calls that change something need the CSRF header; reads don't", async () => {
    const { agentId } = await registerAgent("pool-csrf");
    expect((await api(`/v1/agents/${agentId}/revoke`, { method: "POST" })).status).toBe(403);
    expect((await api("/v1/agents")).status).toBe(200);
  });
});
