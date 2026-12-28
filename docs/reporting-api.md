# AT-08a reporting API v1.2 (draft for AT-08b review)

| | |
|---|---|
| Status | Draft for review by AT-08b's lead. Becomes v1.0 when they sign off. |
| Owner | AT-08a (siddharth.singh) |
| Answers | AT-08b ↔ AT-08a API contract, draft v0.1 |
| Date | 2026-11-25; v1.1 additions 2026-11-26 (section 1.1); v1.2 addition 2026-12-23 (section 1.2) |
| Schemas | [`reporting-api.openapi.yaml`](reporting-api.openapi.yaml) (OpenAPI 3.1). This page holds the rules; the OpenAPI file holds the exact shapes. |

## 1. Review of draft v0.1

AT-08a accepts the draft's paths, field names, three token types, heartbeat timing and the
rule that an agent stops on 401. AT-08a also accepts the draft's versioning rule: after v1.0,
changes are additive (new optional fields, new endpoints) and nothing is renamed or removed.

The changes below add what the console needs for run profiles, case matching and screenshot
comparison, and define the error behaviour the draft left open.

| # | Change | Why |
|---|---|---|
| 1 | Poll response: `commit` may be `null`; new `ref` (branch or tag). | A scheduled run tests the tip of a branch, not a fixed commit. |
| 2 | Poll response: new `grep`. | A simple profile runs a smoke subset (`--grep @smoke`); a comprehensive profile runs everything (`null`). |
| 3 | Poll response: new `timeoutMinutes`. | The server ends a run that never reports; the agent can stop at the same point. |
| 4 | Polling while a run is still assigned to the agent ends that run with `error`. | One run per agent at a time; a restarted agent doesn't leave a run hanging. |
| 5 | Heartbeat with a `runId` that is no longer assigned to the agent returns 409. | Tells the agent to drop a run the server has already ended. |
| 6 | Results: run `status` can also be `error`. | Separates "could not run" (for example, clone failed) from "tests failed". |
| 7 | Results: new optional `commit`; per test, new optional `file`, `project`, `error`, `log`. | Links results to imported Playwright cases and shows the failure reason and per-test logs. |
| 8 | Results: the first accepted results are final; posting again returns 200 and changes nothing. | Retries after a lost response are safe. |
| 9 | Artifacts: new optional `test`, `file`, `project`; name rules; re-uploading a name replaces it. | Shows each file with its test, drives screenshot comparison, and makes retries safe. |
| 10 | Builds: posting the same `buildId` again adds or replaces components by name; 200 on update. | Separate CI jobs can each report their own components. |
| 11 | `GET /v1/builds/{buildId}` takes `applicationId`. | Build ids are unique within an application, not globally. |
| 12 | One error body for every call; 403, 404, 409, 413 and 429 defined. | Lets agents tell "stop", "drop this run" and "retry" apart. |

### 1.1 Additions in v1.1

These came from merging in Synapse, the DNIF QA workspace, and from running AT-08b's real agent
against the console. They are additive: every request that was valid in v1 still is, and agents
that ignore the new fields keep working.

