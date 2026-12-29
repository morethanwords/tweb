/**
 * The press a peek waits on or shows, for gestures of the same press to settle: the first to take it keeps it.
 * A module of its own, so those gestures do not pull in the peek.
 */
export type MediaPeekPress = {
  element: HTMLElement,
  isShown: () => boolean,
  cancel: () => void
};

// A tap-to-click on a laptop touchpad can hold the mouse button down for about 180 ms.
export const PEEK_HOLD_DELAY = 250;

let press: MediaPeekPress | undefined;

export function setMediaPeekPress(value: MediaPeekPress) {
  press = value;
  return () => {
    if(press === value) {
      press = undefined;
    }
  };
}

function getPressIn(container: Element) {
  return press && container.contains(press.element) ? press : undefined;
}

export function isMediaPeekShownIn(container: Element) {
  return !!getPressIn(container)?.isShown();
}

export function cancelMediaPeekIn(container: Element) {
  const press = getPressIn(container);
  if(press && !press.isShown()) {
    press.cancel();
  }
}
