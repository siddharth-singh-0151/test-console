#!/usr/bin/env node
// Scripted stub agent for AT-08a acceptance criterion 3, until the AT-08b agent lands.
// It speaks the reporting API (docs/reporting-api.md): register, poll, heartbeat, stream live
// output, upload files, post results. Instead of cloning repoUrl it runs tests in a local
// directory. It reads Synapse's evidence from the Playwright report: case IDs from qaTag()
// (qa:cases attachments) or { type: "case" } annotations, and checks from qa:verify:* attachments.
//
//   node scripts/stub-agent.mjs --base http://127.0.0.1:8787/tests/api \
//     --registration-token tcreg_... --workdir examples/sample-tests [--pool default] [--once]
//
// The agent token is saved to --token-file (default .stub-agent-token, mode 600) so later
// starts skip registration.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir, hostname } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values: opt } = parseArgs({
  options: {
    base: { type: "string" },
    "registration-token": { type: "string" },
    "token-file": { type: "string", default: ".stub-agent-token" },
    workdir: { type: "string", default: "." },
    pool: { type: "string", default: "default" },
    name: { type: "string", default: `stub-${hostname()}`.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 64) },
    once: { type: "boolean", default: false },
    "poll-seconds": { type: "string", default: "10" },
    "log-seconds": { type: "string", default: "2" },
  },
});
if (!opt.base) fail("--base is required, for example http://127.0.0.1:8787/tests/api");
const BASE = opt.base.replace(/\/$/, "");
const workdir = resolve(opt.workdir);
const log = (...a) => console.log(new Date().toISOString(), ...a);
function fail(msg) { console.error(msg); process.exit(1); }

class Stop extends Error {}

async function call(method, path, { token, json, body, headers = {} } = {}) {
  const init = { method, headers: { ...headers }, redirect: "manual" };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (json !== undefined) { init.body = JSON.stringify(json); init.headers["Content-Type"] = "application/json"; }
  else if (body !== undefined) init.body = body;
  for (let wait = 2000; ; wait = Math.min(wait * 2, 300_000)) {
    let res;
    try { res = await fetch(BASE + path, init); }
    catch (err) { log(`network error on ${path}: ${err.message}; retrying in ${wait / 1000}s`); await sleep(wait); continue; }
    if (res.status === 401 || res.status === 403) {
      throw new Stop(`${res.status} on ${path}: ${(await res.text()).slice(0, 200)}. Stopping, as the contract requires.`);
    }
    if (res.status === 429 || res.status >= 500) {
      const after = Number(res.headers.get("Retry-After")) * 1000 || wait;
      log(`${res.status} on ${path}; retrying in ${after / 1000}s`); await sleep(after); continue;
    }
    return res;
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function agentToken() {
  if (existsSync(opt["token-file"])) return readFileSync(opt["token-file"], "utf8").trim();
  if (!opt["registration-token"]) fail("No saved agent token: pass --registration-token from the console's Agents page");
  const os = { linux: "linux", darwin: "macos", win32: "windows" }[process.platform] ?? "cloud";
  const res = await call("POST", "/v1/agents/register", { json: { registrationToken: opt["registration-token"], name: opt.name, os, pool: opt.pool } });
  if (res.status !== 201) fail(`registration failed: ${res.status} ${await res.text()}`);
  const { agentId, agentToken } = await res.json();
  writeFileSync(opt["token-file"], agentToken, { mode: 0o600 });
  log(`registered as ${opt.name} (${agentId}) in pool ${opt.pool}`);
  return agentToken;
}

function run(cmd, args, { cwd, env, onSpawn, onData }) {
  return new Promise((resolveRun) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, shell: false });
    onSpawn?.(child);
    let out = "";
    const keep = (d) => { out += d; onData?.(String(d)); if (out.length > 6_000_000) out = out.slice(-5_000_000); };
    child.stdout.on("data", keep); child.stderr.on("data", keep);
    child.on("error", (err) => { out += `\n${err.message}`; resolveRun({ code: -1, out }); });
    child.on("close", (code) => resolveRun({ code, out }));
  });
}

// Playwright's JSON report -> the contract's results and the files to upload.
const META = /^qa:(cases|step:|api:|verify:|file:)/;
const decode = (a) => (a.body ? Buffer.from(a.body, "base64").toString("utf8") : a.path && existsSync(a.path) ? readFileSync(a.path, "utf8") : "");
const safeName = (s, ext = "") => s.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 200) || `file${ext}`;
const CASE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

