/*
 * What comes up by itself takes no press until it has been left alone for a moment: a press meanwhile — anywhere in
 * the window — starts the moment over, and once it is over the next press acts.
 */

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import createPressHold, {PRESS_HOLD_DURATION} from '@helpers/dom/pressHold';

const press = (type: 'pointerdown' | 'pointerup' | 'keydown' | 'keyup', pointerId = 1) => window.dispatchEvent(type.startsWith('key') ?
  new KeyboardEvent(type, {key: 'Enter', code: 'Enter'}) :
  Object.assign(new Event(type), {pointerId}));

describe('a press hold', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('takes a press only once the moment since it started is over', () => {
    const hold = createPressHold();
    expect(hold.take()).toBe(true);

    hold.start();
    vi.advanceTimersByTime(PRESS_HOLD_DURATION - 1);
    expect(hold.take()).toBe(false);
    // * the refused press started it over
    vi.advanceTimersByTime(PRESS_HOLD_DURATION - 1);
    expect(hold.held()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(hold.held()).toBe(false);
    expect(hold.take()).toBe(true);
    hold.dispose();
  });

  it('starts over when what is in full screen changes while it is up, and not once it is gone', () => {
    const hold = createPressHold();
    hold.start();
    vi.advanceTimersByTime(PRESS_HOLD_DURATION);
    expect(hold.held()).toBe(false);
    // * the browser leaves the full screen the surface came up over: only now is it seen
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(hold.take()).toBe(false);
    vi.advanceTimersByTime(PRESS_HOLD_DURATION);
    expect(hold.take()).toBe(true);

    hold.dispose();
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(hold.held()).toBe(false);
  });

  it('starts over at every press in the window while it holds, and at none after', () => {
    const hold = createPressHold();
    hold.start();
    for(let i = 0; i < 20; ++i) {
      vi.advanceTimersByTime(PRESS_HOLD_DURATION / 5);
      press(i % 2 ? 'keydown' : 'pointerdown');
    }

    expect(hold.held()).toBe(true);
    vi.advanceTimersByTime(PRESS_HOLD_DURATION);
    expect(hold.held()).toBe(false);

    press('pointerdown');
    press('keydown');
    expect(hold.held()).toBe(false);
    expect(hold.take()).toBe(true);
    hold.dispose();
  });

  it('starts over when a press that came while it held is let go, however long it was held down', () => {
    for(const [down, up] of [['pointerdown', 'pointerup'], ['keydown', 'keyup']] as const) {
      const hold = createPressHold();
      hold.start();
      vi.advanceTimersByTime(PRESS_HOLD_DURATION / 2);
      press(down);
      // * held down past the moment: its release would be a click or a key's press
      vi.advanceTimersByTime(PRESS_HOLD_DURATION * 3);
      expect(hold.held()).toBe(false);
      press(up);
      expect(hold.held(), up).toBe(true);
      expect(hold.take()).toBe(false);
      vi.advanceTimersByTime(PRESS_HOLD_DURATION);
      expect(hold.take()).toBe(true);
      hold.dispose();
    }
  });

  it('takes a press begun after the moment, though one of the same pointer was never let go', () => {
    const hold = createPressHold();
    hold.start();
    press('pointerdown');
    vi.advanceTimersByTime(PRESS_HOLD_DURATION);
    // * its release went elsewhere: the next one of that pointer is new
    press('pointerdown');
    press('pointerup');
    expect(hold.held()).toBe(false);
    expect(hold.take()).toBe(true);
    hold.dispose();
  });

  it('takes a key held down since it held, repeating after the moment, for the same press', () => {
    const hold = createPressHold();
    hold.start();
    press('keydown');
    // * the key starts repeating only after the moment is over
    vi.advanceTimersByTime(PRESS_HOLD_DURATION * 2);
    window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', code: 'Enter', repeat: true}));
    expect(hold.held()).toBe(true);
    expect(hold.take()).toBe(false);
    hold.dispose();
  });

  it('tells keys from pointers by the event, from whichever window it comes', () => {
    // * a window of its own (Document Picture-in-Picture) makes its events of its own classes
    const key = (type: string, code: string) => Object.assign(new Event(type), {code, repeat: false});
    const hold = createPressHold();
    hold.start();
    window.dispatchEvent(key('keydown', 'Space'));
    vi.advanceTimersByTime(PRESS_HOLD_DURATION * 2);
    // * another key goes down meanwhile, and the first one is let go: its release is no press of its own
    window.dispatchEvent(key('keydown', 'ShiftLeft'));
    window.dispatchEvent(key('keyup', 'Space'));
    expect(hold.take()).toBe(false);
    hold.dispose();
  });

  it('holds nothing once disposed', () => {
    const hold = createPressHold();
    hold.start();
    hold.dispose();
    expect(hold.take()).toBe(true);
    press('pointerdown');
    expect(hold.held()).toBe(false);
  });
});
