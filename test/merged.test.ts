// Features merged in from Synapse, and the AT-08a-side tolerance for the current AT-08b agent.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { parseCatalogue, typeFromLayers } from "../src/api/tests/services/catalogue";
import { normaliseName } from "../src/api/tests/routes/runs-results";
import { encodePng } from "../src/lib/png";
import { collectionStatusYaml, dashboardNoteYaml, loginYaml } from "./fixtures/synapse-catalogue";
import { agentGet, api, consoleCall, postJson, registerAgent, results, runRow, solid, uid, uploadFile } from "./helpers";

type J = Record<string, any>;
const body = async (res: Response) => (await res.json()) as J;
async function created(path: string, data: unknown) {
  const res = await consoleCall(path, "POST", data);
  if (res.status !== 201) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return body(res);
}
const newApp = (extra: J = {}) => created("/console/applications", { name: uid("App"), repoUrl: "https://git.example/t.git", ...extra });
const importYaml = (appId: string, text: string) =>
  api(`/console/applications/${appId}/import/catalogue`, {
    method: "POST", headers: { "X-Tests-Console": "1", "Content-Type": "text/yaml" }, body: text,
  });
const listCases = async (appId: string, qs = "") => body(await consoleCall(`/console/applications/${appId}/cases${qs}`));

/** An app with a catalogue imported, a comprehensive profile, and an agent holding a run. */
async function appWithRun(pool: string, yaml = collectionStatusYaml) {
  const app = await newApp();
  expect((await importYaml(app.id, yaml)).status).toBe(200);
  const profile = await created(`/console/applications/${app.id}/profiles`, { name: "All", kind: "comprehensive" });
  const agent = await registerAgent(pool);
  const run = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool });
  expect((await agentGet("/v1/agents/runs/next", agent.agentToken)).status).toBe(200);
  return { app, profile, agent, run };
}
const caseByRef = async (appId: string, ref: string) =>
  ((await listCases(appId)).cases as J[]).find((c) => c.ref === ref)!;

