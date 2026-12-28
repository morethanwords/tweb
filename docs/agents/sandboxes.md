# Previews, Sandboxes, and Memory Profiling

Detailed reference extracted from `AGENTS.md`. Read the relevant section before modifying preview tooling, popups, widgets, bubbles, or memory diagnostics.

## Preview

Launch an authorized local preview with `bash scripts/start-preview.sh` (never
plain `vite`) — it mints a fresh per-preview auth + picks a free port. Flags and
details: see the script header. `.claude/launch.json` wires it into Claude
Code's preview pane; other agents run the script directly and open the printed
URL with their own browser tooling.

**One preview per checkout, shared through leases.** An agent runs
`bash scripts/start-preview.sh --detach` (outside Claude Code's Bash sandbox —
inside it the script refuses, since no other process or port is visible there).
When a preview of the same checkout — so of the same branch — already runs in
the same mode, it hands back that preview's URL instead of starting a second
one; either way it returns once the preview answers. Use the URL it prints, even
if it is not the port you asked for. The caller holds a lease on what it got —
inside Claude Code the session does; an agent whose shell lives for one command
sets `TWEB_PREVIEW_HOLDER=<its name>` — and `--stop` (on `--port`, or on
everything you hold) drops yours and stops the server only when nobody else
holds it; `--list` shows what runs and for whom; `--prune [hours]` (default 24)
stops unheld non-9001 previews that have been idle that long.
**Never stop a preview any other way** — not by pid, port, `pkill vite` or a tmux
session: another session may be using it. A separate preview (another account,
a clean origin) takes its own `--id`.

