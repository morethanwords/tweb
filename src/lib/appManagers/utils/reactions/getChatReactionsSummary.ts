import type {ChatReactions} from '@layer';

export type ChatReactionsSummary =
  | {type: 'all'}
  | {type: 'off'}
  | {type: 'count', count: number}
  | {type: 'fraction', selected: number, total: number};

export default function getChatReactionsSummary({reactions, isBroadcast, paidEnabled, activeEmoticons}: {
  reactions?: ChatReactions,
  isBroadcast: boolean,
  paidEnabled?: boolean,
  activeEmoticons: Iterable<string>
}): ChatReactionsSummary {
  const paid = isBroadcast && paidEnabled ? 1 : 0;
  if(reactions?._ === 'chatReactionsAll') {
    return {type: 'all'};
  }

  if(reactions?._ !== 'chatReactionsSome') {
    return paid ? {type: 'count', count: paid} : {type: 'off'};
  }

  const active = new Set(activeEmoticons);
  let selected = 0;
  let custom = 0;
  for(const reaction of reactions.reactions) {
    if(reaction._ === 'reactionEmoji') {
      if(active.has(reaction.emoticon)) {
        ++selected;
      }
    } else if(reaction._ === 'reactionCustomEmoji') {
      ++custom;
    }
  }

  if(isBroadcast) {
    return {type: 'count', count: selected + custom + paid};
  }

  return {type: 'fraction', selected, total: active.size};
}
