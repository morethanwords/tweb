import {setAppWindow} from '@helpers/appWindow';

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
