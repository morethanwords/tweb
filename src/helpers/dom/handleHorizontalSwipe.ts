import SwipeHandler, {SwipeHandlerOptions} from '@components/swipeHandler';
import {IS_ANDROID} from '@environment/userAgent';
import cancelEvent from '@helpers/dom/cancelEvent';
import findUpClassName from '@helpers/dom/findUpClassName';
import isSwipingBackSafari from '@helpers/dom/isSwipingBackSafari';

export type SwipeHandlerHorizontalOptions = SwipeHandlerOptions & {
  // how far a gesture goes before its axis is decided: a mouse's first move is a pixel or two,
  // as often down as sideways
  axisThreshold?: number
};

export default function handleHorizontalSwipe(options: SwipeHandlerHorizontalOptions) {
  let cancelY = false, hadMove = false;
  // Chrome on Android begins no scroll until the main thread has answered a touch listener that may cancel it. Told that the
  // sideways pans are not its own, it needs no answer.
  const passive = IS_ANDROID;
  if(passive) options.element.style.touchAction = 'pan-y pinch-zoom';
  return new SwipeHandler({
    ...options,
    passive,
    verifyTouchTarget: (e) => {
      return !findUpClassName(e.target, 'progress-line') &&
        !isSwipingBackSafari(e as any as TouchEvent) &&
        (options.verifyTouchTarget ? options.verifyTouchTarget(e) : true);
    },
    onSwipe: (xDiff, yDiff, e) => {
      xDiff *= -1;
      yDiff *= -1;

      if(!cancelY && Math.abs(yDiff) > 20) {
        return true;
      }

      if(!cancelY && Math.max(Math.abs(xDiff), Math.abs(yDiff)) < (options.axisThreshold ?? 0)) {
        return;
      }

      if(Math.abs(xDiff) > Math.abs(yDiff)) {
        if(!passive) cancelEvent(e as any as Event);
        cancelY = true;
      } else if(!cancelY && Math.abs(yDiff) > Math.abs(xDiff)/*  || Math.abs(yDiff) > 20 */) {
        return true;
      }

      hadMove = true;
      return options.onSwipe(xDiff, yDiff, e);
    },
    onReset: (e) => {
      if(hadMove) options.onReset?.(e);
      cancelY = hadMove = false;
    },
    cancelEvent: false // cannot use cancelEvent on Safari iOS because scroll will be canceled too
  });
}
