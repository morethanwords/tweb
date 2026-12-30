// @vitest-environment ./src/tests/domEnv.ts
import {createComponent, render} from 'solid-js/web';
import I18n, {LangPackKey} from '@lib/langPack';
import commonStateStorage from '@lib/commonStateStorage';
import rootScope from '@lib/rootScope';
import deferredPromise from '@helpers/cancellablePromise';
import {PromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {SETTINGS_INIT} from '@config/state';
import {setAppSettingsSilent} from '@stores/appSettings';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {stubLangPackManagers} from '@/tests/helpers/langPackManagers';
import type {LangPackDifference} from '@layer';

vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [{header: document.createElement('div'), container: document.createElement('div')}]
}));
vi.mock('@components/chat/translation', () => ({pickLanguage: async(): Promise<string[]> => []}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

function serverPack(langCode: string, value: string): LangPackDifference {
  return {
    _: 'langPackDifference',
    lang_code: langCode,
    from_version: 0,
    version: 1,
    strings: [{_: 'langPackString', key: KEY, value}]
  };
}

const KEY = 'Test.LanguageSwitch' as LangPackKey;

const previousManagers = rootScope.managers;
let stored: LangPackDifference | undefined;
const packs: {[langCode: string]: Promise<LangPackDifference>} = {};

beforeEach(() => {
  stored = undefined;
  stubLangPackManagers((langCode) => packs[langCode], (langPack) => stored = langPack);
});

afterEach(() => {
  rootScope.managers = previousManagers;
  vi.restoreAllMocks();
});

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
    expect(stored!.lang_code).toBe('de');
  });

  test('keeps a language picked again after another', async() => {
    const {ru, first} = await pickRussianThenGerman();
    const third = I18n.getLangPackAndApply('ru');

    ru.resolve(serverPack('ru', 'Отмена'));
    await Promise.all([first, third]);

    expect(I18n.format(KEY, true)).toBe('Отмена');
    expect(stored!.lang_code).toBe('ru');
  });

  test('stays in the language shown when the one picked last fails, the one picked before it dropped', async() => {
    packs.en = Promise.resolve(serverPack('en', 'Cancel'));
    await I18n.getLangPackAndApply('en');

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

    expect(I18n.getLastAppliedLangCode()).toBe('en');
    expect(I18n.getLastRequestedLangCode()).toBe('en');
    expect(stored!.lang_code).toBe('en');
  });
});

describe('Language settings', () => {
  beforeEach(async() => {
    packs.en = Promise.resolve(serverPack('en', 'Cancel'));
    await I18n.getLangPackAndApply('en');
    setAppSettingsSilent('translations', {...SETTINGS_INIT.translations});
    stubBrowserGlobals();
  });

  const openList = async() => {
    const {default: Language} = await import('@components/sidebarLeft/tabs/language');
    rootScope.dispatchEventSingle('premium_toggle', false);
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
    const radio = (langCode: string) => container.querySelector<HTMLInputElement>(`input[value="${langCode}"]`)!;
    return {container, radio, close: () => (dispose(), container.remove())};
  };

  test('whole-chat translation stays off without Premium and shows the saved choice with Premium', async() => {
    const showPremiumPopup = vi.fn();
    registerHotReloadGuard({showPremiumPopup});
    const list = await openList();
    try {
      const toggle = list.container.querySelector<HTMLInputElement>('.is-fake-disabled input[type="checkbox"]')!;
      expect(toggle.checked).toBe(false);
      toggle.click();
      expect(showPremiumPopup).toHaveBeenCalledExactlyOnceWith({feature: 'translations'});
      expect(toggle.checked).toBe(false);

      rootScope.dispatchEventSingle('premium_toggle', true);
      expect(toggle.checked).toBe(true);
      setAppSettingsSilent('translations', 'enabled', false);
      expect(toggle.checked).toBe(false);
    } finally {
      list.close();
    }
  }, 60_000);

  test('keeps a language picked in Settings when the list is opened again before its pack comes', async() => {
    vi.spyOn(commonStateStorage, 'get').mockImplementation(async() => stored as any);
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
    expect(stored!.lang_code).toBe('ar');
    again.close();
  }, 60_000); // * the tab's module graph takes long to load
});