describe("Synapse catalogue import", () => {
  it("maps layers to types and keeps every layer as a tag", () => {
    expect(typeFromLayers(["manual"])).toBe("manual");
    expect(typeFromLayers(["e2e"])).toBe("playwright");
    expect(typeFromLayers(["api", "e2e"])).toBe("playwright");
    expect(typeFromLayers(["api"])).toBe("automated");
    expect(typeFromLayers(["visual"])).toBe("playwright");
    expect(typeFromLayers(["a11y", "manual"])).toBe("automated");
  });

  it("reads Synapse's real files: IDs, page, priority, numbered steps, expected result, notes", () => {
    const cs = parseCatalogue(collectionStatusYaml);
    expect(cs.feature).toBe("Collection Status");
    expect(cs.cases).toHaveLength(6);
    const first = cs.cases[0]!;
    expect(first).toMatchObject({ ref: "CS-001", title: "Verify Access to Collection Status Page", feature: "Collection Status", priority: "P0" });
    expect(first.steps.split("\n")[0]).toBe("1. Log in as a root user.");
    expect(first.expected).toContain("can successfully access the collection status page");
    expect(first.tags).toContain("area:streams");
    expect(parseCatalogue(loginYaml).cases.map((c) => [c.ref, c.type, c.priority])).toEqual([["LG-001", "playwright", "P1"], ["LG-002", "playwright", "P1"]]);
    expect(parseCatalogue(dashboardNoteYaml).cases[0]!.description).toContain("Automation note: ");
  });

  it.each([
    ["not: [valid", /not valid YAML/],
    ["feature: X\ncases: []", /non-empty list/],
    ["feature: X\ncases:\n- id: bad id\n  title: t\n  layers: [e2e]", /case 1 \(bad id\): id must be/],
    ["feature: X\ncases:\n- id: X-1\n  title: t\n  layers: [email]", /layer email must be one of/],
    ["feature: X\ncases:\n- id: X-1\n  title: t\n  layers: [e2e]\n- id: X-1\n  title: u\n  layers: [e2e]", /case 2 \(X-1\): id appears twice/],
    ["feature: X\npriority: P7\ncases:\n- id: X-1\n  title: t\n  layers: [e2e]", /priority must be P0, P1 or P2/],
    ["feature: X\ncases:\n- id: X-1\n  layers: [e2e]", /case 1 \(X-1\): title is missing/],
  ])("refuses %j", (yaml, message) => {
    expect(() => parseCatalogue(yaml)).toThrow(message);
  });

  it("imports by case ID, updates on re-import, keeps console changes and counts dropped cases", async () => {
    const app = await newApp();
    const first = await body(await importYaml(app.id, collectionStatusYaml));
    expect(first).toEqual({ feature: "Collection Status", created: 6, updated: 0, unchanged: 0, missing: 0 });
    const cs1 = await caseByRef(app.id, "CS-001");
    expect(cs1).toMatchObject({ type: "playwright", feature: "Collection Status", priority: "P0", coverage: "partial", lastResult: null, key: null });
    const detail = await body(await consoleCall(`/console/cases/${cs1.id}`));
    expect(detail).toMatchObject({ source: "catalogue", ref: "CS-001" });
    expect(detail.expected).toContain("successfully access");

    // A person makes CS-002 a screenshot case and tags CS-001 in the console.
    const cs2 = await caseByRef(app.id, "CS-002");
    await consoleCall(`/console/cases/${cs2.id}`, "PATCH", { type: "screenshot" });
    await consoleCall(`/console/cases/${cs1.id}`, "PATCH", { tags: [...cs1.tags, "smoke"] });

    const changed = collectionStatusYaml.replace("title: Verify Access to Collection Status Page", "title: Access to Collection Status");
    const trimmed = changed.slice(0, changed.lastIndexOf("\n- id: "));
    expect(await body(await importYaml(app.id, trimmed))).toEqual({ feature: "Collection Status", created: 0, updated: 1, unchanged: 4, missing: 1 });
    expect(await caseByRef(app.id, "CS-001")).toMatchObject({ title: "Access to Collection Status" });
    expect((await caseByRef(app.id, "CS-001")).tags).toContain("smoke");
    expect((await caseByRef(app.id, "CS-002")).type).toBe("screenshot");
    expect(((await listCases(app.id)).cases as J[])).toHaveLength(6); // dropped cases are kept, not deleted
  });

  it("never lets a CSV row rewrite a catalogue case that has the same title", async () => {
    const app = await newApp();
    await importYaml(app.id, "feature: F\ncases:\n- id: SM-001\n  title: Same title\n  steps: [From the catalogue]\n  layers: [manual]\n");
    const res = await api(`/console/applications/${app.id}/import/csv`, {
      method: "POST", headers: { "X-Tests-Console": "1", "Content-Type": "text/csv" }, body: "title,steps\nSame title,From the CSV\n",
    });
    expect(await body(res)).toEqual({ created: 1, updated: 0, unchanged: 0 });
    const cat = await caseByRef(app.id, "SM-001");
    expect((await body(await consoleCall(`/console/cases/${cat.id}`))).steps).toBe("1. From the catalogue");
  });

  it("imports a 2,000-case file in one call", async () => {
    const app = await newApp();
    const lines = ["feature: Big Page", "priority: P2", "cases:"];
    for (let i = 1; i <= 2000; i++) {
      lines.push(`- id: BG-${String(i).padStart(4, "0")}`, `  title: Case number ${i}`, "  steps:", "  - Open the page.", "  - Check it.",
        `  expected: It works ${i}.`, `  layers: [${i % 10 === 0 ? "manual" : "e2e"}]`);
    }
    const res = await importYaml(app.id, lines.join("\n"));
    expect(await body(res)).toMatchObject({ created: 2000 });
    const { totals } = await listCases(app.id);
    expect(totals).toMatchObject({ cases: 2000, manual: 200, partial: 1800, automated: 0, notRun: 2000 });
  });

  it("refuses a duplicate case ID and a case that results could never find", async () => {
    const app = await newApp();
    await created(`/console/applications/${app.id}/cases`, { type: "playwright", title: "A", ref: "AB-001" });
    expect((await consoleCall(`/console/applications/${app.id}/cases`, "POST", { type: "manual", title: "B", ref: "AB-001" })).status).toBe(409);
    const noLink = await consoleCall(`/console/applications/${app.id}/cases`, "POST", { type: "automated", title: "C" });
    expect(noLink.status).toBe(400);
    expect((await body(noLink)).error.message).toBe("automated cases need a key or a case ID: it is how results find the case");
    expect((await consoleCall(`/console/applications/${app.id}/cases`, "POST", { type: "manual", title: "D", priority: "P3" })).status).toBe(400);
  });
});

