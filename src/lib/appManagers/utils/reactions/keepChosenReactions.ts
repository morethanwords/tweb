import type {MessageReactions} from '@layer';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';

/**
 * Reactions sent the same to everyone (`min`, as an edit of a post brings them) say nothing of which are the user's
 * own: those the message had stay chosen while they are still on it, as tdesktop keeps them (MessageReactions::change)
 */
export default function keepChosenReactions(previous: MessageReactions, next: MessageReactions): MessageReactions {
  const chosen = previous?.results.filter((reactionCount) => reactionCount.chosen_order !== undefined);
  if(!next?.pFlags.min || !chosen?.length) {
    return next;
  }

  return {
    ...next,
    results: next.results.map((reactionCount) => {
      const was = chosen.find((chosenCount) => reactionsEqual(chosenCount.reaction, reactionCount.reaction));
      return was ? {...reactionCount, chosen_order: was.chosen_order} : reactionCount;
    })
  };
}
