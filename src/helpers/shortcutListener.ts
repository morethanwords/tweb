import {bindActiveWindowListener} from '@helpers/appWindow';
import {IS_APPLE} from '@environment/userAgent';
import isModKeyPressed from '@helpers/dom/isModKeyPressed';

const positionKeyRegexp = /^key[a-zA-Z]$/i;
const latinLetterRegexp = /^[a-z]$/i;
// * a Thai key types a vowel sign, an Arabic one two letters; the Turkish ı is Latin, but no letter of a shortcut
const nonLatinLetterRegexp = /^(?:ı|(?:(?!\p{Script=Latin})[\p{L}\p{M}])+)$/u;

export function matchNonMetaKey(event: KeyboardEvent, key: string) {
  if(positionKeyRegexp.test(key)) return event.code.toLowerCase() === key.toLowerCase();

  if(event.key.toLowerCase() === key.toLowerCase()) return true;

  // * a non-Latin layout (Cyrillic, Greek, Hebrew…) types its own letter: Ctrl+F gives 'а' on a Russian one,
  // * so the letter is read from the key's place, as the browser's own shortcuts do. A Latin layout
  // * (Dvorak, AZERTY) keeps matching by the letter it types, and a letter that AltGr or the Mac's Option
  // * typed is text being entered, not a shortcut
  return latinLetterRegexp.test(key) &&
    nonLatinLetterRegexp.test(event.key) &&
    !event.getModifierState('AltGraph') &&
    !(IS_APPLE && event.altKey) &&
    event.code.toLowerCase() === 'key' + key.toLowerCase();
}

function matchComboKey(event: KeyboardEvent, key: string) {
  return (
    // * the app's own modifier: Cmd on a Mac, where Ctrl with a letter edits the text it is typed in (Ctrl+F moves
    // * the caret forward, Ctrl+Y yanks), and Ctrl elsewhere
    (key === 'mod' && isModKeyPressed(event)) ||
    (key === 'ctrl' && event.ctrlKey) ||
    (key === 'shift' && event.shiftKey) ||
    (key === 'alt' && event.altKey) ||
    (key === 'meta' && event.metaKey) ||
    (key === 'anymeta' && (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey)) ||
    matchNonMetaKey(event, key)
  );
}

/**
 * One more modifier makes another shortcut, often the browser's or the system's (Ctrl+Cmd+F, the full screen on a Mac).
 * Shift counts with a letter only: a French keyboard types its digits with it
 */
function hasExtraModifier(event: KeyboardEvent, keys: string[]) {
  const has = (key: string) => keys.includes(key);
  const main = keys[keys.length - 1];
  return (event.ctrlKey && !has('ctrl') && (IS_APPLE || !has('mod'))) ||
    (event.metaKey && !has('meta') && (!IS_APPLE || !has('mod'))) ||
    (event.altKey && !has('alt')) ||
    (event.shiftKey && !has('shift') && (positionKeyRegexp.test(main) || latinLetterRegexp.test(main)));
}

export function addShortcutListener(combos: string[], callback: (combo: string, event: KeyboardEvent) => void, preventByDefault = true) {
  const listener = (event: KeyboardEvent) => {
    const pairs = combos
    .map((combo) => [combo, combo.toLowerCase().split('+')] as const)
    .sort((a, b) => b[1].length - a[1].length);

    for(const [combo, keys] of pairs) {
      const isComboMatched = keys.every((key) => matchComboKey(event, key)) && !hasExtraModifier(event, keys);

      if(isComboMatched) {
        preventByDefault && event.preventDefault();
        callback(combo, event);
        break;
      }
    }
  };

  // Follow the active app window so shortcuts keep firing when the client is popped into a Document
  // PiP window (its key events fire on the PiP document, not the tab's).
  return bindActiveWindowListener((w) => w.document, 'keydown', listener);
}
