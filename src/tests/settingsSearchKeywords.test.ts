// @vitest-environment ./src/tests/domEnv.ts
import {expect, test, vi} from 'vitest';
import {installLocalStrings, makeLangPackString} from '@/tests/helpers/localLangPack';
import I18n, {type LangPackKey} from '@lib/langPack';
import {searchSettings} from '@lib/settingsSearch';
import {bumpSettingsSearchVersion} from '@lib/settingsSearch/registry';

vi.mock('@lib/dictation/speechAvailability', () => import('@/tests/helpers/speechAvailability'));

test('synonyms are parted by the comma of the language', () => {
  installLocalStrings();
  const key = 'ChatBackground.SearchKeywords' as LangPackKey;
  const finds = (keywords: string, query: string) => {
    I18n.strings.set(key, makeLangPackString(key, keywords));
    bumpSettingsSearchVersion();
    return searchSettings(query).some((item) => item.titleLangKey === 'ChatBackground');
  };

  for(const [comma, words] of [[',', ['wallpaper', 'backdrop']], ['、', ['壁紙', '背景']], ['，', ['壁纸', '背景']], ['،', ['کاغذ دیواری', 'تصویر پس‌زمینه']]] as [string, string[]][]) {
    for(const word of words) expect([word, finds(words.join(comma), word)]).toEqual([word, true]);
  }
});

test('the former gift privacy question still finds the Gifts screen', () => {
  installLocalStrings();
  expect(searchSettings('Who can send me gifts?')).toContainEqual(expect.objectContaining({
    sectionId: 'AppPrivacyGiftsTab',
    titleLangKey: 'PrivacyGifts'
  }));
});
