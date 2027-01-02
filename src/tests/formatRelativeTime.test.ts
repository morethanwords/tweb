import {describe, expect, test} from 'vitest';
import formatRelativeTime from '../helpers/date/formatRelativeTime';

const SECOND = 1000;
const MINUTE = 60;
const HOUR = 3600;
const DAY = 86400;

describe('formatRelativeTime', () => {
  describe('past times', () => {
    test('just now under 3s', () => {
      const r = formatRelativeTime(100, 102);
      expect(r.key).toBe('FormattedDate.JustNow');
    });

    test('seconds ago', () => {
      const r = formatRelativeTime(100, 130);
      expect(r.key).toBe('FormattedDate.SecondsAgo');
      expect(r.args).toEqual([30]);
      expect(r.updateInterval).toBe(SECOND);
    });

    test('minutes ago: next update at the next minute boundary', () => {
      const r = formatRelativeTime(0, 5 * MINUTE + 10);
      expect(r.key).toBe('FormattedDate.MinutesAgo');
      expect(r.args).toEqual([5]);
      expect(r.updateInterval).toBe(50 * SECOND);
    });

    test('minutes ago at an exact boundary: label valid for a full unit', () => {
      const r = formatRelativeTime(0, 5 * MINUTE);
      expect(r.key).toBe('FormattedDate.MinutesAgo');
      expect(r.args).toEqual([5]);
      expect(r.updateInterval).toBe(MINUTE * SECOND);
    });

    test.each([
      {days: 30, before: 'FormattedDate.WeeksAgo', count: 4, after: 'FormattedDate.MonthsAgo'},
      {days: 365, before: 'FormattedDate.MonthsAgo', count: 12, after: 'FormattedDate.YearsAgo'}
    ])('switches to a larger unit at $days days', ({days, before, count, after}) => {
      const now = days * DAY - 1;
      expect(formatRelativeTime(0, now)).toEqual({key: before, args: [count], updateInterval: SECOND});
      expect(formatRelativeTime(0, now + 1)).toMatchObject({key: after, args: [1]});
    });

    test('refreshes at a whole week before the first month', () => {
      expect(formatRelativeTime(0, 27 * DAY).updateInterval).toBe(DAY * SECOND);
    });
  });

  describe('future times', () => {
    test('in seconds', () => {
      const r = formatRelativeTime(130, 100);
      expect(r.key).toBe('FormattedDate.InSeconds');
      expect(r.args).toEqual([30]);
    });

    test('in minutes: next update when the remaining whole-minutes drops', () => {
      const r = formatRelativeTime(5 * MINUTE + 10, 0);
      expect(r.key).toBe('FormattedDate.InMinutes');
      expect(r.args).toEqual([5]);
      expect(r.updateInterval).toBe(10 * SECOND);
    });

    test('in hours: next update when remaining whole-hours drops', () => {
      const r = formatRelativeTime(2 * HOUR + 40 * MINUTE, 0);
      expect(r.key).toBe('FormattedDate.InHours');
      expect(r.args).toEqual([2]);
      expect(r.updateInterval).toBe(40 * MINUTE * SECOND);
    });

    test('in minutes at an exact boundary: must refresh quickly, not after a full minute', () => {
      const r = formatRelativeTime(5 * MINUTE, 0);
      expect(r.key).toBe('FormattedDate.InMinutes');
      expect(r.args).toEqual([5]);
      expect(r.updateInterval).toBeLessThan(MINUTE * SECOND);
      expect(r.updateInterval).toBeGreaterThan(0);
    });

    test('in hours at an exact boundary: must refresh quickly, not after a full hour', () => {
      const r = formatRelativeTime(2 * HOUR, 0);
      expect(r.key).toBe('FormattedDate.InHours');
      expect(r.args).toEqual([2]);
      expect(r.updateInterval).toBeLessThan(HOUR * SECOND);
      expect(r.updateInterval).toBeGreaterThan(0);
    });

    test('in days at an exact boundary: must refresh quickly, not after a full day', () => {
      const r = formatRelativeTime(3 * DAY, 0);
      expect(r.key).toBe('FormattedDate.InDays');
      expect(r.args).toEqual([3]);
      expect(r.updateInterval).toBeLessThan(DAY * SECOND);
      expect(r.updateInterval).toBeGreaterThan(0);
    });
  });
});
