// @vitest-environment ./src/tests/domEnv.ts
import OpeningHours from '@helpers/openingHours';
import I18n from '@lib/langPack';
import {ONE_DAY_MINUTES} from '@helpers/date';
import lang from '@/lang';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';

beforeEach(async() => {
  I18n.setTimeFormat('h23', false);
  await applyCachedLangPack('en', {BusinessHoursNextDay: lang.BusinessHoursNextDay});
});

afterEach(() => {
  I18n.setTimeFormat(undefined!, false);
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test('the hours of a business are written as they are on the day the clocks go forward over them', () => {
  // * in Berlin 2:00 becomes 3:00 on March 29, 2026
  vi.stubEnv('TZ', 'Europe/Berlin');
  vi.useFakeTimers({now: Date.UTC(2026, 2, 29, 10)});
  expect(new Date(2026, 2, 29, 2, 30).getHours()).toBe(3);

  expect(OpeningHours.Period.timeToString(2 * 60 + 30)).toContain('02:30');
});

test.each([
  ['12:00 - 18:00', 12 * 60, 18 * 60],
  ['12:00 - 04:00', 12 * 60, ONE_DAY_MINUTES + 4 * 60],
  ['00:00 - 02:00 (Next day)', 0, ONE_DAY_MINUTES + 2 * 60],
  ['12:00 - 12:00 (Next day)', 12 * 60, ONE_DAY_MINUTES + 12 * 60]
])('a brief period is %s', (text, start, end) => {
  expect(new OpeningHours.Period(start, end).toString(true)).toBe(text);
});

test('a period in full always names the next day', () => {
  expect(new OpeningHours.Period(12 * 60, ONE_DAY_MINUTES + 4 * 60).toString()).toBe('12:00 - 04:00 (Next day)');
});
