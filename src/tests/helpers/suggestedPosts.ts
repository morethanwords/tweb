import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import ChatInput from '@components/chat/input';
import type {SuggestedPost} from '@layer';

/** A composer over a direct-messages chat of a channel's admin, where message 1 is a post suggested with these terms */
export function makeSuggestingInput(terms: Partial<SuggestedPost.suggestedPost>, overrides: Record<string, unknown> = {}) {
  const message = {
    _: 'message',
    mid: 1,
    message: 'post',
    totalEntities: [] as any[],
    saved_peer_id: {_: 'peerUser', user_id: 2},
    suggested_post: {_: 'suggestedPost', pFlags: {}, ...terms}
  };
  return Object.assign(Object.create(ChatInput.prototype), {
    chat: {getMessage: () => message, middlewareHelper: getMiddleware(), canManageDirectMessages: true},
    setTopInfo: vi.fn(),
    stopDictationForHandOff: vi.fn(),
    inputState: {set: vi.fn(), store: {}},
    ...overrides
  }) as ChatInput;
}

/** The manager as far as the message a send puts in the chat, whose `suggested_post` is what the server is sent */
export function makeOutgoingMessageManager(timeManager: {getServerTime: () => number}) {
  const peer = {_: 'peerUser', user_id: 2};
  return Object.assign(Object.create(AppMessagesManager.prototype), {
    timeManager,
    appPeersManager: {
      peerId: 1 as PeerId,
      isBroadcast: () => false,
      isForum: () => false,
      isBotforum: () => false,
      isMonoforum: () => false,
      getOutputPeer: () => peer
    },
    getMessageByPeer: (): undefined => undefined,
    generateFromId: () => peer,
    generateTempMessageId: () => 1,
    generateFlags: () => ({}),
    generateReplyHeader: (): undefined => undefined,
    generateReplies: (): undefined => undefined
  }) as AppMessagesManager;
}
