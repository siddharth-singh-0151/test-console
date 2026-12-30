import { createExecutionContext, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { API_BASE, handleApi } from "../src/api/tests/router";
import { runScheduled } from "../src/api/tests/scheduled";
import { encodePng } from "../src/lib/png";
import {
  agentGet, api, consoleCall, ORIGIN, postJson, registerAgent, results, runRow, solid, uid, uploadFile,
} from "./helpers";

type J = Record<string, any>;
const body = async (res: Response) => (await res.json()) as J;
async function created(path: string, data: unknown) {
  const res = await consoleCall(path, "POST", data);
  if (res.status !== 201) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return body(res);
}
const newApp = (extra: J = {}) => created("/console/applications", { name: uid("App"), repoUrl: "https://git.example/t.git", owner: "eng", ...extra });

// Shape of `npx playwright test --list --reporter=json`, trimmed to the fields used.
const playwrightList = {
  config: { rootDir: "/repo/tests" },
  suites: [
    { title: "login.spec.ts", file: "login.spec.ts", line: 0, specs: [], suites: [
      { title: "Login", file: "login.spec.ts", line: 3, specs: [
        { title: "works", file: "login.spec.ts", line: 4, tags: ["@smoke"], tests: [{ projectName: "chromium" }] },
        { title: "rejects a bad password @smoke", file: "login.spec.ts", line: 9, tags: [], tests: [] },
      ], suites: [] },
    ] },
    { title: "home.spec.ts", file: "home.spec.ts", line: 0, specs: [
      { title: "home page renders", file: "home.spec.ts", line: 2, tags: ["@visual"], tests: [] },
    ], suites: [] },
  ],
  errors: [],
};

describe("console access", () => {
  it("fails closed without the Bloo Tools sign-in, and needs the CSRF header", async () => {
    const req = new Request(`${ORIGIN}${API_BASE}/console/me`, { headers: { "X-Tests-Console": "1" } });
    const res = await handleApi(req, { ...env, DEV_CONSOLE_USER: "" }, createExecutionContext());
    expect(res.status).toBe(401);
    const prod = new Request("https://tools.bloo.team/tests/api/console/me");
    expect((await handleApi(prod, env, createExecutionContext())).status).toBe(401); // DEV_CONSOLE_USER ignored
    expect((await api("/console/registration-tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(403);
    const img = await api("/console/me"); // GETs work without the header, as <img> tags need
    expect(img.status).toBe(200);
    expect(await body(await consoleCall("/console/me"))).toEqual({ email: "tester@net-mon.net" });
  });

  it("returns 400, not 500, for a malformed percent-encoded path parameter", async () => {
    const res = await api("/console/runs/%c3%28"); // %c3%28 is not valid UTF-8
    expect(res.status).toBe(400);
    expect((await body(res)).error.message).toBe("malformed URL parameter");
  });
});

describe("applications and cases", () => {
  it("creates, lists, updates and refuses duplicates", async () => {
    const app = await newApp({ name: "Adapter" });
    expect(app).toMatchObject({ name: "Adapter", repoUrl: "https://git.example/t.git", defaultRef: null });
    expect((await consoleCall("/console/applications", "POST", { name: "Adapter" })).status).toBe(409);
    expect((await consoleCall("/console/applications", "POST", { name: "X", repoUrl: "file:///etc" })).status).toBe(400);
    const upd = await body(await consoleCall(`/console/applications/${app.id}`, "PATCH", { defaultRef: "main" }));
    expect(upd.defaultRef).toBe("main");
    const list = await body(await consoleCall("/console/applications"));
    expect(list.applications.some((a: J) => a.id === app.id)).toBe(true);
  });

  it("validates cases by type and normalises tags", async () => {
    const app = await newApp();
    const path = `/console/applications/${app.id}/cases`;
    expect((await consoleCall(path, "POST", { type: "playwright", title: "No key" })).status).toBe(400);
    const manual = await created(path, { type: "manual", title: "Check the logo", key: "ignored", steps: "1. Open\n2. Look", tags: ["@Smoke", "smoke", "component:ui"] });
    expect(manual).toMatchObject({ key: null, tags: ["smoke", "component:ui"], screenshotName: null });
    const shot = await created(path, { type: "screenshot", title: "Home", key: "home.spec.ts › home" });
    expect(shot).toMatchObject({ screenshotName: "screenshot.png", diffThreshold: 0.001, baseline: null });
    expect((await consoleCall(path, "POST", { type: "automated", title: "Dup", key: "home.spec.ts › home" })).status).toBe(409);
    const edited = await body(await consoleCall(`/console/cases/${shot.id}`, "PATCH", { diffThreshold: 0.02, screenshotName: "home.png" }));
    expect(edited).toMatchObject({ diffThreshold: 0.02, screenshotName: "home.png" });
    expect((await consoleCall(`/console/cases/${shot.id}`, "PATCH", { diffThreshold: 2 })).status).toBe(400);
    const filtered = await body(await consoleCall(`${path}?tag=smoke`));
    expect(filtered.cases.map((c: J) => c.id)).toEqual([manual.id]);
    expect((await consoleCall(`/console/cases/${manual.id}`, "DELETE")).status).toBe(200);
    expect((await consoleCall(`/console/cases/${manual.id}`)).status).toBe(404);
  });
});

describe("imports", () => {
  it("imports a Playwright test list, then updates without duplicating or changing types", async () => {
    const app = await newApp();
    const url = `/console/applications/${app.id}/import/playwright`;
    expect(await body(await consoleCall(url, "POST", playwrightList))).toEqual({ created: 3, updated: 0, unchanged: 0 });
    const cases = (await body(await consoleCall(`/console/applications/${app.id}/cases`))).cases as J[];
    const byKey = Object.fromEntries(cases.map((c) => [c.key, c]));
    expect(byKey["login.spec.ts › Login › works"]).toMatchObject({ type: "playwright", title: "Login › works", scriptRef: "login.spec.ts:4", tags: ["smoke"] });
    expect(byKey["login.spec.ts › Login › rejects a bad password @smoke"].tags).toEqual(["smoke"]);
    const home = byKey["home.spec.ts › home page renders"];
    await consoleCall(`/console/cases/${home.id}`, "PATCH", { type: "screenshot", tags: ["visual", "component:home"] });
    expect(await body(await consoleCall(url, "POST", playwrightList))).toEqual({ created: 0, updated: 0, unchanged: 3 });
    const again = await body(await consoleCall(`/console/cases/${home.id}`));
    expect(again).toMatchObject({ type: "screenshot", tags: ["visual", "component:home"] });
    expect((await consoleCall(url, "POST", { nope: true })).status).toBe(400);
    // Two specs with the same file › title would collide on one case: reject rather than lose one.
    const dup = { suites: [{ title: "d.spec.ts", file: "d.spec.ts", specs: [
      { title: "same", file: "d.spec.ts", line: 1, tests: [] },
      { title: "same", file: "d.spec.ts", line: 2, tests: [] },
    ] }] };
    expect((await consoleCall(url, "POST", dup)).status).toBe(400);
  });

  it("imports manual checks from CSV with quotes, commas, newlines and a BOM", async () => {
    const app = await newApp();
    const csv = '\uFEFFTitle,Steps,Tags\r\n"Log in, then out","1. Log in\n2. Log out",smoke ui\r\n"Check ""help"" page",Open /help,\r\n';
    const send = (text: string) => api(`/console/applications/${app.id}/import/csv`, {
      method: "POST", headers: { "X-Tests-Console": "1", "Content-Type": "text/csv" }, body: text,
    });
    expect(await body(await send(csv))).toEqual({ created: 2, updated: 0, unchanged: 0 });
    const listed = (await body(await consoleCall(`/console/applications/${app.id}/cases?type=manual`))).cases as J[];
    const cases = await Promise.all(listed.map(async (c) => body(await consoleCall(`/console/cases/${c.id}`))));
    expect(cases.map((c) => [c.title, c.steps, c.tags])).toEqual([
      ['Check "help" page', "Open /help", []],
      ["Log in, then out", "1. Log in\n2. Log out", ["smoke", "ui"]],
    ]);
    expect(await body(await send('title,steps\n"Check ""help"" page",Open /help then search\n'))).toEqual({ created: 0, updated: 1, unchanged: 0 });
    expect((await send("steps\nonly steps\n")).status).toBe(400);
    expect((await send('title\n"unclosed\n')).status).toBe(400);
    expect((await send("title,steps\nDup,one\nDup,two\n")).status).toBe(400); // duplicate title in one import
  });

  it("caps merged tags at 50 when a re-import adds more", async () => {
    const app = await newApp();
    const tags = Array.from({ length: 49 }, (_, i) => `tag${i}`);
    await created(`/console/applications/${app.id}/cases`, { type: "manual", title: "Capped", steps: "x", tags });
    const res = await api(`/console/applications/${app.id}/import/csv`, {
      method: "POST", headers: { "X-Tests-Console": "1", "Content-Type": "text/csv" }, body: "title,steps,tags\nCapped,x,n1 n2 n3\n",
    });
    expect(res.status).toBe(200);
    const listed = (await body(await consoleCall(`/console/applications/${app.id}/cases?type=manual`))).cases as J[];
    const c = await body(await consoleCall(`/console/cases/${listed[0]!.id}`));
    expect((c.tags as string[]).length).toBe(50); // 49 + 3 merged, trimmed back to 50
  });
});

async function appWithCases() {
  const app = await newApp({ defaultRef: "main" });
  await consoleCall(`/console/applications/${app.id}/import/playwright`, "POST", playwrightList);
  await created(`/console/applications/${app.id}/cases`, { type: "manual", title: "Logo is visible", steps: "Open the home page", tags: ["smoke"] });
  await created(`/console/applications/${app.id}/cases`, { type: "manual", title: "Footer links work", steps: "Click each link" });
  return app;
}

describe("profiles, run now and the agent", () => {
  it("simple profiles send --grep @tag; comprehensive send null; command needs a command", async () => {
    const app = await appWithCases();
    const smoke = await created(`/console/applications/${app.id}/profiles`, { name: "Smoke", kind: "simple" });
    expect(smoke).toMatchObject({ tag: "smoke", mode: "playwright", timeoutMinutes: 60 });
    const all = await created(`/console/applications/${app.id}/profiles`, { name: "Everything", kind: "comprehensive", timeoutMinutes: 90 });
    expect((await consoleCall(`/console/applications/${app.id}/profiles`, "POST", { name: "Cmd", kind: "comprehensive", mode: "command" })).status).toBe(400);
    const profiles = (await body(await consoleCall(`/console/applications/${app.id}/profiles`))).profiles as J[];
    expect(profiles.map((p) => [p.name, p.automatedCases, p.manualCases])).toEqual([["Smoke", 2, 1], ["Everything", 3, 2]]);

    const agent = await registerAgent("pool-run");
    const run = await created(`/console/profiles/${smoke.id}/runs`, { kind: "agent", pool: "pool-run" });
    expect(run).toMatchObject({ status: "queued", kind: "agent", trigger: "manual", triggeredBy: "tester@net-mon.net", ref: "main" });
    const assigned = await body(await agentGet("/v1/agents/runs/next", agent.agentToken));
    expect(assigned).toMatchObject({ runId: run.id, grep: "@smoke", ref: "main", repoUrl: "https://git.example/t.git" });
    await postJson(`/v1/runs/${run.id}/results`, results([{ name: "Login › works", file: "login.spec.ts", status: "passed", durationMs: 10 }]), agent.agentToken);
    const fullRun = await created(`/console/profiles/${all.id}/runs`, { kind: "agent", pool: "pool-run", commit: "abc123" });
    expect((await body(await agentGet("/v1/agents/runs/next", agent.agentToken)))).toMatchObject({ runId: fullRun.id, grep: null, commit: "abc123", ref: null, timeoutMinutes: 90 });
    const cancelled = await body(await consoleCall(`/console/runs/${fullRun.id}/cancel`, "POST"));
    expect(cancelled).toMatchObject({ status: "error", statusReason: "cancelled by tester@net-mon.net" });
    expect((await postJson("/v1/agents/heartbeat", { status: "running", runId: fullRun.id }, agent.agentToken)).status).toBe(409);

    const history = (await body(await consoleCall(`/console/applications/${app.id}/runs`))).runs as J[];
    expect(history.map((r) => [r.id, r.status])).toEqual([[fullRun.id, "error"], [run.id, "passed"]]);
    expect(history[1]!.counts).toEqual({ passed: 1 });

    // Exercise GET application, GET run log, PATCH/DELETE profile and DELETE schedule.
    expect((await body(await consoleCall(`/console/applications/${app.id}`)))).toMatchObject({ id: app.id, defaultRef: "main" });
    expect((await consoleCall("/console/applications/app_nope")).status).toBe(404);
    expect((await consoleCall(`/console/runs/${fullRun.id}/log`)).status).toBe(404);
    const loggedRun = await created(`/console/profiles/${smoke.id}/runs`, { kind: "agent", pool: "pool-run" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    await postJson(`/v1/runs/${loggedRun.id}/results`, results([], { log: "hello run log" }), agent.agentToken);
    const logRes = await consoleCall(`/console/runs/${loggedRun.id}/log`);
    expect(logRes.status).toBe(200);
    expect(await logRes.text()).toBe("hello run log");

    const updatedProfile = await body(await consoleCall(`/console/profiles/${smoke.id}`, "PATCH", { name: "Smoke v2", timeoutMinutes: 45 }));
    expect(updatedProfile).toMatchObject({ name: "Smoke v2", timeoutMinutes: 45 });
    const sch = await created(`/console/profiles/${smoke.id}/schedules`, { cron: "0 3 * * *" });
    expect((await consoleCall(`/console/schedules/${sch.id}`, "DELETE")).status).toBe(200);
    expect((await consoleCall(`/console/schedules/${sch.id}`, "DELETE")).status).toBe(404);
    expect((await consoleCall(`/console/profiles/${smoke.id}`, "DELETE")).status).toBe(200);
    expect((await consoleCall(`/console/profiles/${smoke.id}`, "DELETE")).status).toBe(404);
  });

  it("runs list handles >100 runs within D1 param limits and paginates same-second runs via beforeId", async () => {
    const app = await appWithCases();
    const smoke = await created(`/console/applications/${app.id}/profiles`, { name: "Smoke", kind: "simple" });
    const ts = "2026-12-04T12:00:00Z";
    const stmts = [];
    for (let i = 0; i < 105; i++) {
      const id = `run_batch_${String(i).padStart(3, "0")}`;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO tc_runs (id, application_id, profile_id, profile_name, kind, trigger, status, pool, paths, created_at)
           VALUES (?, ?, ?, 'Smoke', 'agent', 'manual', 'queued', 'default', '[]', ?)`,
        ).bind(id, app.id, smoke.id, ts),
        env.DB.prepare(
          `INSERT INTO tc_results (id, run_id, name, file, project, status, retries, has_log, position)
           VALUES (?, ?, 'test', '', '', 'passed', 0, 0, 0)`,
        ).bind(`res_batch_${i}`, id),
      );
    }
    for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));

    const all = (await body(await consoleCall(`/console/applications/${app.id}/runs?limit=200`))).runs as J[];
    expect(all).toHaveLength(105);
    expect(all[0]!.counts).toEqual({ passed: 1 });
    expect(all[104]!.counts).toEqual({ passed: 1 });

    const page1 = (await body(await consoleCall(`/console/applications/${app.id}/runs?limit=50`))).runs as J[];
    const last1 = page1[49]!;
    const page2 = (await body(await consoleCall(`/console/applications/${app.id}/runs?limit=50&before=${encodeURIComponent(String(last1.createdAt))}&beforeId=${last1.id}`))).runs as J[];
    const last2 = page2[49]!;
    const page3 = (await body(await consoleCall(`/console/applications/${app.id}/runs?limit=50&before=${encodeURIComponent(String(last2.createdAt))}&beforeId=${last2.id}`))).runs as J[];
    expect([...page1, ...page2, ...page3].map((r) => r.id)).toEqual(all.map((r) => r.id));

    // If the cursor run is deleted, paging still includes the remaining same-second runs (instead of jumping past ts).
    const afterDelete = (await body(await consoleCall(`/console/applications/${app.id}/runs?limit=50&before=${encodeURIComponent(String(last1.createdAt))}&beforeId=run_deleted_missing`))).runs as J[];
    expect(afterDelete).toHaveLength(50);
    expect(afterDelete[0]!.createdAt).toBe(last1.createdAt);
  });

  it("a person completes a manual-check run in the UI", async () => {
    const app = await appWithCases();
    const smoke = await created(`/console/applications/${app.id}/profiles`, { name: "Smoke", kind: "simple" });
    const all = await created(`/console/applications/${app.id}/profiles`, { name: "All", kind: "comprehensive" });
    const run = await created(`/console/profiles/${all.id}/runs`, { kind: "manual" });
    expect(run).toMatchObject({ kind: "manual", status: "running" });
    const detail = await body(await consoleCall(`/console/runs/${run.id}`));
    expect(detail.results.map((r: J) => [r.name, r.status, r.steps])).toEqual([
      ["Footer links work", "pending", "Click each link"], ["Logo is visible", "pending", "Open the home page"],
    ]);
    const [footer, logo] = detail.results as J[];
    const ticked = await body(await consoleCall(`/console/results/${logo!.id}`, "PATCH", { status: "passed", notes: "Looks right" }));
    expect(ticked).toMatchObject({ status: "passed", notes: "Looks right", checkedBy: "tester@net-mon.net" });
    const shot = await encodePng(solid(4, 4, [10, 20, 30]));
    const up = await api(`/console/results/${logo!.id}/files?name=logo.png`, { method: "POST", headers: { "X-Tests-Console": "1", "Content-Type": "image/png" }, body: shot });
    expect(up.status).toBe(201);
    const finished = await body(await consoleCall(`/console/runs/${run.id}/finish`, "POST"));
    expect(finished.status).toBe("passed");
    const after = await body(await consoleCall(`/console/runs/${run.id}`));
    expect(after.results.map((r: J) => [r.name, r.status, r.reason])).toEqual([["Footer links work", "skipped", "not checked"], ["Logo is visible", "passed", null]]);
    expect(after.results[1].files).toHaveLength(1);
    expect((await consoleCall(`/console/results/${footer!.id}`, "PATCH", { status: "failed" })).status).toBe(409);
    expect((await consoleCall(`/console/profiles/${smoke.id}/runs`, "POST", { kind: "manual" })).status).toBe(201);
  });
});

describe("runs for a build", () => {
  it("passes the build id to the agent and shows the build in the run", async () => {
    const app = await newApp();
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "All", kind: "comprehensive" });
    const bt = await created(`/console/applications/${app.id}/build-tokens`, { name: "CI" });
    await postJson("/v1/builds", { buildId: "build_7", commit: "f00d", components: [{ name: "auth", changed: true, tests: [] }] }, bt.buildToken);
    const agent = await registerAgent("pool-build");
    const run = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "pool-build", buildId: "build_7", commit: "f00d" });
    expect(await body(await agentGet("/v1/agents/runs/next", agent.agentToken))).toMatchObject({ runId: run.id, buildId: "build_7", commit: "f00d" });
    const detail = await body(await consoleCall(`/console/runs/${run.id}`));
    expect(detail.run.buildId).toBe("build_7");
    expect(detail.build.components).toEqual([
      { name: "auth", changed: true, state: "untested", gap: "no_tests", changedLines: null, coveredLines: null, changedFiles: [], tests: [] },
    ]);
  });

  it("links each build test to its matching agent-run result (status, log, files)", async () => {
    const app = await newApp();
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "All", kind: "comprehensive" });
    const bt = await created(`/console/applications/${app.id}/build-tokens`, { name: "CI" });
    // CI reports a build; an agent later runs one of its tests (same name) with a log and a file.
    await postJson("/v1/builds", { buildId: "build_link", commit: "c1", components: [
      { name: "ad_sheepdog", changed: true, tests: [{ name: "Login.works", status: "passed" }, { name: "Login.missing", status: "failed" }] },
    ] }, bt.buildToken);
    const agent = await registerAgent("pool-blink");
    const run = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "pool-blink", buildId: "build_link" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    expect((await uploadFile(run.id, agent.agentToken, { name: "shot.png", test: "Login.works" }, await encodePng(solid(3, 3, [1, 2, 3])))).status).toBe(201);
    expect((await postJson(`/v1/runs/${run.id}/results`, results([{ name: "Login.works", status: "passed", durationMs: 2, log: "the log" }]), agent.agentToken)).status).toBe(200);
    const detail = await body(await consoleCall(`/console/runs/${run.id}`));
    const tests = detail.build.components[0].tests;
    const works = tests.find((t: J) => t.name === "Login.works");
    const missing = tests.find((t: J) => t.name === "Login.missing");
    expect(works.result).toMatchObject({ runId: run.id, hasLog: true });
    expect(works.result.files.map((f: J) => f.name)).toContain("shot.png");
    expect(missing.result).toBeUndefined(); // no agent run for this test → status only
  });
});

describe("screenshot baselines", () => {
  it("first run needs approval; approving passes the result; the next run compares", async () => {
    const app = await newApp();
    const c = await created(`/console/applications/${app.id}/cases`, { type: "screenshot", title: "Home", key: "home.spec.ts › home", diffThreshold: 0.01 });
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "All", kind: "comprehensive" });
    const agent = await registerAgent("pool-shot");
    const doRun = async (png: Uint8Array) => {
      const run = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "pool-shot" });
      await agentGet("/v1/agents/runs/next", agent.agentToken);
      expect((await uploadFile(run.id, agent.agentToken, { name: "screenshot.png", test: "home", file: "home.spec.ts" }, png)).status).toBe(201);
      await postJson(`/v1/runs/${run.id}/results`, results([{ name: "home", file: "home.spec.ts", status: "passed", durationMs: 3 }]), agent.agentToken);
      return body(await consoleCall(`/console/runs/${run.id}`));
    };
    const first = await doRun(await encodePng(solid(30, 20, [250, 250, 250])));
    expect(first.run.status).toBe("failed");
    expect(first.results[0]).toMatchObject({ status: "failed", reason: "no approved baseline yet; approve this screenshot to set one" });
    const file = first.files[0];
    expect(file).toMatchObject({ inline: true, comparison: { status: "no_baseline", threshold: 0.01 } });

    const approved = await body(await consoleCall(`/console/files/${file.id}/approve`, "POST"));
    expect(approved.baseline).toMatchObject({ width: 30, height: 20, approvedBy: "tester@net-mon.net" });
    const firstAfter = await body(await consoleCall(`/console/runs/${first.run.id}`));
    expect(firstAfter.run.status).toBe("passed");
    expect(firstAfter.results[0]).toMatchObject({ status: "passed", reason: "screenshot approved as the new baseline by tester@net-mon.net" });
    const baseline = await consoleCall(`/console/cases/${c.id}/baseline`);
    expect(baseline.headers.get("Content-Type")).toBe("image/png");

    const same = await doRun(await encodePng(solid(30, 20, [250, 250, 250])));
    expect(same.run.status).toBe("passed");
    const changedImg = solid(30, 20, [250, 250, 250]);
    for (let i = 0; i < 60; i++) changedImg.data.set([0, 0, 0, 255], i * 4); // 10%
    const changed = await doRun(await encodePng(changedImg));
    expect(changed.results[0]).toMatchObject({ status: "failed", reason: "screenshot differs by 10% (threshold 1%)" });
    const diff = await consoleCall(`/console/files/${changed.files[0].id}/diff`);
    expect(diff.status).toBe(200);
    expect(diff.headers.get("Content-Type")).toBe("image/png");
  });

  it("uploads a baseline directly and clears it again", async () => {
    const app = await newApp();
    const c = await created(`/console/applications/${app.id}/cases`, { type: "screenshot", title: "Logo", key: "logo.spec.ts › logo", diffThreshold: 0.05 });
    const plain = await created(`/console/applications/${app.id}/cases`, { type: "playwright", title: "Plain", key: "p.spec.ts › p" });
    const png = await encodePng(solid(12, 9, [10, 20, 30]));
    const upload = (caseId: string, bytes: Uint8Array) =>
      api(`/console/cases/${caseId}/baseline`, { method: "POST", headers: { "X-Tests-Console": "1", "Content-Type": "image/png" }, body: bytes });
    expect((await upload(plain.id, png)).status).toBe(409); // only screenshot cases
    expect((await upload(c.id, new TextEncoder().encode("not a png"))).status).toBe(409); // must be a real PNG
    const set = await upload(c.id, png);
    expect(set.status).toBe(200);
    expect((await body(set)).baseline).toMatchObject({ width: 12, height: 9, approvedBy: "tester@net-mon.net" });
    expect((await consoleCall(`/console/cases/${c.id}/baseline`)).status).toBe(200);
    const cleared = await consoleCall(`/console/cases/${c.id}/baseline`, "DELETE");
    expect(cleared.status).toBe(200);
    expect((await body(cleared)).baseline).toBeNull();
    expect((await consoleCall(`/console/cases/${c.id}/baseline`)).status).toBe(404);
  });
});

describe("serving files safely", () => {
  it("shows images inline and downloads HTML with a sandbox CSP", async () => {
    const app = await newApp();
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "All", kind: "comprehensive" });
    const agent = await registerAgent("pool-files");
    const run = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "pool-files" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    await uploadFile(run.id, agent.agentToken, { name: "report.html" }, new TextEncoder().encode("<script>alert(1)</script>"), "text/html");
    await uploadFile(run.id, agent.agentToken, { name: "shot.png" }, await encodePng(solid(2, 2, [0, 0, 0])), "image/png");
    await uploadFile(run.id, agent.agentToken, { name: "notes.txt" }, new TextEncoder().encode("hi"), "text/plain");
    await uploadFile(run.id, agent.agentToken, { name: "clip.webm" }, new TextEncoder().encode("fake webm bytes"), "video/webm");
    const files = (await body(await consoleCall(`/console/runs/${run.id}`))).files as J[];
    const html = await consoleCall(`/console/files/${files.find((f) => f.name === "report.html")!.id}`);
    expect(html.headers.get("Content-Disposition")).toBe('attachment; filename="report.html"');
    expect(html.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
    expect(html.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const png = files.find((f) => f.name === "shot.png")!;
    expect(png.kind).toBe("image");
    expect((await consoleCall(`/console/files/${png.id}`)).headers.get("Content-Disposition")).toBe('inline; filename="shot.png"');
    const txt = files.find((f) => f.name === "notes.txt")!;
    expect(txt.kind).toBe("file");
    expect((await consoleCall(`/console/files/${txt.id}`)).headers.get("Content-Disposition")).toBe('attachment; filename="notes.txt"');
    // A recording is "video" and is served inline so it can play in a <video> tag.
    const clip = files.find((f) => f.name === "clip.webm")!;
    expect(clip.kind).toBe("video");
    expect((await consoleCall(`/console/files/${clip.id}`)).headers.get("Content-Disposition")).toBe('inline; filename="clip.webm"');
  });

  it("deletes a manual-run attachment while open and refuses once finished", async () => {
    const app = await newApp();
    await created(`/console/applications/${app.id}/cases`, { type: "manual", title: "Logo is sharp", steps: "Open the page" });
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "All", kind: "comprehensive" });
    const run = await created(`/console/profiles/${profile.id}/runs`, { kind: "manual" });
    const resultId = (await body(await consoleCall(`/console/runs/${run.id}`))).results[0].id;
    const png = await encodePng(solid(4, 4, [0, 0, 0]));
    const attach = (name: string) =>
      api(`/console/results/${resultId}/files?name=${name}`, { method: "POST", headers: { "X-Tests-Console": "1", "Content-Type": "image/png" }, body: png });
    const a = await attach("shot.png");
    expect(a.status).toBe(201);
    const fileId = ((await a.json()) as J).id;
    expect((await attach("keep.png")).status).toBe(201);
    expect((await env.BUCKET.list({ prefix: `tests/runs/${run.id}/manual/` })).objects.length).toBe(2);
    expect((await consoleCall(`/console/files/${fileId}`, "DELETE")).status).toBe(200);
    expect((await env.BUCKET.list({ prefix: `tests/runs/${run.id}/manual/` })).objects.length).toBe(1);
    const files2 = (await body(await consoleCall(`/console/runs/${run.id}`))).files as J[];
    expect(files2.find((f) => f.id === fileId)).toBeUndefined();
    // Once the run is finished, its attachments can no longer be deleted.
    await consoleCall(`/console/runs/${run.id}/finish`, "POST");
    expect((await consoleCall(`/console/files/${files2[0]!.id}`, "DELETE")).status).toBe(409);
  });
});

describe("schedules and the cron sweep", () => {
  it("starts a due schedule exactly once and moves it to the next slot", async () => {
    const app = await newApp();
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "Nightly", kind: "comprehensive" });
    expect((await consoleCall(`/console/profiles/${profile.id}/schedules`, "POST", { cron: "0 25 * * *" })).status).toBe(400);
    const sch = await created(`/console/profiles/${profile.id}/schedules`, { cron: "*/15  *  * * *", pool: "nightly" });
    expect(sch.cron).toBe("*/15 * * * *");
    expect(Date.parse(sch.nextRunAt) - Date.now()).toBeLessThanOrEqual(15 * 60_000);
    await env.DB.prepare("UPDATE tc_schedules SET next_run_at = '2026-12-01T02:00:00Z' WHERE id = ?").bind(sch.id).run();
    const at = new Date("2026-12-01T02:00:30Z");
    const [a, b] = await Promise.all([runScheduled(env, at), runScheduled(env, at)]);
    const started = [...a.started, ...b.started];
    expect(started).toHaveLength(1);
    expect(await runRow(started[0]!)).toMatchObject({ trigger: "schedule", pool: "nightly", status: "queued", schedule_id: sch.id });
    const s = (await body(await consoleCall(`/console/applications/${app.id}/schedules`))).schedules[0];
    expect(s).toMatchObject({ nextRunAt: "2026-12-01T02:15:00Z", lastRunAt: "2026-12-01T02:00:30Z" });
    const off = await body(await consoleCall(`/console/schedules/${sch.id}`, "PATCH", { enabled: false }));
    expect(off.nextRunAt).toBeNull();
  });

  it("purges used or long-expired registration tokens on the cron tick", async () => {
    const ins = (id: string, expiresAt: string, usedAt: string | null = null) =>
      env.DB.prepare("INSERT INTO tc_registration_tokens (id, token_hash, created_by, created_at, expires_at, used_at) VALUES (?, ?, 'tester', ?, ?, ?)")
        .bind(id, `h_${id}`, "2026-12-01T00:00:00Z", expiresAt, usedAt).run();
    await ins("reg_expired", "2020-01-01T00:00:00Z"); // expired long ago
    await ins("reg_usedold", "2099-01-01T00:00:00Z", "2020-01-01T00:00:00Z"); // used long ago, not yet expired
    await ins("reg_fresh", new Date(Date.now() + 3600_000).toISOString()); // valid, unused
    const { purged } = await runScheduled(env, new Date());
    expect(purged).toBeGreaterThanOrEqual(2);
    const ids = (await env.DB.prepare("SELECT id FROM tc_registration_tokens").all<{ id: string }>()).results.map((r) => r.id);
    expect(ids).toContain("reg_fresh");
    expect(ids).not.toContain("reg_expired");
    expect(ids).not.toContain("reg_usedold");
  });

  it("edits a schedule's cron, pool and ref and recomputes the next run", async () => {
    const app = await newApp();
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "Nightly", kind: "comprehensive" });
    const sch = await created(`/console/profiles/${profile.id}/schedules`, { cron: "0 2 * * *", pool: "nightly" });
    const edited = await body(await consoleCall(`/console/schedules/${sch.id}`, "PATCH", { cron: "30 6 * * *", pool: "daytime", ref: "release" }));
    expect(edited).toMatchObject({ cron: "30 6 * * *", pool: "daytime", ref: "release" });
    expect(edited.nextRunAt).not.toBe(sch.nextRunAt); // recomputed from the new cron
    // Updating only pool/ref preserves an already-pending nextRunAt (pause afterwards so later cron tests don't pick it up).
    await env.DB.prepare("UPDATE tc_schedules SET next_run_at = '2026-12-01T02:00:00Z' WHERE id = ?").bind(sch.id).run();
    const poolOnly = await body(await consoleCall(`/console/schedules/${sch.id}`, "PATCH", { pool: "fast" }));
    expect(poolOnly).toMatchObject({ pool: "fast", nextRunAt: "2026-12-01T02:00:00Z" });
    await consoleCall(`/console/schedules/${sch.id}`, "PATCH", { enabled: false });
    expect((await consoleCall(`/console/schedules/${sch.id}`, "PATCH", { cron: "bad cron" })).status).toBe(400);
  });

  it("records a schedule that cannot start as an error run", async () => {
    const app = await newApp({ repoUrl: "" });
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "Nightly", kind: "comprehensive" });
    const sch = await created(`/console/profiles/${profile.id}/schedules`, { cron: "0 2 * * *" });
    await env.DB.prepare("UPDATE tc_schedules SET next_run_at = '2026-12-01T02:00:00Z' WHERE id = ?").bind(sch.id).run();
    const { started } = await runScheduled(env, new Date("2026-12-01T02:00:05Z"));
    expect(await runRow(started[0]!)).toMatchObject({ status: "error", status_reason: "could not start: the application has no repository URL for agents to clone" });
  });

  it("ends timed-out runs, runs of offline agents and runs nobody took", async () => {
    const app = await newApp();
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "P", kind: "comprehensive", timeoutMinutes: 30 });
    const agent = await registerAgent("pool-sweep");
    const slow = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "pool-sweep" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    const lonely = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "nobody-here" });
    const future = new Date(Date.now() + 31 * 60_000);
    await runScheduled(env, future);
    expect(await runRow(slow.id)).toMatchObject({ status: "error", status_reason: "no results within 30 minutes" });

    const gone = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "pool-sweep" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    await env.DB.prepare("UPDATE tc_agents SET last_seen_at = ? WHERE id = ?").bind(new Date(Date.now() - 11 * 60_000).toISOString(), agent.agentId).run();
    await runScheduled(env, new Date());
    expect(await runRow(gone.id)).toMatchObject({ status: "error", status_reason: "agent offline for 10 minutes" });

    await runScheduled(env, new Date(Date.now() + 25 * 3600_000));
    expect(await runRow(lonely.id)).toMatchObject({ status: "error", status_reason: "no agent in pool nobody-here took this run within 24 hours" });
  });
});

describe("tokens and builds", () => {
  it("issues registration and build tokens that work, and revokes build tokens", async () => {
    const reg = await created("/console/registration-tokens", { note: "office mac" });
    expect(reg.registrationToken).toMatch(/^tcreg_/);
    const registered = await postJson("/v1/agents/register", { registrationToken: reg.registrationToken, name: "mac-01", os: "macos", pool: "default" });
    expect(registered.status).toBe(201);
    const list = (await body(await consoleCall("/console/registration-tokens"))).tokens as J[];
    expect(list.find((t) => t.id === reg.id)).toMatchObject({ state: "used", agentName: "mac-01", note: "office mac" });
    expect(JSON.stringify(list)).not.toContain(reg.registrationToken);

    const app = await newApp();
    const bt = await created(`/console/applications/${app.id}/build-tokens`, { name: "GitHub Actions" });
    const report = { buildId: "b1", commit: "c1", components: [{ name: "auth", changed: true, tests: [] }, { name: "ui", changed: true, tests: [{ name: "t", status: "passed" }] }] };
    expect((await postJson("/v1/builds", report, bt.buildToken)).status).toBe(201);
    const builds = (await body(await consoleCall(`/console/applications/${app.id}/builds`))).builds as J[];
    expect(builds[0]).toMatchObject({ buildId: "b1", components: { tested: 1, untested: 1, unchanged: 0 } });
    const tokens = (await body(await consoleCall(`/console/applications/${app.id}/build-tokens`))).tokens as J[];
    expect(tokens[0]).toMatchObject({ name: "GitHub Actions", revokedAt: null });
    expect(tokens[0]!.lastUsedAt).not.toBeNull();
    expect((await consoleCall(`/console/build-tokens/${bt.id}/revoke`, "POST")).status).toBe(200);
    expect((await postJson("/v1/builds", report, bt.buildToken)).status).toBe(401);
  });
});

describe("deleting an application", () => {
  it("removes its rows and its files", async () => {
    const app = await newApp();
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "P", kind: "comprehensive" });
    const agent = await registerAgent("pool-del");
    const run = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "pool-del" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    await uploadFile(run.id, agent.agentToken, { name: "a.txt" }, new TextEncoder().encode("x"), "text/plain");
    const shot = await created(`/console/applications/${app.id}/cases`, { type: "screenshot", title: "Shot", key: "shot.spec.ts › shot" });
    await env.BUCKET.put(`tests/baselines/${shot.id}/baseline.png`, new Uint8Array([1, 2, 3]));
    expect((await env.BUCKET.list({ prefix: `tests/runs/${run.id}/` })).objects.length).toBe(1);
    expect((await env.BUCKET.list({ prefix: `tests/baselines/${shot.id}/` })).objects.length).toBe(1);
    expect((await consoleCall(`/console/applications/${app.id}`, "DELETE")).status).toBe(200);
    expect(await runRow(run.id)).toBeNull();
    expect((await env.BUCKET.list({ prefix: `tests/runs/${run.id}/` })).objects.length).toBe(0);
    expect((await env.BUCKET.list({ prefix: `tests/baselines/${shot.id}/` })).objects.length).toBe(0);
  });

  it("deletes a single run with its results, logs and files", async () => {
    const app = await newApp();
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "All", kind: "comprehensive" });
    const agent = await registerAgent("pool-del-run");
    const run = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "pool-del-run" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    await uploadFile(run.id, agent.agentToken, { name: "a.txt" }, new TextEncoder().encode("x"), "text/plain");
    await postJson(`/v1/runs/${run.id}/results`, results([{ name: "t", file: "t.spec.ts", status: "passed", durationMs: 1 }], { log: "log" }), agent.agentToken);
    expect((await env.BUCKET.list({ prefix: `tests/runs/${run.id}/` })).objects.length).toBeGreaterThan(0);
    expect((await consoleCall(`/console/runs/${run.id}`, "DELETE")).status).toBe(200);
    expect(await runRow(run.id)).toBeNull();
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM tc_results WHERE run_id = ?").bind(run.id).first<{ n: number }>())!.n).toBe(0);
    expect((await env.BUCKET.list({ prefix: `tests/runs/${run.id}/` })).objects.length).toBe(0);
    expect((await consoleCall(`/console/runs/${run.id}`)).status).toBe(404);
    expect((await consoleCall("/console/runs/run_nope", "DELETE")).status).toBe(404);
  });

  it("recomputes case lastResult from the previous run when the latest run is deleted", async () => {
    const app = await appWithCases();
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "All", kind: "comprehensive" });
    const agent = await registerAgent("pool-del-recompute");
    const run1 = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "pool-del-recompute" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    await postJson(`/v1/runs/${run1.id}/results`, results([{ name: "Login › works", file: "login.spec.ts", status: "passed", durationMs: 1 }]), agent.agentToken);
    const run2 = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "pool-del-recompute" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    await postJson(`/v1/runs/${run2.id}/results`, results([{ name: "Login › works", file: "login.spec.ts", status: "failed", durationMs: 1 }]), agent.agentToken);

    const casesBefore = (await body(await consoleCall(`/console/applications/${app.id}/cases`))).cases as J[];
    const loginBefore = casesBefore.find((c) => c.key === "login.spec.ts › Login › works")!;
    expect(loginBefore.lastResult).toMatchObject({ runId: run2.id, status: "failed" });

    expect((await consoleCall(`/console/runs/${run2.id}`, "DELETE")).status).toBe(200);
    const casesAfter = (await body(await consoleCall(`/console/applications/${app.id}/cases`))).cases as J[];
    const loginAfter = casesAfter.find((c) => c.key === "login.spec.ts › Login › works")!;
    expect(loginAfter.lastResult).toMatchObject({ runId: run1.id, status: "passed" });
  });
});
