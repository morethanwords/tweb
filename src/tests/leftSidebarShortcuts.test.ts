import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import addLeftSidebarShortcuts from '@components/sidebarLeft/shortcuts';
import focusInput from '@helpers/dom/focusInput';
import pressKey from '@/tests/helpers/pressKey';
import {setAppWindow} from '@helpers/appWindow';

let state: {popup: boolean, saved: boolean};
const handlers = {
  isPopupOpen: () => state.popup,
  openSearch: vi.fn(),
  isSavedMessagesOpen: () => state.saved,
  openSavedMessages: vi.fn(() => state.saved = true)
};

let remove: () => void;
beforeEach(() => {
  state = {popup: false, saved: false};
  vi.clearAllMocks();
  remove = addLeftSidebarShortcuts(handlers);
});
afterEach(() => remove());

// * a keydown as the browser reports it: whether the app took it (the browser does nothing then)
const keyDown = ({key, ...init}: KeyboardEventInit, target: EventTarget = document) => pressKey(target, key, init).defaultPrevented;
const keyUp = (init: KeyboardEventInit) => document.dispatchEvent(new KeyboardEvent('keyup', {...init, bubbles: true}));

const CTRL_F = {key: 'f', code: 'KeyF', ctrlKey: true};
const CTRL_0 = {key: '0', code: 'Digit0', ctrlKey: true};
// * a keyboard that reports no physical key (event.code), as a virtual one
const CTRL_0_NO_CODE = {...CTRL_0, code: ''};

describe('the left column\'s keys', () => {
  test('Ctrl+F opens the search, and the browser\'s own find does not', () => {
    expect(keyDown(CTRL_F)).toBe(true);
    expect(handlers.openSearch).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['in Saved Messages', 'saved'],
    ['over a popup', 'popup']
  ] as const)('%s Ctrl+0 is left to the browser: it resets the zoom', (_, where) => {
    state[where] = true;
    expect(keyDown(CTRL_0)).toBe(false);
    expect(handlers.openSavedMessages).not.toHaveBeenCalled();
  });
});

// * a press of the keys is the app's or the browser's from the first of its keydowns that matches, its repeats with it
describe('a press', () => {
  // * held, with nothing else or with another key tapped meanwhile: its repeats are kept from the browser, and a new
  // * press there is the browser's
  // * a keyboard that reports no physical key (`code`) goes by the character
  const SHIFT = {key: 'Shift', code: 'ShiftLeft', ctrlKey: true, shiftKey: true};
  test.each([
    ['nothing else', undefined, CTRL_0],
    ['Shift', SHIFT, CTRL_0],
    ['another key', {key: 'x', code: 'KeyX', ctrlKey: true}, CTRL_0],
    ['the keypad\'s 0', {...CTRL_0, code: 'Numpad0'}, CTRL_0],
    ['Shift, no key reported', {...SHIFT, code: ''}, CTRL_0_NO_CODE],
    ['the keypad\'s 0, no key reported', {...CTRL_0_NO_CODE, location: KeyboardEvent.DOM_KEY_LOCATION_NUMPAD}, CTRL_0_NO_CODE],
    ['another key, no key named', {key: 'a', code: 'Unidentified', ctrlKey: true}, {...CTRL_0, code: 'Unidentified'}]
  ])('Ctrl+0 opens Saved Messages, and its repeats go with it, %s tapped meanwhile', (_, other: KeyboardEventInit, press) => {
    expect(keyDown(press)).toBe(true);
    if(other) {
      keyDown(other);
      keyUp(other);
    }

    expect(keyDown({...press, repeat: true})).toBe(true);
    expect(keyDown(press)).toBe(false);
    expect(handlers.openSavedMessages).toHaveBeenCalledTimes(1);
  });

  // * the chat hands a copy of a press to the composer (to type it there) before the press itself comes here: the copy
  // * opening Saved Messages would leave the press to find them open, and reset the zoom
  test('Ctrl+0 handed to the composer first is the press\'s to decide', () => {
    const composer = document.createElement('div');
    composer.contentEditable = 'true';
    document.body.append(composer);
    const handOn = (event: KeyboardEvent) => event.target === document.body && focusInput(composer, event);
    document.body.addEventListener('keydown', handOn);
    try {
      expect(keyDown(CTRL_0, document.body)).toBe(true);
      expect(handlers.openSavedMessages).toHaveBeenCalledTimes(1);
    } finally {
      document.body.removeEventListener('keydown', handOn);
      composer.remove();
    }
  });

  // * over a popup Ctrl+F is left to the browser: it finds in the page. Then F held, the popup closed, and Ctrl: the first
  // * keydown that matches is a repeat of F, and it decides, not the press before it
  test('a press whose first matching keydown is a repeat is decided by it', () => {
    state.popup = true;
    expect(keyDown(CTRL_F)).toBe(false);
    expect(handlers.openSearch).not.toHaveBeenCalled();
    state.popup = false;
    keyDown({key: 'f', code: 'KeyF'});
    expect(keyDown({...CTRL_F, repeat: true})).toBe(true);
    expect(handlers.openSearch).toHaveBeenCalledTimes(1);
  });

  // * its key let go of, or the window losing the keyboard while it is held: a later press, though the first of its
  // * keydowns here is a repeat (held from elsewhere), is decided anew
  test.each([
    ['its key let go of', () => keyUp(CTRL_0)],
    ['the window losing the keyboard', () => window.dispatchEvent(new Event('blur'))],
    // * Document PiP closed with the key held: its blur is not heard
    ['the app moving to another window and back', () => {
      const frame = document.createElement('iframe');
      document.body.append(frame);
      setAppWindow(frame.contentWindow);
      setAppWindow(window);
      frame.remove();
    }]
  ])('a press ends with %s', (_, end) => {
    state.saved = true;
    expect(keyDown(CTRL_0)).toBe(false);
    end();
    state.saved = false;
    expect(keyDown({...CTRL_0, repeat: true})).toBe(true);
    expect(handlers.openSavedMessages).toHaveBeenCalledTimes(1);
  });

  // * where no key is reported, the character goes either case: Shift let go of while Ctrl+Shift+F is held
  test('a press of no reported key goes on through Shift let go of', () => {
    expect(keyDown({key: 'F', code: '', ctrlKey: true, shiftKey: true})).toBe(true);
    state.popup = true;
    keyUp({key: 'Shift', code: '', ctrlKey: true});
    expect(keyDown({key: 'f', code: '', ctrlKey: true, repeat: true})).toBe(true);
    expect(handlers.openSearch).toHaveBeenCalledTimes(1);
  });

  // * Firefox on a Mac does not report 0 let go while Cmd is held: a second tap is a press of its own still
  test('a second Cmd+0 with Cmd held in Saved Messages is the browser\'s', () => {
    const CMD_0 = {key: '0', code: 'Digit0', metaKey: true};
    expect(keyDown(CMD_0)).toBe(true);
    expect(keyDown(CMD_0)).toBe(false);
  });
});
