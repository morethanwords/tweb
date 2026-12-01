import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

vi.mock('@components/chat/undoablePaidTooltip', () => ({default: vi.fn(), paidReactionLangKeys: {}}));

import Chat from '@components/chat/chat';
import {PENDING_PAID_REACTIONS} from '@components/chat/reactions';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import rootScope from '@lib/rootScope';
import useStars, {releaseReservedStars} from '@stores/stars';
import {paid} from '@/tests/helpers/reactions';
import makeStarsRootScope from '@/tests/helpers/starsRootScope';
import type {Message} from '@layer';
import {SEND_PAID_REACTION_ANONYMOUS_PEER_ID} from '@appManagers/constants';

const BALANCE = 10;
const showStarsPopup = vi.fn();
registerHotReloadGuard({showStarsPopup} as any);

const peerId = (-100).toPeerId();
const message = {_: 'message', peerId, mid: 7, pFlags: {}} as any as Message.message;

function tap(chat: Chat, count = 1, sendAsPeerId?: PeerId) {
  return chat.sendReaction({message, reaction: paid, count, sendAsPeerId});
}

// * Each star tap holds its stars back until it is sent, and stars() is the balance less what is held back: the taps
// * not sent yet were counted once more on top of the new one, so with 10 stars the 6th tap took the balance for short,
// * called off the 5 waiting and opened the purchase popup
describe('Chat.sendReaction: a star tap', () => {
  let chat: Chat;
  beforeEach(async() => {
    vi.useFakeTimers();
    showStarsPopup.mockClear();
    // * the account's balance, as the stars store asks it
    rootScope.managers = makeStarsRootScope({stars: '' + BALANCE, ton: '0'}).managers as any;
    const stars = useStars();
    await vi.waitFor(() => expect(+stars()).toBe(BALANCE));
    chat = Object.assign(Object.create(Chat.prototype), {
      peerId,
      stars,
      getMessageByPeer: () => message,
      managers: {appReactionsManager: {sendReaction: vi.fn(async(options: {onlyReturn?: boolean, reservationId?: string}) => {
        // * a sent batch is paid for, which lets its reserve go
        if(!options.onlyReturn) releaseReservedStars(options.reservationId);
        // * what the tap shows at once, before it is sent
        return {_: 'messageReactions', pFlags: {}, results: [{}]};
      })}}
    }) as Chat;
  });

  afterEach(() => {
    PENDING_PAID_REACTIONS.forEach((pending) => pending.abortController.abort());
    vi.useRealTimers();
  });

  it('is taken while the balance covers it, the taps waiting to be sent counted once', async() => {
    for(let i = 0; i < BALANCE; ++i) {
      await tap(chat);
    }

    expect(showStarsPopup).not.toHaveBeenCalled();
    expect(PENDING_PAID_REACTIONS.values().next().value.count()).toBe(BALANCE);

    await tap(chat);
    expect(showStarsPopup).toHaveBeenCalledOnce();
  });

  // * the star reaction popup picks whom the stars are sent as; a tap on the post's star then adds to them
  it('added to stars picked to be sent anonymously sends them all anonymously', async() => {
    await tap(chat, 5, SEND_PAID_REACTION_ANONYMOUS_PEER_ID);
    await tap(chat);
    vi.runOnlyPendingTimers();

    const {sendReaction} = chat.managers.appReactionsManager as any as {sendReaction: ReturnType<typeof vi.fn>};
    const sent = sendReaction.mock.calls.map(([options]) => options).filter((options) => !options.onlyReturn);
    expect(sent).toEqual([expect.objectContaining({count: 6, sendAsPeerId: SEND_PAID_REACTION_ANONYMOUS_PEER_ID})]);
  });
});
