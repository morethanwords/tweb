import type {MessageReactions} from '@layer';
import deepEqual from '@helpers/object/deepEqual';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';

/**
 * A min reaction update is shared by all viewers: which reactions are ours, and which are unread by us, is kept from the
 * ones known before for those still present (TDLib's `MessageReactions::update_from`)
 */
export default function keepChosenReactions(previous: MessageReactions, next: MessageReactions): MessageReactions {
  const chosen = previous?.results.filter((reactionCount) => reactionCount.chosen_order !== undefined);
  const unread = previous?.recent_reactions?.filter(({pFlags, reaction}) => (
    pFlags.unread && next?.results.some((reactionCount) => reactionsEqual(reactionCount.reaction, reaction))
  ));
  if(!next?.pFlags.min || !(chosen?.length || unread?.length)) {
    return next;
  }

  const recent = unread?.length ? unread.concat((next.recent_reactions ?? []).filter((other) => {
    return !unread.some((was) => reactionsEqual(was.reaction, other.reaction) && deepEqual(was.peer_id, other.peer_id));
  })) : next.recent_reactions;

  return {
    ...next,
    recent_reactions: recent,
    results: next.results.map((reactionCount) => {
      const was = chosen?.find((chosenCount) => reactionsEqual(chosenCount.reaction, reactionCount.reaction));
      return was ? {...reactionCount, chosen_order: was.chosen_order} : reactionCount;
    })
  };
}
