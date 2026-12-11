import { applyD1Migrations, env } from "cloudflare:test";
import { beforeEach } from "vitest";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Rate-limit counters are keyed per caller (IP), not per test. When tests share storage this would
// let one test's registrations trip another's limit, so clear the table before each test.
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM tc_rate_limits").run();
});
