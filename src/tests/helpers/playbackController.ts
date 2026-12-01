import copy from '@helpers/object/copy';
import {SETTINGS_INIT} from '@config/state';
import type {AppMediaPlaybackController} from '@components/appMediaPlaybackController';

/**
 * The player as the app starts it: managers that answer what a track asks of them (its document by `getDoc`, a voice
 * message read, the sender's photo), and the playback settings the app restores from its state
 */
export function constructPlaybackController(controller: AppMediaPlaybackController, getDoc: (id: DocId) => Promise<any>) {
  controller.construct({
    appDocsManager: {getDoc},
    appMessagesManager: {readMessages: () => {}, reportMusicListen: () => Promise.resolve()},
    appPeersManager: {getPeerPhoto: async(): Promise<any> => undefined}
  } as any);
  controller.setPlaybackParams(copy(SETTINGS_INIT.playbackParams));
}
