import apiError from '@/tests/helpers/apiError';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';
import rejectsLater from '@/tests/helpers/rejectsLater';
import makeChannelPostReactions, {chosenOf, heart, like, liked} from '@/tests/helpers/channelPostReactions';
import type {Reaction} from '@layer';

// A reaction the server refuses (REACTION_INVALID: the chat no longer allows it) keeps the post's reactions on the
// server as they were. On screen the newest of the ones sent comes off; with none sent, the last one taken off, the
// screen stays as it is, as in tdesktop. Either way the undo is the screen's alone: nothing more is sent.

type Chosen = ReturnType<typeof chosenOf>;
// * the ❤ the taps left on screen, the 👍 gone
const HEART_ONLY: Chosen = [['❤', 1]];

describe('a reaction the server refuses', () => {
  test.each<[string, {limit: number, taps: Reaction[], tapped: Chosen}]>([
    // * the 👍 the limit pushed out for it comes back with the post's reactions from the server
    ['put on, comes off', {
      limit: 1, taps: [heart],
      tapped: HEART_ONLY
    }],
    // * the second send carries the ❤ the first one put on, and the server refuses both
    ['put on, comes off when the next tap, taking another one off, is refused too', {
      limit: 2, taps: [heart, like],
      tapped: HEART_ONLY
    }],
    ['the last one taken off, leaves the post as it is', {
      limit: 1, taps: [like],
      tapped: []
    }]
  ])('%s', async(_, {limit, taps, tapped}) => {
    const {manager, message, showLocalUpdate} = makeChannelPostReactions(limit, liked());
    manager.clear(true);
    // * refused once every tap has been sent
    const sent = manager.apiManager.invokeApi = vi.fn(() => rejectsLater(apiError('REACTION_INVALID')));
    manager.apiUpdatesManager = {processLocalUpdate: showLocalUpdate};

    // * the user's own reactions on screen right after the taps, none once the refusals are in, nothing failing meanwhile
    const unhandled = await collectUnhandledRejections(async() => {
      for(const reaction of taps) {
        await manager.sendReaction({message, reaction});
      }

      expect(chosenOf(message.reactions)).toEqual(tapped);
    });
    expect(chosenOf(message.reactions)).toEqual([]);
    expect(unhandled).toEqual([]);
    expect(sent).toHaveBeenCalledTimes(taps.length);
  });
});
