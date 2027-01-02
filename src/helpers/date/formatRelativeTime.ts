import type {LangPackKey} from '@lib/langPack';

const MONTH = 2592000;
const YEAR = 31536000;

export default function formatRelativeTime(timestampSec: number, nowSec: number): {
  key: LangPackKey,
  args?: [number],
  updateInterval: number
} {
  const diff = nowSec - timestampSec;
  const absDiff = Math.abs(diff);
  const isPast = diff > 0;

  if(absDiff < 3) {
    return {key: 'FormattedDate.JustNow', updateInterval: (3 - absDiff) * 1000 || 1000};
  }

  if(absDiff < 60) {
    return {
      key: isPast ? 'FormattedDate.SecondsAgo' : 'FormattedDate.InSeconds',
      args: [absDiff],
      updateInterval: 1000
    };
  }

  if(absDiff < 3600) {
    return {
      key: isPast ? 'FormattedDate.MinutesAgo' : 'FormattedDate.InMinutes',
      args: [absDiff / 60 | 0],
      updateInterval: nextBoundaryDelay(absDiff, 60, isPast)
    };
  }

  if(absDiff < 86400) {
    return {
      key: isPast ? 'FormattedDate.HoursAgo' : 'FormattedDate.InHours',
      args: [absDiff / 3600 | 0],
      updateInterval: nextBoundaryDelay(absDiff, 3600, isPast)
    };
  }

  if(absDiff < 604800) {
    return {
      key: isPast ? 'FormattedDate.DaysAgo' : 'FormattedDate.InDays',
      args: [absDiff / 86400 | 0],
      updateInterval: nextBoundaryDelay(absDiff, 86400, isPast)
    };
  }

  if(absDiff < MONTH) {
    return {
      key: isPast ? 'FormattedDate.WeeksAgo' : 'FormattedDate.InWeeks',
      args: [absDiff / 604800 | 0],
      updateInterval: nextBoundaryDelay(absDiff, 604800, isPast, MONTH)
    };
  }

  if(absDiff < YEAR) {
    return {
      key: isPast ? 'FormattedDate.MonthsAgo' : 'FormattedDate.InMonths',
      args: [absDiff / MONTH | 0],
      updateInterval: nextBoundaryDelay(absDiff, MONTH, isPast, YEAR)
    };
  }

  return {
    key: isPast ? 'FormattedDate.YearsAgo' : 'FormattedDate.InYears',
    args: [absDiff / YEAR | 0],
    updateInterval: nextBoundaryDelay(absDiff, YEAR, isPast)
  };
}

function nextBoundaryDelay(absDiff: number, unit: number, isPast: boolean, nextUnit = Infinity): number {
  const remainder = absDiff % unit;
  // Past: the displayed whole-unit count increments at the next multiple of
  // `unit`, so a count valid at an exact boundary stays valid for a full unit,
  // or at `nextUnit`: a month starts before the fifth week ends, a year before the thirteenth month does.
  // Future: the count decrements as `absDiff` shrinks, so it changes in
  // `remainder` seconds — and at an exact boundary (`remainder === 0`) it drops
  // on the very next second, so refresh in ~1s rather than waiting a full unit.
  const seconds = isPast ? Math.min(unit - remainder, nextUnit - absDiff) : (remainder || 1);
  return seconds * 1000;
}
