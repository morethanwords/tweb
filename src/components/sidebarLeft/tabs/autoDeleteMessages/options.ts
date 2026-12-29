import formatDuration, {DurationType} from '@helpers/formatDuration';
import {wrapFormattedDuration} from '@components/wrappers/wrapDuration';
import {oneDayInSeconds, oneHourInSeconds, oneMonthInSeconds, oneWeekInSeconds, oneYearInSeconds} from '@lib/constants';


export type Option = {
  value: number;
  label: () => Element;
};

export type DetailedOption = Option & {
  duration: number;
  type: DurationType;
};

const makeOption = (value: number, duration: number, type: DurationType) => ({
  value,
  label: () => wrapFormattedDuration([{duration, type}]),
  duration,
  type
});

type GetDefaultOptionsArgs = {
  offLabel: () => Element;
};

export const getDefaultOptions = ({offLabel}: GetDefaultOptionsArgs): Option[] => [
  {
    value: 0,
    label: offLabel
  },
  makeOption(oneDayInSeconds, 1, DurationType.Days),
  makeOption(oneWeekInSeconds, 1, DurationType.Weeks),
  makeOption(oneMonthInSeconds, 1, DurationType.Months)
];

export const customTimeOptions: DetailedOption[] = [
  makeOption(oneDayInSeconds, 1, DurationType.Days),
  makeOption(oneDayInSeconds * 2, 2, DurationType.Days),
  makeOption(oneDayInSeconds * 3, 3, DurationType.Days),
  makeOption(oneDayInSeconds * 4, 4, DurationType.Days),
  makeOption(oneDayInSeconds * 5, 5, DurationType.Days),
  makeOption(oneDayInSeconds * 6, 6, DurationType.Days),
  makeOption(oneWeekInSeconds, 1, DurationType.Weeks),
  makeOption(oneWeekInSeconds * 2, 2, DurationType.Weeks),
  makeOption(oneWeekInSeconds * 3, 3, DurationType.Weeks),
  makeOption(oneMonthInSeconds, 1, DurationType.Months),
  makeOption(oneMonthInSeconds * 2, 2, DurationType.Months),
  makeOption(oneMonthInSeconds * 3, 3, DurationType.Months),
  makeOption(oneMonthInSeconds * 4, 4, DurationType.Months),
  makeOption(oneMonthInSeconds * 5, 5, DurationType.Months),
  makeOption(oneMonthInSeconds * 6, 6, DurationType.Months),
  makeOption(oneYearInSeconds, 1, DurationType.Years)
];

export const allTimeOptionsForAutoDeleteIcon = [
  makeOption(oneHourInSeconds, 1, DurationType.Hours),
  makeOption(oneHourInSeconds * 2, 2, DurationType.Hours),
  makeOption(oneHourInSeconds * 3, 3, DurationType.Hours),
  makeOption(oneHourInSeconds * 4, 4, DurationType.Hours),
  makeOption(oneHourInSeconds * 5, 5, DurationType.Hours),
  makeOption(oneHourInSeconds * 6, 6, DurationType.Hours),
  makeOption(oneHourInSeconds * 7, 7, DurationType.Hours),
  makeOption(oneHourInSeconds * 8, 8, DurationType.Hours),
  ...customTimeOptions
];

// * iOS sets the even months as 30 days each (60, 120, 180), Web A all of them
const isOptionPeriod = ({value, duration, type}: DetailedOption, period: number) => (
  period === value || (type === DurationType.Months && period === oneDayInSeconds * 30 * duration)
);

export function findMatchingCustomOption(period: number) {
  return customTimeOptions.find((option) => isOptionPeriod(option, period));
}

export function findMatchingAutoDeleteIconOption(period: number) {
  return allTimeOptionsForAutoDeleteIcon.find((option) => isOptionPeriod(option, period));
}

export function findExistingOrCreateCustomOption(period: number): Option {
  return findMatchingCustomOption(period) || {
    label: () => wrapFormattedDuration(formatDuration(period)),
    value: period
  };
}
