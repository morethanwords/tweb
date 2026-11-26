/*
 * An incoming call request older than the ring window is over and is not rung for (tdesktop "Ignoring too old call",
 * calls_instance.cpp, by the server-synced `base::unixtime::now()`). The tab weighs the request's age by the device's
 * clock (CallsController.isIncomingCallRequestPlausible), so the request's date is the device's too, as a message's
 * is: by the server's, a device clock ahead by more than the window dropped every incoming call.
 */
import {afterEach, describe, expect, it, vi} from 'vitest';

vi.mock('@appManagers/appTabsManager', () => ({default: {getTabs: vi.fn(() => [])}}));
vi.mock('@lib/mainWorker/mainMessagePort', () => ({
  default: {getInstance: () => ({invokeVoid: vi.fn()})}
}));

import {TimeManager} from '@lib/mtproto/timeManager';
import {CALL_REQUEST_TIMEOUT} from '@lib/calls/constants';
import {oneHourInSeconds} from '@lib/constants';
import isCallRequestTooOld from '@lib/calls/helpers/isCallRequestTooOld';
import {makeCallsManager} from '@/tests/helpers/callsManagerStand';
import type {PhoneCall} from '@layer';

const SERVER_NOW = 1_800_000_000;

function makeManager(deviceAheadBy: number) {
  vi.useFakeTimers({now: (SERVER_NOW + deviceAheadBy) * 1000});
  const timeManager = new TimeManager();
  // * as the server has told it
  timeManager.applyServerTime(SERVER_NOW);
  return makeCallsManager({timeManager}).manager;
}

const request = (date: number) => ({_: 'phoneCallRequested', id: '900', access_hash: 'hash', date, pFlags: {}} as any as PhoneCall);

describe('an incoming call request', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('made just now is not too old on a device whose clock is ahead', () => {
    const manager = makeManager(oneHourInSeconds);
    manager.saveCall(request(SERVER_NOW));
    expect(isCallRequestTooOld(manager.getCall('900') as PhoneCall.phoneCallRequested)).toBe(false);
  });

  it('made before the ring window is too old on a device whose clock is behind', () => {
    const manager = makeManager(-oneHourInSeconds);
    manager.saveCall(request(SERVER_NOW - CALL_REQUEST_TIMEOUT / 1000 - 5));
    expect(isCallRequestTooOld(manager.getCall('900') as PhoneCall.phoneCallRequested)).toBe(true);
  });
});
