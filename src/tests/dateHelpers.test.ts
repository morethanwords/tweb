// @vitest-environment ./src/tests/domEnv.ts
const mocks = vi.hoisted(() => ({locale: 'en'}));
// A fresh formatter per call, so each one picks up the timezone the test sets.
vi.mock('@lib/langPack', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@lib/langPack')>();
  return {
    ...actual,
    default: {
      ...actual.default,
      getDateTimeFormat: (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(mocks.locale, options)
    }
  };
});

import {DateData, earliestSelectableMinuteMs, fillLocalizedDates, fillTipDates, formatDateAccordingToTodayNew, formatFullSentTimeRaw, getMonths, getWeekDays, getWeekNumber, MILLIS_IN_MINUTE} from '@helpers/date';
import restoreTimeZone from '@/tests/helpers/timeZone';

describe('today', () => {
  const seconds = (date: Date) => date.getTime() / 1000;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 10, 14, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    ['later today', new Date(2026, 10, 10, 23, 0), true],
    ['earlier today', new Date(2026, 10, 10, 0, 5), true],
    ['the same day of the next month', new Date(2026, 11, 10, 14, 0), false],
    ['the same day of the last month', new Date(2026, 9, 10, 14, 0), false]
  ])('%s', (_, date, isToday) => {
    const {dateEl} = formatFullSentTimeRaw(seconds(date));
    expect(dateEl.textContent!.includes('10')).toBe(!isToday);
    expect(formatDateAccordingToTodayNew(date).textContent!.includes(':')).toBe(isToday);
  });

  test('yesterday is the whole day before, and no other', () => {
    const dayText = (date: Date) => formatFullSentTimeRaw(seconds(date)).dateEl.textContent;
    const isYesterday = (date: Date) => dayText(date) === dayText(new Date(2026, 10, 9, 14));
    expect(isYesterday(new Date(2026, 10, 9, 0, 0))).toBe(true);
    expect(isYesterday(new Date(2026, 10, 8, 23, 59))).toBe(false);
    expect(isYesterday(new Date(2026, 9, 9, 14))).toBe(false);
  });
});

describe('earliestSelectableMinuteMs', () => {
  const t = (m: number, s = 0) => (m * 60 + s) * 1000;

  test('rounds the current partial minute UP to the next one (the seconds bug)', () => {
    expect(earliestSelectableMinuteMs(t(12, 0), t(12, 30))).toBe(t(13, 0));
  });

  test('an exact minute boundary stays on that minute', () => {
    expect(earliestSelectableMinuteMs(t(12, 0), t(12, 0))).toBe(t(12, 0));
  });

  test('never falls behind the clock when minTime is in the past', () => {
    expect(earliestSelectableMinuteMs(t(5, 0), t(12, 30))).toBe(t(13, 0));
  });

  test('honours a future lead time, rounded up', () => {
    expect(earliestSelectableMinuteMs(t(22, 30), t(12, 30))).toBe(t(23, 0));
  });

  test('result is always minute-aligned and never before now', () => {
    const cases: [number, number][] = [
      [t(12, 0), t(12, 30)],
      [t(5, 0), t(12, 30)],
      [t(22, 30), t(12, 30)],
      [t(0, 1), t(0, 59)]
    ];
    for(const [minTime, now] of cases) {
      const result = earliestSelectableMinuteMs(minTime, now);
      expect(result % MILLIS_IN_MINUTE).toBe(0);
      expect(result).toBeGreaterThanOrEqual(now);
    }
  });
});

describe('year suggestions in global search', () => {
  function suggestions(query: string) {
    const dates: DateData[] = [];
    fillTipDates(query, dates);
    return dates.map((date) => date.title);
  }

  test.each(['чек 1200', 'отчёт_2024.pdf', '2024.pdf'])('suggests no date for %s', (query) => {
    expect(suggestions(query)).toEqual([]);
  });

  test('recognizes a year, a year prefix and a month with a year', () => {
    fillLocalizedDates();
    expect(suggestions(' 2024 ')).toEqual(['2024']);
    expect(suggestions('202')).toContain('2024');
    expect(suggestions('March 2024')).toEqual(['March 2024']);
    expect(suggestions('2024 march')).toEqual(['March 2024']);
  });
});

