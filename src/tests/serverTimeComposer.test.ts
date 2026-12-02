// * The composer goes by the server's clock where the server's dates are (slow mode's next send date: slowModeAdminExempt):
// * the next send date kept after one's own message is the server's, as the one the full chat brings; a suggested post's
// * publishing time is offered again when changes are suggested for as long as the server's clock has not reached it.

import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {makeMonoforumDialogsStorage} from '@/tests/helpers/monoforumDialogs';
import {makeUpdates} from '@/tests/helpers/messageSending';
import type {ChatFull} from '@layer';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import {makeTimeManager} from '@/tests/helpers/deviceClock';


vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const SLOWMODE_SECONDS = 30;
const CHAT_ID = 100;

afterEach(restoreDeviceClock);

describe('the next send date kept after one\'s own message', () => {
  test('is the server\'s, as the full chat has it', () => {
    const offset = -HOUR; // * the device's clock an hour ahead of the server's
    const chatFull = {_: 'channelFull', slowmode_seconds: SLOWMODE_SECONDS} as ChatFull.channelFull;
    const manager = Object.assign(Object.create(AppMessagesManager.prototype), {
      timeManager: makeTimeManager(offset),
      appChatsManager: {
        getChat: () => ({_: 'channel', id: CHAT_ID, pFlags: {}}),
        isRestrictionLiftedByBoosts: () => false
      },
      appProfileManager: {
        modifyCachedFullChat: (chatId: ChatId, modify: (chatFull: ChatFull.channelFull) => void) => modify(chatFull)
      }
    }) as AppMessagesManager;

    // * sent now by the server's clock, kept in the device's time, as every message is
    const message = {_: 'message', peerId: CHAT_ID.toPeerId(true), pFlags: {out: true}, date: SERVER_NOW - offset};
    (manager as any).updateSlowModeOnNewMessage(message);
    expect(chatFull.slowmode_next_send_date).toBe(SERVER_NOW + SLOWMODE_SECONDS);
  });
});

describe('changes suggested for a post', () => {
  function suggestChanges(schedule_date: number) {
    const message = {
      _: 'message',
      mid: 1,
      message: 'post',
      totalEntities: [] as any[],
      saved_peer_id: {_: 'peerUser', user_id: 2},
      suggested_post: {_: 'suggestedPost', pFlags: {}, schedule_date}
    };
    const input = Object.assign(Object.create(ChatInput.prototype), {
      chat: {getMessage: () => message},
      setTopInfo: vi.fn(),
      createSuggestedPostSubtitle: vi.fn(),
      inputState: {set: vi.fn()}
    }) as ChatInput;
    input.initSuggestPostChange(1);
    return input.suggestedPost.timestamp;
  }

  test('keep its publishing time the server\'s clock has not reached, with the device\'s an hour ahead', () => {
    skewDeviceClock(HOUR);
    expect(suggestChanges(SERVER_NOW + HOUR / 2)).toBe(SERVER_NOW + HOUR / 2);
  });

  test('drop one the server\'s clock is past, with the device\'s an hour behind', () => {
    skewDeviceClock(-HOUR);
    expect(suggestChanges(SERVER_NOW - HOUR / 2)).toBeUndefined();
  });
});

describe('a suggested post\'s publishing time on its way to the server', () => {
  const timeManager = {getServerTime: () => SERVER_NOW};

  test('is sent with the post while the server\'s clock has not reached it, with the device\'s an hour ahead', () => {
    skewDeviceClock(HOUR);
    const peer = {_: 'peerUser', user_id: 2};
    const manager = Object.assign(Object.create(AppMessagesManager.prototype), {
      timeManager,
      appPeersManager: {
        peerId: 1 as PeerId,
        isBroadcast: () => false,
        isForum: () => false,
        isBotforum: () => false,
        isMonoforum: () => false,
        getOutputPeer: () => peer
      },
      generateFromId: () => peer,
      generateTempMessageId: () => 1,
      generateFlags: () => ({}),
      generateReplyHeader: (): undefined => undefined,
      generateReplies: (): undefined => undefined
    }) as AppMessagesManager;

    const message = manager.generateOutgoingMessage((2 as UserId).toPeerId(false), {suggestedPost: {timestamp: SERVER_NOW + HOUR / 2}} as any);
    expect(message.suggested_post.schedule_date).toBe(SERVER_NOW + HOUR / 2);
  });

  test('is sent with the approval while the server\'s clock has not reached it, with the device\'s an hour ahead', async() => {
    skewDeviceClock(HOUR);
    const invokeApi = vi.fn().mockResolvedValue(makeUpdates());
    const storage = makeMonoforumDialogsStorage({
      timeManager,
      apiManager: {invokeApi},
      appPeersManager: {getInputPeerById: () => ({_: 'inputPeerChannel'})},
      apiUpdatesManager: {processUpdateMessage: vi.fn()}
    });

    await storage.toggleSuggestedPostApproval({parentPeerId: CHAT_ID.toPeerId(true), messageId: 1, scheduleTimestamp: SERVER_NOW + HOUR / 2} as any);
    expect((invokeApi.mock.calls[0] as any[])[1].schedule_date).toBe(SERVER_NOW + HOUR / 2);
  });
});
