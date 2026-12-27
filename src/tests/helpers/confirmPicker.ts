import type {Mock} from 'vitest';
import {MILLIS_IN_MINUTE} from '@helpers/date';

/** Presses the button of a date picker opened through `picker` with nothing changed in it: it gives whole minutes */
export default function confirmPicker(picker: Mock) {
  const {initDate, onPick} = picker.mock.lastCall![0];
  return onPick(Math.floor(initDate.getTime() / MILLIS_IN_MINUTE) * 60);
}
