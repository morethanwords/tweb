// * real popups in a test: the animation intersector they report to is out of it, and a popup shows after a double rAF
// * and goes after its close transition - run on fake timers. Imported before anything that imports the popups
vi.mock('@components/animationIntersector', () => ({
  default: {checkAnimations2: vi.fn()}
}));

export async function settlePopups() {
  await vi.advanceTimersByTimeAsync(100);
  await vi.advanceTimersByTimeAsync(300);
}

export async function closePopups() {
  const {default: PopupElement} = await import('@components/popups/indexTsx');
  PopupElement.POPUPS.slice().forEach((popup) => popup.destroy());
  await settlePopups();
  vi.useRealTimers();
}

/** A popup answers Enter only while it is drawn, and jsdom lays nothing out */
export function countPopupsAsDrawn() {
  beforeAll(() => {
    Element.prototype.checkVisibility = () => true;
  });

  afterAll(() => {
    delete (Element.prototype as Partial<Element>).checkVisibility;
  });
}
