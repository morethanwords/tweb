import type {LangPackKey} from '@lib/langPack';
import type {ChatRights} from '@appManagers/appChatsManager';
import type {Message} from '@layer';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';

/** What a member of the group the message is forwarded to has to be allowed to send there (as TDLib's can_send_message_content) */
export function getForwardRights(message: Message.message | Message.messageService): ChatRights[] {
  switch((message as Message.message).media?._) {
    case 'messageMediaPoll':
    case 'messageMediaToDo':
      return ['send_polls'];
    case 'messageMediaDice':
      return ['send_stickers'];
    case 'messageMediaContact':
    case 'messageMediaGeo':
    case 'messageMediaGeoLive':
    case 'messageMediaVenue':
    case 'messageMediaInvoice':
    case 'messageMediaGiveaway':
    case 'messageMediaGiveawayResults':
      return ['send_plain'];
    case 'messageMediaStory':
    case 'messageMediaPaidMedia':
      return ['send_photos', 'send_videos'];
    case 'messageMediaWidget':
      return ['send_inline'];
    // the picture of a link's preview is not an attachment
    case 'messageMediaWebPage':
      return [(message as Message.message).viaBotId ? 'send_inline' : 'send_plain'];
  }

  const media = getMediaFromMessage(message);
  if(!media) return [message.viaBotId ? 'send_inline' : 'send_plain'];

  switch(media._) {
    case 'photo': return ['send_photos'];
    case 'game': return ['send_games'];
  }

  switch(media.type) {
    case 'audio': return ['send_audios'];
    case 'gif': return ['send_gifs'];
    case 'round': return ['send_roundvideos'];
    case 'sticker': return ['send_stickers'];
    case 'voice': return ['send_voices'];
    case 'video': return ['send_videos'];
    default: return ['send_docs'];
  }
}

/** A channel takes neither checklists nor polls that show who voted, the server refuses them: what to say of it */
export function getBroadcastRefusal(message: Message.message | Message.messageService): LangPackKey | undefined {
  const {media} = message as Message.message;
  if(media?._ === 'messageMediaToDo') return 'TodoCantForward';
  if(media?._ === 'messageMediaPoll' && media.poll.pFlags.public_voters) return 'PublicPollCantForward';
}

/** The direct messages of a channel take neither, whoever is asked (as TDLib's can_send_message_content) */
export function isPollOrChecklist(message: Message.message | Message.messageService) {
  const {media} = message as Message.message;
  return media?._ === 'messageMediaPoll' || media?._ === 'messageMediaToDo';
}
