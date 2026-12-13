/**
 * The press a peek waits on or shows, for gestures of the same press to settle: the first to take it keeps it.
 * A module of its own, so those gestures do not pull in the peek.
 */
export type MediaPeekPress = {
  element: HTMLElement,
  isShown: () => boolean,
  cancel: () => void
};

/**
 * The same for everything held to peek at it (media, a News post): a press held this long turns into a peek. Let go
 * before the peek has shown, and it is a click after all
 */
export const PEEK_HOLD_DELAY = 125;

let press: MediaPeekPress;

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
