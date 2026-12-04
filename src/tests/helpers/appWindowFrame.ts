import {setAppWindow} from '@helpers/appWindow';

/**
 * Runs `callback` with the client in another window, as in a Document PiP window: an iframe's window is the app's while
 * it runs, and the tab's is again after.
 */
export default function withAppInFrame(callback: (win: Window) => void) {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  try {
    setAppWindow(frame.contentWindow);
    callback(frame.contentWindow);
  } finally {
    setAppWindow(window);
    frame.remove();
  }
}
