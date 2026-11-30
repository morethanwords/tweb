# Plugins

This repository is upstream tweb (`morethanwords/tweb`) plus this folder.
**No upstream file is edited.** Everything the fork adds lives in
`src/plugins/`; the only other files are the two workflows GitHub reads from
`.github/workflows/plugins-*.yml`. Merging upstream therefore never conflicts,
and `src/plugins/tests/footprint.test.ts` keeps it that way.

Core still needs to call into the plugins in a few places. Those calls are not
in core's files: they are **core patches** — short find/replace edits listed in
`sdk/corePatches.ts` — applied to upstream's source as Vite serves or builds
it. Upstream's own commands (`pnpm start`, `pnpm build`,
`scripts/start-preview.sh`) run the app without plugins; use the commands below.

```
src/plugins/
├── index.ts               # the enabled plugins, in install order
├── vite.config.ts         # upstream's vite.config.ts + the core patches
├── vite.preview.config.ts # upstream's vite.preview.config.ts + the core patches
├── start-preview.sh       # upstream's start-preview.sh, run with the config above
├── build/                 # the Vite plugin that applies the core patches
├── sdk/                   # the plugin SDK (no plugin-specific code)
│   ├── corePatches.ts     # THE list of places core calls into plugins
│   ├── hooks.ts           # filters + slots: FilterMap / SlotMap, applyFilter, registerSlot
│   ├── pluginSlot.tsx     # <PluginSlot name="…"/>, rendered by a core patch
│   ├── patch.ts           # patchMethod: before / after / around on existing methods
│   ├── settings.ts        # createPluginSettings: persisted at settings.plugins.<id>
│   ├── plugin.ts          # definePlugin, installPlugins, scoped auto-dispose
│   ├── ui.ts              # openSettingsTab and other core-behaviour helpers
│   └── contracts.ts       # source-level checks of the core members plugins rely on
├── ci/                    # gate.sh, typecheck.mjs, the sync and review agents' prompts
├── tests/                 # SDK tests + the core-patch, contract and footprint guards
└── aiTranslate/           # a plugin (its own tests in aiTranslate/tests/)
```

## Running

| What | Command |
|---|---|
| Dev server | `pnpm exec vite --config src/plugins/vite.config.ts` |
| Signed-in preview | `bash src/plugins/start-preview.sh --detach --label '…'` (same flags as `scripts/start-preview.sh`) |
| Production build | `pnpm exec vite build --config src/plugins/vite.config.ts` |
| Another upstream config | `TWEB_VITE_CONFIG=vite.e2e.config.ts pnpm exec vite --config src/plugins/vite.config.ts` |
| Plugin tests + guards | `pnpm exec vitest run src/plugins` |
| Typecheck, core patched | `node src/plugins/ci/typecheck.mjs` |
| Everything CI checks | `bash src/plugins/ci/gate.sh "$(git merge-base HEAD upstream/master)" gate.txt` |

`pnpm test` and `pnpm run typecheck` work as upstream's do; they see upstream's
files unpatched, which is why the last two rows exist.

## Two ways to reach into core

| Need | Use |
|---|---|
| Act at a method boundary (after a method builds the DOM, before a listener is attached, …) | `ctx.patch(Class.prototype, 'method', {before, after, around})` — at runtime, nothing in core changes |
| Change a value in the *middle* of a method or a JSX tree | a filter (`applyFilter`) or slot (`<PluginSlot>`), wired in by an entry in `sdk/corePatches.ts` |

Prefer a runtime patch. Add a core patch only when there is no method boundary
— and make its hook generic (named after what core is deciding, not after the
plugin), so the next plugin can reuse it.

## Core patches

`sdk/corePatches.ts` is the complete, test-enforced list. Today:

| File | Hook |
|---|---|
| `src/pages/bootstrapIm.ts` | `boot`: loads `@/plugins` and installs them before `appDialogsManager.start()` |
| `src/components/chat/bubbles.ts` | `translation.includeOutgoing` |
| `src/components/chat/messageRender.ts` | `translation.includeOutgoing` |
| `src/components/chat/contextMenu.ts` | `translation.includeOutgoing` |
| `src/components/chat/bubbleParts/solidMessageBody.tsx` | `translation.result` |
| `src/components/translatableMessage.ts` | `translation.result` |
| `src/components/sidebarLeft/tabs/settings.tsx` | `<PluginSlot name="settings.sections"/>` |

An entry is `{file, hook, find, replace, imports, note}`:

- `find` is upstream's code, verbatim, and must occur **exactly once** in the
  file. Anything else stops the build (and the dev server shows it as an
  overlay) — a patch is never applied to the wrong place or half-applied.
- `replace` keeps the line count, and `imports` are appended at the end of
  the file, so line numbers in stack traces and source maps match upstream's.
