// @refresh skip: it wraps the window's own functions, and would wrap its wrappers
import {IS_PREVIEW, IS_SANDBOX_PAGE} from '@config/debug';

// Under the preview flag a frame is asked of both the browser and a timer, and whichever comes first runs it: a backgrounded preview tab gets throttled or paused rAF, which would leave the boot (rAF-gated) blank. A painting tab keeps the browser's frames; one that has not painted gets ~16 ms timer frames. Imported first by src/index.ts; production folds the branch away.
if((IS_PREVIEW || IS_SANDBOX_PAGE) && typeof window !== 'undefined') {
  const FRAME_MS = 1000 / 60;
  // a tab whose last frame came longer ago than this is taken for one that does not paint
  const STALL_MS = 100;
  const requestFrame = window.requestAnimationFrame.bind(window);
  const cancelFrame = window.cancelAnimationFrame.bind(window);
  const pending = new Map<number, {frame: number, timer: number}>();
  let lastFrameAt = -Infinity, lastId = 0;

  const settle = (id: number) => {
    const request = pending.get(id);
    if(!request) return false;
    pending.delete(id);
    cancelFrame(request.frame);
    window.clearTimeout(request.timer);
    return true;
  };

  window.requestAnimationFrame = (callback: FrameRequestCallback) => {
    const id = ++lastId;
    const painting = performance.now() - lastFrameAt < STALL_MS;
    pending.set(id, {
      frame: requestFrame((now) => {
        lastFrameAt = performance.now();
        if(settle(id)) callback(now);
      }),
      timer: window.setTimeout(() => {
        if(settle(id)) callback(performance.now());
      }, painting ? STALL_MS : FRAME_MS)
    });
    return id;
  };

  window.cancelAnimationFrame = (id: number) => {
    settle(id);
  };
}
