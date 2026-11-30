#!/usr/bin/env bash
# Upstream's scripts/start-preview.sh, with the plugins wired in: the same
# flags, leases and labels (see that script's header), but Vite runs with
# src/plugins/vite.preview.config.ts.
#
#   bash src/plugins/start-preview.sh --detach --label 'AI translate'
#
# The script is not edited: a copy with the config path swapped is written to
# tmp/ (ignored by git) and run from there — it finds the checkout from its
# own location, one level down, as it does from scripts/.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
FROM='--config vite.preview.config.ts'
TO='--config src/plugins/vite.preview.config.ts'

if ! grep -qF -- "$FROM" "$ROOT/scripts/start-preview.sh"; then
  echo "[plugins] scripts/start-preview.sh no longer runs Vite with '$FROM' — update src/plugins/start-preview.sh" >&2
  exit 1
fi

mkdir -p "$ROOT/tmp"
COPY="$ROOT/tmp/start-preview.sh"
sed "s#$FROM#$TO#g" "$ROOT/scripts/start-preview.sh" > "$COPY"
exec bash "$COPY" "$@"