- With no plugin installed every hook returns its input unchanged.

New filter or slot? Declare it in `FilterMap` / `SlotMap` (`sdk/hooks.ts`), add
an entry to `CORE_PATCHES`, and add its name to `HOOKS` in
`tests/corePatches.test.ts` — the tests fail until all three agree.

## Writing a plugin

```ts
// src/plugins/myPlugin/index.ts
import ChatInput from '@components/chat/input';
import {definePlugin} from '@/plugins/sdk/plugin';

export default definePlugin({
  id: 'myPlugin',            // also the settings key — never rename once shipped
  name: 'My plugin',
  setup(ctx) {
    const settings = ctx.settings({enabled: true});
    ctx.addFilter('translation.includeOutgoing', (value) => value || settings.values.enabled);
    ctx.patch(ChatInput.prototype, 'updateSendBtn', {after: (input) => {/* … */}});
    ctx.registerSlot('settings.sections', MySettingsRow);
  }
});
```

Then add it to `PLUGINS` in `src/plugins/index.ts`, and list every core member
it patches, calls or reads in a `contracts.ts` wired into
`tests/contracts.test.ts`.

Everything registered through `ctx` is undone by `dispose()`. A plugin whose
`setup` throws (for example, a patch target that upstream renamed) is rolled
back and logged; the app and other plugins keep running. Filters and
`before`/`after` patches that throw at call time are logged and skipped, so core
still runs.

## Merging upstream

```bash
git fetch upstream && git merge upstream/master   # never conflicts
pnpm exec vitest run src/plugins                  # the guards + plugin tests
node src/plugins/ci/typecheck.mjs
```

- **`corePatches.test.ts` fails** → upstream moved code a core patch is
  anchored to. Read upstream's new code, and update that entry's `find` /
  `replace` in `sdk/corePatches.ts` (its `note` says what the patch does).
- **`contracts.test.ts` fails** → upstream renamed or removed a member a plugin
  relies on. Fix the plugin.
- **`typecheck.mjs` fails in a core file** → a patch still applies but no
  longer type-checks against upstream's code around it. Fix the entry.
- **`footprint.test.ts` fails** → something outside `src/plugins/` differs
  from upstream. Move it here.

## Automated upstream sync

Two workflows keep this repository on top of upstream:

1. **`plugins-upstream-sync.yml`** (hourly, or by hand): if
   `morethanwords/tweb` master has new commits and no sync PR is open, merges
   them on `plugins/upstream-sync`, runs a Claude Code agent with
   `src/plugins/ci/sync-prompt.md` to adapt the core patches and plugins
   (it may change `src/plugins/` and nothing else — the workflow checks), commits,
   opens a PR, and dispatches the review.
2. **`plugins-review.yml`**: runs `src/plugins/ci/gate.sh` (patched typecheck,
   lint, plugin tests and guards, footprint, a patched production build, and the
   full suite compared with upstream's own failures), then a second, read-only
   agent with `src/plugins/ci/review-prompt.md`. A script, not an agent, merges
   with a merge commit only when the gate passed, the reviewer approved, and the
   PR is not labelled `needs-human`; otherwise it comments and labels it.

A `needs-human` PR blocks later syncs until someone merges or closes it.
Re-run the review on it with *Run workflow* on `plugins-review.yml`.

Needs one repository secret: `CLAUDE_CODE_OAUTH_TOKEN` (from
`claude setup-token`) or `ANTHROPIC_API_KEY`, and *Settings → Actions →
General → Allow GitHub Actions to create and approve pull requests*.

## Known trade-offs

- Upstream's own entry points run the app without plugins: `pnpm start`,
  `pnpm build`, `scripts/start-preview.sh`, the preview pane in
  `.claude/launch.json`, and the Playwright suites (their configs import
  upstream's Vite config directly). Use the commands in *Running*.
- `pnpm run typecheck` and editors see core unpatched; a core patch is
  type-checked only by `ci/typecheck.mjs` (about 10 s).
- `src/plugins/index.ts` is an HMR boundary: editing a plugin disposes and
  reinstalls the plugins without a page reload, but composer inputs already
  on screen keep what the old version attached until the chat is reopened.
  Editing `sdk/corePatches.ts` restarts the dev server.
- Plugin settings tabs are declared outside `solidJsTabs/tabs.ts`, so they are
  not in the generated settings-search index.
- `openSettingsTab` re-implements the "collapsed sidebar → settings popup"
  check from `AppSidebarLeft.createTab`, because core's list of such tabs is a
  local constant.
- Patches reach into class internals; TypeScript does not see private members
  through `patchMethod`, which is what `contracts.ts` compensates for.
- Agent instructions for this fork live here, not in upstream's `AGENTS.md`;
  point an agent at this file before it works on a plugin.
