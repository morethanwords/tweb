import {ChatReactions, Reaction, ReactionCount} from '@layer';

export {default as emoji} from '@appManagers/utils/reactions/createEmojiReaction';

export function custom(document_id: string): Reaction.reactionCustomEmoji {
  return {_: 'reactionCustomEmoji', document_id};
}

export const paid: Reaction.reactionPaid = {_: 'reactionPaid'};

export function count(reaction: Reaction, n = 1): ReactionCount {
  return {_: 'reactionCount', count: n, reaction};
}

/** A reaction the user chose, `chosen_order` its place among theirs (the newest the highest) */
export function chosenCount(reaction: Reaction, n: number, chosen_order: number): ReactionCount {
  return {...count(reaction, n), chosen_order};
}

export function some(...reactions: Reaction[]): ChatReactions.chatReactionsSome {
  return {_: 'chatReactionsSome', reactions};
}