describe("linking results to cases", () => {
  it("links by case ID first (one test to several cases), then by key, and lists unknown IDs", async () => {
    const { app, agent, run } = await appWithRun("pool-link");
    await created(`/console/applications/${app.id}/cases`, { type: "playwright", title: "Keyed", key: "keyed.spec.ts › keyed test" });
    const res = await postJson(`/v1/runs/${run.id}/results`, results([
      { name: "access works", file: "cs.spec.ts", status: "passed", durationMs: 10, caseIds: ["CS-001", "CS-003"], log: "shared output" },
      { name: "unknown ids", file: "cs.spec.ts", status: "failed", durationMs: 5, caseIds: ["CS-999"] },
      { name: "keyed test", file: "keyed.spec.ts", status: "passed", durationMs: 7 },
    ]), agent.agentToken);
    expect(res.status).toBe(200);
    const detail = await body(await consoleCall(`/console/runs/${run.id}`));
    expect(detail.results.map((r: J) => [r.name, r.caseRef, r.status, r.unknownIds])).toEqual([
      ["access works", "CS-001", "passed", []],
      ["access works", "CS-003", "passed", []],
      ["unknown ids", null, "failed", ["CS-999"]],
      ["keyed test", null, "passed", []],
    ]);
    expect(detail.results[3].caseId).not.toBeNull();
    // The log is stored once and served for both cases of the test.
    for (const r of detail.results.slice(0, 2)) expect(await (await consoleCall(`/console/results/${r.id}/log`)).text()).toBe("shared output");

    expect(await caseByRef(app.id, "CS-001")).toMatchObject({ coverage: "automated", lastResult: { status: "passed", runId: run.id } });
    expect(await caseByRef(app.id, "CS-002")).toMatchObject({ coverage: "partial", lastResult: null });
    const { totals } = await listCases(app.id);
    // CS-003 is a manual case in Synapse's data; a test reporting it makes it automated, as in Synapse.
    expect(totals).toMatchObject({ cases: 7, automated: 3, partial: 3, manual: 1, passed: 3, notRun: 4 });
    expect((await listCases(app.id, "?coverage=automated")).cases).toHaveLength(3);
    expect((await listCases(app.id, "?q=cs-003")).cases.map((c: J) => c.ref)).toEqual(["CS-003"]);
    expect((await listCases(app.id, "?last=notrun&feature=Collection%20Status")).cases).toHaveLength(4);
  });

  it("refuses bad case IDs and too many of them", async () => {
    const { agent, run } = await appWithRun("pool-badids");
    const bad = await postJson(`/v1/runs/${run.id}/results`, results([{ name: "t", status: "passed", durationMs: 1, caseIds: ["bad id"] }]), agent.agentToken);
    expect(bad.status).toBe(400);
    expect((await body(bad)).error.message).toMatch(/^tests\[0\]\.caseIds\[0\] must be 1-40 characters/);
    const many = Array.from({ length: 21 }, (_, i) => `CS-${i}`);
    expect((await postJson(`/v1/runs/${run.id}/results`, results([{ name: "t", status: "passed", durationMs: 1, caseIds: many }]), agent.agentToken)).status).toBe(400);
  });

  it("understands the current AT-08b agent: 'file > title' names and no durationMs", async () => {
    expect(normaliseName("login.spec.ts > Login > works", "")).toEqual({ file: "login.spec.ts", name: "Login › works" });
    expect(normaliseName("Suite > case", "")).toEqual({ file: "", name: "Suite › case" });
    expect(normaliseName("a > b", "x.spec.ts")).toEqual({ file: "x.spec.ts", name: "a > b" });
    const app = await newApp();
    await created(`/console/applications/${app.id}/cases`, { type: "playwright", title: "Works", key: "login.spec.ts › Login › works" });
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "All", kind: "comprehensive" });
    const agent = await registerAgent("pool-at08b");
    const run = await created(`/console/profiles/${profile.id}/runs`, { kind: "agent", pool: "pool-at08b" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    const res = await postJson(`/v1/runs/${run.id}/results`, {
      status: "passed", startedAt: "2026-12-01T10:00:00.123Z", finishedAt: "2026-12-01T10:01:00.456Z", log: "x",
      tests: [{ name: "login.spec.ts > Login > works", status: "passed" }, { name: "npm test", status: "passed" }],
    }, agent.agentToken);
    expect(res.status).toBe(200);
    const detail = await body(await consoleCall(`/console/runs/${run.id}`));
    expect(detail.results.map((r: J) => [r.name, r.file, Boolean(r.caseId), r.durationMs])).toEqual([
      ["Login › works", "login.spec.ts", true, null],
      ["npm test", null, false, null],
    ]);
  });
});

