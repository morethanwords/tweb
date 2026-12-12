import {TimeManager} from '@lib/mtproto/timeManager';

export const SERVER_NOW = 1_800_000_000;

/** This device's clock at `seconds` (only `Date` is faked: timers run as they do) */
export function setDeviceClock(seconds: number) {
  vi.useFakeTimers({toFake: ['Date']});
  vi.setSystemTime(seconds * 1000);
}

export function makeTimeManager(timeOffset: number) {
  return Object.assign(new TimeManager(), {timeOffset});
}
