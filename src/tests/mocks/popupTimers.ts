// * real popups in a test: the animation intersector they report to is out of it, and a popup shows after a double rAF
// * and goes after its close transition - run on fake timers. Imported before anything that imports the popups
vi.mock('@components/animationIntersector', () => ({
  default: {checkAnimations2: vi.fn()}
}));

/** The popups shown or closed meanwhile are done: the double rAF of a show, the close transition after it */
export async function settlePopups() {
  await vi.advanceTimersByTimeAsync(100);
  await vi.advanceTimersByTimeAsync(300);
}

/** Every popup a test left is gone, its timers run out, and the clock is real again */
export async function closePopups() {
  const {default: PopupElement} = await import('@components/popups/indexTsx');
  PopupElement.POPUPS.slice().forEach((popup) => popup.destroy());
  await settlePopups();
  vi.useRealTimers();
}
