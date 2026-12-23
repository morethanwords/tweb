import {NoneToVoidFunction} from '@types';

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
type AskedFrame = {callback: FrameRequestCallback, request?: {cancel?: () => void}};
const askedFrames = new Set<AskedFrame>();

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

export function setFramesWindow(win: Window) {
  framesWindow = win === window ? undefined : win;
  [...askedFrames].forEach((asked) => {
    try {
      asked.request?.cancel?.();
    } catch{}
    requestFrame(asked);
  });
}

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

export function nodeFrame(node: Node, callback: FrameRequestCallback) {
  return windowFrame(nodeWindow(node), callback);
}
