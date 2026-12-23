export default function pressKey(target: EventTarget, key: string, init?: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', {...init, key, bubbles: true, cancelable: true});
  target.dispatchEvent(event);
  return event;
}
