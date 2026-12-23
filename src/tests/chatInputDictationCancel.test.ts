import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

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
    host.dictation.isFinishingForSettings = false;
    host.onTabChanging(APP_TABS.CHATLIST);
    expect(host.dictation.cancel).toHaveBeenCalledTimes(1);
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

test('a bot command picked while the dictation holds the send (nothing heard yet, its last words coming): the draft is not touched', async() => {
  const {ChatType} = await import('@components/chat/chatType');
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

  test('a peer or topic switch in the same chat (an account switch too) cancels before the outgoing draft is saved', async() => {
    const {ChatType} = await import('@components/chat/chatType');
    const {host, chat, order} = chatHost(ChatType.Chat);
    host.onPeerChanging(chat);
    expect(order).toEqual(['cancel', 'saveDraft']);
  });

  test('a chat without drafts still stops the dictation', async() => {
    const {ChatType} = await import('@components/chat/chatType');
    const {host, chat, order} = chatHost(ChatType.Scheduled);
    host.onPeerChanging(chat);
    expect(order).toEqual(['cancel']);
  });

  test('another chat changing peer leaves this one alone', async() => {
    const {ChatType} = await import('@components/chat/chatType');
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

  test('another chat to reply in', async() => {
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
    vi.spyOn(peer, 'default').mockImplementation((() => order.push('popup')) as any);
    host.confirmDiscardEditing();
    expect(order).toEqual(['dictation stopped', 'popup']);
  });
});
