import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyInputMessagesFilter, MyMessage} from '@appManagers/appMessagesManager';
import {Message, MessageMedia, MessageAction, Reaction} from '@layer';
import findMessageLink from '@appManagers/utils/messages/findMessageLink';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';
import {FILE_TYPES, getMessageMediaOrRich, getRichMessageFile} from '@appManagers/utils/richMessage/getRichMessageMedia';

const CHAT_PHOTO_ACTIONS = new Set<MessageAction['_']>([
  'messageActionChannelEditPhoto',
  'messageActionChatEditPhoto',
  'messageActionChannelEditVideo',
  'messageActionChatEditVideo'
]);

export function isChatPhotoMessage(message: MyMessage) {
  return CHAT_PHOTO_ACTIONS.has((message as Message.messageService)?.action?._);
}

export default function filterMessagesByInputFilter({
  inputFilter,
  messages,
  limit,
  savedReaction
}: {
  inputFilter: MyInputMessagesFilter,
  messages: Array<Message.message | Message.messageService>,
  limit: number,
  savedReaction?: (Reaction.reactionEmoji | Reaction.reactionCustomEmoji)[]
}) {
  if(inputFilter === 'inputMessagesFilterEmpty' && !savedReaction) {
    return messages.slice(0, limit);
  }

  const foundMsgs: MyMessage[] = [];
  if(!messages.length) {
    return foundMsgs;
  }

  let filtering = true;
  const neededContents: Partial<{
    [messageMediaType in MessageMedia['_']]: boolean
  }> & Partial<{
    avatar: boolean,
    url: boolean
  }> = {},
    neededDocTypes: MyDocument['type'][] = [],
    neededFlags: (keyof Message.message['pFlags'])[] = [];

  switch(inputFilter) {
    case 'inputMessagesFilterPhotos':
      neededContents['messageMediaPhoto'] = true;
      break;

    case 'inputMessagesFilterPhotoVideo':
      neededContents['messageMediaPhoto'] = true;
      neededContents['messageMediaDocument'] = true;
      neededDocTypes.push('video');
      break;

    case 'inputMessagesFilterVideo':
      neededContents['messageMediaDocument'] = true;
      neededDocTypes.push('video');
      break;

    case 'inputMessagesFilterDocument':
      neededContents['messageMediaDocument'] = true;
      neededDocTypes.push(undefined, 'photo', 'pdf');
      break;

    case 'inputMessagesFilterVoice':
      neededContents['messageMediaDocument'] = true;
      neededDocTypes.push('voice');
      break;

    case 'inputMessagesFilterRoundVoice':
      neededContents['messageMediaDocument'] = true;
      neededDocTypes.push('round', 'voice');
      break;

    case 'inputMessagesFilterRoundVideo':
      neededContents['messageMediaDocument'] = true;
      neededDocTypes.push('round');
      break;

    case 'inputMessagesFilterMusic':
      neededContents['messageMediaDocument'] = true;
      neededDocTypes.push('audio');
      break;

    case 'inputMessagesFilterGif':
      neededContents['messageMediaDocument'] = true;
      neededDocTypes.push('gif');
      break;

    case 'inputMessagesFilterUrl':
      neededContents['url'] = true;
      break;

    case 'inputMessagesFilterChatPhotos':
      neededContents['avatar'] = true;
      break;

    case 'inputMessagesFilterPinned':
      neededFlags.push('pinned');
      break;

    default:
      filtering = false;
      break;
  }

  if(!filtering && !savedReaction?.length) {
    return foundMsgs;
  }

  for(let i = 0, length = messages.length; i < length; ++i) {
    const message: Message.message | Message.messageService = messages[i];
    if(!message) continue;

    let found = !filtering;
    if(neededFlags?.some((flag) => (message as any as Message.message).pFlags[flag])) {
      found = true;
    } else if(message._ === 'message') {
      // * a rich message is found by a file of its blocks, or by the photo or video it stands for, as the server finds it
      const media = getRichMessageFile(message, inputFilter) || getMessageMediaOrRich(message);
      if(media && neededContents[media._] && !(media as MessageMedia.messageMediaPhoto).ttl_seconds) {
        const doc = (media as MessageMedia.messageMediaDocument).document as MyDocument;
        if(doc &&
          (
            (neededDocTypes.length && !neededDocTypes.includes(doc.type))
          )
        ) {
          continue;
        }

        found = true;
      } else if(neededContents['url']) {
        found = !!findMessageLink(message);
      }

      if(found && savedReaction) {
        const results = message.reactions?.results;
        found = results ? savedReaction.every((reaction) => {
          return results.some((reactionCount) => reactionsEqual(reactionCount.reaction, reaction));
        }) : false;
      }
    } else if(neededContents['avatar'] && isChatPhotoMessage(message)) {
      found = true;
    }

    if(found && foundMsgs.push(message) >= limit) {
      break;
    }
  }

  return foundMsgs;
}
