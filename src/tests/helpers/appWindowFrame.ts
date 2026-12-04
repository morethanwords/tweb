import {setAppWindow} from '@helpers/appWindow';
import {drawnByHand} from '@/tests/helpers/animationFrames';

/** An iframe in the tab's document, whose window stands in for another window of the app (a Document PiP window) */
export function appendFrame() {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  return frame;
}

/**
 * Runs `callback` with the client in another window, as in a Document PiP window: an iframe's window is the app's while
 * it runs, and the tab's is again after.
 */
export default function withAppInFrame(callback: (win: Window) => void) {
  const frame = appendFrame();
  try {
    setAppWindow(frame.contentWindow);
    callback(frame.contentWindow);
  } finally {
    setAppWindow(window);
    frame.remove();
  }
}

/**
 * The tab and another window of the app (a Document PiP window), each run by hand — `byHand` says what of theirs, their
 * frames by default — and a node in either. `leaveWindows` after the test puts everything back
 */
export function tabAndWindow(nodeIn: 'tab' | 'other' = 'tab', byHand = drawnByHand) {
  const other = appendFrame().contentWindow;
  const windows = {tab: window, other};
  const run = {tab: byHand(), other: byHand(other)};
  const node = windows[nodeIn].document.createElement('div');
  windows[nodeIn].document.body.append(node);
  return {windows, run, node};
}

/** The app moved to `win`, as into a Document PiP window or back, with `node` put in its document after it */
export function moveAppWith(node: Node, win: Window) {
  setAppWindow(win);
  win.document.body.append(node);
}

/** The app back in the tab, and the mocks and the tab's document as they were */
export function leaveWindows() {
  setAppWindow(window);
  vi.restoreAllMocks();
  document.body.replaceChildren();
}
