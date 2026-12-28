# AES-IGE WebAssembly

`aesIge.c` is the AES-256-IGE every MTProto message goes through, built by
`build.sh` into `src/lib/crypto/utils/aesIge.wasm` (no imports, WebAssembly
MVP, 128 KiB of memory that never grows). `src/lib/crypto/utils/aesIgeWasm.ts` runs it
inlined; without WebAssembly (Apple's Lockdown Mode) `aesIGE.ts` goes on with
`@cryptography/aes`.

To reproduce (Linux x86_64, wasi-sdk 34): `sh scripts/aes-ige/build.sh`.
sha256: `f5ef8321f3f3549e2c9abbebe7b4996d9059e4cf98db51d94922c1e52091318e`

Why tables and not SIMD: IGE chains each block on the previous one both ways, so
there are never several blocks to work on at once, and SIMD could only replace
the table lookups inside one block (the "vector permute" AES). That was built and
measured: about half the speed of the tables in V8 on x86-64, relaxed SIMD included.

Not used: encryption alone can also go to WebCrypto, as AES-CBC, with
`X[i] = P[i] ^ P[i-2]`, `C[i] = CBC(X)[i] ^ P[i-1]` (`P[-2]` is zero, `P[-1]` the
second half of the IV, CBC's own IV the first). It is twice as fast on
half-megabyte parts, no faster on 64 KB ones, slower on anything small, and decryption has no such form.
