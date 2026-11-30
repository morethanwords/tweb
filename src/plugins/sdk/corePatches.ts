/*
 * The complete list of places where core knows about plugins.
 *
 * No core file in this repository is edited. Each entry here is applied to
 * upstream's source as it is built — by the Vite plugin in
 * `src/plugins/build/vitePlugin.ts`, which `src/plugins/vite.config.ts` puts in
 * front of upstream's own config — so `git merge upstream/master` never
 * conflicts. What upstream can still do is change the code around an anchor;
 * then the build stops with the entry's note, and
 * `src/plugins/tests/corePatches.test.ts` fails the same way first.
 *
 * Rules for an entry:
 * - `find` is upstream code, verbatim, that occurs exactly once in `file`.
 * - `replace` keeps the line count (no new lines), so line numbers in stack
 *   traces and source maps still match upstream's file.
 * - `imports` are appended at the end of the file (ES imports are hoisted),
 *   again so no line moves.
 * - Name a hook after what core is deciding, not after the plugin, so the
 *   next plugin can reuse it.
 *
 * This module is read by Vite's config loader and by Node scripts as well as
 * by the app: keep it free of runtime imports and non-erasable TS syntax.
 */

import type {FilterName, SlotName} from './hooks';

export type CorePatch = {
  /** Repo-relative path of the upstream file. */
  file: string,
  /** The filter or slot this patch wires in, or 'boot'. */
  hook: FilterName | SlotName | 'boot',
  /** Upstream code, verbatim; must occur exactly once in the file. */
  find: string,
  /** What `find` becomes. Same number of lines. */
  replace: string,
  /** Import lines the replacement needs. */
  imports?: string[],
  /** What the patch does, for whoever re-anchors it after upstream moved the code. */
  note: string
};

const IMPORT_APPLY_FILTER = `import {applyFilter} from '@/plugins/sdk/hooks';`;
const IMPORT_PLUGIN_SLOT = `import PluginSlot from '@/plugins/sdk/pluginSlot';`;

export const CORE_PATCHES: CorePatch[] = [{
  file: 'src/pages/bootstrapIm.ts',
  hook: 'boot',
  find: `  const [appDialogsManager, recorder] = await Promise.all([`,
  replace: `  const pluginsPromise = import('@/plugins').then((m) => m.default()).catch((err) => console.error('[plugins] not loaded', err)); const [appDialogsManager, recorder] = await Promise.all([`,
  note: 'starts loading the plugins alongside the app\'s own top-level modules'
}, {
  file: 'src/pages/bootstrapIm.ts',
  hook: 'boot',
  find: `  appDialogsManager.start();`,
  replace: `  await pluginsPromise; appDialogsManager.start();`,
  note: 'waits for the plugins to install before appDialogsManager.start(), so their patches land before the first chat opens'
}, {
  file: 'src/components/chat/bubbles.ts',
  hook: 'translation.includeOutgoing',
  find: `const canTranslate = !bigEmojis && (!our || (isMessage && message.summary_from_language)) && this.chat.type !== ChatType.Search;`,
  replace: `const canTranslate = !bigEmojis && (!our || (isMessage && message.summary_from_language) || applyFilter('translation.includeOutgoing', false, {message})) && this.chat.type !== ChatType.Search;`,
  imports: [IMPORT_APPLY_FILTER],
  note: 'OR-ed into the bubble\'s `canTranslate` next to `!our`'
}, {
  file: 'src/components/chat/messageRender.ts',
  hook: 'translation.includeOutgoing',
  find: `canTranslate: originalMessage && !isReplyFromAnotherPeer ? !originalMessage.pFlags.out : undefined,`,
  replace: `canTranslate: originalMessage && !isReplyFromAnotherPeer ? !originalMessage.pFlags.out || applyFilter('translation.includeOutgoing', false, {message: originalMessage}) : undefined,`,
  imports: [IMPORT_APPLY_FILTER],
  note: 'OR-ed into the reply preview\'s `canTranslate` next to `!originalMessage.pFlags.out`'
}, {
  file: 'src/components/chat/contextMenu.ts',
  hook: 'translation.includeOutgoing',
  find: `(!this.chat.peerTranslation.enabled() || this.message.pFlags.out) &&`,
  replace: `(!this.chat.peerTranslation.enabled() || (this.message.pFlags.out && !applyFilter('translation.includeOutgoing', false, {message: this.message}))) &&`,
  imports: [IMPORT_APPLY_FILTER],
  note: 'Quote item: an outgoing message stops being exempt from the "chat is translated" check'
}, {
  file: 'src/components/chat/bubbleParts/solidMessageBody.tsx',
  hook: 'translation.result',
  find: `const result = await acknowledged.result;`,
  replace: `const result = await applyFilter('translation.result', acknowledged.result, {kind: summarizing ? 'summary' : translateRich ? 'rich' : 'text', text: source.text, lang: language});`,
  imports: [IMPORT_APPLY_FILTER],
  note: 'wraps the translation result before the message body awaits it'
}, {
  file: 'src/components/translatableMessage.ts',
  hook: 'translation.result',
  find: `      onlyCache\n    }));`,
  replace: `      onlyCache\n    })).then((acked) => ({...acked, result: applyFilter('translation.result', acked.result, {kind: 'text', text: originalText?.text, lang, onlyCache})}));`,
  imports: [IMPORT_APPLY_FILTER],
  note: 'wraps the acked result inside `translate()`'
}, {
  file: 'src/components/sidebarLeft/tabs/settings.tsx',
  hook: 'settings.sections',
  find: `      <Show when={!premiumBlocked()}>`,
  replace: `      <PluginSlot name="settings.sections" /><Show when={!premiumBlocked()}>`,
  imports: [IMPORT_PLUGIN_SLOT],
  note: 'plugin sections on the main Settings screen, right before the Premium section'
}];

