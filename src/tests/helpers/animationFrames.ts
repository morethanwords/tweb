/**
 * Holds the frames `target` (the tab's window, by default) is asked for instead of running them: a test runs them
 * itself, `frames[i](time)`
 */
export function queueAnimationFrames(target: Window = window) {
  const frames: FrameRequestCallback[] = [];
  const request = vi.spyOn(target, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  return {frames, request};
}

/**
 * Draws the frames `target` was asked for so far and not called off, as its next frame would (at `time`, 0 by default);
 * `asked()` counts those still to draw
 */
export function drawnByHand(target: Window = window) {
  return byHand(target, 'requestAnimationFrame', 'cancelAnimationFrame');
}

/**
 * Runs the timers set on `target` so far and not cleared, as their time would; `asked()` counts those still to run
 */
export function timedByHand(target: Window = window) {
  return byHand(target, 'setTimeout', 'clearTimeout');
}

function byHand(
  target: Window,
  ask: 'requestAnimationFrame' | 'setTimeout',
  callOff: 'cancelAnimationFrame' | 'clearTimeout'
) {
  const asked = new Map<number, (time?: number) => void>();
  let lastId = 0;
  vi.spyOn(target, ask as 'setTimeout').mockImplementation(((callback: () => void) => (asked.set(++lastId, callback), lastId)) as any);
  vi.spyOn(target, callOff as 'clearTimeout').mockImplementation((id: number) => void asked.delete(id));
  const run = (time = 0) => {
    const callbacks = [...asked.values()];
    asked.clear();
    callbacks.forEach((callback) => callback(time));
  };
  run.asked = () => asked.size;
  return run;
}

/** The tab's next frame, whatever window the app is in */
export const tabFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