function fromPlaywright(report) {
  const tests = [], files = [];
  const walk = (suite, path) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const last = t.results?.at(-1);
        const status = !last || last.status === "skipped" ? "skipped" : last.status === "passed" ? "passed" : "failed";
        const name = [...path, spec.title].join(" › ");
        const entry = { name, file: spec.file, status, durationMs: Math.round(last?.duration ?? 0) };
        if (t.projectName) entry.project = t.projectName;
        if ((t.results?.length ?? 0) > 1) entry.retries = t.results.length - 1;
        const errors = (last?.errors ?? []).map((e) => e.message || e.value || "").filter(Boolean);
        if (errors.length) entry.error = errors.join("\n\n").replace(/\u001b\[[0-9;]*m/g, "");
        const output = [...(last?.stdout ?? []), ...(last?.stderr ?? [])].map((o) => o.text ?? "").join("");
        if (output) entry.log = output;

        // Case IDs: annotations { type: "case" } (test or result level) and Synapse's qaTag attachments.
        const ids = new Set();
        for (const a of [...(t.annotations ?? []), ...(last?.annotations ?? [])]) {
          if (a.type === "case" || a.type === "qa:case") for (const id of String(a.description ?? "").split(/[\s,]+/)) ids.add(id);
        }
        for (const a of last?.attachments ?? []) if (a.name === "qa:cases") for (const id of decode(a).split(/[\s,]+/)) ids.add(id);
        const caseIds = [...ids].filter((id) => CASE_ID.test(id)).slice(0, 20);
        if (caseIds.length) entry.caseIds = caseIds;

        // Checks: qa:verify:<claim> JSON records; qa:screenshot:<claim> images become their files.
        const checks = [];
        for (const a of last?.attachments ?? []) {
          if (!a.name.startsWith("qa:verify:")) continue;
          try {
            const v = JSON.parse(decode(a));
            checks.push({ claim: String(v.claim ?? a.name.slice(10)), pass: Boolean(v.pass), ...(v.expected !== undefined ? { expected: v.expected } : {}), ...(v.actual !== undefined ? { actual: v.actual } : {}) });
          } catch { /* not a record: ignore */ }
        }
        let shot = 0;
        for (const a of last?.attachments ?? []) {
          if (META.test(a.name)) continue;
          const ext = { "image/png": ".png", "image/jpeg": ".jpg", "application/zip": ".zip", "video/webm": ".webm", "text/plain": ".txt" }[a.contentType] ?? "";
          let fname;
          if (a.name.startsWith("qa:screenshot:")) {
            fname = `check-${++shot}${ext || ".png"}`;
            const c = checks.find((x) => x.claim === a.name.slice(14) && !x.file);
            if (c) c.file = fname;
          } else fname = safeName(a.path ? basename(a.path) : a.name.includes(".") ? a.name : `${a.name}${ext}`, ext);
          files.push({ name: fname, contentType: a.contentType, path: a.path, body: a.body, test: name, file: spec.file, project: t.projectName, caseIds });
        }
        if (checks.length) entry.checks = checks.slice(0, 100);
        tests.push(entry);
      }
    }
    for (const child of suite.suites ?? []) walk(child, child.title ? [...path, child.title] : path);
  };
  for (const top of report.suites ?? []) walk(top, []);
  return { tests, files };
}

/** Streams output to the console while the run goes (POST /v1/runs/{id}/log). Best effort. */
function liveLog(token, runId) {
  let pending = "", stopped = false;
  const flush = async () => {
    if (!pending || stopped) return;
    const text = pending.length > 60_000 ? pending.slice(-60_000) : pending;
    pending = "";
    try {
      const res = await fetch(`${BASE}/v1/runs/${encodeURIComponent(runId)}/log`, {
        method: "POST", redirect: "manual", body: text,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "text/plain; charset=utf-8" },
      });
      if ([400, 401, 403, 404, 409].includes(res.status)) stopped = true; // ended, or the console doesn't take it
    } catch { /* network: try again with the next batch */ }
  };
  const timer = setInterval(flush, Number(opt["log-seconds"]) * 1000);
  return { add: (s) => { if (!stopped) pending += s; }, stop: async () => { clearInterval(timer); await flush(); stopped = true; } };
}

