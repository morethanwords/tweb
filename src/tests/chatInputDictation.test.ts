// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import ComposerDictation from '@components/chat/dictation';
import {ChatType} from '@components/chat/chatType';
import ChatRecording from '@components/chat/recording/chatRecording';
import showNewMediaPopup from '@components/popups/newMedia';
import PopupElement from '@components/popups/indexTsx';
import createStoryDictationFocus, {isStoryHeldByReply} from '@components/stories/dictationFocus';
import {toastNew} from '@components/toast';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import Modes from '@config/modes';
import callsController from '@lib/calls/callsController';
import groupCallsController from '@lib/calls/groupCallsController';
import {leaveWindows, moveAppWith, tabAndWindow} from '@/tests/helpers/appWindowFrame';

const recordingDictation = vi.hoisted(() => ({available: true, start: vi.fn()}));
const recordingMenus = vi.hoisted(() => [] as {buttons: {text: string, onClick: () => void, verify: () => boolean}[]}[]);

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/toast', async() => (await import('@/tests/mocks/toast')).createToastMock());
vi.mock('@lib/calls/callsController', async() => ({default: new (await import('@helpers/eventListenerBase')).default()}));
vi.mock('@lib/calls/groupCallsController', async() => ({default: new (await import('@helpers/eventListenerBase')).default()}));
vi.mock('@helpers/dom/createContextMenu', () => ({
  default: vi.fn((options: any) => {
    recordingMenus.push(options);
    return {close: vi.fn(), destroy: vi.fn(), open: vi.fn()};
  })
}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn(async() => document.createElement('span'))}));

