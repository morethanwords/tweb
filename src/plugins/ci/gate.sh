#!/usr/bin/env bash
# Deterministic checks for a fork change, run before anything is merged.
#
#   gate.sh <upstream-sha> <out-file>
#
# Writes a readable report to <out-file> and exits non-zero when any check
# fails. The full test suite is compared with the same suite on <upstream-sha>,
# so tests that already fail upstream don't block the fork; a new failure is
# re-run once to rule out flakiness.
set -uo pipefail

UPSTREAM_SHA=${1:?upstream sha}
OUT=${2:?out file}
# physical paths: vitest reports resolved ones (macOS /var -> /private/var)
WORK=$(cd "$(mktemp -d)" && pwd -P)
ROOT=$(pwd -P)
status=0

section() { printf '\n## %s\n' "$1" >> "$OUT"; }
check() { # name, command...
  local name=$1; shift
  if "$@" > "$WORK/log" 2>&1; then
    printf -- '- %s: PASS\n' "$name" >> "$OUT"
  else
    printf -- '- %s: FAIL\n' "$name" >> "$OUT"
    tail -n 60 "$WORK/log" | sed 's/^/    /' >> "$OUT"
    status=1
  fi
}

: > "$OUT"
section 'Checks'

check 'no conflict markers' bash -c '! git grep -nE "^(<<<<<<<|>>>>>>>) " -- . ":!*.md"'
check 'upstream commit merged' git merge-base --is-ancestor "$UPSTREAM_SHA" HEAD
check 'typecheck (core patched)' bash -c 'node scss-types.js && node src/plugins/ci/typecheck.mjs'
check 'lint' pnpm exec oxlint
check 'plugin tests + core patches + footprint' env PLUGINS_UPSTREAM_REF="$UPSTREAM_SHA" pnpm exec vitest run src/plugins
check 'build (core patched)' pnpm exec vite build --config src/plugins/vite.config.ts --outDir "$WORK/dist"

# --- full suite, compared with upstream ------------------------------------
failed_tests() { # json report -> "file :: test" lines (suites that fail to load count as their file)
  jq -r --arg root "$2/" '
    .testResults[] | (.name | ltrimstr($root)) as $f |
    if (.assertionResults | map(select(.status == "failed")) | length) > 0
    then .assertionResults[] | select(.status == "failed") | "\($f) :: \(.fullName)"
    elif .status == "failed" then "\($f) :: (suite failed to run)"
    else empty end' "$1" | sort -u
}

pnpm exec vitest run --reporter=json --outputFile="$WORK/head.json" > /dev/null 2>&1
git worktree add -q --detach "$WORK/base" "$UPSTREAM_SHA"
ln -s "$ROOT/node_modules" "$WORK/base/node_modules"
(cd "$WORK/base" && ./node_modules/.bin/vitest run --reporter=json --outputFile="$WORK/base.json" > /dev/null 2>&1)

failed_tests "$WORK/head.json" "$ROOT" > "$WORK/head-failed.txt"
failed_tests "$WORK/base.json" "$WORK/base" > "$WORK/base-failed.txt"
comm -23 "$WORK/head-failed.txt" "$WORK/base-failed.txt" > "$WORK/new-failed.txt"

section 'Full test suite vs upstream'
printf -- '- failing upstream already: %s\n' "$(wc -l < "$WORK/base-failed.txt" | tr -d ' ')" >> "$OUT"

if [ -s "$WORK/new-failed.txt" ]; then
  # one retry of just those files, to tell flaky from broken
  cut -d' ' -f1 "$WORK/new-failed.txt" | sort -u > "$WORK/retry-files.txt"
  if xargs pnpm exec vitest run < "$WORK/retry-files.txt" > "$WORK/retry.log" 2>&1; then
    printf -- '- new failures: none (these passed on retry, flaky):\n' >> "$OUT"
    sed 's/^/    /' "$WORK/new-failed.txt" >> "$OUT"
  else
    printf -- '- new failures: FAIL\n' >> "$OUT"
    sed 's/^/    /' "$WORK/new-failed.txt" >> "$OUT"
    status=1
  fi
else
  printf -- '- new failures: none\n' >> "$OUT"
fi

git worktree remove --force "$WORK/base"
section 'Result'
[ "$status" = 0 ] && echo 'ALL CHECKS PASSED' >> "$OUT" || echo 'SOME CHECKS FAILED' >> "$OUT"
exit "$status"
