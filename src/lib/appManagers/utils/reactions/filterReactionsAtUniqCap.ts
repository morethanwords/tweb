import {Reaction, ReactionCount} from '@layer';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';

// Match Desktop's UniqueReactionsLimit fallback.
export const DEFAULT_REACTIONS_UNIQ_MAX = 11;

export function resolveReactionsUniqMax(chatLimit?: number, configMax?: number): number {
  if(chatLimit > 0) {
    return chatLimit;
  }

  return configMax > 0 ? configMax : DEFAULT_REACTIONS_UNIQ_MAX;
}

/** `reactionPaid` (the star counter) is not a normal distinct reaction, so it is excluded (Android's `chosenCount`) */
export function countDistinctReactions(messageResults: ReactionCount[] | undefined): number {
  if(!messageResults) {
    return 0;
  }

  let count = 0;
  for(const reactionCount of messageResults) {
    if(reactionCount.reaction._ !== 'reactionPaid') {
      ++count;
    }
  }

  return count;
}

/** Whether a message already carries the max DISTINCT reactions: the official clients gate it silently, with no toast or error */
export function isMessageAtUniqReactionCap(
  messageResults: ReactionCount[] | undefined,
  uniqMax = DEFAULT_REACTIONS_UNIQ_MAX
): boolean {
  return countDistinctReactions(messageResults) >= uniqMax;
}

export default function filterReactionsAtUniqCap(
  offered: Reaction[],
  messageResults: ReactionCount[] | undefined,
  uniqMax = DEFAULT_REACTIONS_UNIQ_MAX
): Reaction[] {
  if(!offered?.length || !isMessageAtUniqReactionCap(messageResults, uniqMax)) {
    return offered;
  }

  return offered.filter((reaction) => {
    if(reaction._ === 'reactionPaid') {
      return true;
    }

    return messageResults.some((reactionCount) => reactionsEqual(reactionCount.reaction, reaction));
  });
}
