import type {Reaction, TextWithEntities} from '@layer';
import type {ReadingManagers} from '@lib/managers';
import apiManagerProxy from '@lib/apiManagerProxy';
import availableReactionToReaction from '@appManagers/utils/reactions/availableReactionToReaction';
import getReactionEmoticon from '@appManagers/utils/reactions/getReactionEmoticon';
import callbackify from '@helpers/callbackify';
import {removeEmojiPresentation} from '@lib/richTextProcessor/fixEmoji';
import {getMessageEntityForEmojiWithDocId} from '@lib/richTextProcessor/getMessageEntityFromDocIdOrEmoji';

/** The message a reaction goes as where there is nothing to put it on: its emoji */
export async function reactionToMessage(reaction: Reaction | undefined, managers: ReadingManagers): Promise<TextWithEntities | undefined> {
  const text = await getReactionEmoticon(managers, reaction);
  return text ? {
    _: 'textWithEntities',
    text,
    entities: reaction?._ === 'reactionCustomEmoji' ?
      [getMessageEntityForEmojiWithDocId({docId: reaction.document_id, emoji: text})] :
      []
  } : undefined;
}

/** The reaction such a message is */
export function messageToReaction({text, entities}: TextWithEntities): MaybePromise<Reaction | undefined> {
  if(entities.length) {
    const [entity] = entities;
    return entities.length === 1 && entity._ === 'messageEntityCustomEmoji' && !entity.offset && entity.length === text.length ?
      {_: 'reactionCustomEmoji', document_id: entity.document_id} :
      undefined;
  }

  return callbackify(apiManagerProxy.getReaction(removeEmojiPresentation(text)), (availableReaction) => {
    return availableReaction && availableReactionToReaction(availableReaction);
  });
}
