# Test console and Synapse: comparison and merge plan

| | |
|---|---|
| Inputs | `test-console/` (the AT-08a build) and `Synapse/` (the DNIF Hypercloud QA workspace). `synapse-automation-csv-migration.zip` holds the same files as the folder. |
| Also checked | AT-08b's real agent and SDK, from `~/Downloads/synapse-feature-at-08b-test-agent-sdk.zip` (a Synapse branch). They report to the AT-08a API, so they decide whether criterion 3 can pass with the real agent. |
| Requirements | `Leaderboard · Bloo Tools.pdf` (AT-08a) and `AT-08b-api-contract.pdf` |
| Output | `test-console-merged/`: a new copy of the test console with the parts of Synapse that serve the requirements. Neither original was changed. |
| Date | 2026-11-26 |

## 1. Verdict

They are different kinds of tool, so "which works better" depends on the job.

- **For the AT-08a requirements, the test console fits; Synapse doesn't.** Synapse is the regression suite and coverage dashboard for one product. It has no applications, schedules, agents, run history, manual-check runs, baseline approval or reporting API, and it doesn't run on Bloo Tools. The test console was built to the PDF item by item.
- **Synapse is better at what it does: real test content and evidence.** It has 2,583 real cases with IDs, steps and expected results, 1,556 of them linked to Playwright tests. It also has a coverage view (automated, partial, manual), per-check evidence (claim, expected, actual, screenshot), and live run output. The test console has none of that content and less evidence per test.
- **The merge keeps the test console as the base and adds what Synapse does well.** Synapse's suite becomes one application inside the console: its catalogue is imported, its tests run on an agent, and its results link to cases by case ID. That gives acceptance criterion 2 its first real application.

## 2. What I checked

| Check | Test console | Synapse |
|---|---|---|
| Type check | Clean | Clean |
| Lint | No linter set up | `npm run lint` fails: ESLint 9 needs a flat config file, and there is none |
| Own tests | 57 unit and API tests pass in the Workers runtime; the browser acceptance test passes (about 1 minute) | Script tests 33 of 34 pass. One fails because it is stale: it expects `qaTag(id)` to throw, and the scanner now only warns |
| Build or start | `./start.sh` serves it locally | `synapse:build` gives 2,583 cases, 0 orphans: 1,556 automated, 984 partial, 43 manual. The runner server starts and lists 23 pages |
| Browser tests against the product | The sample tests run with the stub agent | Not run: the 1,336 browser tests need a live DNIF tenant and seven role logins |
| Security probes | A foreign `Host` header gets 401 (blocks DNS rebinding). Every write needs `X-Tests-Console`. Files are served with a sandbox CSP and `nosniff` | Path traversal is blocked in all 6 tries. But with no token (the local default), a `text/plain` POST from another site's `Origin` is accepted. `/api/check-login` then made an outbound login request to an address I chose, so any web page can drive it (CSRF). A foreign `Host` header is accepted. Served files have no `nosniff` or CSP. Per the code, results and evidence are public even in team mode, and passwords travel over plain HTTP |

**Running the real AT-08b agent and SDK against the test console** (both unmodified; their own tests pass, 21 + 4 + 4):

| What | Result |
|---|---|
| Playwright run at a fixed commit | The run finished "passed", but **0 of 5 results matched their cases**. The agent names tests `file > describe > title` and sends no `file` or `project`. **0 of 5 screenshots were stored**: the agent uploads them after the results, and the console answers 409 because the run has ended |
| Command-mode run | Rejected with 400 because `durationMs` is missing. The agent drops the results, and the run ends as `error` |
| Scheduled run on a branch (`ref`, no commit) | `failed` with 0 tests. The agent only accepts a hex commit |
| SDK build report | Works: `auth` shows tested and `home` shows untested |

Both sides wrote to a draft. The agent follows the PDF contract v0.1 and has not adopted the AT-08a v1 draft. Its mock server accepts things the real API refuses, which hid these breaks.

## 3. Requirement by requirement

