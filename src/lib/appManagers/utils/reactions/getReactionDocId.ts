import type {Reaction} from '@layer';
import {PAID_REACTION_EMOJI_DOCID} from '@lib/customEmoji/constants';

export default function getReactionDocId(
  reaction: Reaction,
  getStandardDocId: (emoticon: string) => DocId | undefined
): DocId | undefined {
  switch(reaction._) {
    case 'reactionPaid': return PAID_REACTION_EMOJI_DOCID;
    case 'reactionCustomEmoji': return reaction.document_id;
    case 'reactionEmoji': return getStandardDocId(reaction.emoticon);
  }
}
