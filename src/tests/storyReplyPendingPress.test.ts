// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import {expect, test, vi} from 'vitest';
import {createRoot, createSignal} from 'solid-js';
import ChatInput from '@components/chat/input';
import ChatRecording from '@components/chat/recording/chatRecording';
import {followStoryReplyTarget} from '@components/stories/dictationFocus';
import keepStoryReplies from '@components/stories/replyDrafts';
import {toastNew} from '@components/toast';
import {getMiddleware} from '@helpers/middleware';

vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew: vi.fn(), hideToast: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn(async() => document.createElement('span'))}));

function storyReply() {
  let answer: () => void;
  const asked = new Promise<void>((resolve) => answer = resolve);
  const startDictation = vi.fn();
  const dictation = {cancel: vi.fn()};
  const chat = {
    type: 'stories',
    peerId: {isAnyChat: () => false, toUserId: () => 1},
    middlewareHelper: getMiddleware(),
    monoforumThreadId: undefined as PeerId | undefined,
    canSend: vi.fn(async() => true)
  };
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat,
    dictation,
    managers: {
      appProfileManager: {getProfile: vi.fn(async() => (await asked, {pFlags: {voice_messages_forbidden: true}}))}
    },
    chatInput: document.createElement('div'),
    isEphemeralComposerMode: () => false,
    canSendPlain: () => true,
    isDictationAvailable: () => true,
    isInputEmpty: () => true,
    getCurrentInputAsDraft: (): undefined => undefined,
    setReplyTo: vi.fn(),
    setInputValue: vi.fn(),
    updateSendBtn: vi.fn(),
    startDictation
  }) as ChatInput;
  const recording = Object.assign(Object.create(ChatRecording.prototype), {
    active: false,
    destroyed: false,
    recordingType: 'voice',
    voiceForbiddenRequest: 0,
    targetGeneration: 0,
    recorder: {start: vi.fn(() => new Promise(() => {}))},
    input,
    prewarmLiveText: vi.fn()
  }) as ChatRecording;
  (input as any).recordingController = recording;
  return {input, recording, dictation, startDictation, answer: () => answer()};
}

test.each([
  ['the next story is shown', (setters: {setStoryId: (id: number) => void}) => setters.setStoryId(2)],
  ['the viewer goes on to another peer', (setters: {setActive: (active: boolean) => void}) => setters.setActive(false)]
])('%s while the press is checked: nothing of the press happens', async(_, leave: (setters: any) => void) => {
  const reply = storyReply();
  const [isActive, setActive] = createSignal(true);
  const [storyId, setStoryId] = createSignal(1);
  const dispose = createRoot((dispose) => {
    followStoryReplyTarget({isActive, input: reply.input});
    keepStoryReplies({peerId: 1 as PeerId, storyId, input: reply.input, drafts: new Map()});
    return dispose;
  });

  const pressed = (reply.recording as any).startVoiceRecording();
  leave({setActive, setStoryId});
  reply.answer();
  await pressed;
  expect(reply.dictation.cancel).toHaveBeenCalledOnce();
  expect(reply.startDictation).not.toHaveBeenCalled();
  expect(toastNew).not.toHaveBeenCalled();
  expect((reply.recording as any).recorder.start).not.toHaveBeenCalled();
  dispose();
});