export const CORE_PATCH_FILES = new Set(CORE_PATCHES.map((patch) => patch.file));

export class CorePatchError extends Error {
  // a plain field, not a parameter property: Node's type stripping can't erase those
  public problems: string[];

  constructor(problems: string[]) {
    super(
      'tweb-plugins: upstream moved code a core patch is anchored to.\n' +
      problems.map((problem) => '  - ' + problem).join('\n') +
      '\nRe-anchor the entry in src/plugins/sdk/corePatches.ts (see src/plugins/README.md).'
    );
    this.name = 'CorePatchError';
    this.problems = problems;
  }
}

const countOccurrences = (source: string, needle: string) => {
  let count = 0;
  for(let i = source.indexOf(needle); i !== -1; i = source.indexOf(needle, i + needle.length)) count++;
  return count;
};

const lineCount = (s: string) => s.split('\n').length;

/** Every problem with `patches` against `source`; empty when they all apply. */
export function checkCorePatches(file: string, source: string, patches = CORE_PATCHES): string[] {
  const problems: string[] = [];
  for(const patch of patches) {
    if(patch.file !== file) continue;
    const count = countOccurrences(source, patch.find);
    if(count !== 1) {
      problems.push(`${file} [${patch.hook}]: anchor found ${count} times, expected once — ${patch.note}`);
    }

    if(lineCount(patch.find) !== lineCount(patch.replace)) {
      problems.push(`${file} [${patch.hook}]: the replacement changes the line count`);
    }
  }

  return problems;
}

/**
 * Upstream's `source` of `file` with every patch for it applied. Throws a
 * `CorePatchError` when any anchor is missing or ambiguous — never applies
 * part of a file's patches.
 */
export function applyCorePatches(file: string, source: string, patches = CORE_PATCHES): string {
  const own = patches.filter((patch) => patch.file === file);
  if(!own.length) return source;

  const problems = checkCorePatches(file, source, own);
  if(problems.length) throw new CorePatchError(problems);

  let code = source;
  for(const patch of own) {
    // a function replacer: `$&` and friends in the replacement stay literal
    code = code.replace(patch.find, () => patch.replace);
  }

  const imports = [...new Set(own.flatMap((patch) => patch.imports ?? []))];
  if(imports.length) {
    code += (code.endsWith('\n') ? '' : '\n') + imports.join('\n') + '\n';
  }

  return code;
}
