#!/usr/bin/env bash
# Runs the AT-08a test console on this computer.
#
#   ./start.sh          start the console at http://127.0.0.1:8787/tests/ (Ctrl+C stops it)
#   ./start.sh agent    run the stub agent against it, in a second terminal
#   ./start.sh help     show this help
#
# Settings (environment variables):
#   PORT=8787                  port to listen on; only this computer can connect
#   CONSOLE_USER=dev@localhost  the name the console shows for you
#
# `./start.sh agent` passes its options to scripts/stub-agent.mjs, with these defaults:
# --base <this console>, --workdir examples/sample-tests, --token-file .stub-agent-token.
# Without a saved agent token it registers with a new registration token from this console.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-8787}"
CONSOLE_USER="${CONSOLE_USER:-dev@localhost}"
ORIGIN="http://127.0.0.1:${PORT}"
API="${ORIGIN}/tests/api"
TOKEN_FILE="${ROOT}/.stub-agent-token"

die() { printf 'start.sh: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Usage:
  ./start.sh          start the test console at http://127.0.0.1:8787/tests/ (Ctrl+C stops it)
  ./start.sh agent    run the stub agent against it, in a second terminal
  ./start.sh help     show this help

Environment: PORT (default 8787), CONSOLE_USER (default dev@localhost).
Agent options go to scripts/stub-agent.mjs, for example:
  ./start.sh agent --workdir ../app-tests --pool linux
EOF
}

node_ok() { node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null; }

# Uses the Node.js on PATH, or the newest one unpacked in ~/.local/opt or other local paths.
find_node() {
  if command -v node >/dev/null 2>&1 && node_ok; then return 0; fi
  local bin
  bin="$(ls -d "$HOME"/.local/opt/node-v*/bin 2>/dev/null | sort -V | tail -n 1 || true)"
  [[ -n "$bin" && -x "$bin/node" ]] && export PATH="$bin:$PATH"
  if ! (command -v node >/dev/null 2>&1 && node_ok); then
    for candidate in /tmp/node-bin "$HOME"/.local/lib/python3.10/site-packages/playwright/driver /home/linuxbrew/.linuxbrew/bin; do
      if [[ -x "$candidate/node" ]]; then
        export PATH="$candidate:$PATH"
        if node_ok; then return 0; fi
      fi
    done
  fi
  command -v node >/dev/null 2>&1 && node_ok ||
    die "needs Node.js 22 or later. Install it (for example: brew install node) and run this again."
}

console_running() { curl -fsS -m 2 -o /dev/null "${API}/console/me" 2>/dev/null; }
port_in_use() { curl -s -m 2 -o /dev/null "${ORIGIN}/" 2>/dev/null; }

banner() {
  cat <<EOF

  Test console:  ${ORIGIN}/tests/
  Signed in as ${CONSOLE_USER}. Only this computer can open it.
  Data is kept in .wrangler/state between restarts.
  start.sh runs due schedules every minute, so wrangler's warning above about
  scheduled Workers doesn't apply.
  For agent runs, start the stub agent in another terminal:  ./start.sh agent
  Press Ctrl+C to stop.

EOF
}

