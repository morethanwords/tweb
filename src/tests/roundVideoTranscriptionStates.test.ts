import {vi, beforeEach, describe, test, expect} from 'vitest';

const transcription = vi.hoisted(() => ({
  CANCELLED: Symbol('cancelled'),
  stored: undefined as {text: string, noSpeech?: boolean} | undefined,
  route: 'device' as string,
  getStoredLocalTranscription: vi.fn(),
  resolveTranscriptionRoute: vi.fn(),
  transcribeMessageOnDevice: vi.fn((): Promise<string> => new Promise(() => {}))
}));
const managers = vi.hoisted(() => ({
  appMessagesManager: {transcribeAudio: vi.fn(async() => ({text: 'from the server'}))}
}));
const premiumToast = vi.hoisted(() => ({fn: vi.fn()}));
const contentSets = vi.hoisted(() => [] as {text?: string, pending?: boolean, download?: unknown}[]);
const animations = vi.hoisted(() => ({count: 0, heldEnds: undefined as (() => unknown)[]}));
const level = vi.hoisted(() => ({value: 2}));
vi.mock('@helpers/liteMode', () => ({default: {
  isAvailable: (key: string) => key === 'motion' ? level.value === 2 : level.value >= 1,
  getAnimationLevel: () => level.value
}}));
const events = vi.hoisted(() => new EventTarget());
const listeners = vi.hoisted(() => new Map<(...args: any[]) => void, EventListener>());
const audioRows = vi.hoisted(() => [] as unknown[]);

vi.mock('@lib/dictation/messageTranscription', () => ({
  getStoredLocalTranscription: transcription.getStoredLocalTranscription,
  resolveTranscriptionRoute: transcription.resolveTranscriptionRoute,
  transcribeMessageOnDevice: transcription.transcribeMessageOnDevice,
  isTranscriptionCancelled: (error: unknown) => error === transcription.CANCELLED
}));
vi.mock('@lib/rootScope', () => ({
  default: {
    managers,
    getPremium: () => false,
    addEventListener: (name: string, callback: (...args: any[]) => void) => {
      const listener = (event: Event) => callback((event as CustomEvent).detail);
      listeners.set(callback, listener);
      events.addEventListener(name, listener);
    },
    removeEventListener: (name: string, callback: (...args: any[]) => void) => events.removeEventListener(name, listeners.get(callback))
  }
}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: unknown) => managers}));
vi.mock('@components/wrappers/document', () => ({
  default: async({message, customAudioToTextButton}: {message: unknown, customAudioToTextButton?: HTMLElement}) => {
    audioRows.push(message);
    const element = document.createElement('div');
    element.innerHTML = '<div class="audio-thumb"></div>';
    if(customAudioToTextButton) element.append(customAudioToTextButton);
    return element;
  }
}));
vi.mock('@components/audioTranscription', async(importOriginal) => ({
  markTranscriptOnDevice: (await importOriginal<typeof import('@components/audioTranscription')>()).markTranscriptOnDevice,
  isTranscriptOnDevice: (await importOriginal<typeof import('@components/audioTranscription')>()).isTranscriptOnDevice,
  getTranscriptionErrorText: () => document.createTextNode('error'),
  mountTranscriptionContent: (parent: HTMLElement) => {
    const content = document.createElement('span');
    parent.prepend(content);
    return {
      set: (update: {text?: string, error?: boolean}) => {
        contentSets.push(update);
        content.textContent = update.error ? 'error' : update.text ?? content.textContent;
      },
      dispose: () => content.remove()
    };
  }
}));
vi.mock('@components/transcriptionPremium', () => ({showTranscriptionPremiumToast: premiumToast.fn}));
vi.mock('@components/appMediaPlaybackController', () => ({default: {getPlayingMedia: (): undefined => undefined}}));
vi.mock('@components/chat/bubbleShape', () => ({getBubbleBackground: () => ({color: ''})}));
vi.mock('@components/wrappers/mediaSpoiler', () => ({onMediaSpoilerClick: vi.fn()}));
vi.mock('@components/spinner', () => ({SpinnerElement: class {
  constructor() {
    return document.createElement('span');
  }
}}));
vi.mock('@components/icon', () => ({default: () => document.createElement('span')}));
vi.mock('@helpers/animateValue', () => ({
  animateValue: (_from: number, _to: number, _duration: number, onFrame: (progress: number) => void, options: {onEnd?: () => void}) => {
    ++animations.count;
    onFrame(1);
    if(animations.heldEnds && options?.onEnd) animations.heldEnds.push(options.onEnd);
    else options?.onEnd?.();
  },
  simpleEasing: (t: number) => t
}));
const frames = vi.hoisted(() => ({gate: undefined as Promise<void>}));
vi.mock('@helpers/schedulers', async(importOriginal) => ({...await importOriginal<object>(), doubleRaf: () => frames.gate ?? Promise.resolve()}));
vi.mock('@helpers/schedulers/pause', () => ({default: () => Promise.resolve()}));
const changeBubbleSpy = vi.hoisted(() => ({calls: 0, held: undefined as (() => void)[]}));
vi.mock('@components/chat/changeBubble', async(importOriginal) => {
  const original = await importOriginal<typeof import('@components/chat/changeBubble')>();
  return {default: (...args: Parameters<typeof original.default>) => {
    ++changeBubbleSpy.calls;
    if(changeBubbleSpy.held) return new Promise<void>((resolve) => changeBubbleSpy.held.push(() => resolve(original.default(...args))));
    return original.default(...args);
  }};
});

