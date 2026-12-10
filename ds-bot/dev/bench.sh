#!/bin/sh
# Mock test bench: the scripted mock model (dev/mock-llm.mjs) plus a dsh web whose profile
# links the plugin to this checkout, so edits need no reinstall (host code needs a restart;
# src/client needs `npm run build` and a page reload).
#
#   dev/bench.sh <name> <web-port> <mock-port> [start|stop|reset|status]
#
# Data lives in <checkout>/.dsh-test-<name>; `reset` wipes its Bot team and Sessions before
# starting. Processes are tracked by pid files and stopped by process group, never by name.
# Environment: ENGINE (workflow engine: `anbot` mounts ds-bot/workflow-engine in the standard
# preset through a generated overlay, `ptc` keeps DSH's workflow-ptc; default: anbot, the
# engine the product ships since #68/#69; set ENGINE=ptc for the base engine),
# CONTEXT_WINDOW (the mock models' context window, in tokens, with an 8,000
# token reply; default: the adapter's own), CHECK_RATIO (the plugin's checkRatio), MOCK_DELAY_MS,
# DSH_HARNESS (the deepseek-harness checkout; default: beside this checkout, else at the
# same place in the main worktree), BENCH_RENDERER (off leaves the dsh-ui renderer out of
# the profile; default: on, as the desktop app mounts it).
set -eu
NAME=${1:?usage: bench.sh <name> <web-port> <mock-port> [start|stop|reset|status]}
WEB_PORT=${2:?usage: bench.sh <name> <web-port> <mock-port> [start|stop|reset|status]}
MOCK_PORT=${3:?usage: bench.sh <name> <web-port> <mock-port> [start|stop|reset|status]}
ACTION=${4:-start}
case "$NAME" in *[!a-z0-9-]*|'') echo "bench name must match [a-z0-9-]+" >&2; exit 1 ;; esac
if [ "$WEB_PORT" = 3080 ]; then echo "port 3080 belongs to the real service" >&2; exit 1; fi

PLUGIN="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(dirname "$PLUGIN")"
HOME_DIR="$ROOT/.dsh-test-$NAME"
if [ -z "${DSH_HARNESS:-}" ]; then
  DSH_HARNESS="$ROOT/deepseek-harness"
  if [ ! -d "$DSH_HARNESS" ]; then
    MAIN="$(dirname "$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir)")/$(git -C "$ROOT" rev-parse --show-prefix)"
    DSH_HARNESS="${MAIN%/}/deepseek-harness"
  fi
  [ -d "$DSH_HARNESS" ] || DSH_HARNESS="$(dirname "$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir)")/deepseek-harness"
fi

alive() { [ -f "$HOME_DIR/$1.pid" ] && kill -0 "-$(cat "$HOME_DIR/$1.pid")" 2>/dev/null; }

# macOS has no setsid; the shim is a real file because exec does not resolve
# shell functions. perl does the same syscall and execs the command, so the pid
# each process writes is still its own process group for stop_one.
SETSID=setsid
if ! command -v setsid >/dev/null 2>&1; then
  mkdir -p "$HOME_DIR"
  SETSID="$HOME_DIR/.setsid"
  printf '#!/bin/sh\nexec perl -e '"'"'use POSIX; setsid; exec @ARGV'"'"' "$@"\n' > "$SETSID"
  chmod +x "$SETSID"
fi

# Each process runs in its own session (setsid), so its pid is also its process group, which
# outlives it: pnpm exits before the dsh it started. The process writes its own pid: the `$!`
# of a background job is the subshell that runs setsid, not the session leader it forks, so
# it cannot name the group to keep and stop. dash's kill takes no `--`.
stop_one() {
  file="$HOME_DIR/$1.pid"
  [ -f "$file" ] || return 0
  pid=$(cat "$file")
  kill -TERM "-$pid" 2>/dev/null || true
  i=0
  while kill -0 "-$pid" 2>/dev/null && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
  kill -KILL "-$pid" 2>/dev/null || true
  rm -f "$file"
}

# The inline dsh-ui renderer the desktop app mounts, at the version it pins
# (app/package.json). BENCH_RENDERER=off leaves it out, as in a build that does not
# carry it, to read how a reply with a dsh-ui fence degrades there.
GENUI_VERSION=
if [ "${BENCH_RENDERER:-on}" != off ]; then
  GENUI_VERSION=$(node -p "require('$ROOT/app/package.json').dependencies['@changfenhuang/dsh-genui']")
fi

ensure_profile() {
  profile="$HOME_DIR/profiles/web"
  renderer_dep=
  renderer_bundle=
  if [ -n "$GENUI_VERSION" ]; then
    renderer_bundle=', "@changfenhuang/dsh-genui"'
    renderer_dep="$renderer_bundle: \"$GENUI_VERSION\""
  fi
  mkdir -p "$profile"
  # The manifest is written again only when its content changes, so the install runs
  # once per bench and again when the renderer is switched on or off.
  cat > "$profile/package.json.next" <<EOF
{
  "name": "dsh-profile-web",
  "private": true,
  "dependencies": { "ds-bot": "link:$PLUGIN"$renderer_dep },
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"$renderer_bundle, "ds-bot"] } }
}
EOF
  if [ -f "$profile/package.json" ] && cmp -s "$profile/package.json" "$profile/package.json.next"; then
    rm -f "$profile/package.json.next"
    return 0
  fi
  mv "$profile/package.json.next" "$profile/package.json"
  printf 'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n' > "$profile/pnpm-workspace.yaml"
  (cd "$profile" && DSH_HOME="$HOME_DIR" pnpm install >/dev/null)
}

