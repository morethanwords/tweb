import type {ChatBannedRights, MessageMedia} from '@layer';
import {isGroupKey, isUserKey, peerNumber, raise, type Channel, type NewMessage, type PeerKey} from '../world.ts';
import type {MethodContext, SimServer} from '../server.ts';
import type {BannedRight} from './rights.ts';

type Sendable = Pick<NewMessage, 'media' | 'groupedId'>;

/** Accounts Telegram has limited for spam: they write in no public group */
export const limitedAccounts = (server: SimServer) => server.feature('limitedAccounts', () => new Set<number>());

/** Nothing for what no right of its own takes away: a place, a contact */
function sendRight(media: MessageMedia | undefined): BannedRight | undefined {
  switch(media?._) {
    case undefined:
    case 'messageMediaWebPage': return 'send_plain';
    case 'messageMediaPhoto': return 'send_photos';
    case 'messageMediaPoll': return 'send_polls';
    case 'messageMediaGame': return 'send_games';
    case 'messageMediaDocument': break;
    default: return;
  }

  const attributes: any[] = media.document?._ === 'document' ? media.document.attributes : [];
  const find = (name: string) => attributes.find(({_}) => _ === name);
  const audio = find('documentAttributeAudio'), video = find('documentAttributeVideo');
  // a GIF is a video as well, and some stickers are
  return find('documentAttributeSticker') ? 'send_stickers' : find('documentAttributeAnimated') ? 'send_gifs' :
    video ? video.pFlags.round_message ? 'send_roundvideos' : 'send_videos' :
    audio ? audio.pFlags.voice ? 'send_voices' : 'send_audios' : 'send_docs';
}

const SEND_ERRORS: {[right in BannedRight]?: string} = {
  send_plain: 'CHAT_SEND_PLAIN_FORBIDDEN',
  send_photos: 'CHAT_SEND_PHOTOS_FORBIDDEN',
  send_videos: 'CHAT_SEND_VIDEOS_FORBIDDEN',
  send_roundvideos: 'CHAT_SEND_ROUNDVIDEOS_FORBIDDEN',
  send_audios: 'CHAT_SEND_AUDIOS_FORBIDDEN',
  send_voices: 'CHAT_SEND_VOICES_FORBIDDEN',
  send_docs: 'CHAT_SEND_DOCS_FORBIDDEN',
  send_stickers: 'CHAT_SEND_STICKERS_FORBIDDEN',
  send_gifs: 'CHAT_SEND_GIFS_FORBIDDEN',
  send_polls: 'CHAT_SEND_POLL_FORBIDDEN',
  send_games: 'CHAT_SEND_GAME_FORBIDDEN'
};
/** What the older `send_media` stands for */
const MEDIA_RIGHTS: BannedRight[] = ['send_photos', 'send_videos', 'send_roundvideos', 'send_audios', 'send_voices', 'send_docs'];

function assertNotBanned(outgoing: Sendable[], bans: (ChatBannedRights | undefined)[]) {
  const isBanned = (right: BannedRight) => bans.some((rights) => rights?.pFlags[right]);
  if(isBanned('send_messages')) raise(403, 'CHAT_WRITE_FORBIDDEN');
  for(const {media} of outgoing) {
    const right = sendRight(media);
    if(right && (isBanned(right) || MEDIA_RIGHTS.includes(right) && isBanned('send_media'))) raise(403, SEND_ERRORS[right]!);
  }
}

function assertSlowmode({world, userId}: MethodContext, {slowmode}: Channel, outgoing: Sendable[]) {
  if(!slowmode) return;
  // an album is one message here
  const isOne = outgoing.length === 1 || !!outgoing[0].groupedId && outgoing.every(({groupedId}) => groupedId === outgoing[0].groupedId);
  if(!isOne) raise(400, 'SLOWMODE_MULTI_MSGS_DISABLED');
  const left = (slowmode.sent.get(userId) ?? 0) + slowmode.seconds - world.date;
  if(left > 0) raise(420, `SLOWMODE_WAIT_${left}`);
}

/** Refuses what the chat's rules forbid this account to send, now or, but for the slow mode, later */
export function assertCanSend(context: MethodContext, peer: PeerKey, outgoing: Sendable[], isScheduled: boolean) {
  const {server, world, userId} = context;
  // of a channel only its admins write in it, and World.assertCanWrite asks for their right
  if(isUserKey(peer) || world.isAdmin(userId, peer)) return;
  if(isGroupKey(peer)) return assertNotBanned(outgoing, [world.group(peerNumber(peer)).defaultBanned]);
  const channel = world.channel(peerNumber(peer));
  if(channel.broadcast) return;
  if(channel.username && limitedAccounts(server).has(userId)) raise(400, 'USER_BANNED_IN_CHANNEL');
  assertNotBanned(outgoing, [channel.defaultBanned, world.banOf(channel, userId)?.rights]);
  if(!isScheduled) assertSlowmode(context, channel, outgoing);
}
