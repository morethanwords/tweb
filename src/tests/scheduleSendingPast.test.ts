// @vitest-environment ./src/tests/domEnv.ts
import {toastNew} from '@/tests/mocks/toastSpy';
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {afterEach, describe, expect, test, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  datePicker: vi.fn()
}));
vi.mock('@components/popups/datePicker', () => ({default: mocks.datePicker}));
vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import showScheduleSendingPopup from '@components/popups/scheduleSendingPopup';
import {SEND_WHEN_ONLINE_TIMESTAMP} from '@appManagers/constants';
import tsNow from '@helpers/tsNow';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import confirmPicker from '@/tests/helpers/confirmPicker';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';

afterEach(() => {
  restoreDeviceClock();
  vi.clearAllMocks();
});

function makeScheduledInput() {
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {type: ChatType.Scheduled, peerId: 42},
    getMiddleware: () => () => true
  });
  return {host, callback: vi.fn()};
}

describe('scheduling a message for a time already gone', () => {
  test('the picker offers no day before today', () => {
    showScheduleSendingPopup({onPick: vi.fn()});
    const {minDate} = mocks.datePicker.mock.lastCall![0];
    const today = new Date();
    expect(minDate.getFullYear()).toBe(today.getFullYear());
    expect(minDate.getMonth()).toBe(today.getMonth());
    expect(minDate.getDate()).toBe(today.getDate());
  });

  test('a past time keeps the picker open and is told; a future one is taken', () => {
    const onPick = vi.fn();
    showScheduleSendingPopup({onPick});
    const picker = mocks.datePicker.mock.lastCall![0];

    expect(picker.onPick(tsNow(true) - 3600)).toBe(false);
    expect(picker.onPick(tsNow(true))).toBe(false);
    expect(onPick).not.toHaveBeenCalled();
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Schedule.TimeInPast'});

    const later = tsNow(true) + 3600;
    expect(picker.onPick(later)).not.toBe(false);
    expect(onPick).toHaveBeenCalledWith(later, undefined, false);
  });

  test('a past time sends nothing now, a time to come and "when online" are sent with it', () => {
    const {host, callback} = makeScheduledInput();

    host.setScheduleTimestamp(tsNow(true) - 60, callback);
    expect(callback).not.toHaveBeenCalled();
    expect(host.scheduleDate).toBeUndefined();
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Schedule.TimeInPast'});

    const later = tsNow(true) + 3600;
    host.setScheduleTimestamp(later, callback);
    expect(callback).toHaveBeenCalledOnce();
    expect(host.scheduleDate).toBe(later);

    host.setScheduleTimestamp(SEND_WHEN_ONLINE_TIMESTAMP, callback);
    expect(callback).toHaveBeenCalledTimes(2);
    expect(host.scheduleDate).toBe(SEND_WHEN_ONLINE_TIMESTAMP);
  });
});

describe('scheduling with the device\'s clock off the server\'s', () => {
  const HALF_AN_HOUR = HOUR / 2;

  test.each([['behind', -HOUR], ['ahead', HOUR]])('half an hour from now is that for the server too, the device\'s clock being an hour %s', (_, skew) => {
    skewDeviceClock(skew);
    const onPick = vi.fn();
    showScheduleSendingPopup({onPick});

    expect(mocks.datePicker.mock.lastCall![0].onPick(tsNow(true) + HALF_AN_HOUR)).not.toBe(false);
    expect(onPick).toHaveBeenCalledWith(SERVER_NOW + HALF_AN_HOUR, undefined, false);
  });

  test.each([1, -1, 0])('a time picked with the clocks %i s apart is sent to the second', (skew) => {
    skewDeviceClock(skew);
    const onPick = vi.fn();
    showScheduleSendingPopup({onPick});

    mocks.datePicker.mock.lastCall![0].onPick(SERVER_NOW + HALF_AN_HOUR);
    expect(onPick).toHaveBeenCalledWith(SERVER_NOW + HALF_AN_HOUR, undefined, false);
  });

  test.each([1, -1, 29, -29, 31, -31, HOUR, HOUR + 1, -HOUR - 1, HOUR + 40, -HOUR - 40])('a kept time confirmed as it is stays, the device\'s clock being %i s ahead', (skew) => {
    skewDeviceClock(skew);
    const onPick = vi.fn();
    const keptDate = SERVER_NOW + HALF_AN_HOUR + skew;
    showScheduleSendingPopup({initDate: new Date(keptDate * 1000), onPick});

    confirmPicker(mocks.datePicker);
    expect(onPick).toHaveBeenCalledWith(SERVER_NOW + HALF_AN_HOUR, undefined, false);
  });

  test.each([1, -1])('a kept time confirmed as it is stays though the clocks have moved %i s apart since it was saved', (skew) => {
    skewDeviceClock(skew);
    const onPick = vi.fn();
    showScheduleSendingPopup({initDate: new Date((SERVER_NOW + HALF_AN_HOUR) * 1000), onPick});

    confirmPicker(mocks.datePicker);
    expect(onPick).toHaveBeenCalledWith(SERVER_NOW + HALF_AN_HOUR, undefined, false);
  });

  test('the time to send at is taken or refused by the server\'s clock', () => {
    const {host, callback} = makeScheduledInput();

    skewDeviceClock(-HOUR);
    host.setScheduleTimestamp(SERVER_NOW - 60, callback);
    expect(callback).not.toHaveBeenCalled();

    skewDeviceClock(HOUR);
    host.setScheduleTimestamp(SERVER_NOW + HALF_AN_HOUR, callback);
    expect(callback).toHaveBeenCalledOnce();
    expect(host.scheduleDate).toBe(SERVER_NOW + HALF_AN_HOUR);
  });
});