async function execute(token, job) {
  const startedAt = new Date().toISOString();
  let aborted = false, child = null;
  const beat = setInterval(async () => {
    try {
      const res = await call("POST", "/v1/agents/heartbeat", { token, json: { status: "running", runId: job.runId } });
      if (res.status === 409) { aborted = true; log(`server ended run ${job.runId}; stopping it`); child?.kill("SIGTERM"); }
    } catch (err) { if (err instanceof Stop) { aborted = true; child?.kill("SIGTERM"); } }
  }, 30_000);
  const killer = setTimeout(() => { log(`run ${job.runId} hit ${job.timeoutMinutes} min; stopping`); child?.kill("SIGTERM"); }, job.timeoutMinutes * 60_000);
  const paths = Array.isArray(job.paths) ? job.paths : [];
  log(`run ${job.runId}: ${job.mode} ${job.mode === "command" ? job.command : `${paths.join(" ")} --grep ${job.grep ?? "(all)"}`} in ${workdir}` +
    `${job.baseUrl ? ` against ${job.baseUrl}` : ""} (repo ${job.repoUrl} ${job.commit ?? job.ref ?? ""} is not cloned by the stub)`);
  // The console's site under test reaches the tests as BASE_URL (Synapse's convention).
  const env = { FORCE_COLOR: "0", ...(job.baseUrl ? { BASE_URL: job.baseUrl } : {}) };
  const live = liveLog(token, job.runId);
  let status = "error", tests = [], files = [], logText = "";
  try {
    if (job.mode === "command") {
      const r = await run("/bin/sh", ["-c", job.command], { cwd: workdir, env, onSpawn: (c) => (child = c), onData: live.add });
      logText = r.out; status = r.code === 0 ? "passed" : "failed";
      tests = [{ name: job.command, status, durationMs: Date.now() - Date.parse(startedAt) }];
    } else {
      const outDir = mkdtempSync(join(tmpdir(), "stub-agent-"));
      const reportFile = join(outDir, "report.json");
      // Paths are test files or folders from the console's profile; the console refuses any that start with "-".
      const localCli = resolve(fileURLToPath(new URL("../node_modules/@playwright/test/cli.js", import.meta.url)));
      const hasLocalCli = existsSync(localCli);
      const cmd = hasLocalCli ? process.execPath : "npx";
      const args = hasLocalCli ? [localCli, "test", "--reporter=line,json", ...paths] : ["playwright", "test", "--reporter=line,json", ...paths];
      if (job.grep) args.push("--grep", job.grep);
      const r = await run(cmd, args, { cwd: workdir, env: { ...env, PLAYWRIGHT_JSON_OUTPUT_NAME: reportFile }, onSpawn: (c) => (child = c), onData: live.add });
      logText = r.out;
      if (existsSync(reportFile)) {
        const report = JSON.parse(readFileSync(reportFile, "utf8"));
        ({ tests, files } = fromPlaywright(report));
        status = report.errors?.length && !tests.length ? "error" : tests.some((t) => t.status === "failed") ? "failed" : tests.some((t) => t.status === "passed") ? "passed" : "skipped";
      } else logText += "\nPlaywright wrote no JSON report.";
      for (const f of files) {
        if (aborted) break;
        const bytes = f.path ? (existsSync(f.path) && statSync(f.path).size <= 50 * 1024 * 1024 ? readFileSync(f.path) : null) : f.body ? Buffer.from(f.body, "base64") : null;
        if (!bytes) continue;
        const q = new URLSearchParams({ name: f.name, test: f.test, file: f.file, ...(f.project ? { project: f.project } : {}) });
        for (const id of f.caseIds) q.append("case", id);
        const res = await call("POST", `/v1/runs/${job.runId}/artifacts?${q}`, { token, body: bytes, headers: { "Content-Type": f.contentType || "application/octet-stream" } });
        if (res.status === 404 || res.status === 409) { aborted = true; break; }
        if (res.status !== 201) log(`upload ${f.name} failed: ${res.status} ${await res.text()}`);
      }
      rmSync(outDir, { recursive: true, force: true });
    }
  } finally { clearInterval(beat); clearTimeout(killer); await live.stop(); }
  if (aborted) return;
  const body = { status, startedAt: startedAt.replace(/\.\d{3}Z$/, "Z"), finishedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"), tests, log: logText.slice(-5_000_000) };
  const res = await call("POST", `/v1/runs/${job.runId}/results`, { token, json: body });
  log(`run ${job.runId}: posted ${tests.length} results (${status}) -> ${res.status}`);
}

async function main() {
  const token = await agentToken();
  const pollMs = Number(opt["poll-seconds"]) * 1000;
  for (;;) {
    // One idempotency key per logical poll. call() reuses it across its own network retries, so a
    // lost response replays the same assignment instead of orphaning a just-claimed run.
    const pollToken = randomUUID();
    const res = await call("GET", `/v1/agents/runs/next?pool=${encodeURIComponent(opt.pool)}&pollToken=${pollToken}`, { token });
    if (res.status === 200) { await execute(token, await res.json()); if (opt.once) return; continue; }
    if (res.status !== 204) log(`poll: ${res.status} ${await res.text()}`);
    if (opt.once) { log("nothing to run"); return; }
    await call("POST", "/v1/agents/heartbeat", { token, json: { status: "idle" } });
    await sleep(pollMs);
  }
}

main().catch((err) => { console.error(err instanceof Stop ? err.message : err); process.exit(err instanceof Stop ? 2 : 1); });
