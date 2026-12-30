// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import {afterEach, describe, expect, test, vi} from 'vitest';
import ChatRecording from '@components/chat/recording/chatRecording';
import contextMenuController from '@helpers/contextMenuController';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {makeTabStackSlider} from '@/tests/helpers/tabStackSlider';

const liveTexts = vi.hoisted(() => [] as {options: {onSettings: () => void, holdOutsideGuard: () => () => void}}[]);
vi.mock('@components/chat/dictation/liveText', () => ({
  prewarmLiveText: vi.fn(),
  default: class {
    constructor(public options: any) {
      liveTexts.push(this as any);
    }

    public async start() {}
    public pause() {}
    public close() {}
  }
}));

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  document.body.replaceChildren();
});

function startRecording() {
  const listenerSetter = new ListenerSetter();
  cleanups.push(() => listenerSetter.removeAll());
  const chatInput = document.createElement('div');
  chatInput.className = 'chat-input';
  const inputContainer = document.createElement('div');
  chatInput.append(inputContainer);
  document.body.append(chatInput);
  const input = {
    chat: {type: 'chat', middlewareHelper: getMiddleware()},
    chatInput,
    inputContainer,
    listenerSetter,
    canSendPlain: () => true,
    hasAiEditor: () => false,
    managers: {}
  };
  const discard = vi.fn();
  const recording = Object.assign(Object.create(ChatRecording.prototype), {
    active: true,
    recordPaused: true,
    destroyed: false,
    recordingType: 'voice',
    recordingEphemeral: false,
    recorder: {sourceNode: {}},
    afterStop: [],
    outsideGuardHolds: new Map(),
    input,
    showDiscardVoicePopup: discard
  }) as any;
  recording.installVoiceOutsideGuard();
  const press = (target: HTMLElement) => target.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true}));
  return {recording, input, discard, press};
}

function openMenu(trigger: HTMLElement) {
  const menu = document.createElement('div');
  menu.className = 'btn-menu';
  const item = document.createElement('div');
  menu.append(item);
  document.body.append(menu);
  contextMenuController.openBtnMenu(menu, undefined, trigger, false);
  cleanups.unshift(() => contextMenuController.close());
  return item;
}

describe('a press outside the composer while a voice message is recorded', () => {
  test('elsewhere on the page: it asks whether to discard the recording, the press goes nowhere', () => {
    const {discard, press} = startRecording();
    const elsewhere = document.createElement('div');
    document.body.append(elsewhere);
    expect(press(elsewhere)).toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
  });

  test('elsewhere on what acts on the click alone (a voice message\'s Play, a link): the click goes nowhere either, the next press does', () => {
    const {recording, discard, press} = startRecording();
    const play = document.createElement('button');
    const onPlay = vi.fn();
    play.addEventListener('click', onPlay);
    document.body.append(play);
    const click = () => play.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));

    press(play);
    expect(click()).toBe(false);
    expect(onPlay).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledTimes(1);

    recording.active = false;
    recording.removeOutsideGuard();
    press(play);
    expect(click()).toBe(true);
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  test('in the composer: nothing asked', () => {
    const {discard, press, input} = startRecording();
    expect(press(input.inputContainer)).toBe(true);
    expect(discard).not.toHaveBeenCalled();
  });

  test('in a menu the composer opened (the card\'s language or Enhance menu): it goes through, nothing asked', () => {
    const {discard, press, input} = startRecording();
    const trigger = document.createElement('button');
    input.inputContainer.append(trigger);
    expect(press(openMenu(trigger))).toBe(true);
    expect(discard).not.toHaveBeenCalled();
  });

  test('on the backdrop of a menu the composer opened: nothing asked, the press closes the menu only', () => {
    const {discard, press, input} = startRecording();
    const trigger = document.createElement('button');
    input.inputContainer.append(trigger);
    openMenu(trigger);
    const backdrop = document.querySelector<HTMLElement>('.btn-menu-overlay');
    expect(backdrop).not.toBeNull();
    press(backdrop!);
    backdrop!.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
    expect(discard).not.toHaveBeenCalled();
    expect(contextMenuController.isOpened()).toBe(false);
    const elsewhere = document.createElement('div');
    document.body.append(elsewhere);
    expect(press(elsewhere)).toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
  });

  test('on the backdrop of a menu opened from elsewhere: it asks', () => {
    const {discard, press} = startRecording();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    openMenu(trigger);
    expect(press(document.querySelector<HTMLElement>('.btn-menu-overlay')!)).toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
  });

  test('in a menu opened from elsewhere: it asks', () => {
    const {discard, press} = startRecording();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    expect(press(openMenu(trigger))).toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
  });
});

async function openLiveTextSettings() {
  const tabMiddleware = getMiddleware();
  const container = document.createElement('div');
  document.body.append(container);
  const tab = {middlewareHelper: tabMiddleware, open: vi.fn(), container};
  const slider = makeTabStackSlider([], () => tab);
  const {createTab} = slider;
  registerHotReloadGuard({appSidebarLeft: slider as any, tabs: {AppSpeechToTextTab: class {}} as any});
  liveTexts.length = 0;
  const started = startRecording();
  await started.recording.startLiveText(started.recording.recorder.sourceNode);
  liveTexts[0].options.onSettings();
  return {...started, tabMiddleware, tab, createTab};
}

