// @vitest-environment ./src/tests/domEnv.ts
import OpeningHours from '@helpers/openingHours';
import I18n from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';

afterEach(() => {
  I18n.setTimeFormat(undefined!, false);
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test('the hours of a business are written as they are on the day the clocks go forward over them', async() => {
  vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {});
  I18n.setTimeFormat('h23', false);
  await applyCachedLangPack('en', {});
  // * in Berlin 2:00 becomes 3:00 on March 29, 2026
  vi.stubEnv('TZ', 'Europe/Berlin');
  vi.useFakeTimers({now: Date.UTC(2026, 2, 29, 10)});
  expect(new Date(2026, 2, 29, 2, 30).getHours()).toBe(3);

  expect(OpeningHours.Period.timeToString(2 * 60 + 30)).toContain('02:30');
});