import {confirmSentRound, wrapRoundVideoBubble} from '@components/chat/bubbleParts/roundVideoBubble';
import Modes from '@config/modes';
import {getMiddleware} from '@helpers/middleware';
import {getTranscriptionSettingsVersion, noteTranscriptionSettingsChange} from '@lib/dictation/transcriptionTypes';
import {isTranscriptOnDevice} from '@components/audioTranscription';

// * the bubbles of a test go with it: nothing of theirs hears the next test's events
const bubbleMiddlewares: ReturnType<typeof getMiddleware>[] = [];

function roundBubble(
  globalMediaDeferred: Promise<HTMLMediaElement>,
  message: any = {_: 'message', peerId: 100, mid: 7, pFlags: {}, media: {_: 'messageMediaDocument'}},
  build?: (bubble: HTMLElement) => void
) {
  const bubbles = document.createElement('div');
  bubbles.className = 'bubbles';
  bubbles.innerHTML = `<div class="bubble round just-media">
    <div class="bubble-content-wrapper"><div class="bubble-content">
      <div class="attachment media-container"><video class="media-video"></video><canvas class="video-round-canvas"></canvas></div>
      <span class="time"></span>
      <div class="bubble-tail"></div>
    </div></div>
  </div>`;
  document.body.append(bubbles);
  const bubble = bubbles.querySelector<HTMLElement>('.bubble') as HTMLElement & {middlewareHelper: ReturnType<typeof getMiddleware>};
  bubble.middlewareHelper = getMiddleware();
  bubbleMiddlewares.push(bubble.middlewareHelper);
  build?.(bubble);
  wrapRoundVideoBubble({bubble, message, globalMediaDeferred});
  return bubble;
}

const press = (bubble: HTMLElement) => bubble.querySelector<HTMLElement>('.bubble-beside-button--transcribe').click();
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const isRound = (bubble: HTMLElement) => bubble.classList.contains('round');
const DEVICE_SOURCE = {documentId: undefined as DocId, ephemeralId: undefined as number};

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({drawImage: () => {}} as any);
  bubbleMiddlewares.splice(0).forEach((middlewareHelper) => middlewareHelper.destroy());
  document.body.replaceChildren();
  animations.count = 0;
  animations.heldEnds = undefined;
  changeBubbleSpy.held = undefined;
  audioRows.length = 0;
  contentSets.length = 0;
  frames.gate = undefined;
  level.value = 2;
  transcription.stored = undefined;
  transcription.route = 'device';
  transcription.getStoredLocalTranscription.mockReset().mockImplementation(async() => transcription.stored);
  transcription.resolveTranscriptionRoute.mockReset().mockImplementation(async() => transcription.route);
  transcription.transcribeMessageOnDevice.mockReset().mockImplementation(() => new Promise(() => {}));
  managers.appMessagesManager.transcribeAudio.mockClear();
  premiumToast.fn.mockClear();
});

