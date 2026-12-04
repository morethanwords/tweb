// * Jolly Cobra's schedulers
import {NoneToVoidFunction} from '@types';

/*
export function throttleWithTickEnd<F extends AnyToVoidFunction>(fn: F) {
  return throttleWith(onTickEnd, fn);
}

export function throttleWithNow<F extends AnyToVoidFunction>(fn: F) {
  return throttleWith(runNow, fn);
}

export function onTickEnd(cb: NoneToVoidFunction) {
  Promise.resolve().then(cb);
}

function runNow(fn: NoneToVoidFunction) {
  fn();
} */

/**
 * Callbacks batched into one frame are unrelated to each other, so one of them throwing must not
 * cancel the rest: `fastRafPromise` resolves from a callback queued in here, and dropping that
 * resolve leaves its cached promise pending forever — every later `fastRafPromise()` then returns
 * the same dead promise and silently parks whatever awaits it for the lifetime of the tab.
 */
function runFastRafCallback(callback: NoneToVoidFunction) {
  try {
    callback();
  } catch(err) {
    console.error('fastRaf callback error:', err);
  }
}

/**
 * The window the app is in (`setAppWindow`), whose frames the app's own are drawn in: a Document PiP window the app is in
 * goes on drawing while the tab under it is hidden and draws none. `undefined` is the tab's own
 */
let framesWindow: Window;
/** A frame asked for by `appFrame`, and the request it is waiting for now: whose `cancel` calls that request off */
type AskedFrame = {callback: FrameRequestCallback, request?: {cancel?: () => void}};
/** The frames asked for by `appFrame` still to come */
const askedFrames = new Set<AskedFrame>();

/** A frame of `win`, and the way to call it off there */
export function windowFrame(win: Window, callback: FrameRequestCallback): () => void {
  const id = win.requestAnimationFrame(callback);
  return () => win.cancelAnimationFrame(id);
}

function requestFrame(asked: AskedFrame) {
  const request: AskedFrame['request'] = asked.request = {};
  request.cancel = windowFrame(framesWindow || window, (time) => {
    if(asked.request !== request) return; // * asked of a window the app has left since, or called off
    asked.request = undefined;
    askedFrames.delete(asked);
    asked.callback(time);
  });
}

/**
 * `callback` in a frame of the window the app is in, asked again of the window it goes to while it waits: a frame asked of
 * the window it has left may never come (a tab going behind a Document PiP window, a PiP window closing). The function it
 * gives calls it off
 */
export function appFrame(callback: FrameRequestCallback): () => void {
  const asked: AskedFrame = {callback};
  askedFrames.add(asked);
  requestFrame(asked);
  return () => {
    const {request} = asked;
    if(!askedFrames.delete(asked)) return;
    asked.request = undefined;
    request.cancel?.();
  };
}

/** Draws the app's frames in those of `win` from now on, the frames waiting for one included */
export function setFramesWindow(win: Window) {
  framesWindow = win === window ? undefined : win;
  [...askedFrames].forEach((asked) => {
    try {
      asked.request?.cancel?.();
    } catch{}
    requestFrame(asked);
  });
}

/**
 * The window `node` stands in: the tab's, or a Document PiP window's while the app's DOM is there. One in no window yet
 * (made, not put in) goes where the app is
 */
export function nodeWindow(node: Node) {
  return (node?.isConnected && node.ownerDocument?.defaultView) || framesWindow || window;
}

let fastRafCallbacks: NoneToVoidFunction[] | undefined;
function drawFastRaf() {
  const currentCallbacks = fastRafCallbacks!;
  fastRafCallbacks = undefined;
  currentCallbacks.forEach(runFastRafCallback);
}

export function fastRaf(callback: NoneToVoidFunction) {
  if(!fastRafCallbacks) {
    fastRafCallbacks = [callback];
    appFrame(drawFastRaf);
  } else {
    fastRafCallbacks.push(callback);
  }
}

let fastRafConventionalCallbacks: NoneToVoidFunction[] | undefined, processing = false;
function drawFastRafConventional() {
  processing = true;
  // same reasoning as above, plus a throw escaping here would leave the queue non-empty and
  // `processing` stuck true, degrading every later call to synchronous execution for good
  for(let i = 0; i < fastRafConventionalCallbacks.length; ++i) {
    runFastRafCallback(fastRafConventionalCallbacks[i]);
  }

  fastRafConventionalCallbacks = undefined;
  processing = false;
}

export function fastRafConventional(callback: NoneToVoidFunction) {
  if(!fastRafConventionalCallbacks) {
    fastRafConventionalCallbacks = [callback];
    appFrame(drawFastRafConventional);
  } else if(processing) {
    callback();
  } else {
    fastRafConventionalCallbacks.push(callback);
  }
}

let rafPromise: Promise<void>;
export function fastRafPromise() {
  if(rafPromise) return rafPromise;

  rafPromise = new Promise<void>((resolve) => fastRaf(() => resolve()));
  rafPromise.then(() => {
    rafPromise = undefined;
  });

  return rafPromise;
}

export function doubleRaf() {
  return new Promise<void>((resolve) => {
    fastRaf(() => {
      fastRaf(resolve);
    });
  });
}

/**
 * A frame of the window `node` stands in, and the way to call it off. The app's DOM moves into a Document PiP window and
 * back: a frame asked of the tab while that is in the background may never come
 */
export function nodeFrame(node: Node, callback: FrameRequestCallback) {
  return windowFrame(nodeWindow(node), callback);
}
