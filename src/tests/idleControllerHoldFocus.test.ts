// @vitest-environment ./src/tests/domEnv.ts
import {IdleController} from '@helpers/idleController';
import settled from '@/tests/helpers/settled';

describe('idle controller: the app held out of sight', () => {
  test('what waits for the user\'s eyes waits for every hold to go, and for the focus', async() => {
    const idle = new IdleController();
    idle.isIdle = false;
    expect(await settled(idle.getFocusPromise())).toBe(true);

    const releaseFirst = idle.holdFocus();
    const releaseSecond = idle.holdFocus();
    const waiting = idle.getFocusPromise();
    expect(await settled(waiting)).toBe(false);

    releaseFirst();
    releaseFirst();
    expect(await settled(waiting)).toBe(false);

    idle.isIdle = true;
    releaseSecond();
    expect(await settled(waiting)).toBe(false);

    idle.isIdle = false;
    expect(await settled(waiting)).toBe(true);
    expect(idle.isIdle, 'a hold is not being idle').toBe(false);
  });

  test('a wait begun before the hold, while the window was away, still waits for its release', async() => {
    const idle = new IdleController();
    idle.isIdle = true;
    const waiting = idle.getFocusPromise();
    const release = idle.holdFocus();

    idle.isIdle = false;
    expect(await settled(waiting), 'the focus came back while the app was held').toBe(false);

    release();
    expect(await settled(waiting)).toBe(true);
  });

  test('a lock lets go of who waits; who comes after waits for the focus still', async() => {
    const idle = new IdleController();
    // * the window may have the focus as it starts: it is left then
    idle.isIdle = false;
    idle.isIdle = true;
    const waiting = idle.getFocusPromise();
    expect(await settled(waiting)).toBe(false);
    idle.dropFocusWaits();
    expect(await settled(waiting)).toBe(true);

    const after = idle.getFocusPromise();
    expect(await settled(after)).toBe(false);
    idle.isIdle = false;
    expect(await settled(after)).toBe(true);
  });
});