describe('a round video still uploading', () => {
  test('a press waits for the message to be sent: nothing transcribed, nothing morphed until its audio row is there', async() => {
    let sent: (media: HTMLMediaElement) => void;
    const bubble = roundBubble(new Promise((resolve) => sent = resolve));
    press(bubble);
    await flush();
    await flush();
    expect(transcription.transcribeMessageOnDevice).not.toHaveBeenCalled();
    expect(animations.count).toBe(0);
    expect(bubble.querySelector('.video-transcribed-text')).toBeNull();
    expect(isRound(bubble)).toBe(true);

    sent(document.createElement('video'));
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(animations.count).toBe(1));
    expect(bubble.querySelector('.audio-thumb')).not.toBeNull();
  });

  test('one of one\'s own is transcribed as the message it is once it went, not the one being sent the bubble still holds', async() => {
    const sending = {_: 'message', peerId: 100, mid: 0.0001, pFlags: {is_outgoing: true, out: true}, media: {_: 'messageMediaDocument'}};
    const bubble = roundBubble(Promise.resolve(document.createElement('video')), sending);
    press(bubble);
    await flush();
    await flush();
    expect(transcription.getStoredLocalTranscription).not.toHaveBeenCalled();
    expect(transcription.transcribeMessageOnDevice).not.toHaveBeenCalled();

    const sent = {...sending, mid: 50, pFlags: {out: true}};
    events.dispatchEvent(new CustomEvent('message_sent', {detail: {tempId: sending.mid, tempMessage: sending, message: sent}}));
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
    expect(transcription.getStoredLocalTranscription.mock.calls[0][0]).toBe(sent);
    expect((transcription.transcribeMessageOnDevice.mock.calls[0] as unknown[])[0]).toBe(sent);
    expect(audioRows).toEqual([sent]);
  });

  test('its send confirmed while the bubble was still being built (before the round could hear of it): a press transcribes the sent one', async() => {
    const sending = {_: 'message', peerId: 100, mid: 0.0004, pFlags: {is_outgoing: true, out: true}, media: {_: 'messageMediaDocument'}};
    const sent = {...sending, mid: 51, pFlags: {out: true}};
    events.dispatchEvent(new CustomEvent('message_sent', {detail: {tempId: sending.mid, tempMessage: sending, message: sent}}));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')), sending);
    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
    expect((transcription.transcribeMessageOnDevice.mock.calls[0] as unknown[])[0]).toBe(sent);
    expect(audioRows).toEqual([sent]);
  });

  const roundBeingSent = (sending: any, made: unknown[], media?: (media: HTMLMediaElement) => void) => {
    const round = document.createElement('div');
    round.className = 'media-round';
    round.dataset.mid = '' + sending.mid;
    round.dataset.isOutgoing = '1';
    (round as any).message = sending;
    (round as any).onLoad = () => {
      made.push((round as any).message);
      media?.(document.createElement('video'));
    };
    return round;
  };

  test('its send confirmed while the bubble was being built: its round plays the sent one, and a press transcribes', async() => {
    const sending = {_: 'message', peerId: 100, mid: 0.0005, pFlags: {is_outgoing: true, out: true}, media: {_: 'messageMediaDocument'}};
    const sent = {...sending, mid: 52, pFlags: {out: true}};
    const made: unknown[] = [];
    let resolveMedia: (media: HTMLMediaElement) => void;
    const media = new Promise<HTMLMediaElement>((resolve) => resolveMedia = resolve);
    events.dispatchEvent(new CustomEvent('message_sent', {detail: {tempId: sending.mid, tempMessage: sending, message: sent}}));
    const bubble = roundBubble(
      media,
      sending,
      (bubble) => bubble.querySelector('.media-container').append(roundBeingSent(sending, made, resolveMedia))
    );
    const round = bubble.querySelector<HTMLElement>('.media-round');
    expect(made).toEqual([sent]);
    expect(round.dataset.mid).toBe('' + sent.mid);
    expect(round.dataset.isOutgoing).toBeUndefined();
    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
  });

  test('its send confirmed by the chat: the round\'s player is made once, for the sent one', () => {
    const sending = {_: 'message', peerId: 100, mid: 0.0006, pFlags: {is_outgoing: true, out: true}};
    const sent = {...sending, mid: 53, pFlags: {out: true}};
    const made: unknown[] = [];
    const round = roundBeingSent(sending, made);
    confirmSentRound(round, sent as any);
    confirmSentRound(round, sent as any);
    expect(made).toEqual([sent]);
    expect(round.dataset.mid).toBe('53');
  });

  test('one whose send failed is not transcribed', async() => {
    const sending = {_: 'message', peerId: 100, mid: 0.0002, pFlags: {is_outgoing: true, out: true}, media: {_: 'messageMediaDocument'}};
    const bubble = roundBubble(Promise.resolve(document.createElement('video')), sending);
    press(bubble);
    await flush();
    events.dispatchEvent(new CustomEvent('message_error', {detail: {tempId: sending.mid, peerId: 100}}));
    await flush();
    await flush();
    expect(transcription.transcribeMessageOnDevice).not.toHaveBeenCalled();
    expect(isRound(bubble)).toBe(true);
  });

  test('pressed while it uploads, and the send fails: the opener stops being busy, though the audio row never comes', async() => {
    const sending = {_: 'message', peerId: 100, mid: 0.0003, pFlags: {is_outgoing: true, out: true}, media: {_: 'messageMediaDocument'}};
    const bubble = roundBubble(new Promise(() => {}), sending);
    const opener = bubble.querySelector<HTMLElement>('.bubble-beside-button--transcribe');
    press(bubble);
    await flush();
    expect(opener.getAttribute('aria-busy')).toBe('true');
    events.dispatchEvent(new CustomEvent('message_error', {detail: {tempId: sending.mid, peerId: 100}}));
    await vi.waitFor(() => expect(opener.hasAttribute('aria-busy')).toBe(false));
    expect(transcription.transcribeMessageOnDevice).not.toHaveBeenCalled();
    expect(isRound(bubble)).toBe(true);
  });
});

