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
