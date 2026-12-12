import createAiEditorContext from '@components/chat/inputState/createAiEditorContext';
import type ChatInput from '@components/chat/input';
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';

describe('a hand-off of the draft stops the dictation first', () => {
  test('the AI editor: its capture of the draft stops it before it reads the field', () => {
    const calls: string[] = [];
    const instance = {
      stopDictationForHandOff: vi.fn(() => calls.push('stop')),
      getMiddleware: () => {
        calls.push('capture');
        return () => true;
      },
      chat: {peerId: 1, threadId: undefined, type: 0, starsAmount: 0, getMessageSendingParams: () => ({})},
      editMsgId: undefined,
      isEphemeralComposerMode: () => false,
      getAiSendStyle: (): undefined => undefined
    } as unknown as ChatInput;

    createAiEditorContext(instance).capture();
    expect(instance.stopDictationForHandOff).toHaveBeenCalledTimes(1);
    expect(calls[0]).toBe('stop');
  });

  test('a Mini App opened from the chat (its menu button, the attachment menu, a button): stopped before it opens', async() => {
    await loadChatBubbles();
    const {default: Chat} = await import('@components/chat/chat');
    const calls: string[] = [];
    const harness = Object.assign(Object.create(Chat.prototype), {
      peerId: 1,
      input: {stopDictationForHandOff: vi.fn(() => calls.push('stop'))},
      getMessageSendingParams: () => ({}),
      appImManager: {openWebApp: vi.fn(async() => calls.push('open'))}
    });
    await Chat.prototype.openWebApp.call(harness, {botId: 2});
    expect(calls).toEqual(['stop', 'open']);
  }, LOAD_CHAT_BUBBLES_TIMEOUT);
});
