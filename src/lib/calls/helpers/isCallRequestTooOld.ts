import type {PhoneCall} from '@layer';
import tsNow from '@helpers/tsNow';
import {CALL_REQUEST_TIMEOUT} from '@lib/calls/constants';

/**
 * An incoming call request older than the ring window is over: it is not rung for (tdesktop "Ignoring too old call").
 * Its date is in the device's clock (`appCallsManager.saveCall`), as the window is weighed here.
 */
export default function isCallRequestTooOld(call: PhoneCall.phoneCallRequested) {
  return call.date + CALL_REQUEST_TIMEOUT / 1000 < tsNow(true);
}
