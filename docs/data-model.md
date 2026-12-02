# Test console data model (AT-08a)

This section belongs in the Bloo Tools `docs/data-model.md`. The tables come from
`migrations/0001_test_console.sql`, which takes the next free migration number when it moves into
the repo. All tables start with `tc_` so they can share the Bloo Tools D1 database. Times are
ISO 8601 UTC strings ending in `Z`. Ids are opaque strings with a readable prefix (`app_`,
`case_`, `run_`, …).

## Tables

| Table | One row per | Key columns |
|---|---|---|
| `tc_applications` | application under test | `name` (unique), `repo_url` (the repository agents clone), `default_ref`, `owner`, `target_url` (site under test, sent to agents as `baseUrl`) |
| `tc_cases` | test case | `type`: `manual`, `screenshot`, `playwright` or `automated`; `ref` (case ID, for example `CS-001`); `title`; `key`; `feature` (page); `priority` (`P0`–`P2`); `description`; `steps`; `expected`; `script_ref`; `tags` (JSON array); `source` (`console`, `playwright`, `csv` or `catalogue`); coverage and screenshot fields below |
| `tc_profiles` | run profile | `kind`: `simple` (cases tagged `tag`, default `smoke`, and/or the tests in `paths`) or `comprehensive` (all cases); `mode`: `playwright` or `command`; `command`; `paths` (JSON array of test files or folders); `timeout_minutes` |
| `tc_schedules` | schedule of a profile | `cron` (5 fields, UTC), `pool`, `ref`, `enabled`, `next_run_at`, `last_run_at` |
| `tc_agents` | AT-08b agent | `name`, `os`, `pool`, `token_hash`, `last_seen_at`, `revoked_at` |
| `tc_registration_tokens` | one-time agent registration token | `token_hash`, `expires_at` (24 h), `used_at`, `used_by_agent_id` |
| `tc_build_tokens` | CI build token | `application_id` (its only scope), `token_hash`, `revoked_at` |
| `tc_runs` | run | `kind`: `agent` or `manual`; `trigger`: `schedule` or `manual`; `status`; what to run copied from the profile (`mode`, `command`, `grep`, `paths`, `repo_url`, `ref`, `commit_sha`, `target_url`, `timeout_minutes`); `agent_id`; `build_id`; `live_log` (newest 64 KB the agent streamed); times `created_at`, `assigned_at`, `started_at`, `finished_at`, `results_at` |
| `tc_results` | result of one case (or one reported test) in a run | `case_id` (null for tests not in the catalogue), `case_ref` (the case ID it was linked by), `unknown_ids` (reported IDs that match no case), `name`, `file`, `project`, `component`, `status`, `reason`, `reported_status`, `duration_ms` (null if not sent), `error`, `checks` (JSON array of claims), `retries`, `notes`, `checked_by` |
| `tc_artifacts` | file uploaded for a run | link to a test (`test_name`, `test_file`, `test_project`) or to a manual result (`result_id`); `r2_key`; comparison fields below |
| `tc_builds` | build reported by the AT-08b SDK | primary key (`application_id`, `build_id`), `commit_sha` |
| `tc_build_components` | component of a build | `changed`, `tests` (JSON array of `{name, status}`) |

Only SHA-256 hashes of tokens are stored. The console shows a token once, when it's created.

## Rules the data encodes

- **Case ID and key.** Agent results find their case by case ID first: a test that reports
  `caseIds` (Synapse's `qaTag('CS-001')`) links to each of those cases, one result row per case.
  Otherwise by `key`: `"<file> › <title path>"` for Playwright (set by the Playwright import), or
  the name the runner reports for other automated tests. `(application_id, ref)` and
  `(application_id, key)` are unique. An automated case needs a key or a case ID. Catalogue
  re-imports match by case ID; CSV re-imports match manual checks without a case ID by title.
- **Coverage.** `linked_at` is set the first time an agent result links to a case; the case then
  counts as automated, whatever its type (as in Synapse). Without it, a manual check is manual
  and an automated case is partial. `last_status`, `last_run_id` and `last_result_at` hold the
  case's combined result (failed beats passed beats skipped) from its newest finished run; an
  older run that changes later (a baseline approval, a late screenshot) never replaces it.
- **Screenshot comparison.** A `screenshot` case has `screenshot_name` (default
  `screenshot.png`), `diff_threshold` (share of pixels allowed to differ, default 0.001) and an
  approved baseline (`baseline_key`, size, `baseline_by`, `baseline_at`). When an agent uploads
  that file for the case's test, `tc_artifacts.compare_status` becomes `match`, `differs`,
  `no_baseline`, `size_mismatch`, `too_large` or `invalid`, with `diff_ratio` and `diff_key`.
- **Run status.** `queued` → `running` → `passed`, `failed`, `skipped` or `error`. The console
  works out the final status from the agent's status and the case results. `status_reason`
  explains an `error`, for example `no results within 60 minutes`.
- **History is kept.** Runs copy what they ran from their profile. Deleting a case or profile
  leaves past results in place (`case_id` and `profile_id` become null). Deleting an application
  deletes everything that belongs to it, including its R2 files.

## R2 layout (prefix `tests/`)

| Key | Contents |
|---|---|
| `tests/runs/<runId>/<claim>/run.log` | run log (last 5 MB, ANSI codes removed) |
| `tests/runs/<runId>/<claim>/test-logs.json` | per-test logs, `{ "<resultId>": "<log>" }`; a test linked to several cases stores its log once and the other rows point to it |
| `tests/runs/<runId>/files/<slot>/<name>` | file uploaded by an agent; `slot` is a hash of test, file, project and name |
| `tests/runs/<runId>/files/<slot>/diff.png` | difference image of a comparison screenshot |
| `tests/runs/<runId>/manual/<resultId>/<fileId>/<name>` | screenshot a person attached to a manual check |
| `tests/baselines/<caseId>/<id>.png` | approved baseline of a screenshot case |
