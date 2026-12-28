# Hot Reload & `hotReloadGuard`

Detailed reference extracted from `AGENTS.md`. Read before touching top-level singletons, tabs, import cycles, or `scripts/hot-*.mjs`.

## The app's top level: `hotReloadGuard`

**Strict rule — code below the app's top level never imports it.** The top level is the singletons
(`appImManager`, `appDialogsManager`, `appSidebarLeft`/`Right`, `internalLinkProcessor`), the tab registry
(`solidJsTabs/tabs`) and the popups and viewers they open (`showPremiumPopup`, `showStarsPopup`, `showForwardPopup`,
the stories viewer, `AppMediaViewer`, …). A component, popup, wrapper or tab reads them at call time from the
registry instead — never while modules are still being evaluated:

```typescript
// ❌ wrong — the whole app becomes part of this module's import graph
import appImManager from '@lib/appImManager';
import {AppSettingsTab} from '@components/solidJsTabs/tabs';

// ✅ right
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
hotReloadGuard.appImManager.setInnerPeer({peerId});
slider.createTab(hotReloadGuard.tabs.AppSettingsTab).open();
// in a Solid component, from the context:
const {appImManager} = useHotReloadGuard();
```

An import from the top level puts the whole app into the importer's graph: every test of it reruns on any edit
(`vitest --changed`), and an update that runs the importer again runs the app's top level with it. The singletons register themselves
where they are made; everything else is registered by `@lib/solidjs/hotReloadGuardValue`, which only the app's root
imports. A new entry: its type in `hotReloadGuard.ts`, its value in `hotReloadGuardValue.ts`. A test that mocks a
top-level module hands the mock over with `registerHotReloadGuard({...})`. A value or helper that low-level code
needs from a top-level module (a constant, a pure function, a small component) moves out into a module of its own
(`@lib/appColumns`, `@components/dialogElement`, `@components/stars/starsAmount`).

`src/tests/importGraphBudget.test.ts` is the ratchet: it fails when the largest import cycle, the modules whose edit
reloads the page, or the hot updates that make a second instance of a singleton grow past
`scripts/import-graph.budget.json`, or when the page's start comes to load the MTProto schema (535 KB, the worker's:
usually a page module importing a manager's util that serializes). `node scripts/import-graph.mjs` (`hmr`, `why <file>`, `hazards`, `funnels`,
`tests`, `cycle` — see its header) shows what an edit reloads and why, and which import closed a cycle; lower the
budget with `check --update` when the numbers shrink.

## What an edit does to a running page

