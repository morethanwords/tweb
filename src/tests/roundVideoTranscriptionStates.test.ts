import {vi, beforeEach, describe, test, expect} from 'vitest';

const managers = vi.hoisted(() => ({
  appMessagesManager: {transcribeAudio: vi.fn(async() => ({text: 'from the server'}))}
}));
const animations = vi.hoisted(() => ({count: 0}));
const level = vi.hoisted(() => ({value: 2}));
vi.mock('@helpers/liteMode', () => ({default: {
  isAvailable: (key: string) => key === 'motion' ? level.value === 2 : level.value >= 1,
  getAnimationLevel: () => level.value
}}));

vi.mock('@lib/rootScope', () => ({default: {managers, getPremium: () => true, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));
vi.mock('@components/toast', () => ({toastNew: vi.fn(), hideToast: vi.fn()}));
vi.mock('@components/wrappers/document', () => ({
  default: async({customAudioToTextButton}: {customAudioToTextButton?: HTMLElement}) => {
    const element = document.createElement('div');
    element.innerHTML = '<div class="audio-thumb"></div>';
    if(customAudioToTextButton) element.append(customAudioToTextButton);
    return element;
  }
}));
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
    options?.onEnd?.();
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

import {wrapRoundVideoBubble} from '@components/chat/bubbleParts/roundVideoBubble';
import Modes from '@config/modes';
import {getMiddleware} from '@helpers/middleware';

const bubbleMiddlewares: ReturnType<typeof getMiddleware>[] = [];

function roundBubble(globalMediaDeferred: Promise<HTMLMediaElement>) {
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
  const message: any = {_: 'message', peerId: 100, mid: 7, pFlags: {}, media: {_: 'messageMediaDocument'}};
  wrapRoundVideoBubble({bubble, message, globalMediaDeferred});
  return bubble;
}

const press = (bubble: HTMLElement) => bubble.querySelector<HTMLElement>('.bubble-beside-button--transcribe').click();
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const isRound = (bubble: HTMLElement) => bubble.classList.contains('round');

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({drawImage: () => {}} as any);
  bubbleMiddlewares.splice(0).forEach((middlewareHelper) => middlewareHelper.destroy());
  document.body.replaceChildren();
  animations.count = 0;
  changeBubbleSpy.held = undefined;
  frames.gate = undefined;
  level.value = 2;
  managers.appMessagesManager.transcribeAudio.mockClear();
});

describe('below the full animation level', () => {
  test.each([[1], [0]])('level %i: the round turns into the row and back where it stands, the chat changing the bubble; nothing travels', async(value) => {
    level.value = value;
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    const changesBefore = changeBubbleSpy.calls;
    press(bubble);
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    expect(bubble.querySelector<HTMLElement>('.attachment.media-container').style.display).toBe('none');
    expect(bubble.querySelector('.video-transcribed-text')).not.toBeNull();
    expect(changeBubbleSpy.calls).toBeGreaterThan(changesBefore);
    await flush();

    bubble.querySelector<HTMLElement>('.audio-to-text-button').click();
    await vi.waitFor(() => expect(isRound(bubble)).toBe(true));
    expect(bubble.querySelector<HTMLElement>('.attachment.media-container').style.display).toBe('block');
    expect(animations.count).toBe(0);
    expect(bubble.closest('.bubbles').querySelector('canvas:not(.video-round-canvas)')).toBeNull();
  });
});

describe('the animation level changing while the row is shown', () => {
  test('opened in place, closed after the full level came back: it turns back in place, and opens again', async() => {
    level.value = 1;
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
    expect(managers.appMessagesManager.transcribeAudio).toHaveBeenCalledOnce();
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
    let release: () => void;
    frames.gate = new Promise((resolve) => release = resolve);
    const bubble = roundBubble(Promise.resolve(document.createElement('video')));
    const opener = bubble.querySelector<HTMLElement>('.bubble-beside-button--transcribe');
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    opener.focus();
    opener.click();
    await vi.waitFor(() => expect(managers.appMessagesManager.transcribeAudio).toHaveBeenCalledOnce());
    elsewhere.focus();
    frames.gate = undefined;
    release();
    await vi.waitFor(() => expect(isRound(bubble)).toBe(false));
    await flush();
    expect(document.activeElement).toBe(elsewhere);
  });

  test.each([[1], [0]])('level %i: the focus moved elsewhere while the change in place waits for the chat\'s turn: it is left there', async(value) => {
    level.value = value;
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

describe('the row turning back into the round, from the keyboard', () => {
  beforeEach(() => {
    Modes.a11y = true;
    return () => {
      Modes.a11y = false;
    };
  });

  test('the row going is out of the tab order at once, and back in once shown again', async() => {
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
