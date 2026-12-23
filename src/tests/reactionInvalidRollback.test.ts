import apiError from '@/tests/helpers/apiError';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';
import rejectsLater from '@/tests/helpers/rejectsLater';
import makeChannelPostReactions, {chosenOf, heart, like, liked} from '@/tests/helpers/channelPostReactions';
import type {Reaction} from '@layer';

type Chosen = ReturnType<typeof chosenOf>;
const HEART_ONLY: Chosen = [['❤', 1]];
const LIKED: Chosen = [['👍', 3]];

describe('a reaction the server refuses', () => {
  test.each<[string, {limit: number, taps: Reaction[], tapped: Chosen, refused: Chosen}]>([
    ['put on, comes off', {
      limit: 1, taps: [heart],
      tapped: HEART_ONLY, refused: LIKED
    }],
    ['put on, comes off when the next tap, taking another one off, is refused too', {
      limit: 2, taps: [heart, like],
      tapped: HEART_ONLY, refused: LIKED
    }],
    ['the last one taken off, comes back', {
      limit: 1, taps: [like],
      tapped: [], refused: LIKED
    }]
  ])('%s', async(_, {limit, taps, tapped, refused}) => {
    const {manager, message, showLocalUpdate} = makeChannelPostReactions(limit, liked());
    manager.clear(true);
    const sent = manager.apiManager.invokeApi = vi.fn(() => rejectsLater(apiError('REACTION_INVALID')));
    manager.apiUpdatesManager = {processLocalUpdate: showLocalUpdate};

    const unhandled = await collectUnhandledRejections(async() => {
      for(const reaction of taps) {
        await manager.sendReaction({message, reaction});
      }

      expect(chosenOf(message.reactions)).toEqual(tapped);
    });
    expect(chosenOf(message.reactions)).toEqual(refused);
    expect(unhandled).toEqual([]);
    expect(sent).toHaveBeenCalledTimes(taps.length);
  });
});
