import {addShortcutListener} from '@helpers/shortcutListener';
import {bindActiveWindowListener, onAppWindowChange} from '@helpers/appWindow';
import ListenerSetter from '@helpers/listenerSetter';

// * the key a keyboard event is of: where the keyboard reports no physical key (`code` empty, or `Unidentified`, which
// * names none), the character it gives, of either case (Shift let go of while F is held), and where it is (the
// * keypad's 0 beside the top row's)
const keyOf = (event: KeyboardEvent) => event.code && event.code !== 'Unidentified' ?
  event.code :
  event.key.toLowerCase() + ':' + event.location;

/**
 * The left column's keys: Ctrl+F (Cmd+F, Alt+F) opens the search, Ctrl+0 (Cmd+0) Saved Messages. A key is the app's
 * only when it does something with it: over a popup Ctrl+F finds in the page, and in Saved Messages Ctrl+0 resets
 * the zoom, as the browser has them. Returns what removes them
 */
export default function addLeftSidebarShortcuts(handlers: {
  isPopupOpen: () => boolean,
  openSearch: () => void,
  isSavedMessagesOpen: () => boolean,
  openSavedMessages: () => void
}) {
  const listenerSetter = new ListenerSetter();
  // * a press of a key (keyOf) is the app's or the browser's as the first of its keydowns that matches says, and
  // * the rest go with it: Ctrl+0 held opens Saved Messages, and its repeats, finding them open, do not reset the zoom;
  // * nor does the press itself after the copy of it the chat hands to the composer (focusInput) has opened them. The
  // * key going down again begins a new press (F held, then Ctrl: the repeat of F that matches decides); other keys -
  // * modifiers, the keypad's 0 beside the top row's - going down meanwhile leave it be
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
  // * first, before the press reaches anything that could act on it
  listenerSetter.addCleanup(bindActiveWindowListener((w) => w, 'keydown', (event) => {
    if(!event.repeat) forget(keyOf(event));
  }, {capture: true}));
  // * a press also ends with its key let go of (Firefox on a Mac does not say so for 0 with Cmd held: the keydown above
  // * does), and with the window losing the keyboard - the key may go on being held elsewhere, or the app move into
  // * Document PiP
  listenerSetter.addCleanup(bindActiveWindowListener((w) => w, 'keyup', (event) => forget(keyOf(event)), {capture: true}));
  listenerSetter.addCleanup(bindActiveWindowListener((w) => w, 'blur', forgetAll));
  // * the window it was in left without a blur seen (Document PiP closed with the key held)
  listenerSetter.addCleanup(onAppWindowChange(forgetAll));

  return () => listenerSetter.removeAll();
}
