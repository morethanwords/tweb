import {wrapCallDuration} from '@components/wrappers/wrapDuration';
import {getFloodWaitTime} from '@appManagers/utils/getFloodWaitTime';
import {i18n} from '@lib/langPack';

export default function tooManyAttempts(err: ApiError): HTMLElement | undefined {
  const floodWait = getFloodWaitTime(err);
  return floodWait.hasWaitTime ?
    i18n('Login.Code.TooManyAttempts', [wrapCallDuration(floodWait.waitTime)]) :
    undefined;
}
