import type {AttachMenuBot} from '@layer';

export type AttachMenuChatKind = {
  peerId: PeerId,
  isBot: boolean,
  isAnyGroup: boolean,
  isBroadcast: boolean
};

export default function attachMenuBotMatchesPeer(attachMenuBot: Pick<AttachMenuBot, 'bot_id' | 'peer_types'>, chat: AttachMenuChatKind) {
  const isUser = chat.peerId.isUser();
  const isSameBot = isUser && chat.peerId.toUserId() === attachMenuBot.bot_id;

  return attachMenuBot.peer_types.some((peerType) => {
    switch(peerType._) {
      case 'attachMenuPeerTypeSameBotPM':
        return isSameBot;
      case 'attachMenuPeerTypeBotPM':
        return !isSameBot && chat.isBot;
      case 'attachMenuPeerTypePM':
        return isUser && !isSameBot && !chat.isBot;
      case 'attachMenuPeerTypeChat':
        return chat.isAnyGroup;
      case 'attachMenuPeerTypeBroadcast':
        return chat.isBroadcast;
    }
  });
}
