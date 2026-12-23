import {ONE_DAY_MINUTES} from '@helpers/date';
import OpeningHours from '@helpers/openingHours';
import {i18n} from '@lib/langPack';

/** Minutes from the day's midnight; `end` may exceed `ONE_DAY_MINUTES` for a day that closes after midnight. */
export type BusinessPeriod = {
  start: number,
  end: number
};

export type BusinessDays = BusinessPeriod[][];

export function isFullDay(periods: readonly BusinessPeriod[]) {
  return periods.length === 1 && periods[0].start === 0 && periods[0].end === ONE_DAY_MINUTES - 1;
}

export function copyBusinessDays(days: BusinessDays): BusinessDays {
  return days.map((periods) => periods.map((period) => ({start: period.start, end: period.end})));
}

export function periodsEqual(a: readonly BusinessPeriod[], b: readonly BusinessPeriod[]) {
  return a.length === b.length && a.every((period, index) => (
    period.start === b[index].start && period.end === b[index].end
  ));
}

export function businessDaysEqual(a: BusinessDays, b: BusinessDays) {
  return a.length === b.length && a.every((periods, day) => periodsEqual(periods, b[day]));
}

export function formatDayPeriods(periods: readonly BusinessPeriod[]) {
  if(!periods.length) {
    return i18n('BusinessHoursDayClosed');
  }

  if(OpeningHours.isFull(periods as BusinessPeriod[])) {
    return i18n('BusinessHoursDayFullOpened');
  }

  return periods.map((period) => new OpeningHours.Period(period.start, period.end).toString()).join(', ');
}