The dev server rewrites every app module it serves (`scripts/hot-reload-plugin.mjs` → `scripts/hot-module-transform.mjs`)
and three dev-only runtimes keep the page together: `@helpers/hotRegistry` (what a module made), `@helpers/hotRefresh`
(components, in place of solid-refresh's runtime) and `@helpers/hotModule` (what sources call themselves). Nothing in the
sources asks for the rest, and the build is untouched. `console.debug` says what each update ran again (`[hot] run again: …`).

**Every page module takes its own updates**, so an edit runs that module alone. A module a worker loads as well cannot name
`import.meta.hot` (it would pull Vite's client into the worker): an edit of it reloads the page, its workers with it. So does
one of `src/index.ts`, and of a module that sets something up at its top level outside `hotListen` / `hotEffect`, or calls a function
of another module there that may (`REPEATABLE_CALLS` of the transform names those that do not).

**Functions.** A top-level function of an earlier evaluation passes its calls on to the latest one: a listener, a callback or
a method that holds it runs the edited code. A generator does not, nor a function called with `new`.

**State.** A top-level `const` whose value is state (anything but literal data, functions, another name for something, data the
module changes, or what `defineSolidElement` makes), a top-level `let` a function uses, and a static field made with a call are
made once per page. An edit of the code that makes one, a function called for it included, reloads the page.

**Classes.** The first evaluation's class stays the one the instances and `instanceof` hold, and each later evaluation copies
its methods onto it. What a live instance cannot take reloads: a constructor or field initializer, a method the constructor
calls or that it holds as a value (`this.x.bind(this)`), a custom element's lifecycle callback, private members (`#x`) of a class whose code changed — unless
its work can be made again: `hotHostsBy(import.meta.hot, selector, TheClass)` at the end of its module.

**Components.** A changed component — its code, a table or a function it reads — runs again, and only that one. What runs is
the nearest piece that puts everything back:

- the instance itself, where Solid follows its output; an element taken out of it by hand (`wrapSolidComponent`, a moved root)
  is replaced where it stands, with the classes and attributes set on it from outside;
- the component whose code made it, when it was taken out by hand or got a `ref`: that code wires it again;
- the host it stands in, when no component did (below); one made in a `ref` or an effect of a component for a place outside of
  it belongs to the host of that place;
- the page, when a `ref` was handed to code that runs once and nothing can build it again. A `ref` that is only kept is no
  reason: pass it through `hotRef(…)`, by a name (Solid hides a call in JSX behind a function of its own).

JSX of a component is an accessor in development, and so is `<Tabs.Menu>`, a member of one. Code that takes it for an element
(`container.append(…)`, `as HTMLElement`) goes through `unwrapSolidElement(…)` (`@helpers/solid/wrapSolidComponent`): without it the
page shows the text `function () { [native code] }`.

**Hosts** are what code that is no component builds. `hotHost(import.meta.hot, element, {rerender, whole, filled, own})` says how to
build one again: `whole` for any changed component in it, `filled` for a component that fills it by hand, `own` for one that is
too much to build again when only what its makers call has changed. There are:

- a message (`ChatBubbles.safeRenderMessage`): rendered again in its place for any change its rendering comes to;
- a row of the chat list, the list of a folder, the folders' tabs, the search over them (opened again with its query), a list of topics;
- a sidebar tab: one of a component (`renderHotTab`) is put back to what it was before that filled it, then filled again; one
  written as a class (`SliderSuperTab.open`) is made anew in its place by the same `init(…)`. What its opener left on the tab's
  `middlewareHelper` goes on. The page reloads when a tab opened over it was given functions, or is listened to by its opener;
- the chat (`AppImManager.reopenChat`): a new one opens in its place, with its draft, search and scroll (an empty one, when none is open), for a change of `Chat`,
  `ChatTopbar`, `ChatInput`, `ChatSelection`, `ChatContextMenu`, or of `ChatBubbles`' constructor and what sets it up once (`once` of its `hotHostsBy`). The page reloads instead with
  other chats under the open one, a popup over it, which may send through it, a phone's profile over it, a paid reaction or
  message that can still be undone, a hashtag searched for beyond it, or while the account is being switched;
- the emoticons panel (`createShown`): made anew with the chat that holds its button, and opened as it was;
- the media viewer: another one opens over the same media, at the same time of a video (a live stream's reloads the page);
- a context menu: closed, the next opening makes it by the new code;
- what a function opens: a popup whose content is written there (`createPopup` in `showXxxPopup`), and anything else that says how
  to close it, `const forget = import.meta.hot && hotReopen(import.meta.hot, close, element)` (a tooltip, the media editor, a notice
  above the chat list), with `forget?.()` once it is closed. It is opened again by the same call. That
  function must only read before it opens, and what it returned goes on for the one opened again: a promise is settled by the latest
  one, a function calls it, a handle passes its members on. A caller that used the handle (`popup.selector`, `popup.show()`) may have
  set that up or shown it, so then the function it was called from is called again, if that opens too (its name says so: `showXxx`,
  `openXxx`, `confirmXxx`, `pickXxx`, `chooseXxx`, `xxxPopup`), or the page reloads. For a component that changed in it, a popup opened by
  a press in another one is opened again alone. An edit of `PopupElement` opens the popup again, or reloads the page with several of them open. A popup marked as open in a module's state says it
  is closed in a cleanup. A component that merely opens the popup is left alone, and one whose element code of the popup itself took
  and added to has the popup opened again;
- a piece made once whose maker keeps it (`{container, destroy}`: the call's plate, the player's): `hotPiece(import.meta.hot, make)`
  makes it anew in its place, under the object the caller holds.

What a function or a method that is no component made (JSX in `showXxx()`, in a class; `document.createElement`, `ButtonIcon(…)`,
`createXxx(…)`, `wrapXxx(…)` in any of them) is built again with the host it stands in. What is still seen as its earlier code
made it 3 s after an edit of that code reloads the page, and what is hidden then (a player's plate) does as it is shown: an
edit shows everywhere, or the page starts over; so it does when a host fails to be built again, or a function whose popup is open is gone. A change of what such a function calls builds the host again too, but reloads
nothing.

A new screen built by hand registers a host; a new class that builds a chat's part adds its `hotHostsBy`, and so does one
whose instances a settings tab holds (`PrivacySection`, `CheckboxFields`: `.sidebar-slider-item`).

The registry compares code by hashes of the module as served, not by `Function.toString()`: a bundled preview prints the same
function in one way in its bundle and in another in a patch.

A `const` or `enum` importers hold, a re-export: when one changes, the importers run again. A TypeScript namespace that holds
state (`I18n`) cannot be kept without its code: its module reloads when it runs again.

What a module *does* at its top level runs again with it, and is left to the module: a listener goes through
`hotListen(import.meta.hot, rootScope, 'event', onEvent)`, any other setup with a cleanup (an interval, a window
listener with options, a root with effects) through `hotEffect(import.meta.hot, () => cleanup)` (`@helpers/hotModule`),
so the new one replaces the old. A top-level statement that acts on kept state (`promise.resolve()`,
`Tab.prototype.init = ...`, `if(...) set.add(...)`, `Object.assign(state, ...)`) is kept with it, and so is a table it reads: it runs once per
page, and an edit, an addition or a removal of one reloads. A custom element: `define` behind `if(!customElements.get(TAG))`, instances built by
`new (customElements.get(TAG) as typeof X)()` (a `static create()`), since a re-run module's class is unregistered.

A function read as text to run in another realm (`(${pdfFrameMain})()`) must have nothing of this one in it: `@refresh skip` in its
module's comment keeps the dev server's calls out, and an edit of it reloads the page. So does a module whose openers do more than
read before they open (`wallet/tonConnect`: they take a request off a queue), and a popup where money, a signature or a password is
under way (`popups/payment*`, `starsPay`, `wallet/vaultPrompts`): give a new one of these the comment too.

What is opened again starts from what it was opened with: what was typed, picked or added in a popup since is gone, as after a
reload, and so is where a search in the sidebar was narrowed to.

A module another one accepts by name, or a part of an `index` accepted so (`chat/inputState`, `chat/inputEditor`), takes no updates
of its own: the one that accepts it knows how to put it in place of the live one.

What stays as built until it is built again: the DOM and the state a method that already ran made, outside of any host, and what a
constructor got from a function of another module (the callback `handleTabSwipe(…)` returned it), unless `hotHostsBy` names the class.

Known limits: reload by hand after

- renaming a variable that holds kept state (`[state, setState]` → `[state, updateState]`): the new name gets a new state, and live code
  stays with the first one; or adding `hotHostsBy` to a class that is live already;
- an edit that only moves a line break after `return`, or only changes which import a class method's name stands for;
- a change two or more methods down from the one that made the element (`init()` → `title()` → `label()`), or of a method of a media viewer's
  subclass that only changes elements already there;
- a change of a listener `ChatBubbles` sets up once outside the methods its `once` names, of `renderFoldersTabs()` itself, or of the only
  popup opener of a module as it is moved elsewhere; a component taken off a member (`Tabs.MenuGradient`) and given another name;
- creating a file that a worker already imports, or that `import.meta.hot.accept('./file', …)` already names (restart the server).

An edit of the folders' tabs closes an open archive, one of a message with a sponsored one inside takes that away until the chat is opened
again, and with a syntax error at the server's start the page is to be reloaded once it is corrected.

A reload the page asks for goes through the dev server, so the log says "page reload <file> (<reason>)".
`import.meta.hot.invalidate()` does not reload, it re-runs the importers. `@helpers/hotRegistry`, which every module
imports, worker code too, neither names `import.meta.hot` nor imports anything, nor needs timers: an AudioWorklet, which has none, runs it too.

`e2e/popupSandboxHotRerun.spec.ts` (in `test:popups`) and `test:hot:app` run every module the sandbox, or a signed-in
boot, loads once more with the same code, as a hot update does, and fail on a reload none of these rules asks for.