start_console() {
  cd "$ROOT"
  if console_running; then
    echo "The test console is already running: ${ORIGIN}/tests/"
    exit 0
  fi
  port_in_use && die "port ${PORT} is in use by another program. Pick another port, for example: PORT=8790 ./start.sh"
  find_node
  if [[ ! -f node_modules/wrangler/bin/wrangler.js ]]; then
    echo "Installing dependencies (first run only)…"
    npm ci --no-audit --no-fund
  fi
  echo "Preparing the local database…"
  local out
  if ! out="$(CI=true node node_modules/wrangler/bin/wrangler.js d1 migrations apply DB --local </dev/null 2>&1)"; then
    printf '%s\n' "$out" >&2
    die "could not prepare the local database"
  fi

  # wrangler dev doesn't run cron triggers by itself. This helper waits for the server, prints
  # how to use it, then calls the Worker's scheduled handler at the start of every minute, as the
  # "* * * * *" trigger does on Cloudflare. It stops when wrangler stops.
  local main=$$
  (
    set +e
    for _ in $(seq 1 240); do
      kill -0 "$main" 2>/dev/null || exit 0
      console_running && break
      sleep 0.5
    done
    console_running && banner
    next=$(( ($(date +%s) / 60 + 1) * 60 + 1 ))
    while kill -0 "$main" 2>/dev/null; do
      if (( $(date +%s) >= next )); then
        curl -fsS -m 50 -o /dev/null "${ORIGIN}/cdn-cgi/local/scheduled?cron=*+*+*+*+*" 2>/dev/null
        next=$(( ($(date +%s) / 60 + 1) * 60 + 1 ))
      fi
      sleep 1
    done
  ) &

  # exec: wrangler takes over this process, so Ctrl+C and kill reach it directly.
  exec node node_modules/wrangler/bin/wrangler.js dev --ip 127.0.0.1 --port "$PORT" \
    --var "DEV_CONSOLE_USER:${CONSOLE_USER}"
}

# 0 if the saved agent token still works with this console (local data may have been reset).
token_works() {
  local code
  code="$(printf 'header = "Authorization: Bearer %s"\n' "$(cat "$TOKEN_FILE")" |
    curl -s -m 5 -o /dev/null -w '%{http_code}' --config - -X POST -H 'Content-Type: application/json' \
      -d '{"status":"idle"}' "${API}/v1/agents/heartbeat" || true)"
  [[ "$code" != 401 && "$code" != 403 ]]
}

new_registration_token() {
  curl -fsS -m 10 -X POST -H 'X-Tests-Console: 1' -H 'Content-Type: application/json' \
    -d '{"note":"stub agent started with ./start.sh agent"}' "${API}/console/registration-tokens" |
    node -e 'let s="";process.stdin.on("data",(d)=>(s+=d)).on("end",()=>process.stdout.write(JSON.parse(s).registrationToken))'
}

run_agent() {
  find_node
  local a has_base="" has_workdir="" has_token_file="" has_reg="" reg
  local args=()
  for a in "$@"; do
    case "$a" in
      --base|--base=*) has_base=1 ;;
      --workdir|--workdir=*) has_workdir=1 ;;
      --token-file|--token-file=*) has_token_file=1 ;;
      --registration-token|--registration-token=*) has_reg=1 ;;
    esac
  done
  if [[ -z "$has_base" ]]; then
    console_running || die "the test console isn't running at ${ORIGIN}/tests/. Start it first with: ./start.sh"
    args+=(--base "$API")
  fi
  [[ -n "$has_workdir" ]] || args+=(--workdir "${ROOT}/examples/sample-tests")
  if [[ -z "$has_token_file" ]]; then
    args+=(--token-file "$TOKEN_FILE")
    if [[ -z "$has_reg" ]]; then
      if [[ -s "$TOKEN_FILE" && -z "$has_base" ]] && ! token_works; then
        echo "The saved stub agent token doesn't work with this console (its data was reset). Registering again."
        rm -f "$TOKEN_FILE"
      fi
      if [[ ! -s "$TOKEN_FILE" ]]; then
        [[ -z "$has_base" ]] || die "pass --registration-token (create one on the console's Agents page)"
        reg="$(new_registration_token)" || die "could not create a registration token"
        args+=(--registration-token "$reg")
      fi
    fi
  fi
  exec node "${ROOT}/scripts/stub-agent.mjs" "${args[@]}" "$@"
}

case "${1:-}" in
  ""|console) start_console ;;
  agent) shift; run_agent "$@" ;;
  help|-h|--help) usage ;;
  *) usage >&2; exit 2 ;;
esac
