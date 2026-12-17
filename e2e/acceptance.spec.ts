import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SAMPLE = join(ROOT, "examples/sample-tests");
const ORIGIN = process.env.CONSOLE_URL ?? "http://127.0.0.1:8787";
const BASE = `${ORIGIN}/tests/api`;
const tmp = mkdtempSync(join(tmpdir(), "tc-e2e-"));
const H = { "X-Tests-Console": "1" };

function stubAgent(regToken: string, extraEnv: Record<string, string> = {}, pool = "default") {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts/stub-agent.mjs"), "--base", BASE, "--registration-token", regToken,
    "--token-file", join(tmp, `agent-token-${pool}`), "--workdir", SAMPLE, "--once", "--name", "e2e-stub", "--pool", pool],
    { env: { ...process.env, ...extraEnv }, encoding: "utf8", timeout: 180_000 });
  console.log(r.stdout, r.stderr);
  expect(r.status).toBe(0);
}

async function waitForRunStatus(page: Page, status: string) {
  await expect(page.locator("h1 + .badge")).toHaveText(status, { timeout: 30_000 });
}

test("AT-08a acceptance, merged with Synapse: catalogue, coverage, manual run, agent runs, baselines, schedules", async ({ page, request }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  const appName = `Adapter ${Date.now().toString(36)}`;
  let applicationId = "";
  const summary = page.locator(".card", { hasText: "Last results:" });

  await test.step("add an application with its site under test", async () => {
    await page.goto("/tests/");
    await expect(page.locator("#user")).toHaveText(/@/);
    await page.fill("input[name=name]", appName);
    await page.fill("input[name=repoUrl]", "https://github.com/bloo-team/app-tests.git");
    await page.fill("input[name=defaultRef]", "main");
    await page.fill("input[name=targetUrl]", "https://adapter.example");
    await page.click("text=Add application");
    await expect(page.locator("h1")).toHaveText(appName);
    applicationId = await appId(page);
  });

  await test.step("import the case catalogue (Synapse YAML) and a CSV of manual checks", async () => {
    await page.locator("input[type=file][accept*=yaml]").setInputFiles(join(SAMPLE, "catalogue.yaml"));
    await page.click("text=Import catalogue");
    await expect(page.locator("main")).toContainText("1 of 1 files imported: 8 new");
    await page.locator("input[type=file][accept*=csv]").setInputFiles(join(SAMPLE, "manual-checks.csv"));
    await page.click("text=Import manual checks");
    await expect(page.locator("#toast")).toContainText("CSV import: 3 new");
    await expect(summary).toContainText("11 cases");
    await expect(summary).toContainText("0 (0%)");
    await expect(page.locator(".group-head", { hasText: "Adapter console" })).toContainText("8 cases · 0 automated · 5 partial · 3 manual");
  });

  await test.step("make HM-001 a screenshot-comparison case", async () => {
    await page.click("a:text('The home page looks as approved')");
    await expect(page.locator("h1")).toHaveText("HM-001 · The home page looks as approved");
    await page.selectOption("select[name=type]", "screenshot");
    await page.click("text=Save");
    await expect(page.locator("main")).toContainText("No baseline yet");
    await page.fill("input[name=thresholdPct]", "0.5");
    await page.click("text=Save");
    await expect(page.locator("input[name=thresholdPct]")).toHaveValue("0.5");
    await page.click(`a:text('${appName}')`);
  });

  await test.step("add simple, comprehensive and test-path profiles", async () => {
    await page.click("a:text('Profiles and schedules')");
    await expect(page.locator("h2", { hasText: "Add a profile" })).toBeVisible();
    // Scope to the add-profile form: each existing profile also renders a hidden Edit form with the
    // same field names, so an unscoped input[name=name] would match more than one element.
    const addBtn = { name: "Add profile", exact: true } as const;
    const addProfile = page.locator("form", { has: page.getByRole("button", addBtn) });
    await addProfile.locator("input[name=name]").fill("Smoke");
    await addProfile.getByRole("button", addBtn).click();
    await expect(page.locator(".card", { hasText: "Smoke" }).first()).toContainText("--grep @smoke");
    await addProfile.locator("input[name=name]").fill("Full");
    await addProfile.locator("select[name=kind]").selectOption("comprehensive");
    await addProfile.getByRole("button", addBtn).click();
    await expect(page.locator(".card", { hasText: "Full" }).first()).toContainText("5 automated, 6 manual");
    await addProfile.locator("input[name=name]").fill("Login only");
    await addProfile.locator("select[name=kind]").selectOption("simple");
    await addProfile.locator("input[name=tag]").fill("");
    await addProfile.locator("textarea[name=paths]").fill("login.spec.ts");
    await addProfile.getByRole("button", addBtn).click();
    await expect(page.locator(".card", { hasText: "Login only" }).first()).toContainText("tests in login.spec.ts");
  });

  await test.step("a person completes a manual-check run in the UI, with the expected results shown", async () => {
    await page.locator(".card", { hasText: "Full" }).first().locator("text=Start manual checks").click();
    await expect(page.locator("h2", { hasText: "Checklist" })).toBeVisible();
    const items = page.locator(".checklist .item");
    await expect(items).toHaveCount(6);
    await expect(items.nth(3)).toContainText("MC-001 · The logo is sharp on the sign-in page");
    await expect(items.nth(3)).toContainText("Expected: The logo is sharp and centred.");
    await items.nth(0).locator("button:text('Fail')").click();
    await expect(items.nth(0).locator("button.on")).toHaveText("Fail");
    await items.nth(0).locator("textarea").fill("Help opens a 404");
    await items.nth(0).locator("textarea").blur();
    await expect(page.locator("#toast")).toContainText("Notes saved");
    await items.nth(1).locator("button:text('Pass')").click();
    await expect(items.nth(1).locator("button.on")).toHaveText("Pass");
    await items.nth(1).locator("input[type=file]").setInputFiles({ name: "logo.png", mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
    await expect(page.locator("#toast")).toContainText("Screenshot attached");
    for (const i of [2, 3, 4, 5]) {
      await items.nth(i).locator("button:text('Pass')").click();
      await expect(items.nth(i).locator("button.on")).toHaveText("Pass");
    }
    await expect(page.locator("main")).toContainText("6 of 6 checked");
    await page.click("text=Finish run");
    await waitForRunStatus(page, "failed");
    await expect(page.locator("main")).toContainText("This manual run is finished");
    await expect(page.locator(".checklist img.thumb")).toHaveCount(1);
    await page.screenshot({ path: join(ROOT, "docs/screens/manual-run.png"), fullPage: true });
  });

  let regToken = "";
  await test.step("issue a registration token", async () => {
    await page.click("a[data-nav=agents]");
    await page.fill("input[name=note]", "e2e stub agent");
    await page.click("text=New registration token");
    regToken = await page.locator(".secret input").inputValue();
    expect(regToken).toMatch(/^tcreg_/);
  });

  const runOnAgent = async (profile: string) => {
    await page.goto(`/tests/#/apps/${applicationId}/profiles`);
    await page.locator(".card", { hasText: profile }).first().locator("text=Run on an agent").click();
    await waitForRunStatus(page, "queued");
    return page.url();
  };

  await test.step("an agent runs the suite; results link to cases by ID, with checks, logs and the screenshot", async () => {
    const url = await runOnAgent("Full");
    stubAgent(regToken);
    await page.goto(url);
    await waitForRunStatus(page, "failed");
    await expect(page.locator("main")).toContainText("Site under test");
    await expect(page.locator("main")).toContainText("https://adapter.example");
    await expect(page.locator(".card", { hasText: "Approved baseline" }).first()).toContainText("no baseline");
    const login = page.locator("tr", { hasText: "LG-001 · A user with the right password is welcomed" });
    await expect(login).toContainText("Checks: 1 of 1 passed");
    await login.locator("summary", { hasText: "Checks" }).click();
    await expect(login.locator(".checks li.ok")).toContainText("LG-001 · the welcome message shows");
    await expect(login.locator(".checks img.thumb")).toHaveCount(1);
    const footer = page.locator("tr", { hasText: "HM-002 · The footer has its links" });
    await footer.locator("summary:text('Log')").click();
    await expect(footer.locator("pre")).toContainText("site under test: https://adapter.example");
    // The run's screenshots and recordings show as an enlargeable gallery.
    await expect(page.locator("h2", { hasText: "Screenshots & recordings" })).toBeVisible();
    expect(await page.locator(".gallery .tile").count()).toBeGreaterThanOrEqual(4);
    await expect(page.locator(".gallery .vid-thumb").first()).toBeVisible();
    // Clicking a screenshot enlarges it in the lightbox; Escape closes it.
    await page.locator(".gallery .gal-item", { has: page.locator("img.thumb") }).first().locator(".tile").click();
    await expect(page.locator(".lb-overlay img.lb-media")).toBeVisible();
    await expect(page.locator(".lb-overlay .lb-open")).toHaveText(/Open original/);
    await page.keyboard.press("Escape");
    await expect(page.locator(".lb-overlay")).toHaveCount(0);
    // A recording plays inline in the lightbox.
    await page.locator(".gallery .tile", { has: page.locator(".vid-thumb") }).first().click();
    await expect(page.locator(".lb-overlay video.lb-media")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.click("text=Approve as the new baseline");
    await waitForRunStatus(page, "passed");
    await page.screenshot({ path: join(ROOT, "docs/screens/run-with-checks.png"), fullPage: true });
  });

  await test.step("coverage shows every automated case linked, with its last result", async () => {
    await page.goto(`/tests/#/apps/${applicationId}/cases`);
    await expect(summary).toContainText("5 (45%)");
    await expect(page.locator(".group-head", { hasText: "Adapter console" })).toContainText("8 cases · 5 automated · 0 partial · 3 manual");
    const row = page.locator("tr", { hasText: "LG-002" });
    await expect(row.locator(".badge").first()).toHaveText("automated");
    await expect(row.locator(".badge").last()).toHaveText("passed");
    await page.screenshot({ path: join(ROOT, "docs/screens/coverage.png"), fullPage: true });
  });

  await test.step("a changed page fails the comparison and shows a diff", async () => {
    const url = await runOnAgent("Full");
    stubAgent(regToken, { VARIANT: "changed" });
    await page.goto(url);
    await waitForRunStatus(page, "failed");
    const card = page.locator(".card", { hasText: "Difference (red)" }).first();
    await expect(card.locator(".badge")).toHaveText("differs");
    const diffImg = card.locator("img[alt=diff]");
    await diffImg.scrollIntoViewIfNeeded();
    await expect.poll(() => diffImg.evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : -1))).toBe(640);
    await expect(page.locator("tr", { hasText: "HM-001" })).toContainText(/screenshot differs by [\d.]+% \(threshold 0.5%\)/);
    await page.screenshot({ path: join(ROOT, "docs/screens/run-with-diff.png"), fullPage: true });
  });

  await test.step("a test-path profile runs only those tests (Synapse's selected pages)", async () => {
    const url = await runOnAgent("Login only");
    stubAgent(regToken);
    await page.goto(url);
    await waitForRunStatus(page, "passed");
    await expect(page.locator("main")).toContainText("playwright test login.spec.ts");
    await expect(page.locator("tr", { hasText: "LG-00" })).toHaveCount(3);
    await expect(page.locator("main")).not.toContainText("HM-001");
  });

  await test.step("live output shows while a run is going", async () => {
    const pool = `live-${Date.now().toString(36)}`;
    const reg = await (await request.post("/tests/api/console/registration-tokens", { headers: H, data: { note: "e2e live" } })).json();
    const agent = await (await request.post("/tests/api/v1/agents/register", { data: { registrationToken: reg.registrationToken, name: "live-1", os: "linux", pool } })).json();
    const auth = { Authorization: `Bearer ${agent.agentToken}` };
    const profileId = (await (await request.get(`/tests/api/console/applications/${applicationId}/profiles`, { headers: H })).json()).profiles.find((p: { name: string }) => p.name === "Full").id;
    const run = await (await request.post(`/tests/api/console/profiles/${profileId}/runs`, { headers: H, data: { kind: "agent", pool } })).json();
    expect((await request.get("/tests/api/v1/agents/runs/next", { headers: auth })).status()).toBe(200);
    for (const line of ["Running 5 tests using 1 worker\n", "  ✓ login works (1.2s)\n"]) {
      expect((await request.post(`/tests/api/v1/runs/${run.id}/log`, { headers: { ...auth, "Content-Type": "text/plain" }, data: line })).ok()).toBe(true);
    }
    await page.goto(`/tests/#/runs/${run.id}`);
    const live = page.locator(".card", { hasText: "Live output" });
    await expect(live.locator("pre")).toHaveText("Running 5 tests using 1 worker\n  ✓ login works (1.2s)\n");
    await request.post(`/tests/api/v1/runs/${run.id}/results`, { headers: auth, data: { status: "passed", startedAt: "2026-12-01T10:00:00Z", finishedAt: "2026-12-01T10:00:05Z", tests: [], log: "done" } });
    await waitForRunStatus(page, "passed");
    await expect(page.locator(".card", { hasText: "Live output" })).toHaveCount(0);
  });

  await test.step("a schedule triggers a run that an agent picks up", async () => {
    await page.goto(`/tests/#/apps/${applicationId}/profiles`);
    const pool = `e2e-${Date.now().toString(36)}`;
    const reg = await (await request.post("/tests/api/console/registration-tokens", { headers: H, data: { note: "e2e schedule" } })).json();
    // Every profile card embeds a (hidden) edit form whose Kind option reads "Simple (a smoke
    // subset)", so an unscoped hasText:"Smoke" matches all cards; target the Smoke card by its name.
    const smoke = page.locator(".card").filter({ has: page.getByText("Smoke", { exact: true }) });
    await smoke.locator("input[name=cron]").fill("* * * * *");
    await smoke.locator("input[name=pool]").fill(pool);
    await smoke.locator("text=Add schedule").click();
    await expect(page.locator("#toast")).toContainText("Schedule added");
    const due = Date.parse((await (await request.get(`/tests/api/console/applications/${applicationId}/schedules`, { headers: H })).json()).schedules[0].nextRunAt);
    await page.waitForTimeout(Math.max(0, due - Date.now()) + 1500);
    expect((await request.get("/cdn-cgi/local/scheduled?cron=*+*+*+*+*")).ok()).toBe(true);
    await page.click("a:text('Run history')");
    const row = page.locator("tr", { hasText: "schedule" }).first();
    await expect(row).toContainText("Smoke");
    await expect(row.locator(".badge")).toHaveText("queued");
    stubAgent(reg.registrationToken, {}, pool);
    await page.reload();
    await expect(page.locator("tr", { hasText: "schedule" }).first().locator(".badge").first()).toHaveText("passed");
    await page.locator("tr", { hasText: "schedule" }).first().locator("a").first().click();
    await expect(page.locator("main")).toContainText("--grep @smoke");
    await expect(page.locator("main")).toContainText("e2e-stub");
  });

  await test.step("a case keeps its history across runs; the cases list filters and exports", async () => {
    await page.goto(`/tests/#/apps/${applicationId}/cases`);
    await page.click("a:text('A user with the right password is welcomed')");
    await expect(page.locator("h1")).toHaveText("LG-001 · A user with the right password is welcomed");
    const history = page.locator(".card", { hasText: "Recent results" }).locator("tr");
    await expect(history).toHaveCount(5); // header + Full, Full (changed), Login only, scheduled Smoke
    await page.goto(`/tests/#/apps/${applicationId}/cases`);
    await page.selectOption("select[name=coverage]", "manual");
    await expect(page.locator("main")).toContainText("6 of 11 cases");
    await page.selectOption("select[name=coverage]", "");
    await page.fill("input[type=search]", "hm-00");
    await expect(page.locator("main")).toContainText("2 of 11 cases");
    const download = page.waitForEvent("download");
    await page.click("text=Export CSV");
    const csv = readFileSync(await (await download).path()!, "utf8");
    expect(csv.split("\r\n")[0]).toBe("\uFEFFid,case_id,feature,priority,title,type,coverage,last_result,last_run,key,tags");
    expect(csv).toContain("HM-001,Adapter console,P1,The home page looks as approved,screenshot,automated,failed");
  });

  await test.step("settings: a build token reports a build that shows on the Builds tab", async () => {
    await page.goto(`/tests/#/apps/${applicationId}/settings`);
    await page.fill("input[name=name]:near(:text('New build token'))", "GitHub Actions");
    await page.click("text=New build token");
    const buildToken = await page.locator(".secret input").inputValue();
    expect(buildToken).toMatch(/^tcbld_/);
    const res = await request.post("/tests/api/v1/builds", { headers: { Authorization: `Bearer ${buildToken}` },
      data: { buildId: "build_42", commit: "abc123", components: [
        { name: "auth", changed: true, tests: [{ name: "login works", status: "passed" }] },
        { name: "billing", changed: true, tests: [] }] } });
    expect(res.status()).toBe(201);
    await page.click("a:text('Builds')");
    const row = page.locator("tr", { hasText: "build_42" });
    await expect(row).toContainText("abc123");
    await row.locator("a").click();
    await expect(page.locator("h1")).toHaveText("Build build_42");
    await expect(page.locator("tr", { hasText: "billing" }).locator(".badge")).toHaveText("untested");
    await page.goto(`/tests/#/apps/${applicationId}/settings`);
    await page.locator("tr", { hasText: "GitHub Actions" }).locator("text=Revoke").click();
    await expect(page.locator("tr", { hasText: "GitHub Actions" }).locator(".badge")).toHaveText("revoked");
    const after = await request.post("/tests/api/v1/builds", { headers: { Authorization: `Bearer ${buildToken}` }, data: { buildId: "b", commit: "c", components: [] } });
    expect(after.status()).toBe(401);
  });

  expect(errors).toEqual([]);

  // Clean up: deleting the application removes its schedule, runs and files.
  expect((await request.delete(`/tests/api/console/applications/${applicationId}`, { headers: H })).ok()).toBe(true);
});

async function appId(page: Page) {
  return /#\/apps\/([^/]+)/.exec(page.url())![1];
}
