import {Message} from '@layer';
import type {MyDocument} from '@appManagers/appDocsManager';
import rootScope from '@lib/rootScope';
import cacheCallback from '@helpers/cacheCallback';
import {randomUint32Fast} from '@helpers/random';

// * one that is forwarded goes through the worker, which keeps it by this number alone, for every tab
let lastFakeMid = -randomUint32Fast();

/**
 * An id for a local message of `createFakeAudioMessage`. The player keeps one track per peerId+mid for the whole tab,
 * and the lists of local tracks share a peer (the profile playlist and the music picker are both of the current
 * user's): their ids come from here, so that no two of them are ever the same.
 */
export function allocateFakeAudioMid() {
  return --lastFakeMid;
}

// Playback identifies tracks by peerId and mid, so a reopened profile playlist must reuse the same synthetic mid.
const getSavedMusicMid = cacheCallback((_key: string) => allocateFakeAudioMid());

export function getSavedMusicFakeMid(peerId: PeerId, docId: DocId) {
  return getSavedMusicMid(`${peerId}_${docId}`);
}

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