| PDF requirement | Test console | Synapse |
|---|---|---|
| Served page registered in `APPS`, in the asset-check baseline | Page at `/tests/` with an asset check. The `APPS` entry waits for the Bloo Tools repo | A static dashboard served by its own Node server |
| TypeScript API, one route per file (Shipboard pattern) | 49 routes, one file each | One Node `http` server file |
| D1 migration and data-model doc; files in R2 | Yes | Flat files: YAML, JSON, PNG |
| Applications (name, repo, owner) | Yes | One product, hard-coded |
| Cases: four types, steps or script reference, tags | Yes | Layers (e2e, api, manual), steps, **expected result, description, case ID, priority, page** |
| Run profiles: simple (smoke) and comprehensive (all) | Yes, stored | Smoke, full or **selected pages**, chosen per run |
| Schedules (cron, agent pool) | Yes | None; the CI nightly runs smoke |
| Runs (trigger, build, agent, start and end) | Yes, with history | The latest run only |
| Results per case: pass, fail, skip, duration, logs, screenshots, diffs | Yes | Pass, fail, skip, duration, error, **per-check evidence, trace, video**; no diffs |
| Import from a Playwright test list and a CSV of manual checks | Both | CSV to YAML migration scripts |
| Screenshot baseline per case, threshold, approve | Yes, in the UI | Committed PNG baselines, updated from the terminal |
| Manual checks: a checklist with notes and screenshots | Yes | None |
| Reporting API with a scoped, revocable token | Yes, with a spec | None |
| Screens: applications, cases, profiles, schedules, history, run detail with diffs | All | **Coverage by page**, latest run, a run panel with **live output** |

| Acceptance criterion | Test console | Synapse |
|---|---|---|
| 1. API spec published and reviewed | Spec written; review pending | No |
| 2. Two real apps, 20+ cases each, three types | Features ready, no real content | **One real app: 2,583 cases across e2e, api and manual** |
| 3. Schedule, agent, results, logs, diffs | Works with the stub agent; only partly with the real AT-08b agent | No schedules or agents |
| 4. A manual-check run completed in the UI | Yes | No |
| 5. Access page, asset check, tests in CI | Waits for the Bloo Tools repo | n/a |
| 6. Engineering lead confirms | Needs a person | Needs a person |

## 4. Merge decisions

**Kept from the test console (everything the PDF asks for):** applications, case types, imports, profiles, schedules, agent and manual runs, screenshot comparison and approval, the manual checklist, tokens, builds, agents, the security model, the reporting API, D1 and R2, `start.sh` and the stub agent.

**Adopted from Synapse:**

| What | How it lands in the console | Why |
|---|---|---|
| Case ID, page (feature), priority, description, expected result | New case fields, shown in lists, the editor, the manual checklist and run detail | QA needs the expected result to judge a check; IDs survive test renames |
| Catalogue import | Upload Synapse's `testcases/cases/*.yaml`. Layers map to types; re-importing updates cases by ID | Real content for criterion 2 without retyping 2,583 cases |
| Link results by case ID (`qaTag`) | Results may carry `caseIds`. The console matches by ID first, then by test key | One test can cover several cases and one case several tests, as in Synapse |
| Coverage view | Each case is automated (results have linked to it), partial (automated type, never linked) or manual. Shows the last result from any run, groups by page with counts, adds filters, search and CSV export, and renders groups only when opened | Synapse's best screen, but across history instead of the latest run only |
| Case history | The case page lists its recent results across runs | Synapse shows the latest run only |
| Per-check evidence and retries | Results may carry `checks` (claim, expected, actual, pass, screenshot) and `retries` | Shows why a test failed, not only that it failed |
| Live run output | Agents may post output while a run is going; the run page shows the latest output | Synapse's live output; also keeps the last output when a run never reports |
| Site under test | Each application has a site address, which can be overridden per run. Agents get it as `baseUrl` and pass `BASE_URL` to tests | Synapse's tenant changes with every release |
| Selected tests | Simple profiles may list test paths, for example `tests/e2e/dashboard` | Synapse's "selected pages" runs |
| Masking changing values in screenshots | The sample test uses Playwright's `mask` option; no console change | Synapse's practice, done in the test where the locators are |

**Made more tolerant on the AT-08a side, so the current AT-08b agent works without waiting for its next release.** All of these are additive; clients that follow the spec see no change.

- `durationMs` is optional.
- Names like `file > describe > title` with no `file` field are understood.
- Files uploaded up to 10 minutes after the results are accepted, and screenshot cases are checked again when they arrive.

**Not adopted:**

| What | Why |
|---|---|
| Typing role passwords in the browser, and the console starting test processes | The console doesn't run tests; AT-08b agents do. Passing passwords through the console would store and send secrets, and scheduled runs couldn't have them anyway. Logins stay on the agent machine |
| DNIF-specific code (md5 login, the seven roles, page objects, the `saas-console` submodule) | It belongs in the Synapse test repository, which becomes an application in the console |
| Flat-file storage and the latest-run-only view | Replaced by D1 history |
| Bundling the trace viewer | Too heavy for the Worker. Traces download, and open with `npx playwright show-trace` |
| The runner's security gaps | Covered by the console's sign-in, CSRF header, host check and sandboxed file serving |

## 5. Merge path

Steps 1 to 6 are done; section 7 lists what was checked.

