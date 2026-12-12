import type {Chat, InlineQueryPeerType, User} from '@layer';

export default function canSharePreparedMessageTo(
  peer: User | Chat,
  botId: BotId,
  available: ReadonlySet<InlineQueryPeerType['_']>
) {
  if(peer._ === 'user') {
    if(!peer.pFlags.bot) return available.has('inlineQueryPeerTypePM');
    return available.has('inlineQueryPeerTypeBotPM') || (peer.id === botId && available.has('inlineQueryPeerTypeSameBotPM'));
  }

  if(peer._ === 'channel' && peer.pFlags.broadcast) return available.has('inlineQueryPeerTypeBroadcast');
  return (peer._ === 'chat' || peer._ === 'channel' && !!peer.pFlags.megagroup) && available.has('inlineQueryPeerTypeChat');
}
