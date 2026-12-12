import {addShortcutListener} from '@helpers/shortcutListener';
import {bindActiveWindowListener, onAppWindowChange} from '@helpers/appWindow';
import ListenerSetter from '@helpers/listenerSetter';

const keyOf = (event: KeyboardEvent) => event.code && event.code !== 'Unidentified' ?
  event.code :
  event.key.toLowerCase() + ':' + event.location;

export default function addLeftSidebarShortcuts(handlers: {
  isPopupOpen: () => boolean,
  openSearch: () => void,
  isSavedMessagesOpen: () => boolean,
  openSavedMessages: () => void
}) {
  const listenerSetter = new ListenerSetter();
  // the first keydown of a press that matches decides it for the whole press: its repeats, and the copy the chat hands to the composer (focusInput), must not reset the zoom after Ctrl+0 opened Saved Messages
  const presses: Map<string, boolean>[] = [];
  const addKeys = (combos: string[], act: () => void, isDone?: () => boolean) => {
    const isAppPress = new Map<string, boolean>();
    presses.push(isAppPress);
    listenerSetter.addCleanup(addShortcutListener(combos, (_, event) => {
      const acts = !handlers.isPopupOpen() && !isDone?.();
      const key = keyOf(event);
      if(!isAppPress.has(key)) isAppPress.set(key, acts);
      if(!isAppPress.get(key)) return;
      event.preventDefault();
      if(acts) act();
    }, false));
  };

  addKeys(['mod+f', 'alt+f', 'meta+f'], handlers.openSearch);
  addKeys(['mod+0', 'meta+0'], handlers.openSavedMessages, handlers.isSavedMessagesOpen);
  const forget = (key: string) => presses.forEach((isAppPress) => isAppPress.delete(key));
  const forgetAll = () => presses.forEach((isAppPress) => isAppPress.clear());
  listenerSetter.addCleanup(bindActiveWindowListener((w) => w, 'keydown', (event) => {
    if(!event.repeat) forget(keyOf(event));
  }, {capture: true}));
  // Firefox on a Mac sends no keyup for 0 with Cmd held, so the keydown above ends that press; so does the window losing the keyboard (the key may be held elsewhere, or the app move into Document PiP)
  listenerSetter.addCleanup(bindActiveWindowListener((w) => w, 'keyup', (event) => forget(keyOf(event)), {capture: true}));
  listenerSetter.addCleanup(bindActiveWindowListener((w) => w, 'blur', forgetAll));
  // The Document PiP window can close with a key held and no blur event. Clear its tracked presses when the active window changes.
  listenerSetter.addCleanup(onAppWindowChange(forgetAll));

  return () => listenerSetter.removeAll();
}