describe("evidence: checks, retries and live output", () => {
  it("keeps each test's checks and retries, and says when a test passed on retry", async () => {
    const { agent, run } = await appWithRun("pool-checks");
    await uploadFile(run.id, agent.agentToken, { name: "check-1.png", test: "table shows", file: "cs.spec.ts" }, await encodePng(solid(2, 2, [9, 9, 9])));
    await postJson(`/v1/runs/${run.id}/results`, results([{
      name: "table shows", file: "cs.spec.ts", status: "passed", durationMs: 50, retries: 1, caseIds: ["CS-001"],
      checks: [
        { claim: "CS-001 · table is visible", pass: true, file: "check-1.png" },
        { claim: "row count", expected: 10, actual: { rows: 9 }, pass: false },
      ],
    }]), agent.agentToken);
    const r = (await body(await consoleCall(`/console/runs/${run.id}`))).results[0];
    expect(r).toMatchObject({ retries: 1, reason: "passed on retry 1", caseRef: "CS-001" });
    expect(r.checks).toEqual([
      { claim: "CS-001 · table is visible", pass: true, file: "check-1.png" },
      { claim: "row count", expected: "10", actual: '{"rows":9}', pass: false },
    ]);
    expect(r.files).toHaveLength(1);
  });

  it("shows live output while running, keeps the newest 64 KB, and stops at the end", async () => {
    const { agent, run } = await appWithRun("pool-live");
    const post = (text: string, type = "text/plain") =>
      api(`/v1/runs/${run.id}/log`, { method: "POST", headers: { Authorization: `Bearer ${agent.agentToken}`, "Content-Type": type }, body: text });
    expect((await post("Running 5 tests\n")).status).toBe(200);
    expect((await post("\u001b[32m✓\u001b[39m login works\n")).status).toBe(200);
    expect((await body(await consoleCall(`/console/runs/${run.id}`))).run.liveLog).toBe("Running 5 tests\n✓ login works\n");
    expect((await post("x", "application/json")).status).toBe(400);
    for (let i = 0; i < 3; i++) await post(`${String(i).repeat(30_000)}\n`);
    const live = (await body(await consoleCall(`/console/runs/${run.id}`))).run.liveLog as string;
    expect(live.length).toBe(64 * 1024);
    expect(live.endsWith(`${"2".repeat(30_000)}\n`)).toBe(true);
    await postJson(`/v1/runs/${run.id}/results`, results([], { log: "full log" }), agent.agentToken);
    expect((await post("late")).status).toBe(409);
    const done = (await body(await consoleCall(`/console/runs/${run.id}`))).run;
    expect(done).toMatchObject({ liveLog: null, hasLog: true });
  });

  it("keeps the live output of a run that never reported", async () => {
    const { agent, run } = await appWithRun("pool-silent");
    await api(`/v1/runs/${run.id}/log`, { method: "POST", headers: { Authorization: `Bearer ${agent.agentToken}`, "Content-Type": "text/plain" }, body: "npm ERR! missing script\n" });
    await consoleCall(`/console/runs/${run.id}/cancel`, "POST");
    expect((await body(await consoleCall(`/console/runs/${run.id}`))).run).toMatchObject({ status: "error", liveLog: "npm ERR! missing script\n", hasLog: false });
  });

  it("caps the live log at 64 KB of UTF-8 bytes, not characters", async () => {
    const { agent, run } = await appWithRun("pool-live-utf8");
    const post = (text: string) =>
      api(`/v1/runs/${run.id}/log`, { method: "POST", headers: { Authorization: `Bearer ${agent.agentToken}`, "Content-Type": "text/plain" }, body: text });
    // Each "✓" is 3 UTF-8 bytes; a post stays under the 64 KB body limit but three overflow the
    // stored window. A character-based cap would keep ~64 Ki characters (~192 KB).
    for (let i = 0; i < 3; i++) expect((await post("✓".repeat(20_000) + "\n")).status).toBe(200);
    const live = (await body(await consoleCall(`/console/runs/${run.id}`))).run.liveLog as string;
    expect(new TextEncoder().encode(live).length).toBeLessThanOrEqual(64 * 1024);
    expect(live.length).toBeLessThan(64 * 1024); // fewer characters than bytes proves a byte cap
    expect(live.endsWith("✓\n")).toBe(true);
  });
});

