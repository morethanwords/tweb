// @vitest-environment ./src/tests/domEnv.ts
import I18n, {handleUpdateLangPack} from '@lib/langPack';
import commonStateStorage from '@lib/commonStateStorage';
import lang from '@/lang';
import type {LangPackKey} from '@lib/langPack';
import {applyCachedLangPack, makeCachedLangPack, makeLangPackString} from '@/tests/helpers/localLangPack';

// Vitest runs as a development build. The pack is one a preview of another branch saved on the same address.
const OF_ANOTHER_BRANCH = makeLangPackString('OK', 'Of another branch', true);
const shown = (key: LangPackKey) => (I18n.strings.get(key) as any)?.value;

afterEach(async() => {
  vi.restoreAllMocks();
  await I18n.applyLocalUpdate({lang: {default: lang} as any});
});

describe('a language pack saved by another branch', () => {
  it('shows this branch\'s English, whatever the pack or the server has', async() => {
    await applyCachedLangPack('en', [OF_ANOTHER_BRANCH, makeLangPackString('Cancel', 'Of the server')]);
    expect(shown('OK')).toBe(lang.OK);
    expect(shown('Cancel')).toBe(lang.Cancel);
    expect(shown('KeyboardShortcuts.Title')).toBe(lang['KeyboardShortcuts.Title']);
  });

  it('keeps it when the server sends its own wording later', async() => {
    await applyCachedLangPack('en', [OF_ANOTHER_BRANCH]);
    vi.spyOn(commonStateStorage, 'get').mockResolvedValue(makeCachedLangPack('en', [OF_ANOTHER_BRANCH]) as any);
    vi.spyOn(commonStateStorage, 'set').mockResolvedValue(undefined);
    await handleUpdateLangPack({difference: {
      _: 'langPackDifference', lang_code: 'en', from_version: 1, version: 2,
      strings: [makeLangPackString('Cancel', 'Of the server'), makeLangPackString('Only.On.Server', 'New')]
    }});
    expect(shown('Only.On.Server' as LangPackKey)).toBe('New');
    expect(shown('Cancel')).toBe(lang.Cancel);
  });

  it('keeps the translations of another language, also when lang.ts is edited', async() => {
    await applyCachedLangPack('de', [OF_ANOTHER_BRANCH, makeLangPackString('Cancel', 'Abbrechen')]);
    expect(shown('OK')).toBe(lang.OK);
    expect(shown('Cancel')).toBe('Abbrechen');

    await I18n.applyLocalUpdate({lang: {default: {...lang, OK: 'Edited', Cancel: 'Edited'}} as any});
    expect(shown('OK')).toBe('Edited');
    expect(shown('Cancel')).toBe('Abbrechen');
  });
});
