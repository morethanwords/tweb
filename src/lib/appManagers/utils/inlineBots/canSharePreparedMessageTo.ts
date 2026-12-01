import type {Chat, InlineQueryPeerType, User} from '@layer';

/**
 * Whether a bot's prepared message may be shared to this peer: `inlineQueryPeerTypePM` is a private chat with
 * a person (not a bot), `BotPM` a chat with a bot, `SameBotPM` the chat with the bot that prepared it.
 */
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