describe("screenshots that arrive after the results", () => {
  it("re-checks the case when its screenshot comes late, found by case ID", async () => {
    const yaml = "feature: Visual\npriority: P1\ncases:\n- id: VS-001\n  title: Home looks right\n  layers: [visual]\n";
    const { app, agent, run } = await appWithRun("pool-late", yaml);
    const vs = await caseByRef(app.id, "VS-001");
    await consoleCall(`/console/cases/${vs.id}`, "PATCH", { type: "screenshot", diffThreshold: 0.01 });
    // Give it a baseline through the normal approve flow on an earlier run.
    const profileId = (await body(await consoleCall(`/console/applications/${app.id}/profiles`))).profiles[0].id;
    const first = await created(`/console/profiles/${profileId}/runs`, { kind: "agent", pool: "pool-late" });
    await postJson(`/v1/runs/${run.id}/results`, results([]), agent.agentToken); // finish the held run
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    await uploadFile(first.id, agent.agentToken, { name: "screenshot.png", test: "home", file: "v.spec.ts", case: "VS-001" }, await encodePng(solid(8, 8, [200, 200, 200])));
    await postJson(`/v1/runs/${first.id}/results`, results([{ name: "home", file: "v.spec.ts", status: "passed", durationMs: 3, caseIds: ["VS-001"] }]), agent.agentToken);
    const shot = (await body(await consoleCall(`/console/runs/${first.id}`))).files[0];
    expect((await consoleCall(`/console/files/${shot.id}/approve`, "POST")).status).toBe(200);

    // Now the AT-08b order: results first, screenshot afterwards.
    const late = await created(`/console/profiles/${profileId}/runs`, { kind: "agent", pool: "pool-late" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    await postJson(`/v1/runs/${late.id}/results`, results([{ name: "home", file: "v.spec.ts", status: "passed", durationMs: 3, caseIds: ["VS-001"] }]), agent.agentToken);
    let d = await body(await consoleCall(`/console/runs/${late.id}`));
    expect([d.run.status, d.results[0].reason]).toEqual(["failed", "screenshot screenshot.png was not uploaded"]);
    expect((await uploadFile(late.id, agent.agentToken, { name: "screenshot.png", test: "home", file: "v.spec.ts", case: "VS-001" }, await encodePng(solid(8, 8, [200, 200, 200])))).status).toBe(201);
    d = await body(await consoleCall(`/console/runs/${late.id}`));
    expect([d.run.status, d.results[0].status, d.results[0].reason]).toEqual(["passed", "passed", "screenshot differs by 0% (threshold 1%)"]);
    expect(await caseByRef(app.id, "VS-001")).toMatchObject({ lastResult: { status: "passed", runId: late.id } });
  });
});

describe("coverage across runs and case history", () => {
  it("keeps the newest run's result, even when an older run changes later", async () => {
    const yaml = "feature: Visual\ncases:\n- id: OV-001\n  title: Shot\n  layers: [visual]\n";
    const { app, agent, run } = await appWithRun("pool-hist", yaml);
    const ov = await caseByRef(app.id, "OV-001");
    await consoleCall(`/console/cases/${ov.id}`, "PATCH", { type: "screenshot" });
    const t = { name: "shot", file: "o.spec.ts", status: "passed", durationMs: 1, caseIds: ["OV-001"] };
    await uploadFile(run.id, agent.agentToken, { name: "screenshot.png", test: "shot", file: "o.spec.ts", case: "OV-001" }, await encodePng(solid(4, 4, [1, 1, 1])));
    await postJson(`/v1/runs/${run.id}/results`, results([t]), agent.agentToken);
    expect((await caseByRef(app.id, "OV-001")).lastResult.status).toBe("failed"); // no baseline yet

    const profileId = (await body(await consoleCall(`/console/applications/${app.id}/profiles`))).profiles[0].id;
    const second = await created(`/console/profiles/${profileId}/runs`, { kind: "agent", pool: "pool-hist" });
    await agentGet("/v1/agents/runs/next", agent.agentToken);
    await postJson(`/v1/runs/${second.id}/results`, results([{ ...t, status: "skipped" }]), agent.agentToken);
    expect((await caseByRef(app.id, "OV-001")).lastResult).toMatchObject({ status: "skipped", runId: second.id });

    // Approving the older run's screenshot changes that run, not the newer last result.
    const shot = (await body(await consoleCall(`/console/runs/${run.id}`))).files[0];
    await consoleCall(`/console/files/${shot.id}/approve`, "POST");
    expect((await caseByRef(app.id, "OV-001")).lastResult).toMatchObject({ status: "skipped", runId: second.id });

    const history = (await body(await consoleCall(`/console/cases/${ov.id}/results`))).results as J[];
    expect(history.map((h) => [h.runId, h.status])).toEqual([[second.id, "skipped"], [run.id, "passed"]]);
  });

  it("records manual results when the run finishes, with the expected result on the checklist", async () => {
    const app = await newApp();
    await importYaml(app.id, "feature: Manual\ncases:\n- id: MN-001\n  title: Logo is sharp\n  steps: [Open the page]\n  expected: The logo is sharp.\n  layers: [manual]\n");
    const profile = await created(`/console/applications/${app.id}/profiles`, { name: "All", kind: "comprehensive" });
    const run = await created(`/console/profiles/${profile.id}/runs`, { kind: "manual" });
    const item = (await body(await consoleCall(`/console/runs/${run.id}`))).results[0];
    expect(item).toMatchObject({ caseRef: "MN-001", expected: "The logo is sharp.", steps: "1. Open the page" });
    await consoleCall(`/console/results/${item.id}`, "PATCH", { status: "failed", notes: "blurry" });
    expect((await caseByRef(app.id, "MN-001")).lastResult).toBeNull(); // not final until the run finishes
    await consoleCall(`/console/runs/${run.id}/finish`, "POST");
    expect(await caseByRef(app.id, "MN-001")).toMatchObject({ coverage: "manual", lastResult: { status: "failed", runId: run.id } });
  });
});

describe("site under test and test paths", () => {
  it("gives agents the site address and the profile's test paths", async () => {
    const app = await newApp({ targetUrl: "https://release-9.4.0.example.cloud" });
    const pages = await created(`/console/applications/${app.id}/profiles`, { name: "Dashboards", kind: "simple", tag: null, paths: ["tests/e2e/dashboard", " tests/e2e/dashboard "] });
    expect(pages).toMatchObject({ tag: null, paths: ["tests/e2e/dashboard"] });
    const both = await created(`/console/applications/${app.id}/profiles`, { name: "Smoke pages", kind: "simple", paths: ["tests/e2e/home"] });
    expect(both.tag).toBeNull(); // paths given and no tag: the paths alone define the subset
    const agent = await registerAgent("pool-site");
    await created(`/console/profiles/${pages.id}/runs`, { kind: "agent", pool: "pool-site" });
    expect(await body(await agentGet("/v1/agents/runs/next", agent.agentToken))).toMatchObject({
      grep: null, paths: ["tests/e2e/dashboard"], baseUrl: "https://release-9.4.0.example.cloud",
    });
    await postJson(`/v1/runs/${(await body(await consoleCall(`/console/applications/${app.id}/runs`))).runs[0].id}/results`, results([]), agent.agentToken);
    await created(`/console/profiles/${pages.id}/runs`, { kind: "agent", pool: "pool-site", targetUrl: "http://127.0.0.1:3000" });
    expect((await body(await agentGet("/v1/agents/runs/next", agent.agentToken))).baseUrl).toBe("http://127.0.0.1:3000");
  });

  it.each([
    [{ kind: "comprehensive", paths: ["tests"] }, "a comprehensive profile runs everything, so it can't list test paths"],
    [{ kind: "simple", tag: null }, "a simple profile needs a tag, test paths, or both"],
    [{ kind: "simple", paths: ["--config=evil.ts"] }, "paths[0] must be a test file or folder of at most 300 characters, not starting with -"],
    [{ kind: "simple", mode: "command", command: "npm test", paths: ["x"] }, "test paths only apply to Playwright profiles"],
  ])("refuses profile %j", async (input, message) => {
    const app = await newApp();
    const res = await consoleCall(`/console/applications/${app.id}/profiles`, "POST", { name: "P", ...input });
    expect(res.status).toBe(400);
    expect((await body(res)).error.message).toBe(message);
  });

  it.each(["ftp://x.example", "https://user:pw@x.example", "not a url"])("refuses site address %s", async (targetUrl) => {
    expect((await consoleCall("/console/applications", "POST", { name: uid("App"), targetUrl })).status).toBe(400);
  });

  it("shows coverage on the applications list", async () => {
    const { app, agent, run } = await appWithRun("pool-cov");
    await postJson(`/v1/runs/${run.id}/results`, results([{ name: "a", status: "failed", durationMs: 1, caseIds: ["CS-004"] }]), agent.agentToken);
    const listed = ((await body(await consoleCall("/console/applications"))).applications as J[]).find((a) => a.id === app.id)!;
    // CS-004 and CS-003 are manual in Synapse's data: CS-004 is now linked, CS-003 stays manual.
    expect(listed.coverage).toEqual({ automated: 1, partial: 4, manual: 1, failing: 1 });
    expect(await runRow(run.id)).toMatchObject({ status: "failed" });
  });
});
