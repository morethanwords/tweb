import isTargetAnInput from '@helpers/dom/isTargetAnInput';

/** Controls whose keys must not be redirected into a chat or story composer. */
export default function isKeyboardControl(element: HTMLElement) {
  // `[role="link"]` sits next to `a[href]` on purpose: an element that stands in
  // for a link has to be treated like one, or its keys get redirected into the
  // composer while a native link's do not.
  return !!element.closest('button, a[href], select, input[type="checkbox"], input[type="radio"], input[type="range"], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="checkbox"], [role="radio"], [role="slider"]');
}

/** Keys a composer that takes what is typed anywhere (a chat's, a story's) leaves where they are: a
 * bare Control or Meta, which begins a shortcut, and copying (Ctrl+C, Cmd+C, and Ctrl+Insert on
 * Windows and Linux), which copies what is selected on the page — focusing the field first would
 * drop that selection. */
export function keepsKeyFromComposer(event: KeyboardEvent) {
  return event.key === 'Control' || event.key === 'Meta' ||
    (event.code === 'KeyC' && (event.ctrlKey || event.metaKey)) ||
    (event.key === 'Insert' && event.ctrlKey);
}

/** A key that changes what other keys do and does nothing by itself: Shift, Control, Alt, Meta, Caps Lock. */
export function isModifierKey(event: KeyboardEvent) {
  return ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key);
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