describe('the card\'s ⚙: the Speech to Text settings', () => {
  test('take presses while they are open; once they close, a press outside asks again', async() => {
    const {discard, press, tabMiddleware, tab, createTab} = await openLiveTextSettings();
    expect(createTab).toHaveBeenCalled();
    expect(tab.open).toHaveBeenCalled();

    const row = document.createElement('div');
    tab.container.append(row);
    expect(press(row)).toBe(true);
    expect(discard).not.toHaveBeenCalled();

    tabMiddleware.destroy();
    expect(press(row)).toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
  });

  test('only their screen and the popups over it: a press elsewhere on the page (a chat in the list) still asks', async() => {
    const {discard, press} = await openLiveTextSettings();
    const popup = document.createElement('div');
    popup.className = 'popup';
    const popupButton = document.createElement('button');
    popup.append(popupButton);
    document.body.append(popup);
    expect(press(popupButton)).toBe(true);
    expect(discard).not.toHaveBeenCalled();

    const chatInList = document.createElement('div');
    document.body.append(chatInList);
    expect(press(chatInList)).toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
  });

  test('a toast they show (Cloud-based\'s offer of Premium) takes presses: its View opens the offer, nothing asked', async() => {
    const {discard, press} = await openLiveTextSettings();
    const toast = document.createElement('div');
    toast.className = 'toast';
    const view = document.createElement('a');
    toast.append(view);
    document.body.append(toast);
    expect(press(view)).toBe(true);
    expect(discard).not.toHaveBeenCalled();
    toast.remove();
  });

  test('a menu they open (a language\'s variants, mounted outside their screen) and its backdrop take presses', async() => {
    const {discard, press, tab} = await openLiveTextSettings();
    const row = document.createElement('div');
    tab.container.append(row);
    expect(press(openMenu(row))).toBe(true);
    press(document.querySelector<HTMLElement>('.btn-menu-overlay')!);
    expect(discard).not.toHaveBeenCalled();
  });

  test('a menu a popup over them opens takes presses; one opened from elsewhere on the page still asks', async() => {
    const {discard, press} = await openLiveTextSettings();
    const popup = document.createElement('div');
    popup.className = 'popup';
    const popupButton = document.createElement('button');
    popup.append(popupButton);
    document.body.append(popup);
    expect(press(openMenu(popupButton))).toBe(true);
    expect(discard).not.toHaveBeenCalled();
    contextMenuController.close();

    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    expect(press(openMenu(elsewhere))).toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
  });

  test('the recording over by the time they close: no guard comes back', async() => {
    const {recording, discard, press, tabMiddleware} = await openLiveTextSettings();
    recording.active = false;
    recording.removeOutsideGuard();
    tabMiddleware.destroy();
    const elsewhere = document.createElement('div');
    document.body.append(elsewhere);
    expect(press(elsewhere)).toBe(true);
    expect(discard).not.toHaveBeenCalled();
  });
});

describe('Enhance\'s All Styles on the card: the AI editor', () => {
  test('takes presses for as long as it is open; once it closes, a press outside asks again', async() => {
    liveTexts.length = 0;
    const {recording, discard, press} = startRecording();
    await recording.startLiveText(recording.recorder.sourceNode);
    const release = liveTexts[0].options.holdOutsideGuard();
    const popup = document.createElement('div');
    document.body.append(popup);
    expect(press(popup)).toBe(true);
    expect(discard).not.toHaveBeenCalled();

    release();
    expect(press(popup)).toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
  });

  test('open over the settings: the page takes presses while it is open, then only the settings do', async() => {
    const {discard, press, tabMiddleware, tab} = await openLiveTextSettings();
    const release = liveTexts[0].options.holdOutsideGuard();
    const elsewhere = document.createElement('div');
    document.body.append(elsewhere);
    expect(press(elsewhere)).toBe(true);

    release();
    release();
    expect(press(tab.container)).toBe(true);
    expect(press(elsewhere)).toBe(false);
    expect(discard).toHaveBeenCalledTimes(1);
    tabMiddleware.destroy();
    expect(press(tab.container)).toBe(false);
    expect(discard).toHaveBeenCalledTimes(2);
  });
});

describe('the composer given another chat while a voice message is recorded', () => {
  function recordIn(peerId: number) {
    const started = startRecording();
    const chat = started.input.chat as any;
    chat.peerId = peerId;
    chat.threadId = undefined;
    const stop = started.recording.onCancelRecordClick = vi.fn();
    started.recording.recordingTarget = started.recording.keepChatContext();
    return {...started, chat, stop};
  }

  test('another chat: the recording is cancelled, nothing of it sent', () => {
    const {recording, chat, stop} = recordIn(1);
    chat.peerId = 2;
    recording.onChatTargetChange();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test('another topic of the same chat: cancelled too', () => {
    const {recording, chat, stop} = recordIn(1);
    chat.threadId = 5;
    recording.onChatTargetChange();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test('the same chat: the recording goes on', () => {
    const {recording, stop} = recordIn(1);
    recording.onChatTargetChange();
    expect(stop).not.toHaveBeenCalled();
  });
});
