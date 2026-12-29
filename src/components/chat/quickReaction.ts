import {Message, Reaction} from '@layer';
import type {ReadingManagers} from '@lib/managers';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import isLocalMessage from '@appManagers/utils/messages/isLocalMessage';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';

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

/**
 * The quick reaction chosen in the settings, when the message can take it. Otherwise the first of those it can take, for
 * the button that opens them all - but nothing with `onlyChosen`: a double tap never puts one the user did not choose
 * (desktop's `toggleFavoriteReaction`, Android's `hasDoubleTap`)
 */
export async function getQuickReaction(
  managers: ReadingManagers,
  message: Message.message | Message.messageService,
  onlyChosen?: boolean
): Promise<QuickReaction | undefined> {
  if(message._ === 'message') {
    message = await managers.appMessagesManager.getGroupsFirstMessage(message);
  }

  const [{reactions}, chosen] = await Promise.all([
    managers.appReactionsManager.getAvailableReactionsByMessage(message, true),
    managers.appReactionsManager.getQuickReaction()
  ]);
  const free = reactions.filter((reaction) => reaction._ !== 'reactionPaid');
  const reaction = (chosen && free.find((reaction) => reactionsEqual(reaction, chosen))) || (onlyChosen ? undefined : free[0]);
  return reaction && {message, reaction};
}
