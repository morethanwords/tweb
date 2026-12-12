import I18n, {handleUpdateLangPack} from '@lib/langPack';
import type {LangPackDifference, LangPackString} from '@layer';

const str = (key: string, value: string, local?: boolean): LangPackString => ({
  _: 'langPackString',
  key,
  value,
  ...(local && {local: true})
} as LangPackString);

async function applyUpdate(stored: LangPackString[], strings: LangPackString[]) {
  const pack = {_: 'langPackDifference', lang_code: 'de', from_version: 0, version: 5, strings: stored} as LangPackDifference;
  vi.spyOn(I18n, 'getLastRequestedLangCode').mockReturnValue('de');
  vi.spyOn(I18n, 'getCacheLangPack').mockResolvedValue(pack);
  const save = vi.spyOn(I18n, 'saveLangPack').mockResolvedValue(pack);
  await handleUpdateLangPack({difference: {_: 'langPackDifference', lang_code: 'de', from_version: 5, version: 6, strings}});
  expect(save).toHaveBeenCalledOnce();
  // Preserve the language pack lookup rule that the last entry for a key wins.
  return new Map(pack.strings.map((string) => [string.key, string as any]));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('handleUpdateLangPack', () => {
  it('lets a string the server changed override its older server entry, not the bundled English one beside it', async() => {
    const shown = await applyUpdate(
      [str('Key', 'English', true), str('Key', 'Alt'), str('Other', 'Anderes')],
      [str('Key', 'Neu')]
    );
    expect(shown.get('Key').value).toBe('Neu');
    expect(shown.get('Other').value).toBe('Anderes');
  });

  it('falls back to the bundled English string when the server deletes its own', async() => {
    const shown = await applyUpdate(
      [str('Key', 'English', true), str('Key', 'Alt')],
      [{_: 'langPackStringDeleted', key: 'Key'}]
    );
    expect(shown.get('Key')).toMatchObject({_: 'langPackString', value: 'English'});
  });

  it('adds a string the pack did not have', async() => {
    const shown = await applyUpdate([str('Key', 'English', true)], [str('New', 'Neu')]);
    expect(shown.get('New').value).toBe('Neu');
    expect(shown.get('Key').value).toBe('English');
  });
});
