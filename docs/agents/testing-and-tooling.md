# Testing Suites, Test Queue, and Shared Agent Tooling

Detailed reference extracted from `AGENTS.md`. Read before running Playwright suites, tuning `test-queue.sh`, or configuring agent skills/commands.

## Heavy runs wait their turn on a shared machine

Every Playwright run and a full `vitest run` take their workers from one budget
for the whole machine — 90% of the CPUs, shared by every checkout and worktree
(`scripts/test-queue.sh`) — so suites from parallel sessions run one after
another instead of starving each other into timeouts. A run may print
`[test-queue] … waits for its turn` and sit there: start suites in the
background, never kill a waiting run to retry it, and see who is ahead with
`bash scripts/test-queue.sh`. A queued run has a lower CPU priority than the
rest, so a page looked at or a type check beside it goes ahead. A Playwright
run narrowed to some files or tests (without `--workers`) starts in its turn
on as many workers as the budget has free, at least one — the whole budget
when nothing else holds it; vitest on a few files does not queue at all.

Such a run may also start out of turn, beside the budget, on at most 4
workers (or a run of at most 4 workers), while the
run at the head of the queue could not start anyway and the machine is
measured idle — CPUs and memory alike: a full run holds its workers for its
whole life, and most of it leaves them idle. The head still starts as soon as
the runs in the budget leave it room, beside the small ones
(`TWEB_TEST_QUEUE_BACKFILL=0` keeps a run in its turn).
Trying the queue itself out goes on a queue of its own
(`TWEB_TEST_QUEUE_DIR`), never on the machine's.
The full run of a release build (`node build.js`) goes ahead of every
waiting run, though never ahead of a running one
(`TWEB_TEST_QUEUE_PRIORITY=1` — that build's alone, never set it for a
suite of your own). `TWEB_TEST_QUEUE=0` runs without the queue; CI never
queues.

## Browser suites (Playwright)

```bash
pnpm test:popups   # every sandbox story opens and becomes visible, composer popups (~50 s)
pnpm test:popups:full  # the same in Firefox and WebKit too (~3 min)
pnpm test:editor:e2e  # the composer in its fixture page: cursor, clipboard, uploads, rich blocks (~40 s)
pnpm test:editor:e2e:full  # the same in Firefox and WebKit too (~4 min)
pnpm test:a11y     # Axe matrix, keyboard interop, contrast, media editor, stories (~2 min)
pnpm test:a11y:full  # the same, with the story sweep in all four themes (~4 min; always on CI)
pnpm test:sim      # the whole app, signed in, against a Telegram simulated on this machine: two people writing to each other, lost and repeated answers and updates; no account, no Internet; a video of every page (8-13 min on a busy machine; src/tests/sim/README.md)
pnpm test:focus    # keyboard focus is VISIBLE — sandbox stories + the sign-in screens (~50 s)
pnpm test:focus:app  # the same, for the signed-in client (needs PLAYWRIGHT_BASE_URL of a test-DC preview; refuses any other)
pnpm test:a11y:app   # Axe past the login screen (needs PLAYWRIGHT_BASE_URL)
pnpm test:idle:app   # the profile sidebar goes idle once open, and slides in with its profile filled (needs PLAYWRIGHT_BASE_URL)
pnpm test:peek:app   # holding a photo peeks at it: chat, rich message, shared media (needs PLAYWRIGHT_BASE_URL)
pnpm test:viewer:app # the media viewer: its place and header, a step pressed mid-step, paging right to left, a dead picture URL, a video's stand-in (needs PLAYWRIGHT_BASE_URL)
pnpm test:edit:app   # an edited message changes where it stands: its background goes from its old box to its new one, the old text gives way to the new one (cut by the background as it shrinks), the messages it moves go there without a step, all moved by the compositor and nothing left after; at the reduced level the text only gives way where it stands; a message out of sight just changes; a streamed answer moves the list up a line at a time without a step; in a theme of a gradient the outgoing bubbles at rest are drawn by one piece of it for the chat, on the very pixels their own pieces draw and with no layer for each, one that changes has its own while it does, custom emoji are seen over either, and the bubbles a scroll down to a message coming at the end brings into sight are of the gradient at once; the bubble sandbox walks a message through every state it has — its reactions coming and going (none shown twice), their counts, a reply (a quoting one stretching with its mark, one whose quote comes late), buttons, a forward, media, a photo's caption going and coming and a pin shown changing too — and puts it back (sends to Saved Messages, edits and deletes; needs PLAYWRIGHT_BASE_URL)
pnpm test:react:app  # a reaction picked in a message's menu flies from where it was picked, up over it and down onto its sticker in the message (hidden till it lands), on the very box the sticker is drawn in, moved by the compositor and nothing left after; the reaction plays in its place only as it lands; a pick that takes it off and the reduced level fly nothing (in this tab only: the chat's sendReaction is replaced, nothing reaches Telegram; needs PLAYWRIGHT_BASE_URL)
pnpm test:send:app   # a sent message flies out of the composer and lands on its bubble, on the very pixels it is drawn on, moved by the compositor (nothing of it restyled while it flies) while the list makes room smoothly; its custom emoji fly with it, drawn where they stand; a sticker or a GIF from the panel and the big emoji fly themselves, held still on the frame they were chosen at; nothing flies at the reduced level (sends to Saved Messages and deletes; needs PLAYWRIGHT_BASE_URL)
pnpm test:theme:app  # a chat's theme picker previews a theme instead of the composer, Escape puts it back (needs PLAYWRIGHT_BASE_URL)
pnpm test:calls      # the calls' noise suppressor (RNNoise in its AudioWorklet) and Opus DRED on a call between two peer connections, in Chromium (~60 s)
pnpm test:memory:app # a session played several times: no isolate's heap, DOM or renderer allocator keeps growing, idle lottie heaps go back (needs PLAYWRIGHT_BASE_URL of a --static preview; ~7 min)
pnpm test:hot:app    # every module a signed-in boot loads, run again as a hot update does: no false reload (needs PLAYWRIGHT_BASE_URL)
```

