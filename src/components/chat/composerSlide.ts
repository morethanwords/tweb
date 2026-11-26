import liteMode from '@helpers/liteMode';
import {EASING_Y} from '@components/chat/bubbleShape';
import {KEYBOARD_DURATION} from '@components/chat/keyboardTiming';

/**
 * Whether the composer may slide with what comes up under it or goes down (the bot keyboard, the emoji panel): at
 * full animations only, and only where it is seen
 */
export function canSlideComposer(composer: HTMLElement) {
  return liteMode.isAvailable('motion') &&
    composer.isConnected &&
    composer.ownerDocument.visibilityState !== 'hidden';
}

/**
 * The composer, laid out where it ends, moved there by the compositor from `from` px below it to `to`, in the device
 * keyboard's time and curve. It stays at `to` until the caller cancels the animation.
 */
export function slideComposer(composer: HTMLElement, from: number, to: number) {
  return composer.animate(
    [{translate: `0 ${from}px`}, {translate: `0 ${to}px`}],
    {duration: KEYBOARD_DURATION, easing: EASING_Y, fill: 'forwards'}
  );
}
