# Moving the test console into Bloo Tools

This project was built outside the Bloo Tools repository, which wasn't available. It is laid out
so it can move in with small, mechanical changes. Follow the repo's `CLAUDE.md` where it differs
from anything below.

## 1. Copy the code

| From here | To Bloo Tools | Notes |
|---|---|---|
| `src/api/tests/` | next to Shipboard's API domain | One route per file in `routes/`; `routes/index.ts` lists them. Rename `route()`/`Ctx` to the repo's route helper if it has one. |
| `src/lib/` | the repo's shared helpers | Reuse the repo's JSON/error helpers if they already exist; keep `png.ts`, `diff.ts`, `cron.ts`. |
| `package.json` dependency `yaml` | the repo's dependencies | Used by the catalogue import (Synapse's YAML case files). |
| `public/tests/` | the served-pages directory | Plain ES modules and CSS; no build step, no inline script. |
| `migrations/0001_test_console.sql`, `0002_fixes.sql`, `0003_build_coverage.sql` | `migrations/<next number>_test_console.sql`, `<next number + 1>_fixes.sql`, `<next number + 2>_build_coverage.sql` | Copy all three and keep their order. 0002 and 0003 only `ALTER` or add to what 0001 creates (`poll_token`, `branch`, `tc_rate_limits`, and the `changed_lines`, `covered_lines` and `changed_files` columns), so skipping them causes runtime SQL errors. Tables are prefixed `tc_`. |
| `docs/data-model.md` | a section of `docs/data-model.md` | |
| `docs/reporting-api.md`, `.openapi.yaml` | `docs/` | The published contract for AT-08b. |
| `test/`, `e2e/`, `scripts/` | the repo's test and script folders | |

## 2. Wire it into the Worker

1. **Route the API.** In the Worker's `fetch`, send `/tests/api/*` to `handleApi(request, env, ctx)`
   from `src/api/tests/router.ts`. `API_BASE` there is `/tests/api`.
2. **Bindings.** The code uses `env.DB` (D1) and `env.BUCKET` (R2). Rename them to the repo's
   bindings, or add the R2 bucket if the repo has none.
3. **Cron.** From the Worker's `scheduled` handler call
   `runScheduled(env, new Date(controller.scheduledTime))` every minute. Add `"* * * * *"` to
   the triggers if no minute cron exists.

## 3. Access

1. **Register the app** in `APPS` in `worker/access.js`, written like Shipboard's entry, for the
   page at `/tests/`. The access page then controls who sees the console.
2. **Console sign-in.** Replace `blooToolsUser()` in `src/lib/auth.ts` with the session lookup that
   `worker/access.js` already does. Until then every console call returns 401 (it fails closed).
   `DEV_CONSOLE_USER` only works on `localhost`, `127.0.0.1` and test hosts; leave it unset in
   production.
3. **Let agents and CI through without the browser sign-in.** These paths must not redirect to
   `/login`; they check bearer tokens themselves and answer JSON:
   - `POST /tests/api/v1/agents/register`
   - `GET /tests/api/v1/agents/runs/next`
   - `POST /tests/api/v1/agents/heartbeat`
   - `POST /tests/api/v1/runs/*` (results and artifacts)
   - `POST /tests/api/v1/builds`
   - `POST /tests/api/v1/profiles/*/runs` (CI trigger; checks a build token itself)

   Every other `/tests/api/...` call (including `GET /v1/agents`, `POST /v1/agents/*/revoke`
   and `GET /v1/builds/*`) needs the Bloo Tools sign-in and the access page's permission.

## 4. Asset check and tests

- Add the files in `public/tests/` to the repo's asset-check baseline.
  `scripts/check-assets.mjs` and `asset-baseline.json` stand in for it here and can be dropped.
- Add `test/*.test.ts` to the repo's Vitest setup (they use `@cloudflare/vitest-plugin` and apply
  the migrations first) and make sure they run in CI.
- `e2e/acceptance.spec.ts` drives the console in Chrome against `wrangler dev` and the stub agent.

## 5. Release

1. **Create the D1 database and set its id.** `wrangler d1 create <database>` prints a
   `database_id`; put it in the Worker config, replacing the standalone placeholder
   `00000000-0000-0000-0000-000000000000` in `wrangler.jsonc`.
2. **Renumber the migrations.** Rename `0001_test_console.sql`, `0002_fixes.sql` and
   `0003_build_coverage.sql` to the repo's next three migration numbers, in that order. 0002 and 0003
   alter tables that 0001 creates, so they must sort after it. Then run
   `wrangler d1 migrations apply <database> --remote`, and confirm it lists all three as applied.
3. Deploy the Worker.
4. Publish `docs/reporting-api.md` and send it to AT-08b's lead for review (acceptance criterion 1).
5. Create a registration token on the Agents page for AT-08b, or run `scripts/stub-agent.mjs` as the
   stand-in agent (acceptance criterion 3).
