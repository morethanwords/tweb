/*
 * The language picked last is the one the app keeps. A pack is fetched for every language picked; one that comes after
 * the user has picked another (a slow first pick, the second one cached) is neither applied nor kept - kept, it was
 * the language the app started in after the next reload, though another one was picked and shown.
 */

import {createComponent, render} from 'solid-js/web';
import I18n, {LangPackKey} from '@lib/langPack';
import commonStateStorage from '@lib/commonStateStorage';
import rootScope from '@lib/rootScope';
import deferredPromise from '@helpers/cancellablePromise';
import {PromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import type {HelpCountriesList, LangPackDifference} from '@layer';

// * Settings -> Language outside of its tab: the translation rows above the list are not looked at
vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [{header: document.createElement('div'), container: document.createElement('div')}]
}));
vi.mock('@components/chat/translation', () => ({pickLanguage: async(): Promise<string[]> => []}));
vi.mock('@stores/premium', () => ({default: () => () => false}));
// * no workers
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@stores/appSettings', () => ({
  useAppSettings: () => [{translations: {showInMenu: false, enabled: false, doNotTranslate: [] as string[]}}, () => {}]
}));

function serverPack(langCode: string, value: string): LangPackDifference {
  return {
    _: 'langPackDifference',
    lang_code: langCode,
    from_version: 0,
    version: 1,
    strings: [{_: 'langPackString', key: KEY, value}]
  };
}

// * a key the client does not bundle: the server's string is the one shown, on the dev server too
const KEY = 'Test.LanguageSwitch' as LangPackKey;

const previousManagers = rootScope.managers;
let stored: LangPackDifference;
const packs: {[langCode: string]: Promise<LangPackDifference>} = {};

beforeEach(() => {
  // * the language change goes to the workers, which a test has none of
  vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {});
  stored = undefined;
  vi.spyOn(commonStateStorage, 'set').mockImplementation(async(obj: any) => {
    stored = obj.langPack;
  });
  rootScope.managers = {
    appLangPackManager: {
      getLangPack: (langCode: string) => packs[langCode],
      getCountriesList: async(): Promise<HelpCountriesList.helpCountriesList> => ({_: 'help.countriesList', countries: [], hash: 0}),
      getLanguage: async(): Promise<undefined> => undefined,
      // * the list of Settings -> Language
      getLanguages: async() => ['en', 'ar'].map((lang_code) => ({_: 'langPackLanguage', lang_code, name: lang_code, native_name: lang_code}))
    }
  } as any;
});

afterEach(() => {
  rootScope.managers = previousManagers;
  vi.restoreAllMocks();
});

/** Russian picked, its pack still on its way; then German, whose pack comes at once */
async function pickRussianThenGerman() {
  const ru = deferredPromise<LangPackDifference>();
  packs.ru = ru;
  packs.de = Promise.resolve(serverPack('de', 'Abbrechen'));

  const first = I18n.getLangPackAndApply('ru');
  await I18n.getLangPackAndApply('de');
  return {ru, first};
}

describe('picking a language', () => {
  test('keeps the language picked last when the pack of the one picked before comes after it', async() => {
    const {ru, first} = await pickRussianThenGerman();
    expect(I18n.format(KEY, true)).toBe('Abbrechen');

    ru.resolve(serverPack('ru', 'Отмена'));
    await first;

    expect(I18n.getLastAppliedLangCode()).toBe('de');
    expect(I18n.format(KEY, true)).toBe('Abbrechen');
    // * what the next start applies
    expect(stored.lang_code).toBe('de');
  });

  test('keeps a language picked again after another', async() => {
    const {ru, first} = await pickRussianThenGerman();
    const third = I18n.getLangPackAndApply('ru');

    ru.resolve(serverPack('ru', 'Отмена'));
    await Promise.all([first, third]);

    expect(I18n.format(KEY, true)).toBe('Отмена');
    expect(stored.lang_code).toBe('ru');
  });

  test('stays in the language shown when the one picked last fails, the one picked before it dropped', async() => {
    // * the app is in English
    packs.en = Promise.resolve(serverPack('en', 'Cancel'));
    await I18n.getLangPackAndApply('en');

    // * Arabic picked, then German; Arabic's pack comes after German was picked, German's never does
    const ar = deferredPromise<LangPackDifference>();
    const de = deferredPromise<LangPackDifference>();
    packs.ar = ar;
    packs.de = de;
    const first = I18n.getLangPackAndApply('ar');
    const second = I18n.getLangPackAndApply('de');
    ar.resolve(serverPack('ar', 'إلغاء'));
    await first;
    de.reject(new Error('network'));
    await expect(second).rejects.toThrow();

    // * the language asked for (what Settings shows as picked, what can be picked again) is the one shown
    expect(I18n.getLastAppliedLangCode()).toBe('en');
    expect(I18n.getLastRequestedLangCode()).toBe('en');
    expect(stored.lang_code).toBe('en');
  });

  test('keeps a language picked in Settings when the list is opened again before its pack comes', async() => {
    // * the app is in English, the language kept
    packs.en = Promise.resolve(serverPack('en', 'Cancel'));
    await I18n.getLangPackAndApply('en');
    vi.spyOn(commonStateStorage, 'get').mockImplementation(async() => stored as any);

    // * Settings -> Language, as the tab opens it: once its list is there
    stubBrowserGlobals();
    const {default: Language} = await import('@components/sidebarLeft/tabs/language');
    const openList = async() => {
      const container = document.createElement('div');
      document.body.append(container);
      const collector = PromiseCollector.createHelper();
      const dispose = render(() => createComponent(PromiseCollector, {
        onCollect: collector.onCollect,
        get children() {
          return createComponent(Language, {});
        }
      }), container);
      await collector.await();
      const radio = (langCode: string) => container.querySelector<HTMLInputElement>(`input[value="${langCode}"]`);
      return {radio, close: () => (dispose(), container.remove())};
    };

    // * Arabic picked, its pack on its way; the list closed and opened again meanwhile
    const ar = deferredPromise<LangPackDifference>();
    packs.ar = ar;
    const list = await openList();
    list.radio('ar').click();
    list.close();
    const again = await openList();
    expect(again.radio('ar').checked).toBe(true);

    ar.resolve(serverPack('ar', 'إلغاء'));
    await vi.waitFor(() => expect(I18n.getLastAppliedLangCode()).toBe('ar'));
    expect(I18n.format(KEY, true)).toBe('إلغاء');
    // * what the next start applies
    expect(stored.lang_code).toBe('ar');
    again.close();
  }, 60_000); // * the tab's module graph takes long to load
});
