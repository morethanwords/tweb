import {useAppSettings} from '@stores/appSettings';
import {IS_ANDROID, IS_APPLE, IS_MOBILE} from '@environment/userAgent';
import isImeKeyEvent from '@helpers/dom/isImeKeyEvent';
import isModKeyPressed from '@helpers/dom/isModKeyPressed';

/** Android has "Send by Enter" as its app does; an iPhone has none: ProseMirror gives it Enter without its Shift */
export const HAS_SEND_BY_ENTER = IS_MOBILE && IS_ANDROID;

/** What Enter does with a message: nothing but break the line on a phone, unless "Send by Enter" is on there */
export function getSendShortcut() {
  const [appSettings] = useAppSettings();
  if(IS_MOBILE) return HAS_SEND_BY_ENTER && appSettings.sendByEnterMobile ? 'enter' : 'none';
  return appSettings.sendShortcut;
}

/** For `enterKeyHint` of a field that sends on the shortcut: a phone's keyboard then draws Enter as Send */
export function getSendEnterKeyHint() {
  return IS_MOBILE && getSendShortcut() === 'enter' ? 'send' : '';
}

export default function isSendShortcutPressed(e: KeyboardEvent) {
  const sendShortcut = getSendShortcut();
  if(e.key === 'Enter' && sendShortcut !== 'none' && !isImeKeyEvent(e)) {
    if(sendShortcut === 'enter') {
      if(e.shiftKey || e.ctrlKey || e.metaKey) {
        return;
      }

      return true;
    } else {
      const secondaryKey = isModKeyPressed(e);
      if(e.shiftKey || (IS_APPLE ? e.ctrlKey : e.metaKey)) {
        return;
      }

      if(secondaryKey) {
        return true;
      }
    }
  }

  return false;
}

export function isNewLineShortcutPressed(e: KeyboardEvent) {
  const sendShortcut = getSendShortcut();
  if(e.key !== 'Enter' || sendShortcut === 'none' || isImeKeyEvent(e) || e.altKey) return false;

  if(sendShortcut === 'enter') {
    return e.shiftKey && !e.ctrlKey && !e.metaKey;
  }

  return !e.shiftKey && !e.ctrlKey && !e.metaKey;
}

const SEND_SHORTCUT_LEFT = Symbol('sendShortcutLeft');
type LeftSendShortcutEvent = KeyboardEvent & {[SEND_SHORTCUT_LEFT]?: true};

/**
 * A message field whose popup sends on the shortcut keeps its editor from breaking the line on it,
 * which prevents the event's default — so it marks the event for the popup to still send on
 * (`PopupElement`'s confirm-on-Enter) rather than read it as handled by someone else. A one-line
 * field marks its Enter for the same reason: it has no second line to take, and what the field
 * sits in (a popup's confirm) still acts on it.
 */
export function leaveSendShortcut(e: KeyboardEvent) {
  (e as LeftSendShortcutEvent)[SEND_SHORTCUT_LEFT] = true;
}

export function isSendShortcutLeft(e: KeyboardEvent) {
  return !!(e as LeftSendShortcutEvent)[SEND_SHORTCUT_LEFT];
}
