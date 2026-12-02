import rootScope from '@lib/rootScope';
import {SERVER_NOW, setDeviceClock} from '@/tests/helpers/deviceClock';

export {SERVER_NOW};

/**
 * This device's clock `skew` seconds off the server's (ahead when positive), the server's at `serverNow`: the device's
 * time is moved there, and the tab hears the offset the worker found out (`server_time_offset`), as it does once the
 * server has told
 */
export function skewDeviceClock(skew: number, serverNow = SERVER_NOW) {
  setDeviceClock(serverNow + skew);
  rootScope.dispatchEventSingle('server_time_offset', -skew);
}

/** The device's clock back as it is, and the offset with it */
export function restoreDeviceClock() {
  rootScope.dispatchEventSingle('server_time_offset', 0);
  vi.useRealTimers();
}
