import '@/tests/mocks/chatInputIntegrationUi';
import {beforeEach, describe, expect, test, vi} from 'vitest';
import ChatRecording from '@components/chat/recording/chatRecording';
import {toastNew} from '@components/toast';
import {getMiddleware} from '@helpers/middleware';

const dictation = vi.hoisted(() => ({available: true, start: vi.fn()}));
vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew: vi.fn(), hideToast: vi.fn()}));
const menus = vi.hoisted(() => [] as {buttons: {text: string, onClick: () => void, verify: () => boolean}[]}[]);
vi.mock('@helpers/dom/createContextMenu', () => ({
  default: vi.fn((options: any) => {
    menus.push(options);
    return {close: vi.fn(), destroy: vi.fn(), open: vi.fn()};
  })
}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn(async() => document.createElement('span'))}));

type Options = {
  group?: boolean,
  canSendVoices?: boolean,
  voiceMessagesForbidden?: boolean,
  mediaType?: 'voice' | 'video',
  voiceForbidden?: boolean,
  inputEmpty?: boolean,
  videoRecorder?: boolean
};

function recordingIn(options: Options = {}) {
  const input = {
    chat: {
      type: 'chat',
      peerId: {
        isAnyChat: () => !!options.group,
        toUserId: () => 1
      },
      appSettings: {recordingMediaType: options.mediaType ?? 'voice'},
      middlewareHelper: getMiddleware(),
      monoforumThreadId: undefined as PeerId,
      canSend: vi.fn(async(right: string) => right === 'send_voices' ? options.canSendVoices ?? true : true)
    },
    managers: {
      appProfileManager: {
        getProfile: vi.fn(async() => ({pFlags: {voice_messages_forbidden: options.voiceMessagesForbidden || undefined}}))
      }
    },
    btnSend: document.createElement('button'),
    listenerSetter: {add: () => () => {}},
    chatInput: document.createElement('div'),
    isInputEmpty: () => options.inputEmpty ?? true,
    isEphemeralComposerMode: () => false,
    canSendPlain: () => true,
    showSlowModeTooltipIfNeeded: vi.fn(async() => false),
    updateSendBtn: vi.fn(),
    isDictationAvailable: () => dictation.available,
    startDictation: () => dictation.start(input)
  };
  const recording = Object.assign(Object.create(ChatRecording.prototype), {
    active: false,
    destroyed: false,
    recordingType: 'voice',
    voiceForbidden: options.voiceForbidden === undefined ? undefined : options.voiceForbidden && (options.group ? 'rights' : 'privacy'),
    voiceForbiddenRequest: 0,
    targetGeneration: 0,
    recorder: {start: vi.fn(() => new Promise(() => {}))},
    videoRecorder: options.videoRecorder ? {} : undefined,
    input,
    startRecordingNow: vi.fn(),
    // * the live text's recognizer loading: not this test's
    prewarmLiveText: vi.fn()
  }) as ChatRecording;
  return {recording, input};
}

beforeEach(() => {
  menus.length = 0;
  dictation.available = true;
  dictation.start.mockClear();
  vi.mocked(toastNew).mockClear();
});

describe('the record button\'s menu', () => {
  function menuOf(options: Options = {}) {
    const context = recordingIn(options);
    (context.recording as any).setupRecordingModeMenu();
    const [menu] = menus;
    const rows = () => menu.buttons.filter((button) => button.verify()).map((button) => button.text);
    return {...context, menu, rows};
  }

  test('a Dictation row, with the mode to switch to; it starts the composer\'s dictation, from the microphone\'s menu', () => {
    const {menu, rows} = menuOf({videoRecorder: true});
    expect(rows()).toEqual(['Chat.Input.Record.Video', 'SpeechToText.FeatureDictationTitle']);
    menu.buttons.find((button) => button.text === 'SpeechToText.FeatureDictationTitle').onClick();
    expect(dictation.start).toHaveBeenCalledOnce();
  });

  test('with only the voice recorder there is nothing to switch to, and the menu is there for Dictation', () => {
    expect(menuOf().rows()).toEqual(['SpeechToText.FeatureDictationTitle']);
  });

  test('no Dictation where the composer\'s dictation is not available', () => {
    dictation.available = false;
    expect(menuOf({videoRecorder: true}).rows()).toEqual(['Chat.Input.Record.Video']);
  });

  test('nothing of it while the button sends (the field has text): the attachment menu has Dictation then', () => {
    expect(menuOf({videoRecorder: true, inputEmpty: false}).rows()).toEqual([]);
  });
});

