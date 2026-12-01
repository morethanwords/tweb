// A page that has just started counts as idle (it does not set the user online by itself) until it is used. Being
// idle that way must still mean what it means later: what waits for the user's eyes waits once the window is not in
// use, and the first key pressed in the window is using it.

import {IdleController} from '@helpers/idleController';
import settled from '@/tests/helpers/settled';

const startPage = (windowInUse: boolean) => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(windowInUse);
  return new IdleController();
};

describe('idle controller: a page that has just started', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('in the window in use, it does not wait for a focus that never comes', async() => {
    const idle = startPage(true);
    expect(idle.isIdle).toBe(true);
    expect(await settled(idle.getFocusPromise())).toBe(true);
  });

  test('left before it was used, what waits for the user waits for the focus', async() => {
    const idle = startPage(true);
    window.dispatchEvent(new Event('blur'));
    expect(idle.isIdle).toBe(true);

    const waiting = idle.getFocusPromise();
    expect(await settled(waiting)).toBe(false);

    // * a second blur keeps what already waits
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
    expect(idle.isIdle).toBe(false);
    expect(await settled(waiting)).toBe(true);
  });

  test('in a window not in use, it waits for the focus', async() => {
    const idle = startPage(false);
    const waiting = idle.getFocusPromise();
    expect(await settled(waiting)).toBe(false);

    window.dispatchEvent(new Event('focus'));
    expect(await settled(waiting)).toBe(true);
  });

  test('the first key pressed in the window wakes it, and leaving it then counts', async() => {
    const idle = startPage(true);
    const onChange = vi.fn();
    idle.addEventListener('change', onChange);

    document.body.dispatchEvent(new KeyboardEvent('keydown', {key: '1', bubbles: true}));
    expect(idle.isIdle).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(false);

    window.dispatchEvent(new Event('blur'));
    expect(idle.isIdle).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(true);

    // * from here on the window's focus tells: a key pressed does not wake it a second time
    document.body.dispatchEvent(new KeyboardEvent('keydown', {key: '2', bubbles: true}));
    expect(idle.isIdle).toBe(true);
    window.dispatchEvent(new Event('focus'));
    expect(idle.isIdle).toBe(false);
  });
});
