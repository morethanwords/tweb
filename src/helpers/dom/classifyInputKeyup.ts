/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

export type InputKeyupAction = 'skip' | 'content-handled' | 'caret-move';

const CARET_MOVE_KEYS = new Set<string>([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown'
]);

const CONTENT_EDIT_KEYS = new Set<string>([
  'Backspace',
  'Delete',
  'Enter'
]);

export default function classifyInputKeyup(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): InputKeyupAction {
  const key = e.key;

  // * Caret-navigation keys move the caret without an `input` event, even with a modifier held (Cmd/Option/Ctrl + arrow): checked before the modifier-combo guard.
  if(CARET_MOVE_KEYS.has(key)) {
    return 'caret-move';
  }

  // * A modifier combo is a shortcut, not text entry; markdown shortcuts emit their own input event.
  if(e.ctrlKey || e.metaKey || e.altKey) {
    return 'skip';
  }

  // The input event precedes keyup for text edits, so autocomplete has already been checked when this returns content-handled.
  if(key && Array.from(key).length === 1) {
    return 'content-handled';
  }

  if(CONTENT_EDIT_KEYS.has(key)) {
    return 'content-handled';
  }

  return 'skip';
}
