import {wrapCallDuration} from '@components/wrappers/wrapDuration';
import {getFloodWaitTime} from '@appManagers/utils/getFloodWaitTime';
import {i18n} from '@lib/langPack';

/**
 * "Too many attempts, try again in …" for a step of the sign-in the server answered with a flood wait — the line under
 * its field — or nothing for any other failure
 */
export default function tooManyAttempts(err: ApiError): HTMLElement | undefined {
  const floodWait = getFloodWaitTime(err);
  return floodWait.hasWaitTime ?
    i18n('Login.Code.TooManyAttempts', [wrapCallDuration(floodWait.waitTime)]) :
    undefined;
}