**What it serves.** The dev server with hot reload, as one bundle kept in memory
(Vite's Full Bundle Mode, `scripts/bundled-dev.ts`): ~65 requests and 6 MB compressed
for a first signed-in page instead of ~3200 and 21, so over the network it opens about
as fast as the built bundle. A request from outside this machine still gets the
**built** bundle (rebuilt on edit, the page reloads itself) unless the URL says
`?static=0`; `?static=1` gives that bundle on localhost, and `TWEB_PREVIEW_REMOTE=dev`
makes hot reload the default for everyone. What to know about the mode:

- The first page of a started server waits for the app to be compiled (~10 s; ~25 s
  with an empty cache), and the first one after an edit for the bundle to be put
  together again (~1-2 s). What Babel and Sass make of a source is kept in
  `tmp/dev-transform-cache` of the main checkout, for all checkouts
  (`scripts/dev-transform-cache.ts`).
- A part of the app is compiled when a page first imports it, but for what a boot
  itself imports: `BOOT_IMPORTS` in `scripts/bundled-dev.ts`. The server's log says
  when an entry there is stale; add to it what a boot starts to import.
- Modules have no URLs, but `import('/src/….ts')` from a script driving the page
  still gives the instance the page runs, for a module that has run in it.
- A page that comes to run a module edited since it was loaded (a tab opened for the
  first time) reloads itself, and says so in its console: its bundle has the old code.
- An open page's own output is kept while the pages loaded since are few (`KEEP_PAGES`); after that it reloads as it asks
  for a part of the app it has not opened yet.
- `--unbundled` serves every module on its own, as Vite does by default: for a fault
  that may be the bundle's, and for `pnpm test:hot:app`, which runs modules again by
  their URLs. It needs another `--id` beside a running preview.
- An edit of the Vite config starts the server's process anew, under the same pid, and
  open pages reload when it is back. A server that has grown does so by itself once it
  holds 4.5 GB and no page is open, or 8 GB and something is edited: it starts at ~2.5,
  each edit of a worker's code leaves ~30 MB behind, each part of the app a page is the
  first to open ~60.

**Name it by the task.** Pass `--label '<a word or two>'` saying what the
checkout works on — not the branch name, in the language you talk to the user
in. Several previews run at once, and the label is how the user tells them
apart: the tab title starts with it, and a badge in the preview's bottom-left
corner lists every running preview by label, as does `/_previews` on any of
them. The label belongs to the checkout (`tmp/preview-label`) and outlives a
restart; pass it again to rename.

## Popup sandbox

Every popup, opened by click with mock data and **no Telegram traffic**. Two ways in:

- `?popups=1` on any dev/preview build (`.claude/launch.json` has a
  `tweb-popups` server for it — a plain vite server is enough, no auth needed).
  `src/index.ts` hands over before the session is restored, so nothing but the
  sandbox ever runs.
- `showPopupSandbox()` from the console of a running app, signed in or not, or
  Settings → Experimental → Popup Sandbox (a dev server, and the bundle a preview
  builds for a remote device; a production build has neither sandbox). The
  panel opens over the app and closing it (×) puts the real managers back. The
  fixture peers/messages are merged into the mirrors key by key rather than
  replacing them, so a live session's own cache survives. While it is open, an
  edit a story module takes reloads the page (`?popups=1` reloads for every
  edit); the app's own edits stay hot.

Signed in, the panel offers a second data source — **My data** — which builds the
stories out of the session's own dialogs, messages and gifts instead of the
fixtures, and runs them against the real managers. Writes are held back by a
name heuristic that fails closed (`liveManagers.ts`): only `get`/`is`/`has`/`can`
… reach the real manager, everything else resolves to `undefined` and is listed
in the panel. **Let popups write** removes that guard, and then a confirm button
does the real thing — deletes, leaves, pays. Stories with no live equivalent (a
payment form, a gift code) are marked `fixtureOnly` and stay on fixtures.

Either way every `rootScope.managers` call is answered from
`src/components/popupSandbox/`.

- A **story** is one popup in one state — arguments plus the manager answers it
  needs. They live in `src/components/popupSandbox/stories/`; add a file there
  and import it from that folder's `index.ts`. Import the popup module *inside*
  `open()`, never at the top (the popup graph has import cycles).
- A story asks `open(ctx)` for a peer by KIND (`ctx.peer('channel')`), a message
  (`ctx.message()`), a chat (`ctx.chat()`) or a gift — never for a fixture by
  name. That indirection is what lets the same story render from fixtures or from
  a real account; a story that reaches into `fixtures.ts` directly cannot go live.
- Anything a story does not answer resolves to `undefined` and is listed under
  "Unanswered manager calls" in the panel — that list is the to-do for making a
  half-rendered popup complete.
- The panel's theme select switches between `system` and every shipped theme
  (`day` / `night` / `light` / `tinted`) and survives a reload — the mock
  managers discard settings writes, so it is kept in `localStorage` instead.
  The direction select beside it (`ltr` / `rtl`) is kept the same way and lays
  every story out right to left; `?rtl=1` in the URL does the same.
- Going through 200+ stories takes more than one sitting, so each row has a
  checkbox for "I have looked at this one" and the list can be sliced by it —
  **All / Unchecked / Checked**, counted within whatever the search box is
  showing. Both the marks and the chosen slice live in `localStorage`
  (`checkedStories.ts`), so the reload an edit triggers does not restart the pass.
- **To look at a story, run `node scripts/ui-check.mjs <story>`** instead of writing a browser
  script: it finds this checkout's preview, opens the story, does the steps given to it and
  photographs it in LTR, RTL and a narrow window on one sheet (it prints the path). The browser
  stays open for the next run, with the sandbox loaded: the first run takes 10-30 s, the next ones
  2-3 s, one after an edit the page's load more. A steps file, or stdin, is plain code over a few
  helpers:

  ```bash
  node scripts/ui-check.mjs newMedia - --views ltr,night <<'STEPS'
  await click(popup().locator('.btn-menu-toggle'));
  await shot('menu');
  await click('Hide with spoiler');
  await shot('spoiler');
  STEPS
  ```

  Steps of your own have to know what it does for them: a toast takes the next click to itself,
  and a row's ripple covers its text, so a click on the text waits forever. `--app` opens the
  signed-in app on a preview of its own (stop it afterwards), in 2-3 s after the first run: use it
  for scenarios in the app too, a script that starts a browser waits 7-9 s for it every time.
  `--offline` starts it with no network; the head of the script lists the rest. The page keeps what
  earlier steps changed in the app's state; `--fresh` takes a new browser. The very first edit after a preview's start can take the server ~5 s
  to notice: a run right after it may still show the old code.
- `window.popupSandbox` (`ready` / `show` / `hide` / `list` / `open` /
  `closePopups` / `calls` / `unhandled`) drives the same registry from a script;
  `calls` and `unhandled` follow the active data source.
  `pnpm test:popups` runs the `e2e/popupSandbox*.spec.ts` suites in headless
  Chromium (~50 s): `popupSandbox.spec.ts` opens every story and fails on one
  that throws, never becomes visible or never leaves — twice, with full and
  with reduced animations; the others drive the composer's popups.
  `pnpm test:popups:full` adds Firefox and WebKit (~3 min).
- `src/tests/popupSandboxCoverage.test.ts` fails when a module under
  `components/popups/` can open a popup and no story imports it, so a new popup
  cannot land without one. It also fails when a story builds its popup out of a
  fixture without being marked `fixtureOnly` — that mark is what keeps live mode
  from quietly showing made-up data.

## Widget sandbox

HTML widgets — messages whose media is `messageMediaWidget` (layer 233), a zlib stream of
the widget's source — run on widget-sandbox v0.6.5, vendored in `src/vendor/widget-sandbox`
(its `UPSTREAM.md` lists tweb's own changes, with the measurements behind them). In every
browser the engine runs **off the page's thread** (the `worker` transport): one engine
worker per page runs every widget, each in a copy of a QuickJS VM (wasm) warmed once there
(a few milliseconds and ~5 MB a widget), with its validator beside it; the page only applies
what the widget draws to a shadow root and answers its layout queries. The widget's code
waits for those answers without knowing — JSPI where the engine has it (Chromium, Safari),
an asyncify build of the same QuickJS elsewhere (Firefox;
`src/vendor/widget-sandbox-quickjs/scripts/asyncify.mjs`). Nothing of a widget's own code
may run on the page's thread: keep new work for it in the engine worker. The engine in the
page (`inline`, also what a page without workers gets), a worker per widget (`sab`) and
the engine in an iframe (`frame`) are debug switches; `sab` needs a cross-origin isolated
page, which the dev server gives Chromium for a page opened with `?isolate=1`
(`Document-Isolation-Policy`).

**The time over a widget.** With no caption below the widget (none, or one shown above it) the message's time is
drawn over the widget's bottom corner, as over a photo, and the widget is told the band and the corner the time takes
(the content safe area: `env(safe-area-inset-*)` and `TelegramWidget.contentSafeAreaInset` in the widget,
`lib/widgetSandbox/safeArea.ts` here); the widget sandbox's Time switch draws it the same way.

**A widget enters its bubble drawn.** While the bubble is built the widget runs its first
task in a hidden copy of the bubble — the same classes and inline styles from the chat's
bubbles column down, laid out at the column's width (`components/widgetSandbox/staging.ts`)
— and the chat waits for that (the bubble's `loadPromises`; the start waits until the chat
waits, by when the classes that set the bubble's width are on it). The frame moves into the
bubble in the moment it enters (a custom element's `connectedCallback`), so the chat lays
the bubble out — and keeps its scroll — with the widget's content and height already in
it. That holds for the widgets in sight; the chat waits for no other. An opening chat counts
its first screen with each widget's height known in advance (`lib/widgetSandbox/sizing.ts`:
the bot's, else the one it reported when it last ran at this width and text size, kept per
message on the account's disk beside the widgets' storage (`lib/widgetSandbox/heights.ts`), else the lowest a
widget is), counts again as the widgets it
waits for report theirs, and lets go of one whose message falls out of sight; a bubble that
goes in out of sight (the rest of the page, history loaded by scrolling) keeps the widget's
place at that height and the widget starts a screen before it comes into view
(`WidgetBlock`'s `lazy`). A height change above the screen keeps what is on screen in
place: the chat's scroller does not anchor its content by itself. A widget that starts
again where its picture is (shown after it was parked, new HTML) starts hidden over the
picture and takes its place once it has drawn. Past
`MAX_LIVE_WIDGETS` the widgets hidden the longest keep their last picture without an
engine (`WidgetHost.suspend()`) and come back to life when shown.

The client side follows upstream's `docs/client-checklist.md`: the bubble
(`components/chat/bubbles.ts`, `components/widgetSandbox/widgetBlock.tsx`) sizes the
widget from the bot's `width` / `height` (200 px minimum width, heights in 50…600,
clipped), passes the bubble's colours as the theme (an outgoing bubble of a gradient that
holds a widget is of one colour, the one the gradient shows most: `.bubble.is-out.widget-message`,
`--message-out-gradient-solid-color`), confirms every external link with
the whole URL (`lib/widgetSandbox/actions.ts`) and keeps each message's Web Storage on
disk (`appWidgetsManager`, deleted with the message, the history, the account and on
Clear cache). Rendering is on unless the server's app config says `web_widgets_disabled`
(`isWidgetRenderingEnabled`); `localStorage['tweb-widgets'] = '0'` turns it off in a browser.

A widget is fixed code plus changeable state. The bubble hands it the message's chat
state and shared state and the server's flags as they are (`lib/widgetSandbox/messageWidget.ts`);
the bot's edits of the state (`updateMessageWidgetData`, or an edit of a supergroup's post)
reach the running widget through the bubble's edit path (`WidgetHost.setData`, nothing
restarts); its requests go out like a callback button's press
(`appWidgetsManager.getBotWidgetQueryAnswer`); a shared widget (`widget_id`) that watches its
shared state is polled while in view, through one message per `widget_id` at the server's
period (`lib/widgetSandbox/publicData.ts`); and a message with `can_query` shows the network
marker in its time, which explains itself on a tap or hover. A height change on screen
keeps the edge the widget chose (`setResizeAnchor`) where it is. Widgets get no Gram Wallet
yet, so the client passes no `context.wallet`: `TelegramWidget.wallet` is null and the
framework refuses wallet calls and requests for the wallet (`onWallet`, the wallet window
and `with_wallet` come with the wallet's side of it).

A widget's DOM lives in the app's page, so `index.html` carries a Content-Security-Policy
that keeps markup from reaching the network (images, media, fonts and style sheets only
from the app, `data:` and `blob:`; no form submissions, no plugins). Frames, scripts and
connections are not restricted: mini apps, games and payment forms are third-party
frames. A new feature that loads an image, a font or a media file from another host
has to go through the app (as Telegram's files do, by MTProto into `blob:`) or widen the
policy deliberately. Instant View's HTML embeds are written into `public/embed.html`
(a sandboxed frame without `allow-same-origin`), not a `srcdoc` frame, which would
inherit the policy.

They have a sandbox of their own on the popup sandbox's panel and mock environment:
`?widgets=1` on a dev or preview build (the preview's built bundle included), or over a
running app: Settings → Experimental → Widget Sandbox, `(await widgetSandbox()).show()`.
It lists every fixture widget (`src/lib/widgetSandbox/fixtures/`, a copy of part of
upstream's corpus, all of its attack corpus and its conformance set, and tweb's bench
widgets and two attacks of its own) and shows the one picked
— or, in the **All in a row** view, every listed widget one after another, scrolled
(filter first: each one starts). The engine (worker / inline / sab / frame), sab's
renderer and the worker's suspension (JSPI / asyncify) and number of engine workers switch
live; what widgets ask the client for (a link, a t.me link, a haptic) is listed in the
panel instead of done, and their storage lives in memory. A mock bot answers their
requests, and a mock Gram Wallet their wallet calls (the Wallet switch: none, or a window
the user confirms or declines, or a wallet that refuses). The **Bench** view measures
every engine this browser can run against the others on the same widgets
(`lib/widgetSandbox/bench.ts`: starts, a batch, animations, script work, layout queries,
a large DOM, memory where the browser tells it) and gives the table as Markdown.
`window.widgetSandbox()` drives it from a script (`open`, `setView`, `setRenderer`,
`setTransport`, `setSuspend`, `setEngines`, `setWidth`, `setTheme`, `actions`, `bench`),
and also puts fixture widgets into the open chat as messages nobody sent (`inject()`: all
of them; `inject(name, {width, height})` with the bot's size). It is
covered by `e2e/popupSandboxWidgets.spec.ts`, part of `pnpm test:popups`, which also runs
the whole attack corpus against a canary on a port of the checkout's own
(`e2e/widgetCanary.mts`, started by the popups config, whose servers aim the corpus,
written for 127.0.0.1:9999, at it).

## Bubble sandbox

A bubble of the open chat put in any state by click, as many times as it takes
to watch the change between two states: `showBubbleSandbox()` from the console
of a signed-in dev server or preview bundle, or Settings → Experimental → Bubble
Sandbox, with the chat open first (switching chats closes it). Its panel
(`src/components/bubbleSandbox/`) acts on the last bubble in view, or on the
ones picked (Pick, then a click; Shift adds). A state is the message as it is
with parts of it changed, axis by axis (`states.ts`: text of every kind, media
of the chat's own, edited, views, a pin, a forward, a reply (a quoting one, one
whose quote comes late), buttons, reactions (their counts, custom emoji, stars),
a voice message's text — a change of a new kind is a new axis or option there),
and showing one hands the chat the events the worker would hand it for that
change, in that tab only (`dispatchEventSingle`): nothing reaches Telegram.
Stream has a bot's answer come in pieces at the chat's end the same way, and go
when pressed again. Skeleton previews the chat loading skeleton (Overlay, Above
cached message, and Top pagination, with variant, bubbleless overrides, and a
Transition replay into `animateAsLadder`) over the open chat without network
traffic. After every
change it says whether the chat changed the bubble in place or rendered it
anew, and for what. Shuffle and Auto go through the ticked axes, Back returns
to the state before (Space on a focused button repeats it); the animation
level, the speed every WAAPI animation plays at, the direction and how an edit
shows in the time are switched there too. Closing it, or leaving the chat, puts
everything back. `window.bubbleSandbox` drives it from a script while it is open.

## Memory

What a tab costs, and where it went. Chrome charges a tab for every SharedWorker
it hosts (MTProto, the crypto and lottie pools) and for memory no JS heap shows,
so `performance.memory` alone says little.

- `await memoryReport()` in the console: this thread's structures plus a round
  trip to every worker of the tab, and the records those workers set.
- `?memoryWatch=1` (off otherwise — a developer's own tab, never every user's):
  a sample every 15 minutes into localStorage, with what the tab was doing
  (`ctx.*`) and the records kept beside them, for as long as the URL carries the
  flag (a reload and a restored tab keep it). `memoryWatch()` in the console
  does the same until `memoryWatchStop()`. Read it with `memoryWatchSummary()`,
  `downloadMemoryWatch()`, or inside `downloadLogs()` in line with the logs.
- A worker remembers the moment a holder of its sets a record, with what it held
  then (`createPeakRecorder` in `@lib/debug/memoryStats`; the lottie heap uses it).
- From outside the page, `MemoryProbe` (`e2e/memory.helpers.ts`) reads what the
  page cannot: every isolate's heap, the renderer by allocator (a memory-infra
  dump) and the DOM's counters. `test:memory:app` is built on it.