Which suite covers which area (run in final review only if the change touches it):
- `test:popups` / `test:a11y` / `test:focus`: popup sandbox and sign-in screens; their `:app` variants cover the signed-in client.
- `test:sim`: sending, updates and the sign-in end to end (`lib/mtproto`, `apiUpdatesManager`, `appMessagesManager`), and the simulator itself (`src/tests/sim`).
- `test:editor:e2e`: composer (`components/chat/inputEditor`, `richMessageInput`).
- `test:peek:app`: hold-to-peek on photos (`components/mediaPeek`).
- `test:idle:app`: profile column (`components/sidebarRight`).
- `test:viewer:app`: media viewer paging (`components/mediaViewer`).
- `test:edit:app`: bubble transitions, shape, bubble sandbox, outgoing gradient (`components/chat/bubbleTransitions`, `bubbleShape`, `components/bubbleSandbox`, `outgoingGradientUnion`).
- `test:send:app`: sent message flights (`components/chat/sendFlights`).
- `test:react:app`: reaction menu flight (`components/chat/reactionFlight`).
- `test:theme:app`: chat theme picker (`components/chat/themeChooser`).
- `test:calls`: noise suppressor (`lib/calls/noiseSuppression`) and Opus DRED (`lib/calls/opusDred`).
- `test:memory:app`: long-session memory growth (caches, players, registries, workers).
- `node --test electron/test/*.test.cjs`: the desktop shell (`electron/`, only in the checkouts that have it), seconds long and outside the queue.
- `test:hot:app` (+ `test:popups`, `test:calls`): dev server hot updates (`scripts/hot-*.mjs`, `@helpers/hotRegistry`, `@helpers/hotModule`).

`test:a11y` runs against a plain unauthenticated server, so everything past the
login screen is outside it — the chat list, a conversation, the profile sidebar,
settings. `test:a11y:app` is that half, and it needs an authorized preview for
the same reason `test:focus:app` does.

`test:a11y` runs in parallel and sweeps every popup story with Axe in one theme
(`day`): roles, names and keyboard wiring do not change with the theme, only
colour does. `test:a11y:full` (`A11Y_ALL_THEMES=1`, implied on CI) sweeps all
four — run it after touching colours or theme variables. `A11Y_THEMES=night,tinted`
picks themes, `A11Y_STORIES=a,b` picks stories, `A11Y_WORKERS` / `A11Y_STORY_PARTS`
tune the split, and `--project=chromium` drops the other engines (~70 s).
`test:popups` works the same way: parallel, the story sweep split into parts
(`POPUPS_WORKERS` / `POPUP_STORY_PARTS`), Chromium unless `POPUPS_ALL_ENGINES=1`
(`test:popups:full`, implied on CI); `RTL_STORIES=a,b` (or `wallet/*` for a prefix)
narrows its mirror sweep. So does `test:focus`, on the popup suite's
kind of server (`playwright.focus.config.ts`): a part per worker but one, which
the sign-in sweep takes (`FOCUS_WORKERS` / `FOCUS_STORY_PARTS`,
`FOCUS_STORIES=a,b` picks stories).
`test:editor:e2e` too: parallel (`EDITOR_E2E_WORKERS`), Chromium unless
`EDITOR_E2E_ALL_ENGINES=1` (`test:editor:e2e:full`, implied on CI); and since its
every test opens the fixture by navigating, a Chromium worker keeps one page and
navigates it again for each test (`samePage` in `e2e/workerContext.ts`) — a new
document in a warm renderer, three times faster to open than a new page.

