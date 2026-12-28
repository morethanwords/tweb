import isTargetAnInput from '@helpers/dom/isTargetAnInput';
import {matchNonMetaKey} from '@helpers/shortcutListener';

export default function isKeyboardControl(element: HTMLElement) {
  // `[role="link"]` sits next to `a[href]` on purpose: an element that stands in
  // for a link has to be treated like one, or its keys get redirected into the
  // composer while a native link's do not.
  return !!element.closest('button, a[href], select, input[type="checkbox"], input[type="radio"], input[type="range"], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="checkbox"], [role="radio"], [role="slider"]');
}

/** Keys a composer that takes what is typed anywhere (a chat's, a story's) leaves where they are: a
 * modifier on its own, and copying (Ctrl+C, Cmd+C, and Ctrl+Insert on
 * Windows and Linux), which copies what is selected on the page — focusing the field first would
 * drop that selection. Shift is not left: it begins typing, and the Enter that follows it has to find the field
 * focused — handed over from the page, it breaks the line twice, once as the copy the field gets and once by itself. */
export function keepsKeyFromComposer(event: KeyboardEvent) {
  return (isModifierKey(event) && event.key !== 'Shift') ||
    ((event.ctrlKey || event.metaKey) && matchNonMetaKey(event, 'c')) ||
    (event.key === 'Insert' && event.ctrlKey);
}

export function isModifierKey(event: KeyboardEvent) {
  return ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key);
}

/** Keys the control or the field that has the focus is operated with, or left by */
export function isKeyOfFocusedControl(event: KeyboardEvent) {
  const target = event.target as HTMLElement;
  if(!isKeyboardControl(target) && !isTargetAnInput(target)) return false;
  return event.key === 'Enter' ||
    (!event.altKey && (['Tab', 'Shift', ' '].includes(event.key) || event.key.startsWith('Arrow')));
}

export function shouldPreserveKeyboardFocus(event: KeyboardEvent) {
  const target = event.target as HTMLElement;
  return event.defaultPrevented || event.isComposing ||
    event.key === 'Tab' || event.key === 'ContextMenu' || isModifierKey(event) ||
    /^F\d+$/.test(event.key) || isKeyboardControl(target) ||
    (!event.altKey && !event.ctrlKey && !event.metaKey &&
      ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key) &&
      !isTargetAnInput(target) && target.matches('.scrollable, [role="region"]') && target.tabIndex >= 0);
}
