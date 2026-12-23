import liteMode from '@helpers/liteMode';
import {EASING_Y} from '@components/chat/bubbleShape';
import {KEYBOARD_DURATION} from '@components/chat/keyboardTiming';

export function canSlideComposer(composer: HTMLElement) {
  return liteMode.isAvailable('motion') &&
    composer.isConnected &&
    composer.ownerDocument.visibilityState !== 'hidden';
}

/** Stays at `to` until the caller cancels the animation. */
export function slideComposer(composer: HTMLElement, from: number, to: number) {
  return composer.animate(
    [{translate: `0 ${from}px`}, {translate: `0 ${to}px`}],
    {duration: KEYBOARD_DURATION, easing: EASING_Y, fill: 'forwards'}
  );
}
