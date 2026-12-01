import {Message} from '@layer';
import type {MyDocument} from '@appManagers/appDocsManager';
import rootScope from '@lib/rootScope';
import cacheCallback from '@helpers/cacheCallback';

let lastFakeMid = 0;

/**
 * An id for a local message of `createFakeAudioMessage`. The player keeps one track per peerId+mid for the whole tab,
 * and the lists of local tracks share a peer (the profile playlist and the music picker are both of the current
 * user's): their ids come from here, so that no two of them are ever the same.
 */
export function allocateFakeAudioMid() {
  return --lastFakeMid;
}

const getSavedMusicMid = cacheCallback((_key: string) => allocateFakeAudioMid());

/**
 * The id of a song of a profile's music: one for the tab's whole life, so that the playlist opened again while the
 * player goes through the previous one's songs shows the very tracks it plays.
 */
export function getSavedMusicFakeMid(peerId: PeerId, docId: DocId) {
  return getSavedMusicMid(`${peerId}_${docId}`);
}

/**
 * A local, never-sent message wrapping an audio document, so it can be rendered with the regular
 * `wrapDocument` / `AudioElement` machinery — which needs a message to hang playback state off.
 *
 * Used where tracks exist outside of any chat history: the profile playlist and the music picker.
 * `mid` comes from `allocateFakeAudioMid` (playback identifies a track by peerId+mid, across every list).
 */
export default async function createFakeAudioMessage({doc, peerId, mid, savedMusic}: {
  doc: MyDocument,
  peerId: PeerId,
  mid: number,
  savedMusic?: boolean
}): Promise<Message.message> {
  return {
    _: 'message',
    id: mid,
    mid: mid,
    peer_id: await rootScope.managers.appPeersManager.getOutputPeer(peerId),
    peerId: peerId,
    fromId: peerId,
    date: doc.date,
    message: '',
    pFlags: {
      local: true,
      ...(savedMusic ? {fakeForSavedMusic: true as const} : {})
    },
    media: {
      _: 'messageMediaDocument',
      document: doc,
      pFlags: {}
    }
  };
}
