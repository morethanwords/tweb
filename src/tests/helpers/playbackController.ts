import copy from '@helpers/object/copy';
import {SETTINGS_INIT} from '@config/state';
import type {AppMediaPlaybackController} from '@components/appMediaPlaybackController';

export function constructPlaybackController(controller: AppMediaPlaybackController, getDoc: (id: DocId) => Promise<any>) {
  controller.construct({
    appDocsManager: {getDoc},
    appMessagesManager: {readMessages: () => {}, reportMusicListen: () => Promise.resolve()},
    appPeersManager: {getPeerPhoto: async(): Promise<any> => undefined}
  } as any);
  controller.setPlaybackParams(copy(SETTINGS_INIT.playbackParams));
}