describe('chat input dictation cancellation and hand-off', () => {
  function setup() {
    return Object.assign(Object.create(ChatInput.prototype), {
      dictation: {cancel: vi.fn()},
      replyKeyboard: {suspend: vi.fn(), resume: vi.fn(), isActive: () => false}
    }) as any;
  }

  test('starting a recording cancels the dictation, and ending it does not', () => {
    const host = setup();
    host.onRecordingChange(true);
    expect(host.dictation.cancel).toHaveBeenCalledTimes(1);
    host.onRecordingChange(false);
    expect(host.dictation.cancel).toHaveBeenCalledTimes(1);
  });

  test('opening the theme picker cancels the dictation, and closing it does not', () => {
    const host = setup();
    host.onThemeChooserChange(true);
    expect(host.dictation.cancel).toHaveBeenCalledTimes(1);
    host.onThemeChooserChange(false);
    expect(host.dictation.cancel).toHaveBeenCalledTimes(1);
  });

  test('a story reply that stops being the active one cancels the dictation', () => {
    const host = setup();
    host.cancelDictation();
    expect(host.dictation.cancel).toHaveBeenCalledTimes(1);
  });

  test('a viewer opening over the chat (a story, media, a video in full screen) cancels the dictation, and closing it does not', async() => {
    const {default: overlayCounter} = await import('@helpers/overlayCounter');
    const host = setup();
    host.darkOverlays = overlayCounter.hasDarkOverlays;
    overlayCounter.isDarkOverlayActive = true;
    try {
      host.onOverlaysChange();
      expect(host.dictation.cancel).toHaveBeenCalledTimes(1);
      overlayCounter.isOverlayActive = true;
      host.onOverlaysChange();
      overlayCounter.isOverlayActive = false;
      host.onOverlaysChange();
    } finally {
      overlayCounter.isDarkOverlayActive = false;
    }

    host.onOverlaysChange();
    expect(host.dictation.cancel).toHaveBeenCalledTimes(1);
  });

  test('on a phone, the chat list or the profile taking the screen cancels the dictation; the chat coming back, or a wide window, does not', async() => {
    const {default: mediaSizes} = await import('@helpers/mediaSizes');
    const {APP_TABS} = await import('@lib/appColumns');
    const host = setup();
    const wasMobile = mediaSizes.isMobile;
    try {
      mediaSizes.isMobile = true;
      host.onTabChanging(APP_TABS.CHATLIST);
      expect(host.dictation.cancel).toHaveBeenCalledTimes(1);
      host.onTabChanging(APP_TABS.PROFILE);
      expect(host.dictation.cancel).toHaveBeenCalledTimes(2);
      host.onTabChanging(APP_TABS.CHAT);
      expect(host.dictation.cancel).toHaveBeenCalledTimes(2);
      mediaSizes.isMobile = false;
      host.onTabChanging(APP_TABS.CHATLIST);
      expect(host.dictation.cancel).toHaveBeenCalledTimes(2);
    } finally {
      mediaSizes.isMobile = wasMobile;
    }
  });

  test('on a phone, the dictation\'s own ⚙ bringing its settings over the chat lets its last words come into the draft', async() => {
    const {default: mediaSizes} = await import('@helpers/mediaSizes');
    const {APP_TABS} = await import('@lib/appColumns');
    const host = setup();
    host.recordingController = {onTargetLeaving: vi.fn()};
    const wasMobile = mediaSizes.isMobile;
    try {
      mediaSizes.isMobile = true;
      host.dictation.isFinishingForSettings = true;
      host.onTabChanging(APP_TABS.CHATLIST);
      expect(host.dictation.cancel).not.toHaveBeenCalled();
      expect(host.recordingController.onTargetLeaving).toHaveBeenCalledTimes(1);
      host.onTargetLeaving();
      expect(host.dictation.cancel).toHaveBeenCalledTimes(1);
      host.dictation.isFinishingForSettings = false;
      host.onTabChanging(APP_TABS.CHATLIST);
      expect(host.dictation.cancel).toHaveBeenCalledTimes(2);
    } finally {
      mediaSizes.isMobile = wasMobile;
    }
  });

  test('the send button\'s menu is the target\'s it was asked in: another chat covering the composer (same peer, topic, middleware) drops it', () => {
    const host = setup();
    host.chat = {peerId: 1, threadId: undefined, middlewareHelper: {get: () => () => true}};
    host.sendMenu = {close: vi.fn()};
    // * a field the constructor sets (`Object.create` skips it)
    host.targetGeneration = 0;
    const isCurrent = host.captureSendMenuTarget();
    expect(isCurrent()).toBe(true);
    host.onTargetLeaving();
    expect(isCurrent()).toBe(false);
    expect(host.sendMenu.close).toHaveBeenCalledTimes(1);
    expect(host.captureSendMenuTarget()()).toBe(true);
  });

  test('a bot command picked while the dictation holds the send (nothing heard yet, its last words coming): the draft is not touched', () => {
    const host = setup();
    host.chat = {type: ChatType.Chat};
    const field = {setValueSilently: vi.fn()};
    host.richMessageInput = {field};
    host.sendMessage = vi.fn();
    const onSend = vi.fn();
    host.dictation.onSendPress = () => true;
    expect(host.sendBotCommand('/start', undefined, onSend)).toBe(false);
    expect(field.setValueSilently).not.toHaveBeenCalled();
    expect(host.sendMessage).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    host.dictation.onSendPress = () => false;
    host.sendBotCommand('/start', 7, onSend);
    expect(field.setValueSilently).toHaveBeenCalledWith('/start');
    expect(host.sendMessage).toHaveBeenCalledWith(true, 7);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  test('dictation does not start while a message is checked before it goes (slow mode, payment): the send takes the field whole', () => {
    const host = Object.assign(Object.create(ChatInput.prototype), {canSendPlain: () => true}) as any;
    expect(host.canStartDictation()).toBe(true);
    host.sendingMessage = new Promise(() => {});
    expect(host.canStartDictation()).toBe(false);
    host.sendingMessage = undefined;
    expect(host.canStartDictation()).toBe(true);
  });

  test('the media popup holds the field from dictation while it sets itself up, and lets go once it is gone', async() => {
    let failLimit!: (err: Error) => void;
    const prevManagers = PopupElement.MANAGERS;
    const host = Object.assign(Object.create(ChatInput.prototype), {
      dictation: {stopForHandOff: vi.fn()},
      getDictationTurn: () => 0,
      isDictationNewerThan: () => false,
      canSendPlain: () => true,
      dictationHandOffHolds: 0
    }) as any;
    const chat = {input: host, middlewareHelper: getMiddleware(), starsAmount: 0, getMessageSendingParams: () => ({peerId: 1})} as any;
    PopupElement.MANAGERS = {apiManager: {getLimit: () => new Promise((_, reject) => failLimit = reject), keepUploadReady: () => {}}} as any;
    onTestFinished(() => {
      PopupElement.MANAGERS = prevManagers;
    });

    expect(host.canStartDictation()).toBe(true);
    showNewMediaPopup(chat, [new File(['x'], 'a.txt', {type: 'text/plain'})], 'document');
    expect(host.dictation.stopForHandOff).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(failLimit).toBeDefined());
    expect(host.canStartDictation()).toBe(false);

    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    onTestFinished(() => void process.off('unhandledRejection', unhandled));
    failLimit(new Error('limit'));
    await vi.waitFor(() => expect(host.canStartDictation()).toBe(true));
  });

  describe('the composer leaving its target ends the dictation first', () => {
    function chatHost(type: string) {
      const host = setup();
      const chat = {type};
      const order: string[] = [];
      host.chat = chat;
      host.dictation.cancel = vi.fn(() => order.push('cancel'));
      host.saveDraft = vi.fn(() => order.push('saveDraft'));
      return {host, chat, order};
    }

    test('a peer or topic switch in the same chat (an account switch too) cancels before the outgoing draft is saved', () => {
      const {host, chat, order} = chatHost(ChatType.Chat);
      host.onPeerChanging(chat);
      expect(order).toEqual(['cancel', 'saveDraft']);
    });

    test('a chat without drafts still stops the dictation', () => {
      const {host, chat, order} = chatHost(ChatType.Scheduled);
      host.onPeerChanging(chat);
      expect(order).toEqual(['cancel']);
    });

    test('another chat changing peer leaves this one alone', () => {
      const {host, order} = chatHost(ChatType.Chat);
      host.onPeerChanging({type: ChatType.Chat});
      expect(order).toEqual([]);
    });
  });

  describe('a composer action that opens a popup over the field stops the dictation first, keeping its words', () => {
    function popupHost(fields: object) {
      const order: string[] = [];
      const host = Object.assign(setup(), {
        dictation: {stopForHandOff: vi.fn(() => order.push('dictation stopped'))},
        clearHelper: vi.fn(),
        updateSendBtn: vi.fn()
      }, fields);
      return {host, order};
    }

    test('the auto-delete timer', async() => {
      const {host, order} = popupHost({});
      host.chat = {openAutoDeleteMessagesCustomTimePopup: vi.fn(async() => order.push('popup'))};
      await host.openAutoDeletePopup();
      expect(order).toEqual(['dictation stopped', 'popup']);
    });

    test('another chat to forward to', async() => {
      const {registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
      const {host, order} = popupHost({helperFunc: vi.fn(), forwarding: {}});
      registerHotReloadGuard({showForwardPopup: vi.fn(() => order.push('popup'))} as any);
      host.changeForwardRecipient();
      expect(order).toEqual(['dictation stopped', 'popup']);
    });

    test('another chat to reply in', () => {
      const {host, order} = popupHost({
        helperFunc: vi.fn(),
        getReplyTo: () => ({replyToPeerId: 1}),
        createReplyPicker: vi.fn(() => {
          order.push('popup');
          return new Promise(() => {});
        })
      });
      void host.changeReplyRecipient();
      expect(order).toEqual(['dictation stopped', 'popup']);
    });

    test('whether to drop a changed edit', async() => {
      const peer = await import('@components/popups/peer');
      const {host, order} = popupHost({});
      const spy = vi.spyOn(peer, 'default').mockImplementation((() => order.push('popup')) as any);
      try {
        host.confirmDiscardEditing();
        expect(order).toEqual(['dictation stopped', 'popup']);
      } finally {
        spy.mockRestore();
      }
    });
  });
});

describe('a call while the composer dictates', () => {
  const calls = callsController as any;
  const groupCalls = groupCallsController as any;

  async function setup() {
    const host = Object.assign(Object.create(ChatInput.prototype), {
      dictation: {stopForHandOff: vi.fn()},
      listenerSetter: new ListenerSetter(),
      middlewareHelper: getMiddleware()
    }) as any;
    onTestFinished(() => host.listenerSetter.removeAll());
    await host.stopDictationOnCalls();
    return {host, stop: host.dictation.stopForHandOff as ReturnType<typeof vi.fn>};
  }

  test('an incoming one stops it, the words kept, once it is answered - not while it only rings', async() => {
    const {stop} = await setup();
    const instance = {isOutgoing: false};
    calls.dispatchEvent('instance', {instance, hasCurrent: false});
    expect(stop).not.toHaveBeenCalled();
    calls.dispatchEvent('accepting', instance);
    expect(stop).toHaveBeenCalledOnce();
  });

  test('one the person makes stops it at once', async() => {
    const {stop} = await setup();
    calls.dispatchEvent('instance', {instance: {isOutgoing: true}, hasCurrent: false});
    expect(stop).toHaveBeenCalledOnce();
  });

  test('a video chat joined stops it; the same one only reconnecting does not', async() => {
    const {stop} = await setup();
    groupCalls.dispatchEvent('instance', {}, true);
    expect(stop).not.toHaveBeenCalled();
    groupCalls.dispatchEvent('instance', {}, false);
    expect(stop).toHaveBeenCalledOnce();
  });

  test('a composer gone hears no calls, one gone before it began to listen included', async() => {
    const {host, stop} = await setup();
    host.listenerSetter.removeAll();
    const listening = host.stopDictationOnCalls();
    host.middlewareHelper.destroy();
    await listening;
    calls.dispatchEvent('accepting', {});
    calls.dispatchEvent('instance', {instance: {isOutgoing: true}, hasCurrent: false});
    groupCalls.dispatchEvent('instance', {}, false);
    expect(stop).not.toHaveBeenCalled();
  });
});

describe('story dictation focus', () => {
  function setup() {
    let focused = false;
    const cancelDictation = vi.fn();
    let dictating = false;
    const stopDictation = vi.fn(() => dictating);
    const focus = createStoryDictationFocus({
      isFocused: () => focused,
      setFocused: (value) => {
        const was = focused;
        focused = value;
        if(!was && value) focus.onFocusSet();
        if(was && !value) focus.onFocusCleared();
      },
      cancelDictation,
      stopDictation,
      onClick: () => {
        if(!focused) return;
        focused = false;
        focus.onFocusCleared();
      }
    });
    return {focus, cancelDictation, stopDictation, setDictating: (on: boolean) => dictating = on, isFocused: () => focused, dismiss: () => {
      focused = false;
      focus.onFocusCleared();
    }};
  }

  test('dismissing the focus while dictating or preparing cancels the dictation', () => {
    const host = setup();
    host.focus.onDictationChange(true);
    expect(host.isFocused()).toBe(true);
    host.dismiss();
    expect(host.cancelDictation).toHaveBeenCalledTimes(1);
    host.focus.onDictationChange(false);
    expect(host.cancelDictation).toHaveBeenCalledTimes(1);
    expect(host.isFocused()).toBe(false);
  });

  test('the dictation\'s own release does not cancel anything', () => {
    const host = setup();
    host.focus.onDictationChange(true);
    host.focus.onDictationChange(false);
    expect(host.isFocused()).toBe(false);
    expect(host.cancelDictation).not.toHaveBeenCalled();
    host.focus.onDictationChange(true);
    host.dismiss();
    expect(host.cancelDictation).toHaveBeenCalledTimes(1);
  });

  test('a field the person took keeps its focus when the dictation ends', () => {
    const host = setup();
    host.focus.onDictationChange(true);
    host.focus.onFocusTaken();
    host.focus.onDictationChange(false);
    expect(host.isFocused()).toBe(true);
    expect(host.cancelDictation).not.toHaveBeenCalled();
  });

  test('the dictation gives the caret back to a reply it alone focused without focusing it: the story plays on as it ends', () => {
    const host = setup();
    const input = Object.assign(Object.create(ChatInput.prototype), {
      chat: {type: ChatType.Stories},
      freezedFocused: true,
      isFocusHeldByDictation: host.focus.isHeldByDictation
    });
    host.focus.onDictationChange(true);
    expect(input.mayDictationFocusField()).toBe(false);
    host.focus.onFocusTaken();
    expect(input.mayDictationFocusField()).toBe(true);
    host.focus.onDictationChange(false);
    expect(host.isFocused()).toBe(true);
  });

  describe('Escape over a dictation started from an unfocused reply', () => {
    afterEach(() => {
      Modes.a11y = false;
    });

    test('with the keyboard layer it is the dictation\'s Stop while it is under way: nothing cancelled, the focus kept for its end', () => {
      Modes.a11y = true;
      const host = setup();
      host.setDictating(true);
      host.focus.onDictationChange(true);
      expect(host.focus.onEscape()).toBe(true);
      expect(host.stopDictation).toHaveBeenCalledTimes(1);
      expect(host.cancelDictation).not.toHaveBeenCalled();
      expect(host.isFocused()).toBe(true);
      host.setDictating(false);
      host.focus.onDictationChange(false);
      expect(host.isFocused()).toBe(false);
      expect(host.cancelDictation).not.toHaveBeenCalled();
    });

    test('nothing under way: Escape is the focus\'s again', () => {
      Modes.a11y = true;
      const host = setup();
      expect(host.focus.onEscape()).toBe(false);
    });

    test('the dictation finishing its last words after Stop: Escape is the focus\'s, the real Stop having nothing to do', () => {
      Modes.a11y = true;
      const stop = vi.fn(), cancel = vi.fn();
      const dictation = Object.assign(Object.create(ComposerDictation.prototype), {state: 'stopping', stop, cancel});
      Object.defineProperty(dictation, 'isActive', {value: true});
      const input = Object.assign(Object.create(ChatInput.prototype), {dictation});
      expect(input.pressDictationStop()).toBe(false);
      dictation.state = 'listening';
      expect(input.pressDictationStop()).toBe(true);
      expect(stop).toHaveBeenCalledOnce();
      expect(cancel).not.toHaveBeenCalled();
    });

    test('without the keyboard layer Escape stays the focus\'s, as before', () => {
      const host = setup();
      host.setDictating(true);
      host.focus.onDictationChange(true);
      expect(host.focus.onEscape()).toBe(false);
      expect(host.stopDictation).not.toHaveBeenCalled();
    });
  });

  test('a dictation started in another window of the app (Document PiP) is dismissed by a click in the tab once the app is back there', () => {
    onTestFinished(leaveWindows);
    const {windows, node} = tabAndWindow('other');
    moveAppWith(node, windows.other);
    const host = setup();
    host.focus.onDictationChange(true);
    moveAppWith(node, windows.tab);
    windows.other.document.body.click();
    expect(host.cancelDictation).not.toHaveBeenCalled();
    windows.tab.document.body.click();
    expect(host.cancelDictation).toHaveBeenCalledOnce();
    expect(host.isFocused()).toBe(false);
    host.focus.onDictationChange(true);
    host.focus.dispose();
    windows.tab.document.body.click();
    expect(host.cancelDictation).toHaveBeenCalledOnce();
  });

  test('a reply held focused (by a dictation, the page keeping the keyboard): the viewer\'s Space leaves the story paused', () => {
    const story = document.createElement('div');
    const chatInput = document.createElement('div');
    chatInput.classList.add('chat-input');
    story.append(chatInput);
    expect(isStoryHeldByReply(story)).toBe(false);
    chatInput.classList.add('is-focused');
    expect(isStoryHeldByReply(story)).toBe(true);
  });
});

describe('chat recording dictation entry', () => {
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
        monoforumThreadId: undefined as PeerId | undefined,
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
      isDictationAvailable: () => recordingDictation.available,
      startDictation: () => recordingDictation.start(input)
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
    recordingMenus.length = 0;
    recordingDictation.available = true;
    recordingDictation.start.mockClear();
    vi.mocked(toastNew).mockClear();
  });

  describe('the record button\'s menu', () => {
    function menuOf(options: Options = {}) {
      const context = recordingIn(options);
      (context.recording as any).setupRecordingModeMenu();
      const [menu] = recordingMenus;
      const rows = () => menu.buttons.filter((button) => button.verify()).map((button) => button.text);
      return {...context, menu, rows};
    }

    test('a Dictation row, with the mode to switch to; it starts the composer\'s dictation, from the microphone\'s menu', () => {
      const {menu, rows} = menuOf({videoRecorder: true});
      expect(rows()).toEqual(['Chat.Input.Record.Video', 'SpeechToText.FeatureDictationTitle']);
      menu.buttons.find((button) => button.text === 'SpeechToText.FeatureDictationTitle')!.onClick();
      expect(recordingDictation.start).toHaveBeenCalledOnce();
    });

    test('with only the voice recorder there is nothing to switch to, and the menu is there for Dictation', () => {
      expect(menuOf().rows()).toEqual(['SpeechToText.FeatureDictationTitle']);
    });

    test('no Dictation where the composer\'s dictation is not available', () => {
      recordingDictation.available = false;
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
      expect(recordingDictation.start).not.toHaveBeenCalled();
    });

    test('voice messages known not to go: it dictates, in the press itself', () => {
      const {recording} = recordingIn({voiceForbidden: true});
      expect(recording.isDictationInstead()).toBe(true);
      recording.startActive();
      expect(recordingDictation.start).toHaveBeenCalledOnce();
      expect((recording as any).startRecordingNow).not.toHaveBeenCalled();
    });

    test('round videos are what it records: it records them (only voice messages are kept out)', () => {
      const {recording} = recordingIn({voiceForbidden: true, mediaType: 'video', videoRecorder: true});
      expect(recording.isDictationInstead()).toBe(false);
      recording.startActive();
      expect((recording as any).startRecordingNow).toHaveBeenCalledWith('video');
    });

    test('no dictation here: it goes the voice way, which says why it cannot', () => {
      recordingDictation.available = false;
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
      expect(recordingDictation.start).not.toHaveBeenCalled();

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
      expect(recordingDictation.start).toHaveBeenCalledWith(input);
      expect(toastNew).not.toHaveBeenCalled();
      expect(recording.isDictationInstead()).toBe(true);
      expect(input.updateSendBtn).toHaveBeenCalled();
      expect((recording as any).recorder.start).not.toHaveBeenCalled();
    });

    test.each([
      ['a group without the right to send them', {group: true, canSendVoices: false}, 'GlobalAttachVoiceRestricted'],
      ['a person whose privacy keeps them out', {voiceMessagesForbidden: true}, 'Chat.SendVoice.PrivacyError']
    ])('%s, and no dictation here: it says why, as before', async(_, options, key) => {
      recordingDictation.available = false;
      const {recording} = recordingIn(options);
      await (recording as any).startVoiceRecording();
      expect(recordingDictation.start).not.toHaveBeenCalled();
      expect(toastNew).toHaveBeenCalledWith(expect.objectContaining({langPackKey: key}));
    });

    test.each([
      ['a group\'s rights', {group: true, canSendVoices: false}],
      ['a person\'s privacy', {voiceMessagesForbidden: true}]
    ])('the composer showing another chat by the time %s are known: nothing of the press happens there', async(_, options: Options) => {
      const {recording, input} = recordingIn(options);
      let answer!: () => void;
      const asked = new Promise<void>((resolve) => answer = resolve);
      input.chat.canSend.mockImplementation(async() => (await asked, !options.group));
      input.managers.appProfileManager.getProfile.mockImplementation(async() => (await asked, {pFlags: {voice_messages_forbidden: true}}));
      const pressed = (recording as any).startVoiceRecording();
      input.chat.peerId = {isAnyChat: () => false, toUserId: () => 2} as any;
      answer();
      await pressed;
      expect(recordingDictation.start).not.toHaveBeenCalled();
      expect(toastNew).not.toHaveBeenCalled();
      expect(recording.isDictationInstead()).toBe(false);
      expect((recording as any).recorder.start).not.toHaveBeenCalled();
    });

    test('the composer gone to another thread of the same channel\'s direct messages meanwhile: nothing of it happens there', async() => {
      const {recording, input} = recordingIn({group: true, canSendVoices: false});
      input.chat.monoforumThreadId = 5 as PeerId;
      let answer!: () => void;
      const asked = new Promise<void>((resolve) => answer = resolve);
      input.chat.canSend.mockImplementation(async() => (await asked, false));
      const pressed = (recording as any).startVoiceRecording();
      input.chat.monoforumThreadId = 6 as PeerId;
      input.chat.middlewareHelper.clean();
      answer();
      await pressed;
      expect(recordingDictation.start).not.toHaveBeenCalled();
      expect(toastNew).not.toHaveBeenCalled();
      expect((recording as any).recorder.start).not.toHaveBeenCalled();
    });

    test.each([
      ['a group\'s rights', {group: true, canSendVoices: false}],
      ['a person\'s privacy', {voiceMessagesForbidden: true}]
    ])('another chat covering the composer (its peer, topic and middleware kept) by the time %s are known: nothing of the press happens', async(_, options: Options) => {
      const {recording, input} = recordingIn(options);
      let answer!: () => void;
      const asked = new Promise<void>((resolve) => answer = resolve);
      input.chat.canSend.mockImplementation(async() => (await asked, !options.group));
      input.managers.appProfileManager.getProfile.mockImplementation(async() => (await asked, {pFlags: {voice_messages_forbidden: true}}));
      const pressed = (recording as any).startVoiceRecording();
      recording.onTargetLeaving();
      answer();
      await pressed;
      expect(recordingDictation.start).not.toHaveBeenCalled();
      expect(toastNew).not.toHaveBeenCalled();
      expect(recording.isDictationInstead()).toBe(false);
      expect((recording as any).recorder.start).not.toHaveBeenCalled();
      input.chat.canSend.mockImplementation(async() => !options.group);
      input.managers.appProfileManager.getProfile.mockImplementation(async() => ({pFlags: {voice_messages_forbidden: true}}));
      await (recording as any).startVoiceRecording();
      expect(recordingDictation.start).toHaveBeenCalledOnce();
    });

    test('a round video\'s press: another chat covering the composer meanwhile, the camera is never asked for', async() => {
      const {recording, input} = recordingIn({group: true, videoRecorder: true});
      const videoRecorder = (recording as any).videoRecorder = {setDeviceIds: vi.fn(), start: vi.fn(async() => {}), state: 'inactive'};
      let answer!: () => void;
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
      let answer!: () => void;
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
      let grant!: () => void;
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
      expect(recordingDictation.start).not.toHaveBeenCalled();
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
});
