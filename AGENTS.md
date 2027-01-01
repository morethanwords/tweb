# AGENTS.md — tweb (Telegram Web K)

Canonical instructions for **every** coding agent working in this repo (Claude
Code, Codex, Cursor, Zed, …). `CLAUDE.md` is only a pointer that imports this
file — edit `AGENTS.md`, never `CLAUDE.md`.

## Project Overview & Tech Stack

**tweb** is a full-featured Telegram web client (https://web.telegram.org/k/)
built with Solid.js (custom fork in `src/vendor/solid/`), TypeScript 7 (`tsc`),
Vite 8, SCSS, Vitest, pnpm 11, custom MTProto directly in the browser (no
third-party API wrappers), IndexedDB/CacheStorage/localStorage, SharedWorker +
ServiceWorker. Author: Eduard Kuzmenko. License: GPL v3.

## Subsystem Guides (read before touching these areas)

| Area | Guide |
|---|---|
| Previews (`start-preview.sh`), Popup / Widget / Bubble sandboxes, Memory profiling | `docs/agents/sandboxes.md` |
| `hotReloadGuard`, `importGraphBudget`, dev hot-module transform (`scripts/hot-*.mjs`) | `docs/agents/hot-reload.md` |
| Accessibility (`?a11y=1`, `Modes.a11y`) & Right-to-left (`?rtl=1`, logical CSS, mirroring) | `docs/agents/a11y-rtl.md` |
| Media devices (`getStream`), Opus DRED, `blob:` URLs, `highlightText`, Animation levels, Settings search, Changelog | `docs/agents/ui-patterns.md` |
| Playwright E2E suites, cached static E2E server, `scripts/test-queue.sh`, shared agent skills/commands | `docs/agents/testing-and-tooling.md` |
| Translations: the `webk` pack on translations.telegram.org, `scripts/langTranslate/`, screenshots of every phrase (`?langMarks=1`, `e2e/langShots/`, `scripts/langShots/`) | `docs/agents/translations.md` |

## Development

```bash
pnpm install
pnpm start          # Dev server on :8080
pnpm build          # Production build → dist/
pnpm test           # Run tests (Vitest)
pnpm lint           # Type-aware oxlint on the whole repo (config: .oxlintrc.json)
pnpm lint:fix       # Same, with auto-fix
```

For fast iterative checks (avoiding `pnpm` wrapper overhead and whole-program type-aware lint):
- `node_modules/.bin/tsc --noEmit` — incremental via `tsconfig.json` (`tmp/.tsbuildinfo`); in a read-only checkout (such as a sandboxed review), pass `--tsBuildInfoFile "$TMPDIR/tsbuildinfo"` (pre-seeded by `scripts/codex-review.sh` from `tmp/.tsbuildinfo` when present) or `--incremental false`.
- `node_modules/.bin/oxlint <files>` — checks all syntax/style/a11y/custom rules in ~1 s without spawning `tsgolint`; add `--type-aware` at final check (which adds `typescript/return-await`).
- `node_modules/.bin/vitest run <files>` — targeted unit tests (never `vitest related`, which transforms the whole test tree). Vitest defaults to `environment: 'node'`; put `// @vitest-environment ./src/tests/domEnv.ts` on line 1 only for `.test.ts`/`.test.tsx` files that require DOM APIs (uses a reusable per-worker JSDOM; use `jsdom` only if a file needs custom JSDOM options or full process isolation).

Debug query params: `?test=1` (test DCs), `?debug=1`, `?noSharedWorker=1`, `?noPfs=1` (disable PFS temp auth keys, on by default), `?a11y=1`, `?rtl=1`, `?memoryWatch=1`. **Settings → Experimental** (click the version line at the bottom of Settings) toggles the same flags (`localStorage['experimental_flags']`, `KEPT_FLAGS`) and exports logs (`Modes.logs`, `@lib/debug/exportLogs`).

**Previews:** always launch with `bash scripts/start-preview.sh --detach --label '<1–2 words>'` (never plain `vite`). Previews are shared per checkout through leases (`TWEB_PREVIEW_HOLDER=<name>` for one-shot shells); release only with `--stop`, list with `--list`, clean idle unheld non-9001 previews with `--prune [hours]`. **Never stop a preview by pid, port, `pkill vite`, or `tmux kill-session`.** Full details: `docs/agents/sandboxes.md`.

## Directory Structure & Path Aliases

`src/`: `components/` (Solid.js UI, `chat/`, `popups/`, `mediaEditor/`, …), `lib/` (`appManagers/`, `mtproto/`, `storages/`, `rootScope.ts`, `mainWorker/`), `stores/`, `helpers/`, `hooks/`, `pages/`, `config/`, `environment/`, `scss/`, `vendor/` (`solid`, `solid-transition-group`, `widget-sandbox`), `scripts/`, `tests/`.

Always use path aliases instead of relative paths:

```typescript
@components/*  @helpers/*  @hooks/*  @stores/*  @lib/*  @appManagers/*
@environment/* @config/*   @vendor/* @richTextProcessor/* @customEmoji/*
@layer (src/layer.d.ts)  @types (src/types.d.ts)  @/* (src/*)
solid-js, solid-js/web, solid-js/store → src/vendor/solid
```

## Code Style (all oxlint-enforced)

Non-obvious rules:
- **No space after keywords**: `if(cond)`, `for(...)`, `while(...)`, `switch`, `catch` — not `if (cond)`
- **No space inside `{}` / `[]`**: `{a: 1}` and `[1, 2]` — not `{ a: 1 }`
- **No trailing comma** anywhere
- **No space before function paren**: `function foo()`
- **`return await` required inside try/catch** (`typescript/return-await` in `error-handling-correctness-only` mode); elsewhere return the promise directly
- Single quotes, LF + final newline, no trailing whitespace, no tabs (2-space indent), max 2 blank lines, `prefer-const`.

### Comments

A comment stays only if it says what the code cannot:
- **Why**, where the obvious alternative would break something: the measurement behind a number, a server/browser/platform constraint, a reference client's behaviour followed on purpose, the bug an odd-looking line avoids.
- **What cannot be seen from here**: a caller assumption, a cross-module invariant, an order that matters, a non-obvious contract.

Never write or keep prose that retells the code, field restatements, file-walkthrough headers, agent/task/review notes, repeated explanations, commented-out code, or stale comments. License headers, directives (`@ts-expect-error`, `@ts-ignore`, `oxlint-disable…` with reason, `/* @vite-ignore */`, `/*#__PURE__*/`), and actionable `TODO`s stay.

## TypeScript Notes

- `strict: true` (including `strictNullChecks: true`), `strictPropertyInitialization: false`, `useDefineForClassFields: false`, `jsxImportSource: solid-js`.
- MTProto types live in `src/layer.d.ts` (import from `@layer`); utility types in `src/types.d.ts` (`@types`); globals (`PeerId`, `UserId`, `ChatId`, `BotId`, `DocId`, `Long`, `Icon`, `ApiError`, `ErrorType`, `MaybePromise<T>`) in `src/global.d.ts`.

## Key Patterns & Strict Rules

- **Solid.js Components / CSS Modules / Stores:** `.tsx` components with inline props and `classNames()` (`@helpers/string/classNames`); scoped `.module.scss` imported as `styles`; stores in `src/stores/` use `createRoot` + `createSignal` + `rootScope.addEventListener`.
- **App Managers (`src/lib/appManagers/`):** all MTProto interaction MUST go through `AppManager` subclasses via `rootScope.managers.*` (async SharedWorker proxies — every call returns a `Promise`). **Strict rule — never call `apiManager.invokeApi*` directly from UI/component code** (bypasses caching, `saveApiPeers`, `processUpdateMessage`, dedup). Inside managers use `invokeApi`, `invokeApiSingle`, or `invokeApiSingleProcess` (calling `saveApiPeers` for `{chats, users}` and `processUpdateMessage` for `Updates`).
- **Managers belong to an account session:** tabs switch accounts in place (`@lib/accounts/switchAccount`). Only tab-lifetime code keeps `rootScope.managers` (`TabManagers`). Everything else binds managers (`bindManagersToSession(rootScope.managers)` → `AppManagers`), read once **before the first `await`** (`tweb/managers-before-await` oxlint rule). Closing-screen saves that read before writing bind to the account (`bindManagersToAccount(managers, getCurrentAccount())`). Pass opener's managers so `isSessionLeaving` blocks stale tabs/popups/pickers.
- **Passcode lock keeps the page:** it closes the app the way an account switch does (`closeForLock` / `openAfterLock` in `@lib/accounts/switchAccount`), ends the account session and puts a new, locked MTProto worker in the old one's place. Module-level caches of account data reset on `account_switched` (both on lock and on unlock), of worker-made object URLs on `worker_replaced`; secrets go on `app_locked`; what a tab tells its worker once at start is told again in `apiManagerProxy.startLockedWorker` / `openAfterLock`.
- **`hotReloadGuard`:** code below the app's top level NEVER imports top-level singletons (`appImManager`, `appDialogsManager`, `appSidebarLeft`/`Right`, `internalLinkProcessor`, `solidJsTabs/tabs`, popups/viewers) — read from `hotReloadGuard` / `useHotReloadGuard()`. Run `src/tests/importGraphBudget.test.ts` if touching imports. Full rules: `docs/agents/hot-reload.md`.
- **Media devices:** never call `navigator.mediaDevices.getUserMedia` directly — use `getStream` from `@lib/calls/helpers/getStream`.
- **Object URLs (`blob:`):** shared worker-minted blob URLs are revocable (30 s grace). Plain `<img>`/canvas need no pin; anything that resolves the URL later (playing/looping media, MediaSession artwork, long-lived CSS background) MUST call `pinObjectURL(url)` (`@helpers/objectUrl`) and unpin on cleanup (`middleware.onClean`). Tab-local URLs use `ObjectURLScope` and never go to the worker.
- **Highlighting text:** never wrap matched text in `<span>`/`<mark>` or synthesize `messageEntityHighlight` — use `highlightText()` (`@helpers/dom/textHighlight`).
- **Animation levels (`0` off, `1` reduced, `2` full):** gate movement on `isAvailable('motion')` / `animation-level(2)`, fades & in-place growth on `isAvailable('animations')` / `animation-level(1)` (`-global` variants in `.module.scss`), and gate `transitionend`/`animationend` waits on the same level. Full rules: `docs/agents/ui-patterns.md`.
- **Accessibility (`?a11y=1`):** every UI change must support native semantics, keyboard navigation via shared helpers, focus lifecycle/restoration, and contrast. Anything visible to non-AT users goes behind `Modes.a11y` (`:where(.a11y)` in CSS, `A11yButton`); ARIA names/roles and `.sr-only` stay on always. Full rules: `docs/agents/a11y-rtl.md`.
- **Right-to-left (`?rtl=1`):** every UI change must work mirrored in RTL before calling it done. Use logical CSS (`margin-inline-*`, `padding-inline-*`, `inset-inline-*`, `text-align: start | end`, `var(--reflect)` — never mix physical & logical for the same side in one block), list directional icons in `src/iconsReverse.ts` (`.icon-mirror`), read `I18n.isRTL()` dynamically, keep media playback controls `dir="ltr"`. Full rules: `docs/agents/a11y-rtl.md`.
- **Settings search & Changelog:** Settings tabs/rows are auto-indexed (`src/tests/settingsSearchIndex.test.ts`); `CHANGELOG.md` / `CHANGELOG_ru.md` are user-facing (`src/tests/changelog.test.ts`, never edit `public/changelogs/`). Full rules: `docs/agents/ui-patterns.md`.
- **Language strings (`src/lang.ts`):** use static keys directly via `i18n()`, `I18n.IntlElement`, or `I18n.format()` — never read `I18n.strings` or add runtime fallbacks for newly added static keys (`tweb/no-direct-lang-strings` oxlint rule; releases ship `lang.ts` updates with the language pack). Only dynamic server-derived keys and the boot-failure screen (`src/pages/deactivatedScreen.ts`) check `I18n.strings`.
- **Important files:** `src/index.ts`, `src/lang.ts`, `src/layer.d.ts`, `src/types.d.ts`, `src/global.d.ts`, `src/config/state.ts`, `src/config/app.ts`, `src/lib/rootScope.ts`, `vite.config.ts`, `.oxlintrc.json`.

## Agent Workflow

- **Never duplicate code.** Search for an existing helper, component, style, or constant and reuse or extend it before adding new code. Every final review checks for duplication (`scripts/codex-review.sh` runs a dedicated duplicates pass on round 1).
- **A fix is as small and as local as what it is for.** Never push a one-off need into a shared loop, global stylesheet, or shared helper where every caller pays for it.
- **Check performance in every final review:** avoid forced synchronous layout (`offsetWidth`/`getBoundingClientRect`/`getComputedStyle` after DOM writes) on hot paths (use `sequentialDom.measure` → `mutate`); animate `transform`/`opacity`; mount per-row animation DOM only while animating and skip offscreen/hidden/`liteMode`; measure with CDP `Performance.getMetrics` when cost matters.
- **Check comments and RTL** in every final review against the rules above.
- **After every context compaction, reread `AGENTS.md`** (and any relevant `docs/agents/*.md` guide) before continuing work.
- **Heavy test suites belong to the final review only — and only those the change touches.** While iterating, verify live in preview or run targeted unit tests (`node_modules/.bin/vitest run <files>`) + `tsc`. Heavy Playwright suites and full `vitest run` queue through `scripts/test-queue.sh` (90% CPU machine-wide budget; narrowed runs backfill beside it on idle resources — never kill a waiting run, inspect with `bash scripts/test-queue.sh`). Report what ran and what was skipped and why. Suite map & flags: `docs/agents/testing-and-tooling.md`.
- **A code review goes to Codex first.** Hand the change and `--about` to `scripts/codex-review.sh` (`.claude/skills/codex-review/SKILL.md`), check every finding against the code before fixing or reporting it. Review in-session only if Codex is unavailable (exit 3).
- **Code review bar — keep fixes proportional, no machinery beyond the reference clients.** Applies to both Codex and the author:
  - Report and fix what a user hits in ordinary use (multiple tabs, slow/dropping network), serious outcomes even if rare (data/message loss, cross-account leaks, wrong amounts/recipients, security holes, broken tests/builds), and violations of `AGENTS.md` (duplication, session-bound managers, a11y, RTL, animation levels, pinned object URLs, hot-path layouts).
  - Do **not** flag multi-factor synthetic async races with minor UX impact as `[P2]`, do not ask for runtime `I18n.strings` fallbacks for newly added static `src/lang.ts` keys, and do not ask for or add new state machinery (`Map`/`Set` queues, generation counters, retry loops, truncation heuristics) that neither surrounding code nor official clients (tdesktop, iOS, Android) have. Never touch MTProto core (`networker`, transports, `apiManager`'s request path) for a single feature. Flag review-driven bloat instead.
  - **Codex review sandbox:** network, loopback/socket listeners, Chromium and Xvfb are blocked inside `scripts/codex-review.sh`'s sandbox — do **not** run `playwright test` (only `--list`), `Xvfb`, or socket-binding tests (`EPERM` is expected and wastes ~100 s). For `--patch`, `--paths`, and `--commit` reviews, `scripts/codex-review.sh` pre-extracts the exact commit tree at `"$TMPDIR/tree"` (`CODEX_REVIEW_TREE`, with `node_modules`, `public`, and unchanged generated files ready) and pre-seeds `"$TMPDIR/tsbuildinfo"` for it — run `tsc`, `oxlint`, and `vitest` inside `"$TMPDIR/tree"` directly instead of running `git archive` (run `node scss-types.js` inside `"$TMPDIR/tree"` first if the change touches `.scss`). For TypeScript checks, run `node_modules/.bin/tsc --noEmit --tsBuildInfoFile "$TMPDIR/tsbuildinfo"` (pre-seeded from `tmp/.tsbuildinfo` when present) or `--incremental false`.
  - `scripts/codex-review.sh` tracks round history and prod-diff growth, skips duplicates on round 2+ (`--duplicates` forces it), runs round 1 at `xhigh` and round 2+ / duplicates at `high` by default (`CODEX_REVIEW_EFFORT` overrides all), and stops with exit 5 when prod additions grow ≥2× from round 1 (by ≥120 lines), findings fail to drop across 3 rounds, or the round cap is exceeded (3 for ≤150 prod lines in R1, 5 otherwise). Never bypass exit 5 with `--continue` on your own — report the trend to the user and ask.
- **A command that may take over ~30 s starts in the background** (`scripts/codex-review.sh`, Playwright suites, full `vitest`, builds): `run_in_background: true` in Claude Code, `background: true` in OpenCode. Left in the foreground it holds the turn until its timeout, up to 10 minutes. The harness wakes the session when it ends: never detach with `nohup ... &` / `tmux`, never wait in `sleep N` or `while ... sleep` loops. Once the change works and only a review or suites are left, start them and tell the user what is done, how it was checked and what still runs, instead of keeping the answer until they end.
- **Check UI with `node scripts/ui-check.mjs <story>`**, not a browser script of your own: it opens a popup sandbox story on this checkout's preview, does the steps given and photographs it in LTR, RTL and a narrow window (`--app` for the signed-in app, `--offline`). `docs/agents/sandboxes.md`.
- Invoke `node_modules/.bin/tsc --noEmit`, `node_modules/.bin/oxlint <changed-files>` (add `--type-aware` before committing), and `node_modules/.bin/vitest run <files>` directly instead of `pnpm exec`, and batch independent read/grep calls in one turn.
- **"Финализируй" (`/finalize`)** is the explicit request to review, fix, test, and commit ONLY the change at hand as one commit (never pushed). Steps: `.claude/skills/finalize/SKILL.md`.

## What NOT to Do

- **Never commit on your own initiative — only when explicitly asked.** Keep iterating in the working tree; when asked, fold the whole feature into ONE commit (on `master` unless told otherwise) and never push unasked.
- Do not add `oxlint-disable` (or `eslint-disable`) without a reason.
- Never hand-edit `src/scripts/out/langPack.strings` or run `format-lang` manually (`watch-lang.js` regenerates it from `lang.ts`/`langSign.ts`).
- Never hand-edit `src/lib/settingsSearch/generated.ts` or `public/changelogs/`.
- Do not import from `react` or use heavy CSS selectors (deep descendant chains, universal `*`, expensive attribute matchers, complex `:not()`).
- **Never add a blocking MTProto request on the chat-open path** (`ChatInput.finishPeerChange`, `appImManager.setPeer`, `setChatListeners`). Read warm caches, preload at startup, or fetch lazily after render and reconcile via events.

## Running Tests

- Unit tests: `node_modules/.bin/vitest run <files>` (fast targeted) or `pnpm test` (full suite, queues in `test-queue.sh`).
- Sandbox E2E suites (`pnpm test:popups`, `pnpm test:a11y`, `pnpm test:focus`) and `pnpm test:sim` (the signed-in app against a simulated Telegram, `src/tests/sim/README.md`) serve a content-hashed cached static build (`scripts/e2e-static-server.mjs` → `tmp/e2e-dist/<hash>`, ~0.1 s warm start, ~50 MiB RAM; `TWEB_E2E_STATIC=0` falls back to Vite `bundledDev`, `TWEB_E2E_BUNDLED=0` serves raw modules). Use `window.e2eImport('/src/…')` with literal whole paths in `e2e/` specs.
- All Playwright suites, flags (`A11Y_*`, `POPUPS_*`, `FOCUS_*`, `RTL_STORIES`), `:app` test-DC preview workflow, and agent skill/command wiring: `docs/agents/testing-and-tooling.md`.
