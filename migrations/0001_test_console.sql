-- AT-08a test console. Renumber this file to the next migration number when it moves into
-- the Bloo Tools repo. Documented in docs/data-model.md. Times are ISO 8601 UTC strings.
-- Tables are prefixed tc_ so they can share a D1 database with other Bloo Tools apps.

-- Applications under test.
CREATE TABLE tc_applications (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  repo_url    TEXT NOT NULL DEFAULT '',  -- repository the agent clones for automated runs
  default_ref TEXT,                      -- branch to test; NULL means the repository default
  owner       TEXT NOT NULL DEFAULT '',
  target_url  TEXT,                      -- site under test; agents pass it to tests as BASE_URL
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- Test cases. Results find their case by ref (the case ID tests report, for example with
-- Synapse's qaTag('CS-001')) or by key: "file › title path" for Playwright, the name the runner
-- reports for other automated tests. Manual checks need neither.
CREATE TABLE tc_cases (
  id              TEXT PRIMARY KEY,
  application_id  TEXT NOT NULL REFERENCES tc_applications(id) ON DELETE CASCADE,
  type            TEXT NOT NULL CHECK (type IN ('manual', 'screenshot', 'playwright', 'automated')),
  ref             TEXT,                         -- case ID, for example CS-001
  title           TEXT NOT NULL,
  key             TEXT,
  feature         TEXT NOT NULL DEFAULT '',     -- page or feature the case belongs to
  priority        TEXT CHECK (priority IS NULL OR priority IN ('P0', 'P1', 'P2')),
  description     TEXT NOT NULL DEFAULT '',
  steps           TEXT NOT NULL DEFAULT '',     -- the steps a person (or the test) follows
  expected        TEXT NOT NULL DEFAULT '',     -- the expected result
  script_ref      TEXT NOT NULL DEFAULT '',     -- for example "login.spec.ts:12"
  tags            TEXT NOT NULL DEFAULT '[]',   -- JSON array of strings, for example ["smoke","component:auth"]
  source          TEXT NOT NULL DEFAULT 'console' CHECK (source IN ('console', 'playwright', 'csv', 'catalogue')),
  -- Coverage, kept up to date as results arrive.
  linked_at       TEXT,                         -- first time an agent result matched this case
  last_status     TEXT CHECK (last_status IS NULL OR last_status IN ('passed', 'failed', 'skipped')),
  last_run_id     TEXT,
  last_result_at  TEXT,
  -- Screenshot comparison (type = 'screenshot').
  screenshot_name TEXT,
  diff_threshold  REAL CHECK (diff_threshold IS NULL OR (diff_threshold >= 0 AND diff_threshold <= 1)),
  baseline_key    TEXT,                         -- R2 key of the approved baseline PNG
  baseline_width  INTEGER,
  baseline_height INTEGER,
  baseline_by     TEXT,
  baseline_at     TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  UNIQUE (application_id, key),
  UNIQUE (application_id, ref)
);
CREATE INDEX tc_cases_app ON tc_cases (application_id, type);
CREATE INDEX tc_cases_feature ON tc_cases (application_id, feature);

-- Run profiles. simple runs a subset: the cases tagged with tag (default smoke) and/or the
-- test paths listed in paths; comprehensive runs everything.
CREATE TABLE tc_profiles (
  id              TEXT PRIMARY KEY,
  application_id  TEXT NOT NULL REFERENCES tc_applications(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('simple', 'comprehensive')),
  tag             TEXT,
  mode            TEXT NOT NULL CHECK (mode IN ('playwright', 'command')),
  command         TEXT,
  paths           TEXT NOT NULL DEFAULT '[]',   -- JSON array of test files or folders
  timeout_minutes INTEGER NOT NULL DEFAULT 60 CHECK (timeout_minutes BETWEEN 1 AND 1440),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  UNIQUE (application_id, name),
  CHECK (kind = 'comprehensive' OR tag IS NOT NULL OR paths != '[]'),
  CHECK (mode = 'playwright' OR command IS NOT NULL)
);

-- Schedules: a 5-field cron expression in UTC and the agent pool that runs it.
CREATE TABLE tc_schedules (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES tc_profiles(id) ON DELETE CASCADE,
  cron        TEXT NOT NULL,
  pool        TEXT NOT NULL DEFAULT 'default',
  ref         TEXT,                 -- branch; NULL means the application's default_ref
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  next_run_at TEXT,                 -- next due minute; NULL when disabled
  last_run_at TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX tc_schedules_due ON tc_schedules (enabled, next_run_at);

-- Agents (AT-08b). Only token hashes are stored.
CREATE TABLE tc_agents (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  os              TEXT NOT NULL CHECK (os IN ('linux', 'macos', 'windows', 'cloud')),
  pool            TEXT NOT NULL,
  token_hash      TEXT NOT NULL UNIQUE,
  reported_status TEXT CHECK (reported_status IN ('idle', 'running')),
  last_seen_at    TEXT,
  revoked_at      TEXT,
  revoked_by      TEXT,
  created_at      TEXT NOT NULL
);

-- One-time registration tokens for new agents.
CREATE TABLE tc_registration_tokens (
  id               TEXT PRIMARY KEY,
  token_hash       TEXT NOT NULL UNIQUE,
  note             TEXT NOT NULL DEFAULT '',
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  expires_at       TEXT NOT NULL,
  used_at          TEXT,
  used_by_agent_id TEXT
);

-- Build tokens: one per CI project, scoped to one application.
CREATE TABLE tc_build_tokens (
  id             TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES tc_applications(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  token_hash     TEXT NOT NULL UNIQUE,
  created_by     TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  last_used_at   TEXT,
  revoked_at     TEXT
);

-- Runs. kind = agent runs automated cases on an agent; kind = manual is a person's checklist.
-- What to run is copied from the profile when the run is created, so later edits don't
-- rewrite history.
CREATE TABLE tc_runs (
  id              TEXT PRIMARY KEY,
  application_id  TEXT NOT NULL REFERENCES tc_applications(id) ON DELETE CASCADE,
  profile_id      TEXT REFERENCES tc_profiles(id) ON DELETE SET NULL,
  profile_name    TEXT NOT NULL DEFAULT '',
  schedule_id     TEXT REFERENCES tc_schedules(id) ON DELETE SET NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('agent', 'manual')),
  trigger         TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual')),
  triggered_by    TEXT,
  status          TEXT NOT NULL CHECK (status IN ('queued', 'running', 'passed', 'failed', 'skipped', 'error')),
  status_reason   TEXT,
  pool            TEXT,
  agent_id        TEXT REFERENCES tc_agents(id) ON DELETE SET NULL,
  repo_url        TEXT,
  ref             TEXT,
  commit_sha      TEXT,
  mode            TEXT CHECK (mode IS NULL OR mode IN ('playwright', 'command')),
  command         TEXT,
  grep            TEXT,
  paths           TEXT NOT NULL DEFAULT '[]',
  target_url      TEXT,
  build_id        TEXT,
  timeout_minutes INTEGER,
  reported_status TEXT,             -- the agent's own status, before the console's checks
  tested_commit   TEXT,
  log_key         TEXT,             -- R2 key of the run log
  test_logs_key   TEXT,             -- R2 key of the per-test logs (JSON object by result id)
  live_log        TEXT,             -- the last 64 KB of output the agent streamed while running
  live_log_at     TEXT,
  created_at      TEXT NOT NULL,
  assigned_at     TEXT,
  started_at      TEXT,
  finished_at     TEXT,
  results_at      TEXT,             -- when results were accepted (final after this)
  results_claim   TEXT              -- random id of the results call that won; makes retries safe
);
CREATE INDEX tc_runs_queue ON tc_runs (status, pool, created_at);
CREATE INDEX tc_runs_app ON tc_runs (application_id, created_at);
CREATE INDEX tc_runs_agent ON tc_runs (agent_id, status);

-- Results per case (and per reported test that matches no case: case_id IS NULL).
CREATE TABLE tc_results (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL REFERENCES tc_runs(id) ON DELETE CASCADE,
  case_id         TEXT REFERENCES tc_cases(id) ON DELETE SET NULL,
  case_type       TEXT,
  case_ref        TEXT,             -- the case ID this result was linked by, if any
  unknown_ids     TEXT,             -- JSON array of case IDs the test reported that match no case
  name            TEXT NOT NULL,
  file            TEXT NOT NULL DEFAULT '',
  project         TEXT NOT NULL DEFAULT '',
  component       TEXT,
  status          TEXT NOT NULL CHECK (status IN ('pending', 'passed', 'failed', 'skipped')),
  reason          TEXT,             -- why the console changed or set the status
  reported_status TEXT,             -- the status the agent sent
  duration_ms     INTEGER,
  error           TEXT,
  checks          TEXT,             -- JSON array of {claim, expected, actual, pass, file}
  retries         INTEGER NOT NULL DEFAULT 0,
  has_log         INTEGER NOT NULL DEFAULT 0,
  notes           TEXT,             -- manual checks
  checked_by      TEXT,
  checked_at      TEXT,
  position        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX tc_results_run ON tc_results (run_id, position);
CREATE INDEX tc_results_case ON tc_results (case_id);

-- Files uploaded for a run. Empty test_* means the file belongs to the run, not a test.
CREATE TABLE tc_artifacts (
  id             TEXT PRIMARY KEY,
  run_id         TEXT NOT NULL REFERENCES tc_runs(id) ON DELETE CASCADE,
  result_id      TEXT REFERENCES tc_results(id) ON DELETE CASCADE, -- manual checks link directly
  name           TEXT NOT NULL,
  test_name      TEXT NOT NULL DEFAULT '',
  test_file      TEXT NOT NULL DEFAULT '',
  test_project   TEXT NOT NULL DEFAULT '',
  content_type   TEXT NOT NULL,
  size           INTEGER NOT NULL,
  r2_key         TEXT NOT NULL,
  -- Set when this file is a screenshot-comparison case's screenshot.
  case_id        TEXT REFERENCES tc_cases(id) ON DELETE SET NULL,
  compare_status TEXT CHECK (compare_status IS NULL OR compare_status IN
                   ('match', 'differs', 'no_baseline', 'size_mismatch', 'too_large', 'invalid')),
  diff_ratio     REAL,
  diff_key       TEXT,
  width          INTEGER,
  height         INTEGER,
  created_at     TEXT NOT NULL,
  UNIQUE (run_id, test_file, test_name, test_project, name)
);
CREATE INDEX tc_artifacts_case ON tc_artifacts (run_id, case_id);

-- Build reports from the AT-08b SDK.
CREATE TABLE tc_builds (
  application_id TEXT NOT NULL REFERENCES tc_applications(id) ON DELETE CASCADE,
  build_id       TEXT NOT NULL,
  commit_sha     TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  PRIMARY KEY (application_id, build_id)
);

CREATE TABLE tc_build_components (
  application_id TEXT NOT NULL,
  build_id       TEXT NOT NULL,
  name           TEXT NOT NULL,
  changed        INTEGER NOT NULL CHECK (changed IN (0, 1)),
  tests          TEXT NOT NULL DEFAULT '[]',  -- JSON array of {name, status}
  updated_at     TEXT NOT NULL,
  PRIMARY KEY (application_id, build_id, name),
  FOREIGN KEY (application_id, build_id) REFERENCES tc_builds (application_id, build_id) ON DELETE CASCADE
);
