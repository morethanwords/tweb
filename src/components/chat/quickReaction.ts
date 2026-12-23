import {Message, Reaction} from '@layer';
import type {ReadingManagers} from '@lib/managers';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import isLocalMessage from '@appManagers/utils/messages/isLocalMessage';

export type QuickReaction = {
  message: Message.message | Message.messageService,
  reaction: Reaction
};

/**
 * Whether a message of the history can be reacted to at all: not one still being sent, streamed in or made here, nor a
 * scheduled message or a welcome template, whose ids are no message's of the history (desktop's `canReact`)
 */
export function canReactToMessage(message: Message): message is Message.message | Message.messageService {
  return !!message &&
    (message._ === 'message' || (message._ === 'messageService' && !!message.pFlags.reactions_are_possible)) &&
    !isLocalMessage(message) &&
    !(message._ === 'message' && message.pFlags.is_scheduled) &&
    !message.pFlags.local &&
    !isEphemeralMessage(message) &&
    !(message as Message.message).pFlags.welcome_template;
}

export async function getQuickReaction(
  managers: ReadingManagers,
  message: Message.message | Message.messageService
): Promise<QuickReaction | undefined> {
  if(message._ === 'message') {
    message = await managers.appMessagesManager.getGroupsFirstMessage(message);
  }

  const {reactions} = await managers.appReactionsManager.getAvailableReactionsByMessage(message, true);
  const reaction = reactions.find((reaction) => reaction._ !== 'reactionPaid');
  return reaction && {message, reaction};
}
