import {createSignal, onCleanup} from 'solid-js';
import {bindActiveWindowListener, getAppWindow, onAppWindowChange} from '@helpers/appWindow';

/** Whether the window the app is in is seen: not a tab behind another, nor a window minimized. */
export default function useIsAppDocumentVisible() {
  const isVisible = () => !getAppWindow().document.hidden;
  const [visible, setVisible] = createSignal(isVisible());
  const update = () => setVisible(isVisible());
  onCleanup(bindActiveWindowListener((win) => win.document, 'visibilitychange', update));
  onCleanup(onAppWindowChange(update));
  return visible;
}
