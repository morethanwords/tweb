// @vitest-environment ./src/tests/domEnv.ts
import createAiEditorContext from '@components/chat/inputState/createAiEditorContext';
import type ChatInput from '@components/chat/input';
import {hideToast, toast} from '@components/toast';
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

describe('a toast that lets a control through', () => {
  const button = document.createElement('button');
  const other = document.createElement('button');
  const pressed = vi.fn();

  beforeAll(() => {
    document.body.append(button, other);
    button.addEventListener(CLICK_EVENT_NAME, () => pressed('button'));
    other.addEventListener(CLICK_EVENT_NAME, () => pressed('other'));
  });

  afterEach(() => {
    hideToast();
    pressed.mockClear();
  });

  afterAll(() => {
    button.remove();
    other.remove();
  });

  const press = (element: HTMLElement) => element.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, cancelable: true}));
  const shown = () => document.querySelector('.toast')?.classList.contains('is-visible');

  test('a press of the control hides the toast and reaches the control', () => {
    toast('Downloading… 10%', undefined, 60e3, button);
    expect(shown()).toBe(true);
    press(button);
    expect(pressed.mock.calls).toEqual([['button']]);
    expect(shown()).toBe(false);
  });

  test('a press anywhere else only hides it, as any toast', () => {
    toast('Downloading… 10%', undefined, 60e3, button);
    press(other);
    expect(pressed).not.toHaveBeenCalled();
    expect(shown()).toBe(false);
  });

  test('the next toast does not let the control through', () => {
    toast('Downloading… 10%', undefined, 60e3, button);
    toast('Something else');
    press(button);
    expect(pressed).not.toHaveBeenCalled();
  });
});