describe('a primary press of the microphone', () => {
  test('voice messages allowed: it records', () => {
    const {recording} = recordingIn({voiceForbidden: false});
    recording.startActive();
    expect((recording as any).startRecordingNow).toHaveBeenCalledWith('voice');
    expect(dictation.start).not.toHaveBeenCalled();
  });

  test('voice messages known not to go: it dictates, in the press itself', () => {
    const {recording} = recordingIn({voiceForbidden: true});
    expect(recording.isDictationInstead()).toBe(true);
    recording.startActive();
    expect(dictation.start).toHaveBeenCalledOnce();
    expect((recording as any).startRecordingNow).not.toHaveBeenCalled();
  });

  test('round videos are what it records: it records them (only voice messages are kept out)', () => {
    const {recording} = recordingIn({voiceForbidden: true, mediaType: 'video', videoRecorder: true});
    expect(recording.isDictationInstead()).toBe(false);
    recording.startActive();
    expect((recording as any).startRecordingNow).toHaveBeenCalledWith('video');
  });

  test('no dictation here: it goes the voice way, which says why it cannot', () => {
    dictation.available = false;
    const {recording} = recordingIn({voiceForbidden: true});
    expect(recording.isDictationInstead()).toBe(false);
    recording.startActive();
    expect((recording as any).startRecordingNow).toHaveBeenCalledWith('voice');
  });

  test('not known yet: the voice way, which finds out', () => {
    const {recording} = recordingIn();
    expect(recording.isDictationInstead()).toBe(false);
  });
});

describe('an ephemeral reply in a group that keeps voice messages out', () => {
  test('the cached decision lets the press record, as the voice way allows it; back out of the mode, it dictates again', async() => {
    const {recording, input} = recordingIn({group: true, canSendVoices: false});
    await (recording as any).refreshVoiceForbidden();
    let ephemeral = true;
    input.isEphemeralComposerMode = () => ephemeral;
    expect(recording.isDictationInstead()).toBe(false);
    recording.startActive();
    expect((recording as any).startRecordingNow).toHaveBeenCalledWith('voice');
    expect(dictation.start).not.toHaveBeenCalled();

    ephemeral = false;
    expect(recording.isDictationInstead()).toBe(true);
  });

  test('a person\'s privacy is no group\'s rights: the ephemeral mode does not take it away', async() => {
    const {recording, input} = recordingIn({voiceMessagesForbidden: true});
    await (recording as any).refreshVoiceForbidden();
    input.isEphemeralComposerMode = () => true;
    expect(recording.isDictationInstead()).toBe(true);
  });
});