describe('a round video no model here could write', () => {
  test('a press does not ask again until the models or the languages change; then it does', async() => {
    let fail: (error: unknown) => void;
    transcription.transcribeMessageOnDevice.mockImplementationOnce(() => new Promise((_, reject) => fail = reject));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
    fail({reason: 'language', settings: getTranscriptionSettingsVersion()});
    await flush();
    await flush();
    press(bubble);
    await flush();
    expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce();

    noteTranscriptionSettingsChange();
    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledTimes(2));
  });

  test('asked again after the way was switched to the server\'s: the server is asked, not the device', async() => {
    let fail: (error: unknown) => void;
    transcription.transcribeMessageOnDevice.mockImplementationOnce(() => new Promise((_, reject) => fail = reject));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
    fail({reason: 'failed', settings: getTranscriptionSettingsVersion()});
    await flush();
    await flush();

    transcription.route = 'cloud';
    noteTranscriptionSettingsChange();
    press(bubble);
    await vi.waitFor(() => expect(managers.appMessagesManager.transcribeAudio).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(bubble.querySelector('.video-transcribed-text').textContent).toContain('from the server'));
    expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce();
  });

  test('the server\'s request failing on that retry (the network, a flood wait) leaves the next press asking again', async() => {
    let fail: (error: unknown) => void;
    transcription.transcribeMessageOnDevice.mockImplementationOnce(() => new Promise((_, reject) => fail = reject));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
    fail({reason: 'failed', settings: getTranscriptionSettingsVersion()});
    await flush();
    await flush();

    transcription.route = 'cloud';
    noteTranscriptionSettingsChange();
    managers.appMessagesManager.transcribeAudio.mockRejectedValueOnce({type: 'FLOOD_WAIT_5'});
    press(bubble);
    await vi.waitFor(() => expect(managers.appMessagesManager.transcribeAudio).toHaveBeenCalledOnce());
    await flush();
    await flush();

    press(bubble);
    await vi.waitFor(() => expect(managers.appMessagesManager.transcribeAudio).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(bubble.querySelector('.video-transcribed-text').textContent).toContain('from the server'));
  });
});