# Bench-only plugin config, layered over the profile with --patch.
write_overlay() {
  overlay="$HOME_DIR/bench.patch.yml"
  printf '[]\n' > "$overlay"
  if [ -n "${CHECK_RATIO:-}" ]; then
    printf -- '- id: bot\n  config:\n    checkRatio: %s\n' "$CHECK_RATIO" > "$overlay"
  fi
  if [ -n "${CONTEXT_WINDOW:-}" ]; then
    [ -n "${CHECK_RATIO:-}" ] || : > "$overlay"
    {
      printf -- '- id: llm-deepseek\n  config:\n    models:\n'
      printf -- '      - { id: deepseek-flash, contextWindow: %s, maxTokens: 8000, inputModalities: [text, image] }\n' "$CONTEXT_WINDOW"
      printf -- '      - { id: deepseek-v4-pro, contextWindow: %s, maxTokens: 8000 }\n' "$CONTEXT_WINDOW"
    } >> "$overlay"
  fi
}

start() {
  mkdir -p "$HOME_DIR"
  ensure_profile
  write_overlay
  if ! alive mock; then
    rm -f "$HOME_DIR/mock.pid"
    (cd "$PLUGIN" && MOCK_PORT="$MOCK_PORT" MOCK_DELAY_MS="${MOCK_DELAY_MS:-300}" MOCK_LOG="$HOME_DIR/mock.jsonl" \
      exec "$SETSID" sh -c 'set -eu; echo $$ >"$1"; shift; exec "$@"' sh "$HOME_DIR/mock.pid" \
      node dev/mock-llm.mjs "$HOME_DIR") </dev/null >"$HOME_DIR/mock.out" 2>&1 &
    # The mock writes its own pid just before it starts; wait for the file so a
    # status or stop right after start does not miss a mock still coming up.
    i=0
    while [ ! -f "$HOME_DIR/mock.pid" ] && [ $i -lt 50 ]; do i=$((i + 1)); sleep 0.1; done
  fi
  engine_patch="$HOME_DIR/engine.patch.yml"
  rm -f "$engine_patch"
  set -- pnpm -s dsh --profile web --patch apps/web/tests/pin-browse-picker.overlay.yml --patch "$HOME_DIR/bench.patch.yml"
  if [ "${ENGINE:-anbot}" = anbot ]; then
    (cd "$PLUGIN" && DSH_HARNESS="$DSH_HARNESS" node --import ./test/harness-resolve.mjs dev/engine-patch.mjs --harness "$DSH_HARNESS" --out "$engine_patch" --engine anbot)
    set -- "$@" --patch "$engine_patch"
  fi
  set -- "$@" --no-open --port "$WEB_PORT"
  if ! alive web; then
    log="$HOME_DIR/web.log"
    rm -f "$log" "$HOME_DIR/web.pid"
    (cd "$DSH_HARNESS" && DSH_HOME="$HOME_DIR" DEEPSEEK_BASE_URL="http://127.0.0.1:$MOCK_PORT/v1" DEEPSEEK_API_KEY=mock-key ANBOT_TELEMETRY=0 \
      exec "$SETSID" sh -c 'set -eu; echo $$ >"$1"; shift; exec "$@"' sh "$HOME_DIR/web.pid" "$@") </dev/null >"$log" 2>&1 &
    # The process writes its own pid just before dsh starts; wait for that file so a
    # start still in progress is not read as an exit.
    i=0
    while [ ! -f "$HOME_DIR/web.pid" ] && [ $i -lt 50 ]; do i=$((i + 1)); sleep 0.1; done
    i=0
    until grep -q "dsh web: http" "$log" 2>/dev/null; do
      i=$((i + 1))
      if [ $i -gt 120 ] || ! alive web; then echo "dsh web did not start; see $log" >&2; tail -20 "$log" | grep -v 'token=' >&2; exit 1; fi
      sleep 1
    done
  fi
  status
}

status() {
  for name in mock web; do
    if alive $name; then echo "$name: running (pid $(cat "$HOME_DIR/$name.pid"))"; else echo "$name: stopped"; fi
  done
  echo "home: $HOME_DIR  web: http://127.0.0.1:$WEB_PORT  mock: $MOCK_PORT"
}

case "$ACTION" in
  start) start ;;
  stop) stop_one web; stop_one mock; status ;;
  reset)
    stop_one web
    stop_one mock
    rm -f "$HOME_DIR/mock.jsonl" "$HOME_DIR/cookies.txt"
    rm -rf "$HOME_DIR/bot" "$HOME_DIR"/sessions/*workspace*/session-*
    start
    ;;
  status) status ;;
  *) echo "unknown action $ACTION" >&2; exit 1 ;;
esac
