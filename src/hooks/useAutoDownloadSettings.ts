import type {AutoDownloadPeerTypeSettings} from '@config/state';
import type {Chat} from '@layer';
import type {useAppSettings} from '@stores/appSettings';
import type {usePeer} from '@stores/peers';

export type ChatAutoDownloadSettings = {
  photo: number,
  video: number,
  file: number
};

/**
 * What a chat's media load by themselves, by the chat (`peer`), or by the kind of chat one with none is read as (`type`:
 * a feed's ad, among channels' posts).
 */
export default function useAutoDownloadSettings(
  peer: ReturnType<typeof usePeer<PeerId>> | keyof AutoDownloadPeerTypeSettings,
  appSettings: ReturnType<typeof useAppSettings>[0]
): ChatAutoDownloadSettings {
  let type: keyof AutoDownloadPeerTypeSettings;

  let photoSizeMax = 0, videoSizeMax = 0, fileSizeMax = 0;
  if(!appSettings.autoDownloadNew.pFlags.disabled && peer) {
    if(typeof peer === 'string') {
      type = peer;
    } else if(peer._ === 'user') {
      if(peer.pFlags.contact) {
        type = 'contacts';
      } else {
        type = 'private';
      }
    } else if((peer as Chat.channel).pFlags.broadcast) {
      type = 'channels';
    } else {
      type = 'groups';
    }

    if(appSettings.autoDownload.photo[type]) photoSizeMax = appSettings.autoDownloadNew.photo_size_max;
    if(appSettings.autoDownload.video[type]) videoSizeMax = appSettings.autoDownloadNew.video_size_max;
    if(appSettings.autoDownload.file[type]) fileSizeMax = appSettings.autoDownloadNew.file_size_max;
  }

  return {
    photo: photoSizeMax,
    video: videoSizeMax,
    file: fileSizeMax
  };
}