describe('a transcription on the device called off with the bubble shown', () => {
  test('the round comes back, nothing of the transcription is left, and the next press asks again', async() => {
    let cancel: (error: unknown) => void;
    transcription.transcribeMessageOnDevice.mockImplementationOnce(() => new Promise((_, reject) => cancel = reject));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(bubble.querySelector('.video-transcribed-text')).not.toBeNull());
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));

    cancel(transcription.CANCELLED);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(true));
    expect(bubble.querySelector('.video-transcribed-text')).toBeNull();

    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(bubble.querySelectorAll('.video-transcribed-text')).toHaveLength(1));
  });

  test('its text stays until the row has turned back into the round', async() => {
    let cancel: (error: unknown) => void;
    transcription.transcribeMessageOnDevice.mockImplementationOnce(() => new Promise((_, reject) => cancel = reject));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    expect(animations.count).toBe(1);

    animations.heldEnds = [];
    cancel(transcription.CANCELLED);
    await vi.waitFor(() => expect(animations.heldEnds).toHaveLength(1));
    expect(bubble.querySelector('.video-transcribed-text')).not.toBeNull();
    animations.heldEnds[0]();
    expect(bubble.querySelector('.video-transcribed-text')).toBeNull();
  });

  test('called off while the row is already turning back into the round: one collapse, not a second over it', async() => {
    let cancel: (error: unknown) => void;
    transcription.transcribeMessageOnDevice.mockImplementationOnce(() => new Promise((_, reject) => cancel = reject));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    expect(animations.count).toBe(1);

    let release: () => void;
    frames.gate = new Promise((resolve) => release = resolve);
    bubble.querySelector<HTMLElement>('.audio-to-text-button').click();
    cancel(transcription.CANCELLED);
    await flush();
    release();
    await vi.waitFor(() => expect(isRound(bubble)).toBe(true));
    await flush();
    expect(animations.count).toBe(2);
    expect(bubble.closest('.bubbles').querySelector('canvas:not(.video-round-canvas)')).toBeNull();
  });

  test('the opener pressed while the row is still turning back into the round does nothing: no second morph over it', async() => {
    let cancel: (error: unknown) => void;
    transcription.transcribeMessageOnDevice.mockImplementationOnce(() => new Promise((_, reject) => cancel = reject));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));

    let release: () => void;
    frames.gate = new Promise((resolve) => release = resolve);
    cancel(transcription.CANCELLED);
    await flush();
    press(bubble);
    await flush();
    release();
    await vi.waitFor(() => expect(isRound(bubble)).toBe(true));
    await flush();
    expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledTimes(1);
    expect(animations.count).toBe(2);
    expect(bubble.closest('.bubbles').querySelector('canvas:not(.video-round-canvas)')).toBeNull();

    frames.gate = undefined;
    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledTimes(2));
  });

  test.each([
    ['taken out of the chat', false],
    ['taken out of the chat and its bubble gone', true]
  ])('closed while the round is still turning into the row, then %s before that is done: nothing turns back, nothing fails', async(_, destroy) => {
    transcription.transcribeMessageOnDevice.mockImplementationOnce(async() => 'hello');
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      animations.heldEnds = [];
      const bubble = roundBubble(Promise.resolve(document.createElement('video')));
      press(bubble);
      await vi.waitFor(() => expect(animations.heldEnds).toHaveLength(1));
      bubble.querySelector<HTMLElement>('.audio-to-text-button').click();
      await flush();
      bubble.remove();
      if(destroy) (bubble as any).middlewareHelper.destroy();
      await animations.heldEnds[0]();
      await flush();
      await flush();
      expect(rejections).toEqual([]);
      expect(animations.count).toBe(1);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });

  test('called off while the round is still turning into the row: it turns back once that is done', async() => {
    transcription.transcribeMessageOnDevice.mockImplementationOnce(() => Promise.reject(transcription.CANCELLED));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(animations.count).toBe(2));
    expect(isRound(bubble)).toBe(true);
    expect(bubble.querySelector('.video-transcribed-text')).toBeNull();
  });
});

describe('below the full animation level', () => {
  test.each([[1], [0]])('level %i: the round turns into the row and back where it stands, the chat changing the bubble; nothing travels', async(value) => {
    level.value = value;
    let cancel: (error: unknown) => void;
    transcription.transcribeMessageOnDevice.mockImplementationOnce(() => new Promise((_, reject) => cancel = reject));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    const changesBefore = changeBubbleSpy.calls;
    press(bubble);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    expect(bubble.querySelector<HTMLElement>('.attachment.media-container').style.display).toBe('none');
    expect(bubble.querySelector('.video-transcribed-text')).not.toBeNull();
    expect(changeBubbleSpy.calls).toBeGreaterThan(changesBefore);

    cancel(transcription.CANCELLED);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(true));
    expect(bubble.querySelector<HTMLElement>('.attachment.media-container').style.display).toBe('block');
    expect(bubble.querySelector('.video-transcribed-text')).toBeNull();
    expect(animations.count).toBe(0);
    expect(bubble.closest('.bubbles').querySelector('canvas:not(.video-round-canvas)')).toBeNull();

    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledTimes(2));
  });
});

