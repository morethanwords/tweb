// @vitest-environment ./src/tests/domEnv.ts
vi.mock('@environment/touchSupport', () => ({default: true}));

import SwipeHandler from '@components/swipeHandler';
import cancelImageEvents from '@helpers/dom/cancelImageEvents';
import touch from '@/tests/helpers/dispatchTouch';

afterEach(() => {
  document.body.replaceChildren();
});

test('a swipe taken away by the system ends, and the next touch is counted from where it began', () => {
  const element = document.body.appendChild(document.createElement('div'));
  const onReset = vi.fn(), distances: number[] = [];
  const handler = new SwipeHandler({element, onReset, onSwipe: (xDiff) => void distances.push(xDiff)});
  touch(element, 'touchstart', 100);
  touch(element, 'touchmove', 70);
  touch(element, 'touchcancel', 70);
  expect(onReset).toHaveBeenCalledTimes(1);

  touch(element, 'touchstart', 300);
  touch(element, 'touchmove', 290);
  touch(element, 'touchend', 290);
  expect(distances).toEqual([-30, -10]);
  expect(onReset).toHaveBeenCalledTimes(2);
  handler.removeListeners();
});

test('the browser does not drag rows that are links while they are selected or ordered', () => {
  cancelImageEvents();
  document.body.innerHTML = `
    <a class="chatlist-chat" href="#1"></a>
    <div class="search-super is-selecting"><a class="search-super-item" href="#2"></a></div>
    <div class="search-super"><a class="search-super-item" href="#3"></a></div>
  `;
  const dragged = [...document.querySelectorAll('a')].map((element) =>
    element.dispatchEvent(new Event('dragstart', {bubbles: true, cancelable: true}))
  );
  expect(dragged).toEqual([false, false, true]);
});