1. **New project.** A clean copy of the test console in `test-console-merged/`, installed fresh, with the existing tests passing.
2. **Case model and catalogue import.** The new case fields, the YAML import, and case-ID uniqueness per application.
3. **Linking and API v1.1.** `caseIds`, `checks` and `retries` in results; `baseUrl` and `paths` in the poll response; the live log call; the AT-08b tolerance; the spec updated.
4. **Coverage and history.** Coverage status and last result per case, the grouped and filtered cases screen, CSV export, and case history.
5. **Evidence in the UI.** Checks, retries and live output on the run page; site under test; profile test paths.
6. **Stub agent, samples, tests, docs.** The stub reads `qaTag` IDs, checks and retries; the sample suite gains a catalogue. Tests for every change, and the browser acceptance test extended. The real AT-08b agent is run again.
7. **After this build (needs people):**
   - AT-08b makes the changes in section 6.
   - The console moves into Bloo Tools (`docs/porting.md`).
   - The Synapse catalogue is imported for the DNIF console, and the adapter's cases are added.

## 6. Changes AT-08b's agent needs

These matter most for criterion 3. They follow the AT-08a spec:

1. Upload files before the results, and send `test`, `file` and `project` with each one, so screenshot comparison can run. (The console now also accepts files for 10 minutes after the results.)
2. When `commit` is null, check out `ref`, or the default branch, and report the commit actually tested.
3. Report `file`, `project`, and the title path without the file, joined with ` › `. Send `durationMs` on every test, including command mode.
4. Pass `grep`, `paths` and `baseUrl` through to the test run. Honour `timeoutMinutes`.
5. Treat 403 like 401. Treat a 409 on heartbeat as "stop this run". Back off as the spec says.
6. Optional extras:
   - Read case IDs (`qa:cases` attachments or `case` annotations) into `caseIds`.
   - Send per-test `error`, `log`, `checks` and `retries`.
   - Post live output.
7. Bring the mock server up to the v1 rules, so mistakes like these show up in their own tests.

## 7. What was built and how it was checked

| Check | Result |
|---|---|
| Unit and API tests in the Workers runtime | 109+ pass across `lib.test.ts`, `console.test.ts`, `reporting.test.ts`, and `merged.test.ts` |
| Browser acceptance test in Chrome (`npm run e2e`), against `./start.sh` | Passes in about 1 minute. It covers: catalogue and CSV import; the coverage view; a screenshot case; simple, comprehensive and test-path profiles; a manual run showing expected results; an agent run linking results by case ID, with checks, logs and the site address; baseline approval; a diff failure; live output; a schedule; case history; filters; CSV export; build tokens |
| Reporting API | OpenAPI 1.1 file valid. All 7 JSON examples in the spec match their schemas. Bodies from the PDF draft and from AT-08b's current agent still validate. 20 of 20 contract checks pass, 10 of them against the running console |
| Synapse's real catalogue | All 23 files, 2,583 cases, imported in 1.5 seconds; re-importing changes nothing. Types: 2,524 Playwright, 16 other automated, 43 manual |
| At Synapse's scale | I posted one result per test linked in Synapse (1,339 tests, 1,556 case IDs, every 37th failing) to exercise the screens. Coverage then shows 1,556 automated, 984 partial and 43 manual, the same counts as Synapse's own `synapse:build`. In Chrome, the cases screen is ready in about 0.2 s, a search takes 0.2 s, and the run page with 1,619 rows loads in 0.3 s. `docs/screens/coverage-synapse.png` shows this view; its pass and fail results are synthetic |
| Real AT-08b agent and SDK, unmodified | Fixed-commit Playwright run: 5 of 5 results matched their cases (was 0) and 5 of 5 files were stored (was 0). The command-mode run was accepted (was refused with 400). The SDK build report works. A branch run still fails inside the agent, which only accepts a hex commit (section 6, item 2) |

**Not checked here:**
- **Synapse's browser suite.** It hasn't been run through an agent; it needs a live DNIF tenant and the role logins.
- **Screenshot comparison with the real AT-08b agent.** It needs their change 1 (files sent with their test).
- **Running inside Bloo Tools.** That needs the repository (`docs/porting.md`).

**Acceptance criteria with the merged tool:**

| Criterion | Status |
|---|---|
| 1. API spec published and reviewed | v1.1 written, with the interop findings in section 6. AT-08b's lead still has to review it |
| 2. Two real apps, 20+ cases each, three types | One is ready: Synapse's DNIF catalogue imports as 2,583 cases of three types. The adapter's cases still have to be written or imported |
| 3. Schedule, agent, results, logs, diffs | Works end to end with the stub agent. The real AT-08b agent now reports results and logs; screenshot diffs need its change 1 |
| 4. A manual-check run in the UI | Yes, now with expected results on the checklist |
| 5. Access page, asset check, tests in CI | Asset check and tests pass locally. The Bloo Tools access page and CI wait for the repository |
| 6. Engineering lead confirms | Needs a person |