describe('a round video transcribed on the device as it goes', () => {
  const lastContentSet = () => contentSets[contentSets.length - 1];
  const progress = (update: object, source: object = DEVICE_SOURCE) => events.dispatchEvent(new CustomEvent('message_transcribed', {detail: {peerId: 100, mid: 7, text: '', ...(source && {source}), ...update}}));

  test('the model\'s download done, with no text yet: its label goes', async() => {
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    await flush();
    progress({pending: true, download: {loaded: 1, total: 2}});
    expect(lastContentSet()).toMatchObject({pending: true, download: {loaded: 1, total: 2}});
    progress({pending: true});
    expect(lastContentSet()).toMatchObject({pending: true, download: undefined});
  });

  test('progress coming faster than the bubble changes: only the latest is made, nothing queued behind it', async() => {
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    await flush();
    const setsBefore = contentSets.length;
    changeBubbleSpy.held = [];
    progress({text: 'one', pending: true});
    progress({text: 'one two', pending: true});
    progress({text: 'one two three', pending: true});
    progress({text: 'one two three four'});
    for(let i = 0; i < 10; ++i) {
      changeBubbleSpy.held.splice(0).forEach((turn) => turn());
      await flush();
    }
    changeBubbleSpy.held = undefined;
    expect(contentSets.slice(setsBefore)).toEqual([expect.objectContaining({text: 'one two three four', pending: false})]);
  });

  test('the server\'s answer to another tab\'s request changes nothing of the text the device writes', async() => {
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    await flush();
    progress({text: 'on the device', pending: true});
    await flush();
    const setsBefore = contentSets.length;
    progress({text: 'from the server', pending: false}, null);
    await flush();
    expect(contentSets.length).toBe(setsBefore);
    expect(bubble.querySelector('.video-transcribed-text').textContent).toContain('on the device');
    expect(isTranscriptOnDevice(bubble)).toBe(true);
  });

  test('words that come while the round turns into the row are shown once it has (its size is held till then)', async() => {
    let release: () => void;
    frames.gate = new Promise((resolve) => release = resolve);
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
    progress({text: 'early words', pending: true});
    await flush();
    expect(contentSets.some((set) => set.text === 'early words')).toBe(false);
    expect(bubble.querySelector('.video-transcribed-text').textContent).not.toContain('early words');
    frames.gate = undefined;
    release();
    await vi.waitFor(() => expect(lastContentSet()).toMatchObject({text: 'early words'}));
    expect(bubble.querySelector('.video-transcribed-text').textContent).toContain('early words');
  });
});

describe('the animation level changing while the row is shown', () => {
  test('opened in place, closed after the full level came back: it turns back in place, and opens again', async() => {
    level.value = 1;
    transcription.transcribeMessageOnDevice.mockImplementationOnce(async() => 'hello');
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    await flush();

    level.value = 2;
    bubble.querySelector<HTMLElement>('.audio-to-text-button').click();
    await vi.waitFor(() => expect(isRound(bubble)).toBe(true));
    expect(bubble.querySelector<HTMLElement>('.attachment.media-container').style.display).toBe('block');
    expect(animations.count).toBe(0);
    await flush();

    press(bubble);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    await vi.waitFor(() => expect(animations.count).toBe(1));
  });
});

