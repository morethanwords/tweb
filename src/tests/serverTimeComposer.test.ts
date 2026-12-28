// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {makeMonoforumDialogsStorage} from '@/tests/helpers/monoforumDialogs';
import {makeMessagesManager, makeUpdates, peerId as sendPeerId} from '@/tests/helpers/messageSending';
import {makeOutgoingMessageManager, makeSuggestingInput} from '@/tests/helpers/suggestedPosts';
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
    const offset = -HOUR;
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

    const message = {_: 'message', peerId: CHAT_ID.toPeerId(true), pFlags: {out: true}, date: SERVER_NOW - offset};
    (manager as any).updateSlowModeOnNewMessage(message);
    expect(chatFull.slowmode_next_send_date).toBe(SERVER_NOW + SLOWMODE_SECONDS);
  });
});

describe('a text the server confirms with its id and date alone', () => {
  test.each([HOUR, -HOUR])('is dated by the device\'s clock, as every kept message (the server is %i s ahead)', async(offset) => {
    const {manager, invokeApiAfter} = makeMessagesManager();
    Object.assign(manager as any, {timeManager: makeTimeManager(offset)});
    invokeApiAfter.mockResolvedValue({_: 'updateShortSentMessage', pFlags: {out: true}, id: 5, pts: 10, pts_count: 1, date: SERVER_NOW});

    await manager.sendText({peerId: sendPeerId, text: 'aa', forceOrdinary: true});
    await pause(0);

    const {processLocalUpdate} = (manager as any).apiUpdatesManager;
    expect(processLocalUpdate).toHaveBeenCalledWith(expect.objectContaining({
      _: 'updateNewMessage',
      message: expect.objectContaining({id: 5, peerId: sendPeerId, date: SERVER_NOW - offset})
    }));
  });
});

describe('changes suggested for a post', () => {
  function suggestChanges(schedule_date: number) {
    const input = makeSuggestingInput({schedule_date}, {createSuggestedPostSubtitle: vi.fn()});
    input.initSuggestPostChange(1);
    return input.suggestedPost!.timestamp;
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
    const manager = makeOutgoingMessageManager(timeManager);
    const message = manager.generateOutgoingMessage((2 as UserId).toPeerId(false), {suggestedPost: {timestamp: SERVER_NOW + HOUR / 2}} as any);
    expect(message.suggested_post!.schedule_date).toBe(SERVER_NOW + HOUR / 2);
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
