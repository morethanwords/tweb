#!/bin/sh
#
# Rebuilds src/lib/crypto/utils/aesIge.wasm from aesIge.c (see README.md).
#
# usage: sh scripts/aes-ige/build.sh [work dir]   (Linux x86_64)
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
OUTPUT=$HERE/../../src/lib/crypto/utils/aesIge.wasm
WORK=${1:-${TMPDIR:-/tmp}/aes-ige}
mkdir -p "$WORK"
cd "$WORK"

. "$HERE/../wasi-sdk.sh"

"$SDK/bin/clang" --target=wasm32 -Os -mcpu=mvp -nostdlib -ffreestanding -fno-builtin \
  -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=4096 \
  "$HERE/aesIge.c" -o "$OUTPUT"
chmod 644 "$OUTPUT"

sha256sum "$OUTPUT"
