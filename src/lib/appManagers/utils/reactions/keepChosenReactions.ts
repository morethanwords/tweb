import type {MessageReactions} from '@layer';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';

// A min reaction update is shared by all viewers, so keep our choices for reactions that are still present.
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
