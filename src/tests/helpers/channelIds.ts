import '@helpers/peerIdPolyfill';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';

export function makeChannelIds(channelId = 77 as ChatId) {
  const peerId = channelId.toPeerId(true);
  const idsManager = new AppMessagesIdsManager();
  const mid = (id: number) => idsManager.generateMessageId(id, channelId);

  return {channelId, peerId, idsManager, mid};
}
