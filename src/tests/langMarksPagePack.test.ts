// @vitest-environment ./src/tests/domEnv.ts
import type {LangPackDifference} from '@layer';

// * the account's stored state, kept across the two loads of the page below
const stored = new Map<string, any>();
const writes: string[] = [];
vi.mock('@lib/commonStateStorage', () => ({
  default: {
    get: async(key: string) => stored.get(key),
    set: async(values: Record<string, any>) => {
      for(const key in values) {
        writes.push(key);
        stored.set(key, values[key]);
      }
    }
  }
}));

type LangPackModule = typeof import('@lib/langPack');

async function load(search: string, startPack?: object) {
  vi.resetModules();
  history.replaceState(null, '', '/' + search);
  (window as any).__langMarksStartPack = startPack;
  const module: LangPackModule = await import('@lib/langPack');
  const {default: rootScope} = await import('@lib/rootScope');
  const dispatched: string[] = [];
  vi.spyOn(rootScope, 'dispatchEvent').mockImplementation((name: any) => void dispatched.push(name));
  return {I18n: module.I18n, dispatched};
}

afterAll(() => {
  history.replaceState(null, '', '/');
  delete (window as any).__langMarksStartPack;
});

test('a pack given to a page under ?langMarks=1 stays that page\'s: nothing kept, nothing told, nothing left for the next start', async() => {
  const ENGLISH: LangPackDifference = {_: 'langPackDifference', lang_code: 'en', from_version: 0, version: 1, strings: [
    {_: 'langPackString', key: 'Cancel', value: 'Cancel'}
  ]};
  stored.set('langPack', ENGLISH);

  const marked = await load('?langMarks=1', {lang_code: 'ky', strings: {Cancel: 'Жокко чыгаруу'}});
  await marked.I18n.getCacheLangPackAndApply();
  const {stripMarks} = await import('@lib/langMarks/codec');
  expect(stripMarks(marked.I18n.format('Cancel' as any, true))).toBe('Жокко чыгаруу');

  // * another language asked for (the sign-in offer, Settings → Language, another tab's change) leaves the page's
  await marked.I18n.getLangPackAndApply('ru');
  expect(marked.I18n.getLastRequestedLangCode()).toBe('ky');

  expect(writes).toEqual([]);
  expect(marked.dispatched).not.toContain('language_change');
  expect(stored.get('langPack')).toBe(ENGLISH);

  const plain = await load('');
  await plain.I18n.getCacheLangPackAndApply();
  expect(plain.I18n.getLastRequestedLangCode()).toBe('en');
  expect(plain.I18n.format('Cancel' as any, true)).toBe('Cancel');
});
