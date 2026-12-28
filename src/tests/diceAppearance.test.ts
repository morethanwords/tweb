// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, describe, expect, it, vi} from 'vitest';

vi.mock('@components/wrappers/sticker', () => ({
  default: vi.fn()
}));

vi.mock('@lib/lottie/lottieLoader', () => ({
  default: {waitForFirstFrame: vi.fn()}
}));

import type {BubbleContext} from '@components/chat/bubbles';
import wrapDice from '@components/chat/bubbleParts/dice';
import wrapSticker from '@components/wrappers/sticker';
import lottieLoader from '@lib/lottie/lottieLoader';

const createContext = (isInUnread: boolean, emoticon = '🎲') => {
  const wrapSticker = vi.fn((_context: BubbleContext, _options: Parameters<BubbleContext['bubbles']['wrapSticker']>[1]) =>
    Promise.resolve({render: Promise.resolve()}));
  const context = {
    messageMedia: {emoticon, value: 6},
    bubble: document.createElement('div'),
    bubbleContainer: document.createElement('div'),
    attachmentDiv: document.createElement('div'),
    isInUnread,
    bubbles: {
      managers: {
        appStickersManager: {
          getStickerSetByDice: vi.fn(() => Promise.resolve({documents: []}))
        }
      },
      wrapSticker
    }
  } as unknown as BubbleContext;

  return {context, wrapSticker};
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('dice appearance', () => {
  it('skips fade-in when rendering an already-settled result', () => {
    const {context, wrapSticker} = createContext(false);

    wrapDice(context);

    expect(wrapSticker.mock.calls[0][1].noFadeIn).toBe(true);
  });

  it('keeps fade-in when an unread dice will play', () => {
    const {context, wrapSticker} = createContext(true);

    wrapDice(context);

    expect(wrapSticker.mock.calls[0][1].noFadeIn).toBeUndefined();
  });

  it('skips fade-in for every part of an already-settled slot machine', () => {
    const {context, wrapSticker} = createContext(false, '🎰');

    wrapDice(context);

    expect(wrapSticker.mock.calls.length).toBeGreaterThan(1);
    expect(wrapSticker.mock.calls.every(([, options]) => options.noFadeIn === true)).toBe(true);
  });
});

describe('a thrown dice that has got its result', () => {
  const release = async(render?: Promise<any>) => {
    const {context} = createContext(false);
    Object.assign(context.messageMedia!, {value: 0});
    Object.assign(context, {middleware: () => true});
    Object.assign(context.bubbles.managers.appStickersManager, {
      getStickerSetByDice: async() => ({documents: Array.from({length: 7}, (_, id) => ({id}))})
    });
    const player = {canvas: [document.createElement('canvas')], maxFrame: 90, play: vi.fn(), playToFrame: vi.fn()};
    vi.mocked(wrapSticker).mockResolvedValue({render: render ?? Promise.resolve(player)} as any);

    wrapDice(context);
    const onSettled = vi.fn();
    await context.releaseDice!(4, onSettled);
    return {player, onSettled};
  };

  it('is settled once, by the last frame of the result', async() => {
    vi.mocked(lottieLoader.waitForFirstFrame).mockResolvedValue(undefined as any);
    const {player, onSettled} = await release();

    expect(player.playToFrame).toHaveBeenCalledTimes(1);
    const [{frame, callback}] = player.playToFrame.mock.calls[0];
    expect(frame).toBe(90);
    expect(onSettled).not.toHaveBeenCalled();

    callback();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('is settled at once when the result cannot be loaded', async() => {
    vi.mocked(lottieLoader.waitForFirstFrame).mockRejectedValue(new Error());
    const {player, onSettled} = await release();

    expect(player.playToFrame).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('is settled at once when its sticker cannot be downloaded', async() => {
    const {onSettled} = await release(Promise.reject(new Error()));

    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('plays to its end whatever pauses the animations of the chat', async() => {
    vi.mocked(lottieLoader.waitForFirstFrame).mockResolvedValue(undefined as any);
    await release();

    expect(vi.mocked(wrapSticker).mock.calls[0][0].group).toBe('none');
  });
});