describe('the voice way finding voice messages kept out', () => {
  test.each([
    ['a group without the right to send them', {group: true, canSendVoices: false}],
    ['a person whose privacy keeps them out', {voiceMessagesForbidden: true}]
  ])('%s: it dictates instead, nothing said, and the button is named so from then on', async(_, options) => {
    const {recording, input} = recordingIn(options);
    await (recording as any).startVoiceRecording();
    expect(dictation.start).toHaveBeenCalledWith(input);
    expect(toastNew).not.toHaveBeenCalled();
    expect(recording.isDictationInstead()).toBe(true);
    expect(input.updateSendBtn).toHaveBeenCalled();
    expect((recording as any).recorder.start).not.toHaveBeenCalled();
  });

  test.each([
    ['a group without the right to send them', {group: true, canSendVoices: false}, 'GlobalAttachVoiceRestricted'],
    ['a person whose privacy keeps them out', {voiceMessagesForbidden: true}, 'Chat.SendVoice.PrivacyError']
  ])('%s, and no dictation here: it says why, as before', async(_, options, key) => {
    dictation.available = false;
    const {recording} = recordingIn(options);
    await (recording as any).startVoiceRecording();
    expect(dictation.start).not.toHaveBeenCalled();
    expect(toastNew).toHaveBeenCalledWith(expect.objectContaining({langPackKey: key}));
  });

  test.each([
    ['a group\'s rights', {group: true, canSendVoices: false}],
    ['a person\'s privacy', {voiceMessagesForbidden: true}]
  ])('the composer showing another chat by the time %s are known: nothing of the press happens there', async(_, options: Options) => {
    const {recording, input} = recordingIn(options);
    let answer: () => void;
    const asked = new Promise<void>((resolve) => answer = resolve);
    input.chat.canSend.mockImplementation(async() => (await asked, !options.group));
    input.managers.appProfileManager.getProfile.mockImplementation(async() => (await asked, {pFlags: {voice_messages_forbidden: true}}));
    const pressed = (recording as any).startVoiceRecording();
    input.chat.peerId = {isAnyChat: () => false, toUserId: () => 2} as any;
    answer();
    await pressed;
    expect(dictation.start).not.toHaveBeenCalled();
    expect(toastNew).not.toHaveBeenCalled();
    expect(recording.isDictationInstead()).toBe(false);
    expect((recording as any).recorder.start).not.toHaveBeenCalled();
  });

  test('the composer gone to another thread of the same channel\'s direct messages meanwhile: nothing of it happens there', async() => {
    const {recording, input} = recordingIn({group: true, canSendVoices: false});
    input.chat.monoforumThreadId = 5 as PeerId;
    let answer: () => void;
    const asked = new Promise<void>((resolve) => answer = resolve);
    input.chat.canSend.mockImplementation(async() => (await asked, false));
    const pressed = (recording as any).startVoiceRecording();
    input.chat.monoforumThreadId = 6 as PeerId;
    input.chat.middlewareHelper.clean();
    answer();
    await pressed;
    expect(dictation.start).not.toHaveBeenCalled();
    expect(toastNew).not.toHaveBeenCalled();
    expect((recording as any).recorder.start).not.toHaveBeenCalled();
  });

  test.each([
    ['a group\'s rights', {group: true, canSendVoices: false}],
    ['a person\'s privacy', {voiceMessagesForbidden: true}]
  ])('another chat covering the composer (its peer, topic and middleware kept) by the time %s are known: nothing of the press happens', async(_, options: Options) => {
    const {recording, input} = recordingIn(options);
    let answer: () => void;
    const asked = new Promise<void>((resolve) => answer = resolve);
    input.chat.canSend.mockImplementation(async() => (await asked, !options.group));
    input.managers.appProfileManager.getProfile.mockImplementation(async() => (await asked, {pFlags: {voice_messages_forbidden: true}}));
    const pressed = (recording as any).startVoiceRecording();
    recording.onTargetLeaving();
    answer();
    await pressed;
    expect(dictation.start).not.toHaveBeenCalled();
    expect(toastNew).not.toHaveBeenCalled();
    expect(recording.isDictationInstead()).toBe(false);
    expect((recording as any).recorder.start).not.toHaveBeenCalled();
    input.chat.canSend.mockImplementation(async() => !options.group);
    input.managers.appProfileManager.getProfile.mockImplementation(async() => ({pFlags: {voice_messages_forbidden: true}}));
    await (recording as any).startVoiceRecording();
    expect(dictation.start).toHaveBeenCalledOnce();
  });

  test('a round video\'s press: another chat covering the composer meanwhile, the camera is never asked for', async() => {
    const {recording, input} = recordingIn({group: true, videoRecorder: true});
    const videoRecorder = (recording as any).videoRecorder = {setDeviceIds: vi.fn(), start: vi.fn(async() => {}), state: 'inactive'};
    let answer: () => void;
    const asked = new Promise<void>((resolve) => answer = resolve);
    input.chat.canSend.mockImplementation(async() => (await asked, true));
    (recording as any).recordingTarget = (recording as any).keepChatContext();
    const pressed = (recording as any).startVideoRecording();
    recording.onTargetLeaving();
    answer();
    await pressed;
    expect(videoRecorder.start).not.toHaveBeenCalled();
  });

  test('a round video\'s press: the composer gone to another thread meanwhile, the camera is never asked for there', async() => {
    const {recording, input} = recordingIn({group: true, videoRecorder: true});
    const videoRecorder = (recording as any).videoRecorder = {setDeviceIds: vi.fn(), start: vi.fn(async() => {}), state: 'inactive'};
    input.chat.monoforumThreadId = 5 as PeerId;
    let answer: () => void;
    const asked = new Promise<void>((resolve) => answer = resolve);
    input.chat.canSend.mockImplementation(async() => (await asked, true));
    (recording as any).recordingTarget = (recording as any).keepChatContext();
    const pressed = (recording as any).startVideoRecording();
    input.chat.monoforumThreadId = 6 as PeerId;
    answer();
    await pressed;
    expect(videoRecorder.start).not.toHaveBeenCalled();
    expect(input.chatInput.classList.contains('is-locked')).toBe(false);
  });

  test('a voice press: another chat covering the composer while the microphone was asked for, the recorder is let go and the composer unlocked', async() => {
    const {recording, input} = recordingIn({group: true});
    let grant: () => void;
    const recorder = (recording as any).recorder = {start: vi.fn(() => new Promise<void>((resolve) => grant = resolve))};
    (recording as any).stopStaleRecorder = vi.fn();
    (recording as any).recordingTarget = (recording as any).keepChatContext();
    const pressed = (recording as any).startVoiceRecording();
    await vi.waitFor(() => expect(recorder.start).toHaveBeenCalled());
    expect(input.chatInput.classList.contains('is-locked')).toBe(true);
    recording.onTargetLeaving();
    grant();
    await pressed;
    expect((recording as any).stopStaleRecorder).toHaveBeenCalledWith(recorder);
    expect((recording as any).recordCanceled).toBe(true);
    expect(input.chatInput.classList.contains('is-locked')).toBe(false);
  });

  test('allowed: it records', async() => {
    const {recording} = recordingIn({group: true});
    void (recording as any).startVoiceRecording();
    await vi.waitFor(() => expect((recording as any).recorder.start).toHaveBeenCalled());
    expect(dictation.start).not.toHaveBeenCalled();
  });
});

describe('what the chat allows, asked once it opened', () => {
  test.each([
    ['a group without the right to send voice messages', {group: true, canSendVoices: false}, true],
    ['a group with it', {group: true}, false],
    ['a person whose privacy keeps them out', {voiceMessagesForbidden: true}, true],
    ['a person who takes them', {}, false]
  ])('%s', async(_, options, forbidden) => {
    const {recording, input} = recordingIn(options);
    await (recording as any).refreshVoiceForbidden();
    expect(recording.isDictationInstead()).toBe(forbidden);
    expect(input.updateSendBtn).toHaveBeenCalled();
  });
});
