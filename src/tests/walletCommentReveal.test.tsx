/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

// * a comment opening from under its cover (commentReveal) when the app moves to another window mid-way (Document PiP
// * closed): the frames of the window it left may never come, and it ends there - the text open, the cover gone -
// * rather than staying masked

import {render} from 'solid-js/web';
import {afterEach, describe, expect, test, vi} from 'vitest';

const level = vi.hoisted(() => ({motion: true}));
vi.mock('@helpers/liteMode', () => ({default: {isAvailable: (key: string) => key === 'motion' ? level.motion : true}}));
// * frames that never come: those of a window closed under the app
vi.mock('@components/wallet/frameLoop', () => ({requestWalletFrame: () => () => {}}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({default: (text: string) => text}));

import WalletCommentText from '@components/wallet/commentReveal';
import {setAppWindow} from '@helpers/appWindow';
import deferred from '@/tests/helpers/deferred';

describe('WalletCommentText', () => {
  let dispose: () => void;
  afterEach(() => {
    dispose?.();
    dispose = undefined;
    setAppWindow(window);
    level.motion = true;
  });

  const open = () => {
    const host = document.createElement('div');
    const cover = document.createElement('span');
    host.append(cover);
    document.body.append(host);
    const onUncovered = vi.fn();
    dispose = render(() => (
      <WalletCommentText text="Thanks!" from="center" cover={() => cover} onUncovered={onUncovered} />
    ), host);
    return {cover, onUncovered};
  };

  test('the wave, with no frames to go on, ends when the app moves to another window', () => {
    const {onUncovered} = open();
    expect(onUncovered).not.toHaveBeenCalled();

    setAppWindow({document} as Window);
    expect(onUncovered).toHaveBeenCalledTimes(1);
  });

  test('scrolled in a scroller of its own meanwhile, its circle goes with the text to stay where the cover\'s is', () => {
    const host = document.createElement('div');
    const cover = document.createElement('span');
    const scroller = document.createElement('div');
    scroller.className = 'scrollable';
    host.append(cover, scroller);
    document.body.append(host);
    dispose = render(() => <WalletCommentText text="Thanks!" from="center" cover={() => cover} />, scroller);
    const text = scroller.firstElementChild as HTMLElement;
    expect(text.style.getPropertyValue('--reveal-y')).toBe('0px');

    Object.defineProperty(scroller, 'scrollTop', {configurable: true, value: 40});
    scroller.dispatchEvent(new Event('scroll'));
    expect(text.style.getPropertyValue('--reveal-y')).toBe('40px');
    expect(cover.style.getPropertyValue('--reveal-y')).toBe('0px');
  });

  test('the fade of the reduced level ends there too', async() => {
    level.motion = false;
    // * WAAPI, which jsdom has not: an animation that ends only when it is told to
    (Element.prototype as any).animate = () => {
      const {promise: finished, resolve: finish} = deferred();
      return {finished, finish, cancel: () => {}};
    };

    try {
      const {onUncovered} = open();
      await Promise.resolve();
      expect(onUncovered).not.toHaveBeenCalled();

      setAppWindow({document} as Window);
      await new Promise((r) => setTimeout(r));
      expect(onUncovered).toHaveBeenCalledTimes(1);
    } finally {
      delete (Element.prototype as any).animate;
    }
  });
});
