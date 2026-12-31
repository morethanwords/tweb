import type {Birthday} from '@layer';

// A leap year, so that February 29 without a year does not roll over to March 1.
const YEARLESS_BIRTHDAY_YEAR = 2000;

export default function getBirthdayDate(birthday: Birthday) {
  return new Date(birthday.year ?? YEARLESS_BIRTHDAY_YEAR, birthday.month - 1, birthday.day);
}
