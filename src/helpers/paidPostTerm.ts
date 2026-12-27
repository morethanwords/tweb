import {oneDayInSeconds, oneHourInSeconds} from '@lib/constants';
import {appState} from '@stores/appState';

/** How long a post published for money has to stay up for the channel to be paid, in seconds */
export default function getPaidPostTerm() {
  return appState.appConfig?.stars_suggested_post_age_min ?? oneDayInSeconds;
}

export function getPaidPostTermHours() {
  return Math.round(getPaidPostTerm() / oneHourInSeconds);
}
