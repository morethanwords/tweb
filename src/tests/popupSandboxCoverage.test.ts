import {describe, expect, it} from 'vitest';
import {readdirSync, readFileSync} from 'fs';
import {join} from 'path';
import walkSources from '@/tests/helpers/walkSources';

const POPUPS_DIR = 'src/components/popups';
const STORIES_DIR = 'src/components/popupSandbox/stories';

const ENTRY = /^export\s+(?:default\s+)?(?:async\s+)?(?:class\s+(\w*Popup\w*)|function\s+(show\w+|open\w+|create\w*Popup\w*)|const\s+(show\w+))/gm;

/**
 * Modules a story reaches without importing them by path. Keep the reason with the entry — an empty
 * reason is how this list turns into a place to hide gaps.
 */
const REACHED_INDIRECTLY: {[file: string]: string} = {
  'aiEditorPopup/aiEditorPopup.tsx': 'the `aiEditor` story imports the folder index, which re-exports it',
  'aiEditorPopup/context.ts': 'the AI editor and Create with AI stories use this shared context factory; it does not open a popup',
  'passwordCheckError.ts': 'the `transferOwnership/passwordTooFresh` and `transferOwnership/noPassword` stories are refused with what it explains',
  'starsPay.tsx': 'the `payment/starsPay` story goes through `PopupPayment.create`, which picks it for a Stars form',
  'myQrCode/layout.ts': 'the QR screen\'s geometry; `openLayout` is where the card goes while a panel is open, not a popup',
  'myQrCode/premiumToast.ts': 'a toast the QR screen shows for a Premium-only choice, not a popup',
  'indexTsx.tsx': 'the popup base component, not a popup'
};

describe('popup sandbox coverage', () => {
  const storySource = readdirSync(STORIES_DIR)
  .filter((name) => name.endsWith('.ts'))
  .map((name) => readFileSync(join(STORIES_DIR, name), 'utf8'))
  .join('\n');

  const modulesWithEntries = walkSources(POPUPS_DIR).filter((path) => {
    ENTRY.lastIndex = 0;
    return ENTRY.test(readFileSync(path, 'utf8'));
  });

  it('finds the popups to check', () => {
    // A regex that silently stops matching would make every assertion below pass.
    expect(modulesWithEntries.length).toBeGreaterThan(50);
  });

  it('has a story for every popup', () => {
    const missing = modulesWithEntries.filter((path) => {
      const relative = path.slice(POPUPS_DIR.length + 1);
      if(relative in REACHED_INDIRECTLY) return false;

      const importPath = '@components/popups/' + relative.replace(/\.tsx?$/, '').replace(/\/index$/, '');
      return !storySource.includes(`'${importPath}'`);
    });

    expect(missing, `no popup sandbox story imports:\n${missing.join('\n')}`).toEqual([]);
  });

  it('does not carry stale entries in the indirect-reach list', () => {
    const known = modulesWithEntries.map((path) => path.slice(POPUPS_DIR.length + 1));
    const stale = Object.keys(REACHED_INDIRECTLY).filter((file) => !known.includes(file));
    expect(stale, `these no longer exist or no longer export a popup:\n${stale.join('\n')}`).toEqual([]);
  });
});

describe('popup sandbox live-readiness', () => {
  const storyFiles = readdirSync(STORIES_DIR).filter((name) => name.endsWith('.ts') && name !== 'index.ts');

  function readStories(source: string) {
    const blocks = source.split(/\n(?=  \{\n(?:    \/\/[^\n]*\n)*    id: ')/);
    return blocks.map((block) => {
      const id = /^    id: '([^']+)'/m.exec(block)?.[1];
      const openAt = block.indexOf('    open:');
      return id && openAt !== -1 && {
        id,
        fixtureOnly: /^    fixtureOnly: true,/m.test(block),
        openBody: block.slice(openAt),
        block
      };
    }).filter(Boolean) as Array<{id: string, fixtureOnly: boolean, openBody: string, block: string}>;
  }

  it.each(storyFiles)('%s marks every fixture-bound story', (file) => {
    const source = readFileSync(join(STORIES_DIR, file), 'utf8');
    const imported = /import \{([^}]*)\} from '\.\.\/fixtures';/.exec(source);
    const names = imported ? imported[1].split(',').map((name) => name.trim()).filter(Boolean) : [];

    const neutral = new Set(['NOW']);
    const dataNames = names.filter((name) => !neutral.has(name));

    const unmarked = readStories(source)
    .filter((story) => !story.fixtureOnly)
    .filter((story) => dataNames.some((name) => new RegExp(`\\b${name}\\b`).test(story.openBody)))
    .map((story) => story.id);

    expect(
      unmarked,
      `these build their popup from a fixture but are not marked fixtureOnly:\n${unmarked.join('\n')}`
    ).toEqual([]);
  });

  it('has no fixtureOnly marks that are no longer needed', () => {
    const stale: string[] = [];

    for(const file of storyFiles) {
      const source = readFileSync(join(STORIES_DIR, file), 'utf8');
      const imported = /import \{([^}]*)\} from '\.\.\/fixtures';/.exec(source);
      const names = (imported ? imported[1].split(',').map((name) => name.trim()) : []).filter(Boolean);

      for(const story of readStories(source)) {
        if(!story.fixtureOnly) continue;
        // Check the whole story because live mode drops the canned manager answers, which can also depend on fixtures.
        const usesFixture = names.some((name) => new RegExp(`\\b${name}\\b`).test(story.block));
        // Count inline synthetic IDs and canned refusals as fixtures too. The sandbox- prefix can appear inside a URL.
        // A mark that says why on its line (a click that deletes what it finds, an update that reaches the real state) stands too.
        const looksSynthetic = usesFixture ||
          /^ +fixtureOnly: true, \/\/ /m.test(story.block) ||
          /_: '/.test(story.block) ||
          /makeError\(|Promise\.reject\(/.test(story.block) ||
          /localhost|location\.origin|['/]sandbox-/.test(story.block);
        if(!looksSynthetic) stale.push(story.id);
      }
    }

    expect(stale, `fixtureOnly no longer justified:\n${stale.join('\n')}`).toEqual([]);
  });
});
