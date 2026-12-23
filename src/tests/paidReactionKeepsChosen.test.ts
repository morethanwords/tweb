import {chosenCount, paid} from '@/tests/helpers/reactions';
import makeChannelPostReactions, {chosenOf as chosen, heart, liked} from '@/tests/helpers/channelPostReactions';
import {ReactionCount} from '@layer';

function setupLiked() {
  return makeChannelPostReactions(1, liked());
}

describe('stars sent to a post', () => {
  test('keep the reaction the user chose, at the limit of one', async() => {
    const {manager, message} = setupLiked();

    const reactions = await manager.sendReaction({message, reaction: paid, count: 5, onlyReturn: true});

    expect(chosen(reactions)).toEqual([['👍', 3]]);
    expect(reactions.results.find((reactionCount: ReactionCount) => reactionCount.reaction._ === 'reactionPaid').count).toBe(5);
  });

  test('keep both the user chose, at the limit of two', async() => {
    const {manager, message} = makeChannelPostReactions(2, [...liked(), chosenCount(heart, 1, 1)]);

    const reactions = await manager.sendReaction({message, reaction: paid, count: 1, onlyReturn: true});

    expect(chosen(reactions).sort()).toEqual([['❤', 1], ['👍', 3]]);
  });

  test('a new reaction at the limit still takes the place of the old one', async() => {
    const {manager, message} = setupLiked();

    const reactions = await manager.sendReaction({message, reaction: heart, onlyReturn: true});

    expect(chosen(reactions)).toEqual([['❤', 1]]);
  });
});
