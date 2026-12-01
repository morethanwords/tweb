import {createSignal} from 'solid-js';
import rootScope from '@lib/rootScope';
import {serverNow} from '@helpers/tsNow';
import {subscribeOn} from '@helpers/solid/subscribeOn';

/**
 * The server's clock less this device's, in seconds, as a signal - the stories' dates are the server's: set by
 * `server_time_offset` for as long as the owner lives, and by `refresh`, which asks the worker. Asked for after the
 * subscription, the answer is never older than a change the event told of
 */
export default function createServerTimeOffset(initial = 0) {
  const [offset, setOffset] = createSignal(initial);
  subscribeOn(rootScope)('server_time_offset', (value) => setOffset(value));

  return {
    offset,
    // * now by the server's clock, in seconds
    now: () => serverNow(offset()),
    refresh: () => rootScope.managers.timeManager.getServerTimeOffset().then((value) => {
      setOffset(value || 0);
    })
  };
}
