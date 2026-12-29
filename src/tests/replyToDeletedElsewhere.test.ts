// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {inputPeer, makeMessagesManager, peerId} from '@/tests/helpers/messageSending';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const otherPeerId = (43 as UserId).toPeerId(false);
const MID = 7;

function makeReplyingManager() {
  const {manager, invokeApiAfter} = makeMessagesManager();
  vi.mocked(manager.checkSendOptions).mockRestore();
  vi.spyOn(manager as any, 'getEphemeralSendContext').mockReturnValue(undefined);
  manager.clear(true);
  (manager as any).appMessagesIdsManager = new AppMessagesIdsManager();
  Object.assign((manager as any).apiManager, {getConfig: async() => ({message_length_max: 4096})});
  Object.assign((manager as any).appPeersManager, {
    getPeerId: () => otherPeerId,
    canManageDirectMessages: () => false,
    isBotforum: () => false,
    isForum: () => false,
    isPeerPublic: () => false,
    isSavedDialog: () => false
  });
  return {manager, invokeApiAfter};
}

describe('a text that replies to a message of another chat', () => {
  async function send(deleted: boolean) {
    const {manager, invokeApiAfter} = makeReplyingManager();
    if(deleted) (manager as any).deletedMessages.add(`${otherPeerId}_${MID}`);
    await manager.sendText({peerId, text: 'my answer', replyToPeerId: otherPeerId, replyToMsgId: MID});
    expect(invokeApiAfter).toHaveBeenCalledTimes(1);
    const [method, params] = invokeApiAfter.mock.calls[0];
    expect(method).toBe('messages.sendMessage');
    expect(params.message).toBe('my answer');
    return params.reply_to;
  }

  test('goes without the reply once that message is deleted', async() => {
    expect(await send(true)).toBeUndefined();
  });

  test('keeps the reply while the message is there', async() => {
    expect(await send(false)).toMatchObject({_: 'inputReplyToMessage', reply_to_msg_id: MID, reply_to_peer_id: inputPeer});
  });

  test('is made even when that message is not loaded here', () => {
    const {manager} = makeReplyingManager();
    const header = (manager as any).generateReplyHeader(peerId, {
      _: 'inputReplyToMessage',
      reply_to_msg_id: MID,
      reply_to_peer_id: inputPeer
    });
    expect(header._).toBe('messageReplyHeader');
    expect(header.quote_text).toBeUndefined();
  });

  test.each([[50], [MID]])('is in the topic of the chat it goes to: topic %s', (topicId) => {
    const {manager} = makeReplyingManager();
    (manager as any).appPeersManager.isForum = (id: PeerId) => id === peerId;
    const header = (manager as any).generateReplyHeader(peerId, {
      _: 'inputReplyToMessage',
      reply_to_msg_id: MID,
      reply_to_peer_id: inputPeer,
      top_msg_id: topicId
    });
    expect(header.pFlags.forum_topic).toBe(true);
    expect(header.reply_to_top_id).toBe(topicId);
  });
});

describe('the reply being typed', () => {
  function deleteMessage({replyToPeerId, inPeerId}: {replyToPeerId?: PeerId, inPeerId: PeerId}) {
    const listeners: {[name: string]: (details: any) => void} = {};
    const host = {
      listenerSetter: {add: () => (name: string, callback: (details: any) => void) => listeners[name] = callback},
      appImManager: {},
      chat: {type: ChatType.Chat, peerId, destroyMiddlewareHelper: {onDestroy: vi.fn()}},
      replyToPeerId,
      replyToMsgId: MID,
      dropReply: (ChatInput.prototype as any).dropReply,
      clearHelper: vi.fn(),
      onMessageSent: vi.fn()
    };
    (ChatInput.prototype as any).setChatListeners.call(host);
    listeners.history_delete({peerId: inPeerId, msgs: new Set([MID])});
    return host.clearHelper;
  }

  test('is taken off when its message is deleted in the other chat', () => {
    expect(deleteMessage({replyToPeerId: otherPeerId, inPeerId: otherPeerId})).toHaveBeenCalledTimes(1);
  });

  test('stays when a message with the same number is deleted in the open chat', () => {
    expect(deleteMessage({replyToPeerId: otherPeerId, inPeerId: peerId})).not.toHaveBeenCalled();
  });

  test('is taken off when its message is deleted in the open chat', () => {
    expect(deleteMessage({inPeerId: peerId})).toHaveBeenCalledTimes(1);
  });
});
