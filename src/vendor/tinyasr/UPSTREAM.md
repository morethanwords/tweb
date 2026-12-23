# tinyasr / tinylid (vendored wasm)

On-device speech recognition for the composer's dictation (`src/lib/dictation/tinyasr/`).

- tinyasr: https://github.com/dkaraush/tinyasr, commit `8ca4715e57fce38e7e48a3fc2558776dd29b1d53` (2026-12-08; the
  pin before it: `58acbfdfd73e31523f4d9ec80b9aae3c0e582f49`)
- tinylid: https://github.com/dkaraush/tinylid, commit `dc720ee2289ff0cbf5959a888294be1b928ac072` (its prebuilt binary
  ships in tinyasr's `web/` at the commit above, unchanged since 2026-11-23; tinylid's own main, `3aa39d3ffd3f`, is
  ahead with no new binary in tinyasr's `web/`)

## What was taken

Only the prebuilt binaries of tinyasr's `web/` folder at that commit, byte for byte
(`git show <commit>:web/<file>`):

| File | Bytes | What |
|---|---:|---|
| `tinyasr.wasm` | 753167 | the recognizer (`wasm32-unknown-unknown`, `+simd128`): the C API of `include/tinyasr.h` plus `tinyasr_alloc` / `tinyasr_dealloc` / `tinyasr_clock` of `web/wasm/src/lib.rs`; imports `env.now()` (seconds) |
| `tinyasr-relaxed.wasm` | 752804 | the same with relaxed SIMD (its int8 dot product; the same results), where the browser validates it |
| `tinyasr-mt.wasm` | 795542 | threads: `+atomics`, imports `env.memory` (shared, 64 MiB at start, up to 1 GiB), `env.now` and `env.parallel_for`; exports `tinyasr_web_parallel_for` / `tinyasr_web_task`, `__stack_pointer`, `__tls_size`, `__wasm_init_tls` for helper threads; exports no memory |
| `tinyasr-mt-relaxed.wasm` | 795882 | both |
| `tinylid.wasm` | 94406 | spoken language identification: the C API of tinylid's `include/tinylid.h` (`tinylid_restrict` included), no imports |

Nothing else is copied: the JS glue (`src/lib/dictation/tinyasr/wasm.ts`, the build choice and the threads' host
`builds.ts` / `tinyasrThread.worker.ts`, the engine worker, the capture worklet, the language-ID policy) is tweb's own,
written from the headers and from the ABI marshalling of tinyasr's demo page (`web/index.html`: its worker's
`parallel_for` over Atomics and its helper threads). Every build needs WebAssembly SIMD128; there is no scalar build,
so where SIMD is missing dictation stays on the browser's recognizer. The threaded builds run only where the page is
cross-origin isolated (not in production; `?isolate=1` on the dev server, in Chromium).

The decoding tier is fixed by the build (`getTinyAsrDecoding`, `builds.ts`): the threaded build decodes at beam 1 at full
rate, the single-threaded one at beam 4 with tinyasr's low-CPU mode (`low_cpu`: greedy re-decodes mid-sentence, rarer
re-decodes, one shorter end-of-turn check per pause). On the single-threaded `relaxed` build (2026-12-06, 8 FLEURS
en/ru clips and JFK, on the dev VM) beam 1 / 2 / 4 decoded at the same speed (real-time factor 0.92 / 0.96 / 0.89 — the
encoder's cost, not the search's) while beam 1 lost words (WER 5.7 % against 3.8 %). tinylid runs in a worker of its own beside the engine worker
(`tinylid.worker.ts`): one check of 30 s of speech takes up to a second, which the recognizer no longer waits for.

`tinyasr_version()` is 9 at this commit (`src/lib.rs`; the comment in `include/tinyasr.h` still says 8): it reads the
TZF1–TZF7 model files and Silero VAD v5 and v6, so a model or the VAD of an older pin stays usable until its update is
in.

What changed from the previous pin (6 → 9) for the glue: `tinyasr_session_new` takes a sixth argument, `low_cpu` (set by the decoding tier
here); `tinyasr_set_para` binds the optional paragraph model (tinypar, `.tpar`, listed by the server from version 8),
after which `finish` may send a `replace` event: every committed word again, with `"\n"` / `"\n\n"` words between
lines and paragraphs. tweb loads no paragraph model, so it never gets that event, and the list's `["tinypar"]` entry
is no recognition pack (`catalog.ts`). Inside the library: a live session that cannot keep up (its streaming pass over
55 % of real time, or a re-decode over 0.45 of its audio's length) drops the streaming pass for good and shows the
re-decodes only; streamed words no longer hang on after a re-decode froze them; per-model VAD thresholds (TZF7);
Zapformer packs (the version 9 ones: Korean, Vietnamese, South Slavic, Dutch and Nordic); faster kernels.

## Models

The models are not vendored. Telegram's server lists them (`messages.getTranscriptionModels` with
`TINYASR_API_VERSION`, the two layer-234 entries added to tweb's layer-233 schema), each one document: the recognition
packs, `["silero-vad"]` and `["tinylid"]`. The list is kept for the whole browser and refreshed as the mobile clients
refresh it (`src/lib/dictation/tinyasr/serverCatalog.ts`), turned into packs and routing in `catalog.ts`, and the
documents are downloaded through the account the tab shows and kept as sent (gzip, or raw) in a CacheStorage cache of
their own (`tinyasr-models`) keyed by document id, with a manifest of which document serves each line (`modelStore.ts`).
A new `document.id` of a line is an update: the old document serves until the new one is written, and updates by
itself only over Wi-Fi-like connections with automatic media download on (tinylid's on any connection). Settings →
Data and Storage → Clear cache deletes the cache, and so does the speech settings' Delete All Languages.

## Updating

Take the five files from the new commit with `git show <commit>:web/<file>`, update the commits and sizes here; check
the exports and imports against `include/tinyasr.h`, `include/tinylid.h` and `web/wasm/src/lib.rs`, and
`TINYASR_API_VERSION` in `wasm.ts` against `tinyasr_version()` (the server's list is asked for with it).
