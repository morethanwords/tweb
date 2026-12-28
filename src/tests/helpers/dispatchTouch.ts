/** A touch of one finger; the browser lets nobody cancel the one it takes away */
export default function dispatchTouch(target: EventTarget, type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', x: number) {
  const point = {clientX: x, clientY: 0, target};
  const ended = type === 'touchend' || type === 'touchcancel';
  const event = new Event(type, {bubbles: true, cancelable: type !== 'touchcancel'});
  Object.assign(event, {touches: ended ? [] : [point], changedTouches: [point]});
  target.dispatchEvent(event);
}
