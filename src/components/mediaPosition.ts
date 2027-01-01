import type {MyDocument} from '@appManagers/appDocsManager';
import type {AppManagers, TabManagers} from '@lib/managers';
import getKnownDuration from '@helpers/getKnownDuration';
import noop from '@helpers/noop';
import throttle from '@helpers/schedulers/throttle';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {appState} from '@stores/appState';

/** A shorter one plays in a circle in the viewer */
export const LONG_VIDEO_DURATION = 60;
// The seconds are iOS's; a video's are tdesktop's
const MIN_DURATIONS: {[type in NonNullable<MyDocument['type']>]?: number} = {
  video: LONG_VIDEO_DURATION,
  voice: 5 * 60,
  audio: 10 * 60
};
const EDGE = 5;
const SAVE_INTERVAL = 2000;

const isLong = ({type, duration}: MyDocument) => !!type && (duration ?? 0) >= (MIN_DURATIONS[type] ?? Infinity);

/** Where a long video, song or voice message was left on this device by the account */
export function getMediaPosition(doc: MyDocument) {
  return isLong(doc) ? appState.mediaPositions.find(([docId]) => docId === doc.id)?.[1] : undefined;
}

export function trackMediaPosition(media: HTMLMediaElement, doc: MyDocument, managers: TabManagers | AppManagers, isCurrent?: () => boolean) {
  if(!isLong(doc)) {
    return;
  }

  const {appDocsManager} = bindManagersToSession(managers);
  let position: number | undefined;
  const save = () => {
    if(position !== undefined) appDocsManager.saveMediaPosition(doc.id, position).catch(noop);
  };
  const saveWhilePlaying = throttle(save, SAVE_INTERVAL);
  media.addEventListener('timeupdate', () => {
    const {currentTime} = media;
    // Both stop() and removing the source reset the clock. A seek to zero in the paused player is intentional.
    if(media.paused && !currentTime && (!media.readyState || isCurrent?.() === false)) {
      return;
    }

    position = currentTime > EDGE && currentTime < getKnownDuration(media.duration, doc.duration!) - EDGE ? currentTime : 0;
    saveWhilePlaying();
  });
  // closed or changed for another one: it may be opened again at once
  media.addEventListener('pause', save);
}
