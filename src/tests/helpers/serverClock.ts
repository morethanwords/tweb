import rootScope from '@lib/rootScope';
import {SERVER_NOW, setDeviceClock} from '@/tests/helpers/deviceClock';

export {SERVER_NOW};

export function skewDeviceClock(skew: number, serverNow = SERVER_NOW) {
  setDeviceClock(serverNow + skew);
  rootScope.dispatchEventSingle('server_time_offset', -skew);
}

export function restoreDeviceClock() {
  rootScope.dispatchEventSingle('server_time_offset', 0);
  vi.useRealTimers();
}