describe('the round\'s transcription from the keyboard', () => {
  beforeEach(() => {
    Modes.a11y = true;
    return () => {
      Modes.a11y = false;
    };
  });

  test('the opener and the row\'s control are named buttons; the focus goes to the one shown each time the round changes form', async() => {
    transcription.transcribeMessageOnDevice.mockImplementationOnce(async() => 'hello');
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    const opener = bubble.querySelector<HTMLElement>('.bubble-beside-button--transcribe');
    expect(opener.tagName).toBe('BUTTON');
    const transcribeLabel = opener.getAttribute('aria-label');
    expect(transcribeLabel).toBeTruthy();

    opener.focus();
    opener.click();
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    const close = bubble.querySelector<HTMLElement>('.audio-to-text-button');
    expect(close.tagName).toBe('BUTTON');
    expect(close.getAttribute('aria-label')).toBeTruthy();
    expect(close.getAttribute('aria-expanded')).toBe('true');
    await vi.waitFor(() => expect(document.activeElement).toBe(close));
    expect(opener.getAttribute('aria-label')).not.toBe(transcribeLabel);
    expect(opener.getAttribute('aria-expanded')).toBe('false');

    close.click();
    await vi.waitFor(() => expect(isRound(bubble)).toBe(true));
    expect(document.activeElement).toBe(opener);
  });

  test('the row\'s control pressed while the round is still turning into the row: it turns back once that is done, one morph at a time', async() => {
    transcription.transcribeMessageOnDevice.mockImplementationOnce(async() => 'hello');
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    const opener = bubble.querySelector<HTMLElement>('.bubble-beside-button--transcribe');
    let release: () => void;
    const onFocus = (event: FocusEvent) => {
      if(!(event.target as HTMLElement).classList?.contains('audio-to-text-button')) return;
      frames.gate = new Promise((resolve) => release = resolve);
    };
    document.addEventListener('focusin', onFocus);
    try {
      opener.focus();
      opener.click();
      const close = await vi.waitFor(() => {
        const close = bubble.querySelector<HTMLElement>('.audio-to-text-button');
        expect(document.activeElement).toBe(close);
        return close;
      });
      expect(animations.count).toBe(0);

      close.click();
      await flush();
      expect(isRound(bubble)).toBe(false);
      expect(animations.count).toBe(0);

      frames.gate = undefined;
      release();
      await vi.waitFor(() => expect(isRound(bubble)).toBe(true));
      await flush();
      expect(animations.count).toBe(2);
      expect(bubble.closest('.bubbles').querySelector('canvas:not(.video-round-canvas)')).toBeNull();
      expect(document.activeElement).toBe(opener);
    } finally {
      document.removeEventListener('focusin', onFocus);
    }
  });

  test('the focus moved elsewhere while the round turns into the row: it is left there', async() => {
    transcription.transcribeMessageOnDevice.mockImplementationOnce(async() => 'hello');
    let release: () => void;
    frames.gate = new Promise((resolve) => release = resolve);
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    const opener = bubble.querySelector<HTMLElement>('.bubble-beside-button--transcribe');
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    opener.focus();
    opener.click();
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
    elsewhere.focus();
    frames.gate = undefined;
    release();
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    await flush();
    expect(document.activeElement).toBe(elsewhere);
  });

  test.each([[1], [0]])('level %i: the focus moved elsewhere while the change in place waits for the chat\'s turn: it is left there', async(value) => {
    level.value = value;
    transcription.transcribeMessageOnDevice.mockImplementationOnce(async() => 'hello');
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    const opener = bubble.querySelector<HTMLElement>('.bubble-beside-button--transcribe');
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    changeBubbleSpy.held = [];
    opener.focus();
    opener.click();
    await vi.waitFor(() => expect(changeBubbleSpy.held.length).toBeGreaterThan(0));
    elsewhere.focus();
    changeBubbleSpy.held.splice(0).forEach((turn) => turn());
    changeBubbleSpy.held = undefined;
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    await flush();
    expect(document.activeElement).toBe(elsewhere);
  });

  test('without the layer: the opener is what it was, a div, with no tab stop', () => {
    Modes.a11y = false;
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    const opener = bubble.querySelector<HTMLElement>('.bubble-beside-button--transcribe');
    expect(opener.tagName).toBe('DIV');
    expect(opener.hasAttribute('tabindex')).toBe(false);
  });
});

describe('a round video transcribed on this device before', () => {
  async function pressTranscribe(bubble: HTMLElement) {
    press(bubble);
    await vi.waitFor(() => expect(bubble.querySelector('.video-transcribed-text')).not.toBeNull());
    await flush();
    return bubble.querySelector<HTMLElement>('.video-transcribed-text');
  }

  test.each([
    ['the device', 'device'],
    ['the server', 'cloud'],
    ['nowhere (on-device no longer offered, a free account)', 'premium']
  ])('shows the kept text at once, as the server\'s kept one, where a new one would go to %s', async(_, route) => {
    transcription.stored = {text: 'Kept words.'};
    transcription.route = route;
    const text = await pressTranscribe(roundBubble(Promise.resolve(document.createElement('video'))));
    expect(text.innerText ?? text.textContent).toContain('Kept words.');
    expect(text.hasAttribute('aria-busy')).toBe(false);
    expect(transcription.transcribeMessageOnDevice).not.toHaveBeenCalled();
    expect(managers.appMessagesManager.transcribeAudio).not.toHaveBeenCalled();
    expect(premiumToast.fn).not.toHaveBeenCalled();
  });

  test('none kept: the press goes the way of a new transcription', async() => {
    const text = await pressTranscribe(roundBubble(Promise.resolve(document.createElement('video'))));
    expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce();
    expect(text.getAttribute('aria-busy')).toBe('true');
  });
});

