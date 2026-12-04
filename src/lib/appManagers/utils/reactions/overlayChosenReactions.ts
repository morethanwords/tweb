import type {MessagePeerReaction, MessageReactions, Peer, Reaction, ReactionCount} from '@layer';
import copy from '@helpers/object/copy';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';

export type ChosenReactions = {
  /** the user's reactions as they were last sent, the newest first */
  chosen: Reaction[],
  /**
   * the server's counts are left as they are: they may have the user's own on their way in them or not - a reaction is
   * counted in only where the server has none of it
   */
  countsHold?: boolean,
  /** whom they are sent as */
  peer: Peer,
  /** whether a peer's reaction among the recent ones is the user's */
  isMine: (peerReaction: MessagePeerReaction) => boolean,
  /** whether the message says who put its reactions on */
  canSeeList: boolean,
  /** the reactions put on a message of Saved Messages are its tags */
  asTags: boolean,
  date: number
};

const isOwn = (reactionCount: ReactionCount) => reactionCount.reaction._ !== 'reactionPaid' && reactionCount.chosen_order !== undefined;

/** The user's own reactions among these, the newest first: stars sent are not among them */
export function getChosenReactions(reactions: MessageReactions): Reaction[] {
  return (reactions?.results || [])
  .filter(isOwn)
  .sort((a, b) => b.chosen_order - a.chosen_order)
  .map((reactionCount) => reactionCount.reaction);
}

/**
 * The reactions a message shows while the user's own are on their way: the server's, as they last came, with the user's
 * own as last sent put over them, as tdesktop's MessageReactions::add and ::remove put them over its list - one the server
 * counts and the user no longer chose is counted out, one chosen it does not count yet is counted in, with the user in its
 * recent ones. What the server has as it was sent stays as it is, so its every update may come with them put over it.
 * Stars sent are not among the chosen: they are the server's
 */
export default function overlayChosenReactions(server: MessageReactions, own: ChosenReactions): MessageReactions {
  const {chosen, isMine} = own;
  const reactions: MessageReactions = server ? copy(server) : {
    _: 'messageReactions',
    results: [],
    pFlags: own.canSeeList ? {can_see_list: true} : {}
  };

  const withoutMine = (reaction: Reaction) => {
    reactions.recent_reactions = reactions.recent_reactions?.filter((peerReaction) => {
      return !reactionsEqual(peerReaction.reaction, reaction) || !isMine(peerReaction);
    });
  };

  reactions.results = reactions.results.filter((reactionCount) => {
    if(!isOwn(reactionCount) || chosen.some((reaction) => reactionsEqual(reaction, reactionCount.reaction))) {
      return true;
    }

    delete reactionCount.chosen_order;
    withoutMine(reactionCount.reaction);
    return own.countsHold || --reactionCount.count > 0;
  });

  if(own.asTags && chosen.length && !reactions.results.length) {
    reactions.pFlags.reactions_as_tags = true;
  }

  let added = false;
  // * the oldest first: the newest is the first of the recent ones
  for(let i = chosen.length - 1; i >= 0; --i) {
    const reaction = chosen[i];
    let reactionCount = reactions.results.find((reactionCount) => reactionsEqual(reactionCount.reaction, reaction));
    if(reactionCount && isOwn(reactionCount)) {
      continue;
    }

    added = true;
    if(!reactionCount) {
      reactions.results.push(reactionCount = {_: 'reactionCount', count: 0, reaction});
    } else if(own.countsHold) {
      continue;
    }

    ++reactionCount.count;
    withoutMine(reaction);
    // * ones sent the same to everyone (`min`) say nothing of the recent ones: none are made up for them, which would
    // * tell the unread ones were read
    if(own.canSeeList && !reactions.pFlags.min) {
      reactions.recent_reactions ??= [];
    }

    reactions.recent_reactions?.unshift({
      _: 'messagePeerReaction',
      reaction,
      peer_id: own.peer,
      pFlags: {},
      date: own.date
    });
  }

  // * the server's numbers for them are kept while they are in the order they were chosen in
  if(added || getChosenReactions(reactions).some((reaction, idx) => !reactionsEqual(reaction, chosen[idx]))) {
    chosen.forEach((reaction, idx) => {
      reactions.results.find((reactionCount) => reactionsEqual(reactionCount.reaction, reaction)).chosen_order =
        chosen.length - 1 - idx;
    });
  }

  return reactions.results.length ? reactions : undefined;
}
