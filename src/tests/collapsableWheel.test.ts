// @vitest-environment ./src/tests/domEnv.ts
import {createRoot} from 'solid-js';
import {useCollapsable} from '@hooks/useCollapsable';

// A wheel as Firefox dispatches it: the standard `deltaY` only. Chromium/WebKit additionally
// carry the legacy `wheelDeltaY` (roughly `-deltaY * 1.2`), which is what the hook used to read.
const wheel = (deltaY: number, withLegacyWheelDelta?: boolean) => {
  const event = new WheelEvent('wheel', {deltaY, bubbles: true, cancelable: true});
  if(withLegacyWheelDelta) {
    Object.defineProperty(event, 'wheelDeltaY', {value: -deltaY * 1.2});
  }

  return event;
};

const setup = () => {
  const listenWheelOn = document.createElement('div');
  const container = document.createElement('div');
  const scrollable = document.createElement('div');
  document.body.append(listenWheelOn, container, scrollable);

  let dispose: () => void;
  const collapsable = createRoot((_dispose) => {
    dispose = _dispose;
    return useCollapsable({
      scrollable: () => scrollable,
      container: () => container,
      listenWheelOn,
      disableHoverWhenFolded: true
    });
  });

  return {
    ...collapsable,
    listenWheelOn,
    scrollable,
    container,
    cleanup: () => {
      dispose();
      [listenWheelOn, container, scrollable].forEach((element) => element.remove());
    }
  };
};

describe('useCollapsable wheel direction', () => {
  test('unfolds on a standard wheel-up without the non-standard wheelDeltaY (Firefox)', () => {
    const {progress, STATE_FOLDED, STATE_UNFOLDED, listenWheelOn, cleanup} = setup();

    expect(progress()).toBe(STATE_FOLDED);
    listenWheelOn.dispatchEvent(wheel(-100));
    expect(progress()).toBe(STATE_UNFOLDED);

    cleanup();
  });

  test('still unfolds when the legacy wheelDeltaY is present (Chromium/WebKit)', () => {
    const {progress, STATE_FOLDED, STATE_UNFOLDED, listenWheelOn, cleanup} = setup();

    expect(progress()).toBe(STATE_FOLDED);
    listenWheelOn.dispatchEvent(wheel(-100, true));
    expect(progress()).toBe(STATE_UNFOLDED);

    cleanup();
  });

  test('folds back on a wheel-down', () => {
    const {progress, STATE_FOLDED, STATE_UNFOLDED, listenWheelOn, cleanup} = setup();

    listenWheelOn.dispatchEvent(wheel(-100));
    expect(progress()).toBe(STATE_UNFOLDED);

    listenWheelOn.dispatchEvent(wheel(100));
    expect(progress()).toBe(STATE_FOLDED);

    cleanup();
  });

  test('ignores momentum at the top but unfolds on a gentle new gesture after a pause', () => {
    vi.useFakeTimers();
    const {folded, listenWheelOn, scrollable, cleanup} = setup();
    try {
      scrollable.scrollTop = 150;
      for(const delta of [45, 38, 31, 24, 17, 11, 6, 3]) {
        if(listenWheelOn.dispatchEvent(wheel(-delta))) {
          scrollable.scrollTop = Math.max(0, scrollable.scrollTop - delta);
        }
        vi.advanceTimersByTime(16);
      }

      // A busy main thread can delay delivery of the last event of the same gesture.
      const tail = wheel(-1);
      vi.advanceTimersByTime(200);
      listenWheelOn.dispatchEvent(tail);
      expect(scrollable.scrollTop).toBe(0);
      expect(folded()).toBe(true);

      vi.advanceTimersByTime(3000);
      listenWheelOn.dispatchEvent(wheel(-5));
      expect(folded()).toBe(false);
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  test('starts folded and non-interactive, and a wheel-up gets it out of that state', () => {
    const {folded, listenWheelOn, container, cleanup} = setup();

    expect(folded()).toBe(true);
    expect(container.classList.contains('disable-hover')).toBe(true);

    listenWheelOn.dispatchEvent(wheel(-100));
    expect(folded()).toBe(false);

    cleanup();
  });
});