describe('a step of the press failing (the transcription\'s chunk did not load, the kept one could not be read)', () => {
  test('the opener is let go, not busy, and the next press asks again', async() => {
    transcription.getStoredLocalTranscription.mockRejectedValueOnce(new Error('chunk'));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    const opener = bubble.querySelector<HTMLElement>('.bubble-beside-button--transcribe');
    press(bubble);
    await vi.waitFor(() => expect(transcription.getStoredLocalTranscription).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(opener.hasAttribute('aria-busy')).toBe(false));
    expect(isRound(bubble)).toBe(true);
    expect(animations.count).toBe(0);

    press(bubble);
    await vi.waitFor(() => expect(transcription.transcribeMessageOnDevice).toHaveBeenCalledOnce());
  });
});

describe('where the shown transcript was made', () => {
  test.each([
    ['on the device', 'device', true],
    ['kept from this device', 'stored', true],
    ['by the server', 'cloud', false]
  ])('%s: the bubble says so (the server\'s rating is offered for the server\'s only)', async(_, route, onDevice) => {
    if(route === 'stored') transcription.stored = {text: 'Kept words.'};
    else transcription.route = route;
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(bubble.querySelector('.video-transcribed-text')).not.toBeNull());
    expect(isTranscriptOnDevice(bubble)).toBe(onDevice);
  });
});

describe('the transcript changing while the round is shown (the row collapsed)', () => {
  test('its progress takes no turn of the chat\'s: nothing of the bubble\'s size changes', async() => {
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    await flush();
    bubble.querySelector<HTMLElement>('.audio-to-text-button').click();
    await vi.waitFor(() => expect(isRound(bubble)).toBe(true));
    await flush();
    const before = changeBubbleSpy.calls;
    events.dispatchEvent(new CustomEvent('message_transcribed', {detail: {peerId: 100, mid: 7, text: 'hidden words', pending: true, source: DEVICE_SOURCE}}));
    expect(changeBubbleSpy.calls).toBe(before);
    expect(contentSets[contentSets.length - 1]).toMatchObject({text: 'hidden words'});
  });
});

describe('the transcript changing as the row turns back into the round', () => {
  test('words still waiting for the chat\'s turn never go over the final text that came once the row was hidden', async() => {
    let finish: (text: string) => void;
    transcription.transcribeMessageOnDevice.mockImplementation(() => new Promise((resolve) => finish = resolve));
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    await flush();
    changeBubbleSpy.held = [];
    events.dispatchEvent(new CustomEvent('message_transcribed', {detail: {peerId: 100, mid: 7, text: 'partial', pending: true, source: DEVICE_SOURCE}}));
    expect(changeBubbleSpy.held.length).toBe(1);
    bubble.querySelector<HTMLElement>('.audio-to-text-button').click();
    await vi.waitFor(() => expect(isRound(bubble)).toBe(true));
    await flush();
    finish('the final words');
    await flush();
    changeBubbleSpy.held.splice(0).forEach((give) => give());
    await flush();
    await flush();
    expect(contentSets.map((set) => set.text).filter((text) => text === 'partial' || text === 'the final words').pop()).toBe('the final words');
    expect(bubble.querySelector('.video-transcribed-text').textContent).toContain('the final words');
  });
});

describe('the row turning back into the round, from the keyboard', () => {
  beforeEach(() => {
    Modes.a11y = true;
    return () => {
      Modes.a11y = false;
    };
  });

  test('the row going is out of the tab order at once, and back in once shown again', async() => {
    transcription.transcribeMessageOnDevice.mockImplementationOnce(async() => 'hello');
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    await flush();
    const row = bubble.querySelector<HTMLElement>('.audio-to-text-button').closest<HTMLElement>('.message');
    expect(row.inert).toBeFalsy();

    let release: () => void;
    frames.gate = new Promise((resolve) => release = resolve);
    bubble.querySelector<HTMLElement>('.audio-to-text-button').click();
    expect(row.style.display).not.toBe('none');
    expect(row.inert).toBe(true);
    frames.gate = undefined;
    release();
    await vi.waitFor(() => expect(isRound(bubble)).toBe(true));

    press(bubble);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    expect(row.inert).toBe(false);
  });
});

describe('the text\'s direction', () => {
  test('the text runs by its own direction, the time in it stays in the interface\'s', async() => {
    transcription.stored = {text: 'kept words'};
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    press(bubble);
    await vi.waitFor(() => expect(bubble.querySelector('.video-transcribed-text')).not.toBeNull());
    const transcribedText = bubble.querySelector<HTMLElement>('.video-transcribed-text');
    expect(transcribedText.style.getPropertyValue('unicode-bidi')).toBe('plaintext');
    const time = transcribedText.querySelector('.time');
    expect(time).not.toBeNull();
    expect(time.closest('[dir]')).toBeNull();
  });
});
