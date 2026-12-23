#!/bin/sh
#
# Rebuilds src/vendor/opus-dred from pinned sources (see its README.md). weights.bin is checked against WEIGHTS_SHA256:
# tgcalls pins the same bytes for its DRED, so a call's two ends run the same models.
# usage: sh scripts/vendor-opus-dred/build.sh [work dir]   (Linux x86_64, gcc)
set -eu

OPUS_VERSION=1.6.1
OPUS_SHA256=6ffcb593207be92584df15b32466ed64bbec99109f007c82205f0194572411a1
WEIGHTS_SIZE=1998208
WEIGHTS_SHA256=f4aed08a74ad36089194989e17514f0d9cd17ecde4d5c866470ea764387a84c8

HERE=$(cd "$(dirname "$0")" && pwd)
RNNOISE_SIMD=$(cd "$HERE/../vendor-rnnoise" && pwd)
mkdir -p "$HERE/../../src/vendor/opus-dred"
VENDOR=$(cd "$HERE/../../src/vendor/opus-dred" && pwd)
WORK=${1:-${TMPDIR:-/tmp}/vendor-opus-dred}
mkdir -p "$WORK"
cd "$WORK"

. "$HERE/../wasi-sdk.sh"

OPUS=opus-$OPUS_VERSION
if [ ! -d "$OPUS" ]; then
  curl -fsSL -o opus.tar.gz "https://downloads.xiph.org/releases/opus/$OPUS.tar.gz"
  echo "$OPUS_SHA256  opus.tar.gz" | sha256sum -c -
  tar -xzf opus.tar.gz
fi

sources() {
  awk -v name="$2" -v dir="$OPUS" '
    take { more = /\\$/; sub(/\\$/, ""); for(i = 1; i <= NF; ++i) print dir "/" $i; if(!more) exit; next }
    $1 == name && $2 == "=" { take = 1 }
  ' "$OPUS/$1"
}

# nnet_default.c is left out: each build brings its own (the SIMD one swaps
# the int8 kernels in).
SOURCES=$(
  {
    sources opus_sources.mk OPUS_SOURCES
    sources opus_sources.mk OPUS_SOURCES_FLOAT
    sources celt_sources.mk CELT_SOURCES
    sources silk_sources.mk SILK_SOURCES
    sources silk_sources.mk SILK_SOURCES_FLOAT
    sources lpcnet_sources.mk DEEP_PLC_SOURCES
    sources lpcnet_sources.mk DRED_SOURCES
  } | grep -v '/dnn/nnet_default\.c$'
)

build() {
  output=$1
  shift
  # shellcheck disable=SC2086
  "$SDK/bin/clang" --target=wasm32-wasip1 --sysroot="$SDK/share/wasi-sysroot" -O3 \
    -mcpu=mvp -mbulk-memory -msign-ext -mnontrapping-fptoint "$@" \
    -DOPUS_BUILD -DVAR_ARRAYS -DHAVE_LRINT -DHAVE_LRINTF -DENABLE_DRED -DENABLE_DEEP_PLC \
    -DUSE_WEIGHTS_FILE -DDISABLE_DEBUG_FLOAT -DNDEBUG -w \
    -I"$OPUS" -I"$OPUS/include" -I"$OPUS/celt" -I"$OPUS/silk" -I"$OPUS/silk/float" -I"$OPUS/dnn" -I"$OPUS/src" \
    -mexec-model=reactor -Wl,--no-entry -Wl,--gc-sections -Wl,--strip-all \
    -Wl,-z,stack-size=1048576 \
    $SOURCES "$HERE/opus_wasm.c" \
    -o "$VENDOR/$output"
}

build opus.wasm -msimd128 "$RNNOISE_SIMD/nnet_default_simd.c"
build opus.nosimd.wasm "$OPUS/dnn/nnet_default.c"

gcc -O1 -DENABLE_DRED -w -I"$OPUS/include" -I"$OPUS/celt" -I"$OPUS/silk" -I"$OPUS/dnn" \
  "$OPUS/dnn/write_lpcnet_weights.c" "$OPUS/dnn/parse_lpcnet_weights.c" -lm -o write_weights
./write_weights
echo "$WEIGHTS_SHA256  weights_blob.bin" | sha256sum -c -
[ "$(wc -c < weights_blob.bin)" -eq "$WEIGHTS_SIZE" ]
mv weights_blob.bin "$VENDOR/weights.bin"

cp "$OPUS/COPYING" "$VENDOR/LICENSE"
sha256sum "$VENDOR/opus.wasm" "$VENDOR/opus.nosimd.wasm" "$VENDOR/weights.bin"
