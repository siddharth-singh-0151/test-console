-- Follow-up schema for the fix.txt backend fixes. Kept separate from 0001 so a database already
-- migrated under 0001 (local dev, or a deployment) picks these up without a reset or data loss.

-- Idempotency key for GET /v1/agents/runs/next: a retried poll replays its assignment (fix #3).
ALTER TABLE tc_runs ADD COLUMN poll_token TEXT;

-- Optional branch a build was produced for (fix #17).
ALTER TABLE tc_builds ADD COLUMN branch TEXT;

-- Fixed-window rate-limit counters, keyed per caller and action, for example register:<ip> (fix #8).
-- Each row is rewritten when its window rolls over, so the table stays about as large as active callers.
CREATE TABLE tc_rate_limits (
  bucket       TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,  -- epoch ms of the current window's start
  count        INTEGER NOT NULL
);
