# Test console (AT-08a), merged with Synapse

A Bloo Tools app where engineering manages tests per application under test: manual checks,
screenshot comparisons, Playwright and other automated tests; simple and comprehensive run
profiles with schedules; run history with results, logs, screenshots and diffs. It also serves
the reporting API that AT-08b's agents and SDK report to, and presents each CI build per
component — tested, untested, or a flagged **gap** (no tests, only skipped, failing, or change-line
coverage below 80%) — with each reported test linked to the agent run that executed it.

This version adds the strongest parts of Synapse, the DNIF Hypercloud QA workspace:

- **Case catalogue:** case IDs, pages, priorities, descriptions and expected results, imported
  from Synapse's `testcases/cases/*.yaml`.
- **Linking by case ID:** tests link to cases by the IDs they report (`qaTag('CS-001')`).
- **Coverage view:** automated, partial and manual cases by page, with each case's last result
  from any run.
- **Evidence per test:** what each test checked, with expected and actual values and
  screenshots, plus retries.
- **During a run:** live output, the site under test, and runs of selected test paths.

[docs/merge-plan.md](docs/merge-plan.md) compares the two tools against the requirements and
explains each decision.

It runs as a Cloudflare Worker with D1 and R2, written to move into the Bloo Tools repo
(see [docs/porting.md](docs/porting.md)).

## Run it locally

```sh
./start.sh             # http://127.0.0.1:8787/tests/   Ctrl+C stops it
PORT=8788 ./start.sh   # another port, for example next to the original test console
```

- **What `start.sh` does:** it uses the Node.js 22+ on your PATH, or the newest one unpacked in
  `~/.local/opt`. The first run installs the dependencies. Every start applies pending database
  migrations and runs `wrangler dev` on 127.0.0.1.
- **Access:** only this computer can open the console. You're signed in as `dev@localhost`; set
  `CONSOLE_USER` to change the name.
- **Data:** kept in `.wrangler/state`. Stop the console and delete that folder to start empty.
- **Schedules:** `wrangler dev` doesn't run cron triggers by itself, so `start.sh` calls the
  Worker's scheduled handler at the start of every minute.

To try it with the sample suite:

1. Add an application with a site address.
2. On **Cases and coverage**, import `examples/sample-tests/catalogue.yaml` (Synapse's format)
   and `examples/sample-tests/manual-checks.csv`.
3. Add a profile, then start the stub agent in a second terminal:

```sh
./start.sh agent
```

The stub agent works like this:

- **First time:** it registers with the console and saves the agent token in `.stub-agent-token`.
- **Each run it takes:** it polls pool `default`, runs Playwright in `--workdir`, and passes the
  run's site to the tests as `BASE_URL` and its test paths to Playwright. It streams output while
  the run goes, uploads attachments, and posts results with the case IDs and checks the tests
  recorded.
- **`--workdir`:** the default is `examples/sample-tests`. The stub doesn't clone the
  application's repository, so point `--workdir` at the right tests, for example
  `./start.sh agent --workdir ../Synapse/automation --pool dnif`. Add `--once` to take one run and
  exit.

To manage Synapse's own suite, import every file in `Synapse/testcases/cases/` into one
application. Its 2,583 cases import in a couple of seconds. To run it, point an agent at
`Synapse/automation`. Its tests read `BASE_URL` and the role logins from the agent machine's
environment; logins never pass through the console. That run hasn't been tried here, because it
needs a live DNIF tenant.

## Checks

`./check.sh` runs the first three together and locates a suitable Node.js itself, so it works even
when your shell's default `node` is older than 22 (`start.sh` does the same). The individual `npm`
scripts need Node.js 22+ on your PATH.

```sh
./check.sh             # typecheck + unit/API tests + asset check, with a Node it finds
npm run typecheck
npm test               # unit and API tests in the Workers runtime (D1, R2, cron)
npm run check:assets   # served page against asset-baseline.json
npm run e2e            # acceptance run in Chrome; needs the console running (./start.sh)
CONSOLE_URL=http://127.0.0.1:8788 npm run e2e   # against a console on another port
```

## Layout

| Path | What |
|---|---|
| `src/index.ts` | Worker entry: `/tests/api/*` → API, cron → `runScheduled`, everything else → static assets |
| `src/api/tests/routes/` | One file per route: 10 reporting API routes (`/v1/...`) and 46 console routes (`/console/...`) |
| `src/api/tests/services/` | Run lifecycle, case matching, coverage, catalogue and other imports, screenshot comparison, run creation |
| `src/api/tests/scheduled.ts` | Starts due schedules; ends timed-out, orphaned and unclaimed runs |
| `src/lib/` | HTTP and validation helpers, token auth, cron parser, PNG codec, pixel diff |
| `public/tests/` | The console UI (plain ES modules, no build step) |
| `migrations/` | D1 schema |
| `examples/sample-tests/` | Sample Playwright suite with `qaTag`-style case IDs and checks, plus a catalogue and a CSV |
| `docs/` | [Merge plan](docs/merge-plan.md), [reporting API](docs/reporting-api.md) and its [OpenAPI file](docs/reporting-api.openapi.yaml), [data model](docs/data-model.md), [porting](docs/porting.md), screenshots |

## Security notes

- **Tokens:** agent, build and registration tokens are random 32-byte values, and only SHA-256
  hashes are stored. Registration tokens work once and expire after 24 hours. Build tokens work
  for one application.
- **Sign-in and CSRF:** console calls need the Bloo Tools sign-in. The adapter in
  `src/lib/auth.ts` fails closed until it is wired in. Calls that change data also need the
  `X-Tests-Console` header, which blocks CSRF. Synapse's runner server accepted such cross-site
  requests.
- **Rate limiting:** unauthenticated agent registration (`POST /v1/agents/register`) is capped
  per IP at 10 attempts a minute, returning 429 with `Retry-After` when exceeded.
- **Uploaded files:** served with `nosniff`, `Content-Security-Policy: sandbox` and, except for
  raster images, as downloads. An uploaded HTML or SVG file therefore can't run script in the
  console.
- **Rendering:** the UI only sets text, never HTML, so names and logs from agents can't inject
  markup.
- **CSV export:** cells that a spreadsheet would run as a formula are prefixed with `'`.
- **Logins:** test logins stay on the agent machine. Unlike Synapse's run panel, the console
  never asks for or passes on passwords.
- **Limits:** PNG decoding caps pixels and inflated size before allocating memory. YAML parsing
  caps aliases.
