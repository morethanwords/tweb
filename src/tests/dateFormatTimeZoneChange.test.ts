// @vitest-environment ./src/tests/domEnv.ts
import I18n from '@lib/langPack';
import restoreTimeZone from '@/tests/helpers/timeZone';

restoreTimeZone();

describe('the device moves to another time zone while the app is open', () => {
  test('a date is the day it is there', () => {
    const format = (date: Date) => I18n.getDateTimeFormat({day: 'numeric'}).format(date);
    process.env.TZ = 'America/New_York';
    expect(format(new Date(2024, 4, 15))).toBe('15');

    process.env.TZ = 'Asia/Tokyo';
    expect(format(new Date(2024, 4, 31))).toBe('31');
  });

  test('a time is the one it is there', () => {
    const format = (date: Date) => {
      return new I18n.IntlDateElement({date, options: {hour: '2-digit', minute: '2-digit'}}).element.textContent;
    };
    process.env.TZ = 'America/New_York';
    format(new Date(2024, 4, 31, 9, 1));

    process.env.TZ = 'Asia/Tokyo';
    expect(format(new Date(2024, 4, 31, 15, 47))).toMatch(/(15|0?3):47/);
  });
});
