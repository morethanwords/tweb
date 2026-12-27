// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';

const mocks = vi.hoisted(() => ({datePicker: vi.fn()}));
vi.mock('@components/popups/datePicker', () => ({default: mocks.datePicker}));
vi.mock('@components/chat/chatToast', () => ({default: () => ({hide: vi.fn()})}));

import '@helpers/peerIdPolyfill';
import {AppImManager} from '@lib/appImManager';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import confirmPicker from '@/tests/helpers/confirmPicker';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';

afterEach(restoreDeviceClock);

function confirmReminder(timestamp: number) {
  const forwardMessages = vi.fn();
  const manager = Object.assign(Object.create(AppImManager.prototype), {managers: {appMessagesManager: {forwardMessages}}});

  manager.setReminder(timestamp, (42 as UserId).toPeerId(false), 5);
  confirmPicker(mocks.datePicker);
  return forwardMessages;
}

test.each([0, 1, -1, 29, -29, 31, -31, HOUR, -HOUR, HOUR + 40, -HOUR - 40])('a reminder at the date in a message comes at that date, the device\'s clock being %i s ahead', (skew) => {
  skewDeviceClock(skew);
  const date = SERVER_NOW + 2 * HOUR;
  expect(confirmReminder(date)).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({scheduleDate: date, mids: [5]}));
});

test('a reminder at a date that has passed is offered some minutes from now', () => {
  skewDeviceClock(0);
  confirmReminder(SERVER_NOW - HOUR);
  expect(mocks.datePicker.mock.lastCall![0]).toMatchObject({initDate: new Date(SERVER_NOW * 1000), addMinutes: true});
});

test.each([0, 1, -1])('a reminder at a date with seconds comes at its minute, not after it (the device\'s clock is %i s ahead)', (skew) => {
  skewDeviceClock(skew);
  const minute = SERVER_NOW + 2 * HOUR;
  expect(confirmReminder(minute + 37)).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({scheduleDate: minute}));
});