Playwright suites run on `vite.e2e.config.ts` — the dev server without hot
reload, so an edit made while a suite runs no longer reloads the page under it.
Each suite's server listens on a port of its checkout's own (`e2e/ports.ts`), so
the suites of different checkouts and worktrees run side by side.
The sandbox suites (`test:popups`, `test:focus`, `test:a11y`) and `test:sim` serve a content-hashed
cached static build (`scripts/e2e-static-server.mjs` → `tmp/e2e-dist/<hash>`,
built with `vite.popups-e2e.config.ts` and `minify: false, sourcemap: false`),
reused across them all and across spec-only edits/retries (~0.1 s startup,
~20 s after an edit of the app, with what the edit left alone taken from
`tmp/dev-transform-cache`; ~50 MiB RAM instead of rebuilding a ~4.5 GiB in-memory
`bundledDev` server on every run; `TWEB_E2E_STATIC=0` falls back to Vite `bundledDev`). A bundle has no
module URLs, so a test that reaches into the app — a store, `rootScope`, a popup
to open, a harness of `e2e/fixtures` — calls `window.e2eImport('/src/…')` in the
page, never `import('/src/…')`; it gives the app's own instance on either kind of
server. Write the path whole, as a string in the spec: the bundle can import
only the modules some spec under `e2e/` names that way (`namedE2eModules` in
`scripts/e2e-hash.mjs` reads them out), and asked for another,
`e2eImport` says so.
`TWEB_E2E_BUNDLED=0` serves the modules as they are; `popupSandboxHotRerun.spec.ts`,
which runs every module again by its URL, has a modules server beside the bundle
(skipped on narrowed runs of other specs).

`test:focus` answers a question the others cannot: not whether a control has a
name and a role, but whether a person pressing Tab can *see* where they are. It
photographs each control holding focus and again a moment after focus is
dropped, and a pair of frames that do not differ is a control with no visible
indicator. Reading computed styles instead does not work — a ring can live on a
pseudo-element or a sibling, and an outline on an `opacity: 0` overlay is
painted and invisible. It waits for nothing by the clock: each stop runs the
transitions it set off to their end and waits for the control to hold still.
Findings come with cropped before/after screenshots, so judge them by eye
rather than trusting the heuristic. The signed-in half needs
an authorized preview, and `test:focus:app` one of an account on the test
servers (a master seed with `"isTest": 1`, see `scripts/start-preview.sh`): it
opens every Settings screen and presses their rows, Privacy included, so on any
other page it refuses before it walks anything:

```bash
# test-seed.json: a master seed in tmp/ of an account on the test DCs; focus-test: an id no other account's preview had
TWEB_MASTER_SEED=test-seed.json bash scripts/start-preview.sh --detach --id focus-test    # prints the URL, say http://localhost:9005
PLAYWRIGHT_BASE_URL=http://localhost:9005 pnpm test:focus:app    # the URL it printed
bash scripts/start-preview.sh --detach    # prints the URL, say http://localhost:9001
PLAYWRIGHT_BASE_URL=http://localhost:9001 pnpm test:a11y:app
```

## Agents & shared tooling

Skills and commands live **in the repo** as the single source; per-agent
integration only points at them:

- **Skills** — `.claude/skills/*/SKILL.md` (standard Agent Skills format:
  `name` + `description` frontmatter, optional bundled scripts). Claude Code
  discovers them automatically. Codex discovers them via symlinks in
  `~/.codex/skills/` pointing at these directories. An agent without skill
  auto-discovery should still open the matching SKILL.md and follow it when a
  task fits its description. Paths inside skills are relative to the repo root.
- **Commands / prompts** — `.claude/commands/*.md` are slash-command prompt
  files (`$ARGUMENTS`-style placeholders); Codex reads them via symlinks in
  `~/.codex/prompts/`. Exception: `forge.md` is Claude-Code-only — it depends
  on a Claude statusline usage gate and will not work elsewhere.
- **Tool-name mapping** — skill/command texts may name Claude Code tools.
  Substitute your agent's equivalent: "Agent tool" / "subagent" / `Explore`
  → spawn a sub-task or do the search inline; browser-pane `preview_start`
  → run `bash scripts/start-preview.sh --detach` and open the printed URL;
  `AskUserQuestion` → ask in chat.
- `.claude/launch.json` (preview servers) and `.claude/settings.local.json`
  (permissions) are Claude-Code-specific; the Codex counterpart is
  `~/.codex/config.toml` (set `project_doc_max_bytes = 262144` if needed;
  `scripts/codex-review.sh` passes it itself).

Re-create the Codex symlinks on a new machine (run from the repo root):

```bash
mkdir -p ~/.codex/skills ~/.codex/prompts
for s in changelog graphify run-build tg-port-feature tweb-bugs tweb-mtproto-debug; do
  ln -sfn "$(pwd)/.claude/skills/$s" ~/.codex/skills/$s
done
for c in planner task refactor-popup-procedural; do
  ln -sfn "$(pwd)/.claude/commands/$c.md" ~/.codex/prompts/$c.md
done
```