describe('fillTipDates longDate separator consistency', () => {
  test('consistent separators (01.02.2020) produce a date tip', () => {
    const dates: DateData[] = [];
    fillTipDates('01.02.2020', dates);
    expect(dates.length).toBe(1);
  });

  test('mismatched separators (01.02/2020) are rejected', () => {
    const dates: DateData[] = [];
    fillTipDates('01.02/2020', dates);
    expect(dates.length).toBe(0);
  });

  test('mismatched separators (01/02-2020) are rejected', () => {
    const dates: DateData[] = [];
    fillTipDates('01/02-2020', dates);
    expect(dates.length).toBe(0);
  });
});

describe('getWeekNumber', () => {
  // Use noon to stay clear of any DST/timezone edge in the local-date constructor.
  function d(s: string) {
    return new Date(s + 'T12:00:00');
  }

  test('returns the ISO week number, not a value scaled by 1000', () => {
    expect(getWeekNumber(d('2017-01-02'))).toBe(1);
  });

  test('Sunday belongs to the previous ISO year week 52', () => {
    expect(getWeekNumber(d('2017-01-01'))).toBe(52);
  });

  test('mid-year week number', () => {
    expect(getWeekNumber(d('2024-06-21'))).toBe(25);
  });

  test('year-end day that rolls into next ISO year week 1', () => {
    expect(getWeekNumber(d('2024-12-31'))).toBe(1);
  });

  test('first ISO week of 2021', () => {
    expect(getWeekNumber(d('2021-01-04'))).toBe(1);
  });

  test('week number stays within the valid 1..53 range for every day of a year', () => {
    const start = d('2023-01-01');
    for(let i = 0; i < 365; ++i) {
      const date = new Date(start.getTime() + i * 86400000);
      const week = getWeekNumber(date);
      expect(week).toBeGreaterThanOrEqual(1);
      expect(week).toBeLessThanOrEqual(53);
    }
  });

  test('two days in the same ISO week share a week number', () => {
    expect(getWeekNumber(d('2024-06-17'))).toBe(getWeekNumber(d('2024-06-23')));
  });
});

describe('localized date names', () => {
  const ZONES = ['America/Los_Angeles', 'UTC', 'Asia/Tokyo'];

  restoreTimeZone();

  describe('getWeekDays', () => {
    // OpeningHours.getDaysHours expects Monday at index zero in every time zone.
    test.each(ZONES)('starts on Monday in %s', (zone) => {
      process.env.TZ = zone;
      expect(getWeekDays()).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
    });
  });

  describe('getMonths', () => {
    // The birthday picker saves the month as its index plus one, and the chat uses that number to label it.
    test.each(ZONES)('runs from January to December in %s', (zone) => {
      process.env.TZ = zone;
      expect(getMonths()).toEqual([
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'
      ]);
    });
  });
});

test('the months of a Persian reader are those of the Gregorian numbers they stand at', () => {
  mocks.locale = 'fa';
  try {
    expect([getMonths()[0], getMonths()[11]]).toEqual(['ژانویه', 'دسامبر']);
  } finally {
    mocks.locale = 'en';
  }
});

describe('a day looked for by its name', () => {
  restoreTimeZone();
  afterEach(() => {
    vi.useRealTimers();
  });

  test('is a week before though the clocks went forward in it', () => {
    process.env.TZ = 'America/New_York';
    vi.useFakeTimers({now: new Date(2026, 2, 9, 0, 30)});
    fillLocalizedDates();
    const dates: DateData[] = [];
    fillTipDates('tuesday', dates);
    const from = new Date(dates[0].minDate);
    expect([from.getMonth(), from.getDate()]).toEqual([2, 3]);
  });

  test.each([
    ['monday', 21],
    ['thursday', 24],
    ['sunday', 20]
  ])('%s is the last one there was', (name, day) => {
    vi.useFakeTimers({now: new Date(2026, 11, 24, 15)});
    fillLocalizedDates();
    const dates: DateData[] = [];
    fillTipDates(name, dates);
    expect(dates).toHaveLength(1);
    expect(dates[0].title.toLowerCase()).toBe(name);
    const from = new Date(dates[0].minDate);
    expect([from.getMonth(), from.getDate()]).toEqual([11, day]);
  });
});
