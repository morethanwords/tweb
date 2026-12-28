import type {Birthday} from '@layer';

export default function isBirthdayOnDate(birthday: Birthday, date: Date) {
  return birthday.day === date.getDate() && birthday.month === date.getMonth() + 1;
}
