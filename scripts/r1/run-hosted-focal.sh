#!/usr/bin/env bash
set -euo pipefail
umask 077

test "$GITHUB_ACTIONS" = true
test "$GITHUB_EVENT_NAME" = workflow_dispatch
test "$GITHUB_REPOSITORY" = alexandrevrabandonada-oss/comunvrabandonada
test "$GITHUB_REF" = refs/heads/comun-r1-lab-20261212
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$COMUN_R1_DISPOSABLE" = 1
test "$COMUN_R1_STACK_BACKEND" = docker
for var in SUPABASE_PROJECT_REF SUPABASE_ACCESS_TOKEN SUPABASE_DB_URL SUPABASE_SERVICE_ROLE_KEY NEXT_PUBLIC_SUPABASE_URL; do
  test -z "$(printenv "$var" || true)"
done
test "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" = unix:///var/run/docker.sock

lab=$(mktemp -d "$RUNNER_TEMP/comun-r1-focus-XXXXXXXX")
project=COMUM_VR_ABANDONADA
owned=0
finish() {
  if (( owned )); then
    if supabase stop --project-id "$project" --no-backup > "$lab/stop.log" 2>&1 &&
       ! docker container inspect "supabase_db_$project" >/dev/null 2>&1; then
      echo COMUN_R1_SUPABASE_REMOVED
    else
      echo COMUN_R1_SUPABASE_CLEANUP_FAILED
      return 1
    fi
  fi
}
trap 'result=$?; trap - EXIT; finish || result=1; exit "$result"' EXIT
if docker container inspect "supabase_db_$project" >/dev/null 2>&1; then exit 1; fi

npm ci --no-audit --no-fund
node --test scripts/r1/free-budget.node-test.mjs scripts/r1/map-range-proof.node-test.mjs scripts/r1/public-map-validator.node-test.mjs
node node_modules/vitest/vitest.mjs run lib/sidewalk-photos.test.ts lib/comun-relata-evidence.test.ts lib/archive/artwork-storage.test.ts lib/comun-pwa.test.ts
result=0
if node node_modules/@playwright/test/cli.js install --with-deps chromium > "$lab/browser.log" 2>&1; then browser=(--pwa); else browser=(); result=1; echo COMUN_R1_BROWSER_INSTALL_FAILED; fi
node scripts/copy-maplibre-worker.mjs
if npm run build:vinext > "$lab/build.log" 2>&1; then
  node scripts/r1/prove-workerd-surfaces.mjs . . .cloudflare/output/v1/workers/default "${browser[@]}" > "$lab/workerd.log" 2>&1 || result=1
  sed -n '/^{"proof":"COMUN_R1_/p' "$lab/workerd.log"
  sha256sum .cloudflare/output/v1/workers/default/bundle/index.js | cut -d ' ' -f 1
else
  result=1
  echo COMUN_R1_WORKERD_BUILD_FAILED
fi

owned=1
if supabase start > "$lab/supabase.log" 2>&1; then
  node scripts/r1/service-readiness.mjs || result=1
  if node scripts/r1/prove-private-storage.mjs > "$lab/storage.log" 2>&1; then
    cat "$lab/storage.log"
  else
    sed -n '/^{"proof":"COMUN_R1_/p' "$lab/storage.log"
    echo COMUN_R1_STORAGE_PROOF_FAILED
    result=1
  fi
else
  echo COMUN_R1_SUPABASE_START_FAILED
  result=1
fi
exit "$result"
