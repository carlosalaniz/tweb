# tinyasr / tinylid (vendored wasm)

On-device speech recognition for dictation, transcription and video subtitles (`src/lib/dictation/tinyasr/`).

- tinyasr: https://github.com/dkaraush/tinyasr, commit `232685510b7106d4591f7bc900bb3788bcac2989`
  (recognizer built from `ba9af9a0f3f2eedb23627f3cd82547e12deaa6c9`)
- tinylid: https://github.com/dkaraush/tinylid, commit `ddfa3e8d9fc47ea1240d6b93822df9df263d900f`
  (both binaries ship in tinyasr's `web/` at the commit above)

## What was taken

Only the prebuilt binaries of tinyasr's `web/` folder at that commit, byte for byte
(`git show <commit>:web/<file>`):

| File | Bytes | What |
|---|---:|---|
| `tinyasr.wasm` | 763663 | the recognizer (`wasm32-unknown-unknown`, `+simd128`): the C API of `include/tinyasr.h` plus `tinyasr_alloc` / `tinyasr_dealloc` / `tinyasr_clock` of `web/wasm/src/lib.rs`; imports `env.now()` (seconds) |
| `tinyasr-relaxed.wasm` | 764003 | the same with relaxed SIMD (its int8 dot product; the same results), where the browser validates it |
| `tinyasr-mt.wasm` | 809913 | threads: `+atomics`, imports `env.memory` (shared, 64 MiB at start, up to 1 GiB), `env.now` and `env.parallel_for`; exports `tinyasr_web_parallel_for` / `tinyasr_web_task`, `__stack_pointer`, `__tls_size`, `__wasm_init_tls` for helper threads; exports no memory |
| `tinyasr-mt-relaxed.wasm` | 810253 | both |
| `tinylid.wasm` | 118111 | spoken language identification: the C API of tinylid's `include/tinylid.h` (`tinylid_restrict` included), no imports |
| `tinylid-mt.wasm` | 126973 | imports `env.memory` and `env.parallel_for`; `web/tinylid-web.rs` binds `tinylid_web_set_threads` and `tinylid_web_task` for `tinylid_predict_parallel` |

Nothing else is copied: the JS glue (`src/lib/dictation/tinyasr/wasm.ts`, the build choice and the threads' host
`builds.ts` / `tinyasrThread.worker.ts`, the engine worker, the capture worklet, the language-ID policy) is tweb's own,
written from the headers and from the ABI marshalling of tinyasr's demo page (`web/index.html`: its worker's
`parallel_for` over Atomics and its helper threads). Every build needs WebAssembly SIMD128; there is no scalar build,
so where SIMD is missing dictation stays on the browser's recognizer. The threaded builds need an isolated worker:
either the page itself is cross-origin isolated or `engineClient.ts` starts the worker in `tinyasr-engine.html`,
isolated by the service worker. Each engine has its own memory and up to three helpers, with independent fallback
to one thread. TinyLID runs beside the recognizer and uses the serial call for probes of two seconds or less.

Automatic live decoding (`getTinyAsrDecoding`, `builds.ts`) uses beam 1 at full rate on threads and beam 4 in
low-CPU mode on one thread. Automatic file decoding adapts to the last recording's processing time (`nextFileBeam`).
A manual choice sets beam 1, 2 or 4. TinyLID chooses among languages; TinyASR gets one language per session or file.

`tinyasr_version()` is 9 at this commit (`src/lib.rs`; the comment in `include/tinyasr.h` still says 8): it reads the
TZF1–TZF7 model files and Silero VAD v5 and v6, so a model or the VAD of an older pin stays usable until its update is
in.

Since `8ca4715e57fce38e7e48a3fc2558776dd29b1d53`, file recognition runs voice activity detection as needed
instead of over the whole file before the first phrase. `tinyasr_file_next` returns final timed words for one
piece. tweb loads no optional paragraph model (`tinypar`), so it never gets a `replace` event.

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

Take the six files from the new commit with `git show <commit>:web/<file>`, update the commits and sizes here; check
the exports and imports against `include/tinyasr.h`, `include/tinylid.h` and `web/wasm/src/lib.rs`, and
`TINYASR_API_VERSION` in `wasm.ts` against `tinyasr_version()` (the server's list is asked for with it).
