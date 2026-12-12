#!/bin/bash
set -euo pipefail
set +x
umask 077

test "${GITHUB_ACTIONS:-}" = true
test "${GITHUB_EVENT_NAME:-}" = workflow_dispatch
test "${GITHUB_REPOSITORY:-}" = alexandrevrabandonada-oss/comunvrabandonada
test "${GITHUB_REF:-}" = refs/heads/comun-r1-lab-20261212
test "${COMUN_R1_DISPOSABLE:-}" = 1
test "${COMUN_R1_STACK_BACKEND:-}" = docker
test "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" = unix:///var/run/docker.sock
for name in SUPABASE_ACCESS_TOKEN SUPABASE_PROJECT_REF SUPABASE_DB_URL SUPABASE_SERVICE_ROLE_KEY NEXT_PUBLIC_SUPABASE_URL COMUN_COLLECTIVE_ACTIONS_DATABASE_URL; do
  if [[ -n ${!name:-} ]]; then echo COMUN_R1_REMOTE_ENV_REFUSED; exit 1; fi
done

repo=$(pwd -P)
sha=$(git rev-parse HEAD)
test "$sha" = "${GITHUB_SHA:-}"
lab=$(mktemp -d "$RUNNER_TEMP/comun-r1-XXXXXXXX")
project=COMUM_VR_ABANDONADA
db="supabase_db_$project"
runtime_pid=
stack_owned=0
stop_runtime() {
  if [[ -n $runtime_pid ]]; then
    kill -TERM -- "-$runtime_pid" 2>/dev/null || true
    wait "$runtime_pid" 2>/dev/null || true
    runtime_pid=
  fi
}
cleanup() {
  stop_runtime
  if (( stack_owned )); then
    supabase stop --project-id "$project" --no-backup > "$lab/stop.private.log" 2>&1 || true
  fi
}
trap cleanup EXIT
if docker container inspect "$db" >/dev/null 2>&1; then echo COMUN_R1_DB_ALREADY_PRESENT; exit 1; fi

git worktree add --detach "$lab/next" a9b40c63ab448dbb2f383a308d199fa9cc769248
git worktree add --detach "$lab/workerd" "$sha"
npm ci --no-audit --no-fund
npm --prefix "$lab/next" ci --no-audit --no-fund
ln -s "$repo/node_modules" "$lab/workerd/node_modules"
node node_modules/@playwright/test/cli.js install --with-deps chromium
stack_owned=1
if ! supabase start > "$lab/start.private.log" 2>&1; then echo COMUN_R1_SUPABASE_START_FAILED; exit 1; fi
node scripts/r1/service-readiness.mjs
# The legacy Next helper preserves inherited values but does not create this URL.
# Resolve it from the verified local stack; never use or print a remote DSN.
# Assignment is separate from export so a failed resolver stops the job.
COMUN_COLLECTIVE_ACTIONS_DATABASE_URL="$(node --input-type=module -e 'import {readR1Stack} from "./scripts/r1/stack-context.mjs"; process.stdout.write(readR1Stack(process.env).status.DB_URL)')"
test -n "$COMUN_COLLECTIVE_ACTIONS_DATABASE_URL"
export COMUN_COLLECTIVE_ACTIONS_DATABASE_URL

snapshot() {
  test "$(docker container inspect --format '{{.Name}}' "$db")" = "/$db"
  docker exec -i "$db" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d postgres \
    < scripts/r1/fixture-cleanup-snapshot.sql > "$1"
}

overall=0
for runtime in next workerd; do
  target="$lab/$runtime"
  helper="$target/scripts/comun-local-env.mjs"
  unset COMUN_R1_WORKERD_LOCAL
  if [[ $runtime = next ]]; then
    build=(npm run build)
    launch=(node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3017)
    artifact=.next/BUILD_ID
  else
    export COMUN_R1_WORKERD_LOCAL=1
    (cd "$target" && node scripts/copy-maplibre-worker.mjs)
    build=(npm run build:vinext)
    launch=(node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 3017 --strictPort)
    artifact=.cloudflare/output/v1/workers/default/bundle/index.js
  fi
  if ! (cd "$target" && node "$helper" run "${build[@]}") > "$lab/$runtime.build.private.log" 2>&1; then
    printf 'COMUN_R1_BUILD_FAILED runtime=%s\n' "$runtime"
    overall=1
    continue
  fi
  printf 'runtime=%s sha=%s artifact=' "$runtime" "$(git -C "$target" rev-parse HEAD)"
  sha256sum "$target/$artifact" | cut -d ' ' -f 1
  snapshot "$lab/$runtime.before.json"
  (cd "$target" && exec setsid node "$helper" run "${launch[@]}") > "$lab/$runtime.server.private.log" 2>&1 &
  runtime_pid=$!
  ready=0
  for attempt in {1..40}; do
    if ! kill -0 "$runtime_pid" 2>/dev/null; then break; fi
    if curl --silent --fail --max-time 2 --output /dev/null http://127.0.0.1:3017/api/comun/quality-status; then ready=1; break; fi
    sleep 1
  done
  if (( ! ready )); then
    printf 'COMUN_R1_SERVER_UNAVAILABLE runtime=%s\n' "$runtime"
    stop_runtime
    snapshot "$lab/$runtime.after.json"
    node scripts/r1/compare-fixture-snapshots.mjs "$lab/$runtime.before.json" "$lab/$runtime.after.json"
    overall=1
    continue
  fi
  printf 'runtime=%s pid=%s listener=127.0.0.1:3017\n' "$runtime" "$runtime_pid"
  result=0
  node scripts/r1/run-auth-parity.mjs "$runtime" "$sha" || result=$?
  stop_runtime
  snapshot "$lab/$runtime.after.json"
  node scripts/r1/compare-fixture-snapshots.mjs "$lab/$runtime.before.json" "$lab/$runtime.after.json"
  test ! -e .local/comun-community
  if (( result )); then overall=1; fi
done
exit "$overall"
