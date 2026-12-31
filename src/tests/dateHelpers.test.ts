// @vitest-environment ./src/tests/domEnv.ts
// A fresh formatter per call, so each one picks up the timezone the test sets.
vi.mock('@lib/langPack', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@lib/langPack')>();
  return {
    ...actual,
    default: {
      ...actual.default,
      getDateTimeFormat: (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en', options)
    }
  };
});

import {DateData, earliestSelectableMinuteMs, fillLocalizedDates, fillTipDates, getMonths, getWeekDays, getWeekNumber, MILLIS_IN_MINUTE} from '@helpers/date';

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

  const tz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = tz;
  });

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

  test('fillTipDates resolves weekday names after fillLocalizedDates', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2024, 5, 20, 12));
    try {
      fillLocalizedDates();
      ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].forEach((day, expectedDay) => {
        const dates: DateData[] = [];
        fillTipDates(day, dates);
        expect(dates).toHaveLength(1);
        expect(dates[0].title).toBe(day);
        expect(new Date(dates[0].minDate).getDay()).toBe(expectedDay);
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
