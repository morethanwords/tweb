import {setAppWindow} from '@helpers/appWindow';
import {drawnByHand} from '@/tests/helpers/animationFrames';

export function appendFrame() {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  return frame;
}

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

// Document PiP switches the app window before moving its DOM, in the same task.
export function moveAppWith(node: Node, win: Window) {
  setAppWindow(win);
  win.document.body.append(node);
}

export function leaveWindows() {
  setAppWindow(window);
  vi.restoreAllMocks();
  document.body.replaceChildren();
}
