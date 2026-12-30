// @vitest-environment ./src/tests/domEnv.ts
import createAiEditorContext from '@components/chat/inputState/createAiEditorContext';
import type ChatInput from '@components/chat/input';
import {toast} from '@components/toast';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';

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
      getAiSendStyle: (): undefined => undefined,
      getReplyTo: (): undefined => undefined
    } as unknown as ChatInput;

    createAiEditorContext(instance).capture();
    expect(instance.stopDictationForHandOff).toHaveBeenCalledTimes(1);
    expect(calls[0]).toBe('stop');
  });
});

test('a toast closes on a press, which reaches the button under it', () => {
  const button = document.createElement('button');
  const pressed = vi.fn();
  button.addEventListener(CLICK_EVENT_NAME, pressed);
  document.body.append(button);
  const shown = () => document.querySelector('.toast')?.classList.contains('is-visible');

  toast('Upload failed');
  expect(shown()).toBe(true);
  button.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, cancelable: true, detail: 1}));
  expect(pressed).toHaveBeenCalledTimes(1);
  expect(shown()).toBe(false);
  button.remove();
});
