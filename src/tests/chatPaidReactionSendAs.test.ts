import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import {SEND_PAID_REACTION_ANONYMOUS_PEER_ID, SEND_PAID_WITH_STARS_DELAY} from '@appManagers/constants';
import type {Message} from '@layer';
import {paid} from '@/tests/helpers/reactions';
import '@helpers/peerIdPolyfill';

/**
 * A paid reaction is held for a few seconds, and the stars of later calls for the same post are added to it: they
 * leave as one request. The popup says whom they are sent as (anonymously, as a channel, by name), a tap on the star
 * under the post says nothing - and asks for no change: the last choice made stands, as in Telegram Desktop.
 */

vi.mock('@components/chat/undoablePaidTooltip', () => ({default: vi.fn(), paidReactionLangKeys: {}}));

let Chat: typeof import('@components/chat/chat').default;

beforeAll(async() => {
  vi.doMock('@stores/stars', () => ({default: () => () => 0, reserveStars: vi.fn(() => 'reserved'), releaseReservedStars: vi.fn()}));
  await loadChatBubbles();
  Chat = (await import('@components/chat/chat')).default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const channelId = -900 as PeerId;
const reaction = paid;

function makeHarness(mid: number) {
  const message = {_: 'message', peerId: channelId, mid, pFlags: {}} as Message.message;
  const sendReaction = vi.fn(() => Promise.resolve({_: 'messageReactions', results: [{}], pFlags: {}}));
  const harness: any = Object.assign(Object.create(Chat.prototype), {
    peerId: channelId,
    managers: {appReactionsManager: {sendReaction}},
    stars: () => 1000,
    getMessageByPeer: () => message
  });

  // * what goes out once the delay is over, without the calls that only ask how the post will look meanwhile
  const sent = () => sendReaction.mock.calls
  .map(([options]: any[]) => options)
  .filter((options) => !options.onlyReturn)
  .map(({count, sendAsPeerId}) => ({count, sendAsPeerId}));

  return {
    sent,
    sendReaction,
    sendFromPopup: (count: number, sendAsPeerId: PeerId) => harness.sendReaction({message, reaction, count, sendAsPeerId}),
    tapStar: () => harness.sendReaction({message, reaction})
  };
}

test('a tap on the star while the popup\'s stars wait keeps the sender chosen in the popup', async() => {
  const {sent, sendReaction, sendFromPopup, tapStar} = makeHarness(1);

  await sendFromPopup(50, SEND_PAID_REACTION_ANONYMOUS_PEER_ID);
  vi.advanceTimersByTime(SEND_PAID_WITH_STARS_DELAY / 2);
  await tapStar();
  // * the post as it looks meanwhile is drawn with the same choice
  expect(sendReaction).toHaveBeenLastCalledWith(expect.objectContaining({
    onlyReturn: true,
    sendAsPeerId: SEND_PAID_REACTION_ANONYMOUS_PEER_ID
  }));
  expect(sent()).toEqual([]);

  vi.advanceTimersByTime(SEND_PAID_WITH_STARS_DELAY);
  expect(sent()).toEqual([{count: 51, sendAsPeerId: SEND_PAID_REACTION_ANONYMOUS_PEER_ID}]);
});

test('a channel chosen as the sender is kept the same way, and a later choice replaces it', async() => {
  const {sent, sendFromPopup, tapStar} = makeHarness(2);

  await sendFromPopup(10, -901 as PeerId);
  await tapStar();
  await sendFromPopup(5, SEND_PAID_REACTION_ANONYMOUS_PEER_ID);
  await tapStar();

  vi.advanceTimersByTime(SEND_PAID_WITH_STARS_DELAY);
  expect(sent()).toEqual([{count: 17, sendAsPeerId: SEND_PAID_REACTION_ANONYMOUS_PEER_ID}]);
});

test('a tap once the popup\'s stars have gone out says nothing about the sender', async() => {
  const {sent, sendFromPopup, tapStar} = makeHarness(3);

  await sendFromPopup(50, SEND_PAID_REACTION_ANONYMOUS_PEER_ID);
  vi.advanceTimersByTime(SEND_PAID_WITH_STARS_DELAY);
  await tapStar();
  vi.advanceTimersByTime(SEND_PAID_WITH_STARS_DELAY);

  expect(sent()).toEqual([
    {count: 50, sendAsPeerId: SEND_PAID_REACTION_ANONYMOUS_PEER_ID},
    {count: 1, sendAsPeerId: undefined}
  ]);
});
