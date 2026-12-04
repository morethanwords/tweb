/**
 * A key pressed on `target`: a keydown that bubbles and can be cancelled, returned to tell whether it was. `init` adds
 * the rest of the press (its `code`, the modifiers held).
 */
export default function pressKey(target: EventTarget, key: string, init?: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', {...init, key, bubbles: true, cancelable: true});
  target.dispatchEvent(event);
  return event;
}
