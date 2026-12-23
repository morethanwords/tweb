# libopus with DRED, as WebAssembly

[libopus](https://opus-codec.org) 1.6.1 — the
[release tarball](https://downloads.xiph.org/releases/opus/opus-1.6.1.tar.gz),
sha256 `6ffcb593207be92584df15b32466ed64bbec99109f007c82205f0194572411a1` —
made by `scripts/vendor-opus-dred/build.sh` into:

- `opus.wasm`, `opus.nosimd.wasm` — libopus's float build with DRED (Deep
  REDundancy, DRED format version 12) and the neural concealment it needs
  (`ENABLE_DRED`, `ENABLE_DEEP_PLC`), without its neural weights
  (`USE_WEIGHTS_FILE`), and the exports of `scripts/vendor-opus-dred/opus_wasm.c`;
- `weights.bin` — those weights as the blob libopus's `dnn/write_lpcnet_weights.c`
  writes, which the code loads at run time (`OPUS_SET_DNN_BLOB`): 1,998,208
  bytes, sha256 `f4aed08a74ad36089194989e17514f0d9cd17ecde4d5c866470ea764387a84c8`,
  the bytes tgcalls pins for its DRED (`group/GroupOpusDred.h`) and Telegram for
  iOS loads, so both ends of a call run the same models. A blob of another Opus
  release does not fit this build, and DRED of another format version is
  ignored both ways (libopus 1.5 writes version 10).

The license notice is in [`LICENSE`](./LICENSE) (BSD-3-Clause). The calls run it
in their frame transform workers (`src/lib/calls/opusDred`): it re-encodes the
browser's Opus packets with DRED, and rebuilds lost audio from the DRED of the
packets that arrive.

The SIMD build swaps the int8 matrix kernels of `dnn/vec.h` for the
`i32x4.dot_i16x8_s` ones of RNNoise's build (`scripts/vendor-rnnoise/vec_wasm_simd.h`:
libopus's `dnn/` is the code RNNoise's network comes from), and gives the same
packets as the portable build, which `src/tests/opusDred.test.ts` asserts. Re-encoding
a group call's microphone with DRED takes about 3% of a core of this repository's
build machine, the portable build about 4%. Browsers without WebAssembly SIMD get
the portable build.

Both builds import nothing and need only bulk-memory, sign-extension and
non-trapping float-to-int beyond the MVP — what `IS_WEB_ASSEMBLY_BASELINE_SUPPORTED`
probes.

Checksums:

| artifact | sha256 |
|---|---|
| `opus.wasm` | `bb1baaa5c0129f12be54f865a326494adc7dbf35a23485405b4829d4619459b2` |
| `opus.nosimd.wasm` | `5de9716333817402dc20c6eca5d77cb43166837875d56c655ef36f5db0ebb509` |
| `weights.bin` | `f4aed08a74ad36089194989e17514f0d9cd17ecde4d5c866470ea764387a84c8` |