| # | Addition | Why |
|---|---|---|
| 13 | Poll response: new `paths` (test files or folders) and `baseUrl` (the site under test), always present. | Runs of selected tests (Synapse's "selected pages"), and a site that changes with every release. |
| 14 | Results: per test, new optional `caseIds`, `checks` and `retries`. | Tests can report the case IDs they cover (Synapse's `qaTag('CS-001')`), what they checked, and how many retries they needed. |
| 15 | Results: `durationMs` is optional. Names like `login.spec.ts > Login > works`, sent without `file`, are read as file `login.spec.ts`, name `Login › works`. | AT-08b's agent sends both today; the console now accepts them instead of refusing or not matching. |
| 16 | Files: new optional, repeatable `case` parameter. Files are accepted for 10 minutes after the results, and a screenshot case is checked again when its screenshot arrives late. | Screenshot cases found by case ID; AT-08b's agent uploads files after the results. |
| 17 | New optional call `POST /v1/runs/{runId}/log`: output while the run is going. | The console shows live output, and keeps the last output when a run never reports. |
| 18 | Builds: new optional `branch`, and per component `changedLines`, `coveredLines`, `changedFiles`. | Branch shown/filterable; change coverage drives a per-component "gap" flag (no tests, only skipped, failing, or line coverage below 80%). |

### Answers to AT-08b's questions

1. **Paths, field names and token types.** Accepted, with the changes above. The proposed
   production base URL is `https://tools.bloo.team/tests/api` (where the console's API is
   mounted); it is confirmed when the console is registered on Bloo Tools. Agents and the SDK
   take it as configuration.
2. **Creating a registration token and a build token.** In the console. A registration token
   comes from Agents → New registration token; it is shown once, works once and expires
   24 hours after creation. A build token comes from an application's settings → New build
   token; it is shown once, works only for that application and can be revoked there. Until
   those screens ship, the AT-08a owner issues tokens to AT-08b on request.
3. **Size limits.** Yes; see [section 9](#9-limits). In short: JSON bodies up to 10 MB, the
   run log up to 5 MB (upload longer logs as an artifact), files up to 50 MB and 1,000 per
   run, and comparison screenshots up to 10 MB and 4 megapixels.
4. **Linking a test to a component.** By the `component` field, as drafted. If a result has
   no `component`, the console uses the matching case's `component:<name>` tag, if it has one.
   Since v1.1 a test can also name the cases it covers with `caseIds` (section 8).
5. **Earliest date for a working API.** _To be filled in by the AT-08a owner._ Until then,
   AT-08b can code against this page and the OpenAPI file.

### 1.2 Additions in v1.2

Additive again: everything that was valid before still is.

| # | Addition | Why |
|---|---|---|
| 19 | New call `POST /v1/profiles/{profileId}/runs` (section 6.2): CI queues an agent run of one of its application's profiles with the application's build token. | A build can be tested as soon as it is reported, without waiting for a schedule or for a person to press Run now. |

## 2. Conventions

- Every path starts with `/v1` under the base URL, written `$BASE` below.
- Bodies are JSON (`Content-Type: application/json`, UTF-8), except file uploads.
- Times are ISO 8601 in UTC with a `Z`, for example `2026-12-01T10:00:00Z`.
- Ids (`agt_…`, `run_…`, `app_…`) are opaque strings of at most 64 characters. Don't parse them.
- Both sides ignore fields they don't know. Response enums may gain values in later versions;
  treat an unknown value like the closest known one or show it as is.
- Agent and SDK calls never redirect to the Bloo Tools sign-in page. They answer with JSON,
  including errors. Clients should not follow redirects.
- HTTPS only.

## 3. Tokens

| Token | Looks like | Who creates it | Used for | Lifetime |
|---|---|---|---|---|
| Registration | `tcreg_…` | A person, in the console | `POST /v1/agents/register`, in the body | One use; expires 24 h after creation |
| Agent | `tcagt_…` | Returned by registration | Every other agent call, as `Authorization: Bearer <token>` | Until the agent is revoked |
| Build | `tcbld_…` | A person, in an application's settings | `POST /v1/builds` and (v1.2) `POST /v1/profiles/{profileId}/runs`, as `Authorization: Bearer <token>` | Until revoked; works for one application only |

- Treat tokens as opaque. The prefixes exist so that leaked tokens are easy to spot in logs and
  secret scanners.
- The console shows a token once, when it is created, and stores only its SHA-256 hash.
- An agent token only works for the agent's own pool and for runs assigned to that agent.
- A build token can't make agent calls, and an agent token can't report builds or trigger runs (403).
- Revoking an agent stops its token at once (401) and ends any run assigned to it with `error`.

## 4. Errors and what the client does

Every error has this body:

```json
{ "error": { "code": "not_found", "message": "run run_7 is not assigned to this agent" } }
```

| Status | `code` | Meaning | Agent or SDK does |
|---|---|---|---|
| 400 | `invalid_request` | Bad JSON or a bad field; `message` names the field. | Don't resend the same request. Log it. |
| 401 | `unauthorized` | Token missing, unknown, used, expired or revoked. | Agent: stop and alert (draft rule). SDK: report the error; don't retry. |
| 403 | `forbidden` | Token is valid but not allowed here (wrong token kind, wrong pool). | Same as 401: it's a configuration error. |
| 404 | `not_found` | Unknown run, or the run isn't assigned to this agent. For a trigger (6.2): no such profile in the token's application. | Agent: drop the run and poll again. SDK: report the error. |
| 409 | `conflict` | The run has ended (finished, timed out, revoked), or a build's `commit` doesn't match. | Drop the run and poll again. SDK: report the error. |
| 413 | `too_large` | Over a limit in section 9. | Don't resend the same request. Shrink it or skip the file. |
| 429 | `rate_limited` | Too many calls. | Retry after `Retry-After` seconds. |
| 5xx | `server_error` | Server problem. | Retry with backoff. |

Retry with backoff means: wait 2 seconds, double the wait after each failure up to 5 minutes,
and honour `Retry-After` when present. Network errors are retried the same way. Keep sending
heartbeats while retrying.

## 5. Agent calls

### 5.1 Register: `POST /v1/agents/register`

No `Authorization` header; the registration token goes in the body.

```json
{ "registrationToken": "tcreg_3q2…", "name": "linux-01", "os": "linux", "pool": "default" }
```

- `name`: 1–64 characters from `A–Z a–z 0–9 . _ -`. Names don't have to be unique.
- `os`: `linux`, `macos`, `windows` or `cloud`.
- `pool`: 1–32 characters from `a–z 0–9 -`, starting with a letter or digit. Schedules pick
  agents by pool.

Response 201:

```json
{ "agentId": "agt_01", "agentToken": "tcagt_9f1…" }
```

Errors: 400 bad field; 401 registration token unknown, already used or expired; 429 too many
registrations from one client IP address (wait `Retry-After` seconds).

### 5.2 Poll for a run: `GET /v1/agents/runs/next?pool=default`

`pool` is optional. If given, it must be the pool the agent registered with (403 otherwise).
`pollToken` is optional (`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`, 400 if malformed): if a `runs/next`
response is lost in transit, retrying with the same `pollToken` replays the already-assigned run
instead of ending it as abandoned work.

Response 200 when a run is waiting. The run is now assigned to this agent.

```json
{
  "runId": "run_1",
  "repoUrl": "https://github.com/bloo-team/app-tests.git",
  "ref": "main",
  "commit": null,
  "mode": "playwright",
  "command": null,
  "grep": "@smoke",
  "paths": [],
  "baseUrl": "https://release-9.4.0.example.cloud",
  "buildId": null,
  "timeoutMinutes": 60
}
```

Every field is always present; fields that don't apply are `null`.

- `repoUrl`: the repository to clone. AT-08a never sends repository credentials; the agent's
  machine must already have access.
- `ref`: branch or tag to check out when `commit` is `null`. `null` means the default branch.
- `commit`: the exact commit to test, or `null`.
- `mode`: `playwright` or `command`.
- `command`: when `mode` is `command`, the shell command to run from the repository root.
  Otherwise `null`.
- `grep`: when `mode` is `playwright`, the value to pass to `npx playwright test --grep`.
  `null` means run every test.
- `paths` (v1.1): when `mode` is `playwright`, test files or folders to pass to
  `npx playwright test` before any other option, for example `["tests/e2e/dashboard"]`. An empty
  list means all tests. The console refuses paths that start with `-`.
- `baseUrl` (v1.1): the site under test, or `null`. Pass it to the tests as the `BASE_URL`
  environment variable.
- `buildId`: the build this run tests, or `null`.
- `timeoutMinutes`: if no results arrive within this many minutes of the poll, the server
  ends the run with `error`. The agent should stop the run at the same point and post what it has.

Response 204: nothing to run. Poll again in 10 seconds.

Rules:

- Oldest queued run in the pool first. Each run goes to one agent only.
- An agent runs one run at a time. Polling without a matching `pollToken` means "I'm idle": if a
  run is still assigned to the agent when it polls, that run ends with `error`. Post results
  before polling again (or retry a lost poll response with the same `pollToken`).

### 5.3 Heartbeat: `POST /v1/agents/heartbeat`

```json
{ "status": "running", "runId": "run_1" }
```

`status` is `idle` or `running`. Send `runId` while running. Response 200: `{ "ok": true }`.

Rules:

- Send one every 30 seconds. An agent with no call for 2 minutes shows as offline. Every
  agent call counts, so a polling agent stays online.
- If `runId` isn't a run currently assigned to this agent, the response is 409: stop that run
  and poll again. This is how the agent learns that the server ended the run.
- A run whose agent stays offline for 10 minutes ends with `error`.

### 5.4 Upload results: `POST /v1/runs/{runId}/results`

This call finishes the run. Upload files (5.5) before it.

```json
{
  "status": "failed",
  "startedAt": "2026-12-01T10:00:00Z",
  "finishedAt": "2026-12-01T10:03:00Z",
  "commit": "abc123",
  "tests": [
    { "name": "Login › works", "file": "login.spec.ts", "project": "chromium",
      "status": "passed", "durationMs": 1200, "component": "auth", "caseIds": ["LG-001"],
      "retries": 1,
      "checks": [ { "claim": "the welcome message shows", "expected": "Welcome", "actual": "Welcome",
                    "pass": true, "file": "check-1.png" } ] },
    { "name": "Login › rejects a bad password", "file": "login.spec.ts", "project": "chromium",
      "status": "failed", "durationMs": 5400, "component": "auth",
      "error": "expect(locator).toBeVisible() failed\n  locator: getByText('Wrong password')",
      "log": "stdout and stderr of this test" }
  ],
  "log": "plain text log of the whole run"
}
```

- `status`: `passed`, `failed`, `skipped` or `error`. Use `error` when the run could not
  execute, for example when the clone or install failed.
- `startedAt`, `finishedAt`: required.
- `commit`: optional. The commit actually tested; send it when the run was given a `ref`.
- `tests`: may be empty. Send one entry per test per Playwright project, using the final
  attempt when a test was retried.
  - `name` (required): the test's title path without project and file, joined with ` › `
    (as Playwright's list reporter prints it). For other test runners, the name the runner reports.
  - `status` (required): `passed`, `failed` or `skipped`.
  - `durationMs` (optional since v1.1, please send it): whole milliseconds.
  - `file` (optional): the spec file as Playwright reports it, relative to the test directory.
  - `project` (optional): the Playwright project, for example `chromium`.
  - `component` (optional): see answer 4.
  - `error` (optional): failure message and stack.
  - `log` (optional): the test's stdout and stderr.
  - `caseIds` (optional, v1.1): up to 20 case IDs the test covers, for example from Synapse's
    `qaTag('CS-001')` attachment or a Playwright annotation `{ type: "case", description: "CS-001" }`.
    Same pattern as artifact names, up to 40 characters.
  - `checks` (optional, v1.1): up to 100 things the test verified: `claim` (text), `pass`
    (true or false), optional `expected` and `actual` (any JSON value; shown as text), and
    optional `file`, the name of a file uploaded for this test (its screenshot, for example).
  - `retries` (optional, v1.1): how many retries the test needed, 0 to 100.
- `log` (optional): the whole run's log. For logs over 5 MB, send the tail here and upload the
  full log as an artifact named `run.log`.

Response 200: `{ "ok": true }`. Results show in the console as soon as this returns, which meets
the draft's one-minute rule.

The first accepted results are final. Posting results again for the same run returns 200 and
changes nothing, so retrying after a lost response is safe.

Errors: 400; 401/403; 404 run unknown or not assigned to this agent; 409 the run has ended;
413 body over 10 MB or more than 5,000 tests.

### 5.5 Upload a file: `POST /v1/runs/{runId}/artifacts?name=login.png`

The body is the raw file. `Content-Type` is the file's type (for example `image/png`) and
`Content-Length` is required.

Query parameters:

- `name` (required): the file name, 1–200 characters from `A–Z a–z 0–9 . _ -`, starting with a
  letter or digit. Replace other characters before uploading.
- `test`, `file`, `project` (optional): the same values as the test's entry in the results.
  They attach the file to that test in the console. Without them the file belongs to the run.
- `case` (optional, repeatable, v1.1): the test's case IDs. The first screenshot-comparison case
  among them whose screenshot name matches `name` takes the file for comparison.

Uploading the same `name` again for the same test replaces the file, so retries are safe.

Upload files before the results. Since v1.1 the console also accepts files for 10 minutes after
the results; a late screenshot updates its case's result and the run's status.

Response 201: `{ "ok": true }`.

Errors: 400 bad name or missing `Content-Length`; 401/403; 404; 409 the run has ended (results
posted more than 10 minutes ago, or the server ended the run); 413 file over 50 MB, or the run
already has 1,000 files.

### 5.6 Live output (v1.1, optional): `POST /v1/runs/{runId}/log`

The body is plain text (`Content-Type: text/plain`), up to 64 KB per call. Each call appends to
what the console shows on the run page, which keeps the newest 64 KB. Send new output every few
seconds while the run goes; the full log still comes with the results.

Response 200: `{ "ok": true }`. Errors: 400 not plain text; 401/403; 404; 409 the run has ended:
stop sending. If the run never reports results, the run page keeps the last output it received.

## 6. SDK call

### 6.1 Report a build: `POST /v1/builds`

Authorization: the application's build token.

```json
{
  "buildId": "build_42",
  "commit": "abc123",
  "branch": "release/9.4",
  "components": [
    { "name": "auth", "changed": true,
      "tests": [ { "name": "login works", "status": "passed" } ],
      "changedLines": 120, "coveredLines": 108, "changedFiles": ["worker/auth.js"] },
    { "name": "billing", "changed": true, "tests": [] }
  ]
}
```

- `buildId`: 1–100 characters from `A–Z a–z 0–9 . _ -`, unique within the token's application.
- `branch` (optional, v1.1): the branch the build was produced for. Shown and filterable in the
  Builds UI. Kept on re-report unless a later report sets it again.
- `components[].name`: 1–100 characters. `changed`: boolean. `tests`: may be empty; each test
  has `name` and `status` (`passed`, `failed` or `skipped`).
- `components[].changedLines`, `coveredLines` (optional, v1.1): the component's total changed
  lines and how many of them the tests exercised. `coveredLines` requires `changedLines` and may
  not exceed it (400 otherwise). Omit both when you have no coverage to report.
- `components[].changedFiles` (optional, v1.1): up to 1,000 changed file paths (≤500 characters
  each), shown as context on the build page. Not used in any computation.
- The console marks each component **tested** (it has tests), **untested** (`changed` is true
  and `tests` is empty) or **unchanged** (`changed` is false and `tests` is empty). Separately, it
  flags a changed component as a **gap** when it has no tests, only skipped tests, any failing
  test, or line coverage below 80% (`coveredLines / changedLines`). Gap is a quality lens, so it
  overlaps the untested state by design.
- Posting the same `buildId` again adds components or replaces them by `name`, so separate CI
  jobs can each report their own. The `commit` must match the first report (409 otherwise). This
  holds when two jobs report a new build at the same moment: if their commits differ, one
  succeeds, the other gets 409, and nothing from the second is stored.

Response 201 `{ "ok": true }` for a new build; 200 `{ "ok": true }` when an existing build was
updated. Treat any 2xx as success.

Errors: 400 (including `coveredLines` without or above `changedLines`); 401/403; 409 commit
mismatch; 413 body over 10 MB, more than 500 components or more than 10,000 tests.

### 6.2 Trigger a run (v1.2): `POST /v1/profiles/{profileId}/runs`

Authorization: the application's build token. Queues an agent run of one of that application's
run profiles, for example from CI once a build is reported. Send `{}` for the defaults: a request
without a JSON body is refused (400).

```json
{ "ref": "release/9.4", "buildId": "build_42", "targetUrl": "https://pr-123.example.cloud" }
```

Every field is optional:

- `ref`: the branch or tag to test. `commit`: the exact commit to test (7–64 hexadecimal
  characters). Send one of them, not both (400). With neither, the application's default branch
  is tested. A `ref` is up to 200 characters from `A–Z a–z 0–9 . _ / -`, starts with a letter or
  digit and has no `..`. Anything else is refused (400), because the agent passes it to `git`.
- `pool`: the agent pool, as in 5.1. Absent, `""` or `null` means `default`.
- `buildId`: ties the run to a build, in the format of 6.1. It isn't checked against the
  builds reported so far.
- `targetUrl`: the site under test, an `http` or `https` address without a user name or
  password. Without it, the application's own site is used.

The caller never chooses what runs. The repository is always the application's, and the command,
test paths and timeout always come from the profile.

Response 201:

```json
{ "runId": "run_1", "status": "queued" }
```

The run goes to the next agent in the pool that polls (5.2).

- `profileId` must belong to the token's application. Another application's profile gets the
  same 404 as a profile that doesn't exist.
- At most 20 triggers per minute per build token (429 with `Retry-After`).
- Agents are shared by all applications. A build token limits which application's profiles and
  repository can be run, not which agents run them.
- There is no call yet to read a run's result from CI: use the console.

Errors: 400 (a bad field, `ref` together with `commit`, no JSON body, or an application with no
repository URL); 401; 403 (an agent token); 404 (no such profile in the token's application);
413 (body over 16 KB); 429.

## 7. Console and operator calls

These use the Bloo Tools sign-in, and the Bloo Tools access page controls who can use them.
Agents and the SDK don't call them.

- `GET /v1/agents`: every agent with `agentId`, `name`, `os`, `pool`, `status` (`online`,
  `offline` or `revoked`), `lastSeen` (or `null`) and `runId` (the assigned run, or `null`).
- `POST /v1/agents/{agentId}/revoke`: the agent's token stops working (401) and any run assigned
  to it ends with `error`. Response 200 `{ "ok": true }`.
- `GET /v1/builds/{buildId}?applicationId=app_1`: the build report, with each component's
  `state` (`tested`, `untested` or `unchanged`), `gap` (`no_tests`, `failing`, `only_skipped`,
  `low_coverage` or `null`), `changedLines`, `coveredLines` and `changedFiles`.

Creating tokens and everything else the console does (applications, cases, profiles, schedules,
manual checks, baselines) uses the console's own screens and isn't part of this contract.

## 8. How the console uses what you send

This section explains behaviour AT-08b doesn't implement but may want to rely on.

- **Matching tests to cases.** A result with `caseIds` links to each case with those IDs, one
  case result per ID (so one test can cover several cases, and several tests one case). IDs that
  match no case are listed with the result. Otherwise a test result matches the case whose key is
  `file › name` (or just `name` when `file` is absent) in the run's application. Cases imported from a
  Playwright test list get that key automatically. For other automated tests, the person who
  creates the case enters the name the runner reports. Results that match no case are kept
  and listed in the run as "not in the catalogue".
- **Several Playwright projects.** One case can get one entry per project. The case fails if
  any entry failed, passes if at least one passed and none failed, and is skipped otherwise.
- **Screenshot comparison.** A screenshot-comparison case has a screenshot name (default
  `screenshot.png`), an approved baseline and a threshold (the share of pixels allowed to
  differ). When a PNG with that name is uploaded for the case's test, the server compares it
  with the baseline straight away. The case fails if the test failed, the screenshot is
  missing, the size differs from the baseline, the difference is over the threshold, the image
  is too large to compare, or there is no approved baseline yet. A person can approve the new
  screenshot as the baseline from the run detail.
- **Coverage.** A case counts as automated once any agent result has linked to it, as partial
  (the console shows that as "no result") while it is an automated case no result has linked to, and as manual otherwise. Each case also
  keeps its last result from the newest finished run.
- **Run status.** `error` if the agent reported `error` or the server ended the run. Otherwise
  `failed` if the agent reported `failed` or any case result failed (a screenshot over its
  threshold fails the run even if the agent reported `passed`), else `passed` if the agent
  reported `passed` or any result passed, else `skipped`.
- **Showing files.** PNG, JPEG, GIF and WebP show inline. Every other type, including HTML and
  SVG, downloads as an attachment, so an uploaded file can't run script in the console.

## 9. Limits

| Item | Limit | Over the limit |
|---|---|---|
| JSON body (results, builds) | 10 MB | 413 |
| Tests in one results call | 5,000 | 413 |
| Case IDs per test (v1.1) | 20 | 400 |
| Case results one call creates, counting each case ID (v1.1) | 20,000 | 413 |
| Checks per test (v1.1) | 100; claim 500 characters, expected and actual 2,000 | The rest are dropped or cut |
| Live output per call (v1.1) | 64 KB; the console keeps the newest 64 KB | 413 |
| Run `log` | 5 MB | The server keeps the last 5 MB |
| Test `error` | 16 KB | Truncated |
| Test `log` | 256 KB | Truncated |
| File upload | 50 MB | 413 |
| Files per run | 1,000 | 413 |
| Comparison screenshot | PNG, 10 MB, 4 megapixels (for example 1920 × 2080) | Stored but not compared; the case fails with the reason |
| Components per build | 500 | 413 |
| Tests per build, all components | 10,000 | 413 |
| Trigger call body (v1.2) | 16 KB | 413 |
| Trigger calls per build token (v1.2) | 20 per minute | 429 |

Limits may be raised later; they won't be lowered within v1.

## 10. Example session with curl

The same steps make the scripted stub agent that stands in for AT-08b until it lands.

```sh
BASE="https://tools.bloo.team/…"   # from configuration

# Register once and keep agentToken.
curl -sS -X POST "$BASE/v1/agents/register" -H 'Content-Type: application/json' \
  -d "{\"registrationToken\":\"$REG_TOKEN\",\"name\":\"linux-01\",\"os\":\"linux\",\"pool\":\"default\"}"

# Poll (200 with a run, or 204).
curl -sS -H "Authorization: Bearer $AGENT_TOKEN" "$BASE/v1/agents/runs/next?pool=default"

# While running: send new output every few seconds (v1.1, optional).
curl -sS -X POST "$BASE/v1/runs/$RUN_ID/log" -H "Authorization: Bearer $AGENT_TOKEN" \
  -H 'Content-Type: text/plain' --data-binary 'Running 5 tests using 1 worker'

# Heartbeat every 30 seconds while running.
curl -sS -X POST "$BASE/v1/agents/heartbeat" -H "Authorization: Bearer $AGENT_TOKEN" \
  -H 'Content-Type: application/json' -d "{\"status\":\"running\",\"runId\":\"$RUN_ID\"}"

# Upload the comparison screenshot for "Login › works" in login.spec.ts.
curl -sS -X POST -H "Authorization: Bearer $AGENT_TOKEN" -H 'Content-Type: image/png' \
  --data-binary @screenshot.png \
  "$BASE/v1/runs/$RUN_ID/artifacts?name=screenshot.png&file=login.spec.ts&test=Login%20%E2%80%BA%20works&case=LG-001"

# Post results last; this finishes the run.
curl -sS -X POST "$BASE/v1/runs/$RUN_ID/results" -H "Authorization: Bearer $AGENT_TOKEN" \
  -H 'Content-Type: application/json' --data-binary @results.json

# From CI: report a build with the application's build token.
curl -sS -X POST "$BASE/v1/builds" -H "Authorization: Bearer $BUILD_TOKEN" \
  -H 'Content-Type: application/json' --data-binary @build.json

# From CI: queue a run of a profile (v1.2). Send {} for the defaults.
curl -sS -X POST "$BASE/v1/profiles/$PROFILE_ID/runs" -H "Authorization: Bearer $BUILD_TOKEN" \
  -H 'Content-Type: application/json' -d '{"ref":"release/9.4","buildId":"build_42"}'
```

## 11. Open items

- Production base URL: proposed `https://tools.bloo.team/tests/api`, confirmed when the console
  is registered on Bloo Tools.
- Earliest date for a working API (answer 5).
- Sign-off by AT-08b's lead.
