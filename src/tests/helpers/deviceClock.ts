import {TimeManager} from '@lib/mtproto/timeManager';

/** Now by the server's clock in the tests, in seconds */
export const SERVER_NOW = 1_800_000_000;

/** This device's clock at `seconds` (only `Date` is faked: timers run as they do) */
export function setDeviceClock(seconds: number) {
  vi.useFakeTimers({toFake: ['Date']});
  vi.setSystemTime(seconds * 1000);
}

/** A worker's clock whose offset to the server's is `timeOffset` seconds (the server's less the device's) */
export function makeTimeManager(timeOffset: number) {
  return Object.assign(new TimeManager(), {timeOffset});
}
