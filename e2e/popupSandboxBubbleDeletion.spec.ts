import {expect} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

const BUBBLE_HEIGHT = 80;

// The sandbox supplies the app's styles and modules without restoring an account. The fixture
// exercises the real deletion, grouping and scroll preservation against Chromium's animation clock.
// A short history (`short`) is shorter than the screen and stands at the list's end: it gets the
// list's least height and the room above it (setTopPadding) as in a chat.
for(const {name, count, targets, direction, short} of [
  {name: 'one bubble', count: 40, targets: [18], direction: 'ltr', short: false},
  {name: 'several bubbles together', count: 40, targets: [20, 19, 18, 17, 16, 15], direction: 'rtl', short: false},
  {name: 'a bubble from a history shorter than the screen', count: 4, targets: [2], direction: 'ltr', short: true}
]) {
  test(`deleting ${name} keeps what is under it still and moves nothing before paint`, async({page}) => {
    await preparePopupSandbox(page, false);
    const result = await page.evaluate(async({count, targets, direction, short, BUBBLE_HEIGHT}) => {
      const path = '/e2e/fixtures/bubbleDeletion.ts';
      const {mountBubbleDeletionHarness}: typeof import('./fixtures/bubbleDeletion') = await window.e2eImport(path);
      window.popupSandbox.setDirection(direction as 'ltr' | 'rtl');
      const {container, inner, remover, bubbles, elements, settle, destroy} = mountBubbleDeletionHarness(
        Array.from({length: count}, () => ({fromId: 1, height: BUBBLE_HEIGHT}))
      );
      if(!short) container.scrollTop = 1200;
      await settle();

      // * what is under the deleted bubbles stays where it is; what is above them, in a short history, comes down to
      // * them as the room they leave closes
      const below = elements[short ? count - 1 : 21];
      const above = short ? elements[0] : undefined;
      const sample = () => ({below: below.getBoundingClientRect().top, above: above?.getBoundingClientRect().top});
      const samples = [sample()];
      const shortBefore = container.scrollHeight === container.clientHeight;
      for(const index of targets) bubbles.destroyBubble(elements[index], true);
      // * as the deletion leaves it, before anything is painted
      samples.push(sample());
      const placeholders = [...inner.querySelectorAll('.bubble-delete-placeholder')];
      const animations = placeholders.flatMap((element) => element.getAnimations());
      // rAF samples alone can see the previous layout and miss the jerk that is actually painted.
      // Observe after the application's observers, once Web Animations have laid out this frame.
      // A short history keeps the list at its least height: there only the placeholders change size.
      const observer = new ResizeObserver(() => samples.push(sample()));
      observer.observe(inner);
      placeholders.forEach((placeholder) => observer.observe(placeholder));
      await Promise.all(animations.map((animation) => animation.finished));
      await settle();
      samples.push(sample());
      observer.disconnect();
      const result = {
        shortBefore,
        count: samples.length,
        drift: Math.max(...samples.map(({below: top}) => Math.abs(top - samples[0].below))),
        aboveAtOnce: short ? samples[1].above - samples[0].above : 0,
        aboveMoved: short ? samples[samples.length - 1].above - samples[0].above : 0,
        // * the most it moved between two of the frames it was seen in
        aboveStep: short ? Math.max(...samples.slice(1).map(({above: top}, i) => Math.abs(top - samples[i].above))) : 0,
        remaining: inner.querySelectorAll('.bubble').length,
        placeholders: inner.querySelectorAll('.bubble-delete-placeholder').length,
        removed: remover.childElementCount
      };
      destroy();
      return result;
    }, {count, targets, direction, short, BUBBLE_HEIGHT});

    expect(result.shortBefore).toBe(short);
    expect(result.count).toBeGreaterThan(3);
    expect(result.drift).toBeLessThanOrEqual(1);
    if(short) {
      // * not at once, by the whole room, but on the way the room closes
      expect(Math.abs(result.aboveAtOnce)).toBeLessThanOrEqual(1);
      expect(Math.abs(result.aboveMoved - BUBBLE_HEIGHT * targets.length)).toBeLessThanOrEqual(1);
      expect(result.aboveStep).toBeLessThan(BUBBLE_HEIGHT * targets.length / 2);
    }
    expect(result.remaining).toBe(count - targets.length);
    expect(result.placeholders).toBe(0);
    expect(result.removed).toBe(0);
  });
}

// Two groups of one sender joined by the deletion of what stood between them: the message that is not first in its
// group any more loses its name, and of the two avatars one stays. Neither goes at once.
test('deleting what stands between two groups of one sender shows them joining', async({page}) => {
  await preparePopupSandbox(page, false);
  const result = await page.evaluate(async() => {
    const path = '/e2e/fixtures/bubbleDeletion.ts';
    const {mountBubbleDeletionHarness}: typeof import('./fixtures/bubbleDeletion') = await window.e2eImport(path);
    const {inner, remover, bubbles, elements, settle, destroy} = mountBubbleDeletionHarness([
      {fromId: 2},
      {fromId: 1, out: true},
      {fromId: 2},
      {fromId: 1, out: true},
      {fromId: 2}
    ]);
    await settle();

    const joined = elements[2];
    const name = joined.querySelector<HTMLElement>('.name');
    const avatars = inner.querySelectorAll('.bubbles-group-avatar').length;
    bubbles.deleteMessagesByIds(['1_2'] as any, true, true);
    // * another one joined while that is shown just joins
    let error: string;
    try {
      bubbles.deleteMessagesByIds(['1_4'] as any, true, true);
    } catch(err) {
      error = String(err);
    }
    const names = [...joined.querySelectorAll<HTMLElement>('.name')].filter((element) => element !== name);
    const going = [...remover.querySelectorAll<HTMLElement>('.bubbles-group-avatar')];
    const result = {
      avatars,
      firstAfter: joined.classList.contains('is-group-first'),
      // * its own name is hidden by the stylesheet as the bubble is not first in its group
      nameShown: getComputedStyle(name).display !== 'none',
      // * a picture of it goes, fading, in its place
      goingNames: names.filter((element) => getComputedStyle(element).display !== 'none' && element.getAnimations().length).length,
      // * the avatar of the group joined goes, fading, to the one that stays
      goingAvatars: going.filter((element) => element.parentElement.getAnimations().length).length,
      transition: !!(bubbles as any).bubbleTransitionPromise,
      error,
      remaining: inner.querySelectorAll('.bubble').length
    };
    destroy();
    return result;
  });

  expect(result.avatars).toBe(3);
  expect(result.firstAfter).toBe(false);
  expect(result.nameShown).toBe(false);
  expect(result.transition).toBe(true);
  expect(result.goingNames).toBe(1);
  expect(result.goingAvatars).toBe(1);
  expect(result.error).toBeUndefined();
  expect(result.remaining).toBe(3);
});
