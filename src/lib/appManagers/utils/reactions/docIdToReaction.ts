import type {Reaction} from '@layer';
import {PAID_REACTION_EMOJI_DOCID} from '@lib/customEmoji/constants';
import createEmojiReaction from '@appManagers/utils/reactions/createEmojiReaction';

export default function docIdToReaction(
  docId: DocId,
  getStandardEmoticon?: (docId: DocId) => string | undefined
): Reaction {
  if(docId === PAID_REACTION_EMOJI_DOCID) {
    return {_: 'reactionPaid'};
  }

  const emoticon = getStandardEmoticon?.(docId);
  return emoticon ? createEmojiReaction(emoticon) : {_: 'reactionCustomEmoji', document_id: docId};
}
