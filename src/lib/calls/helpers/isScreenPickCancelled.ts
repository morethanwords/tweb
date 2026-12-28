/** Whether getDisplayMedia was rejected by the user closing the picker. A system that forbids capture (macOS) rejects with the same name, told apart only by Chrome's message. */
export default function isScreenPickCancelled(err: unknown) {
  const {name, message} = (err || {}) as Partial<DOMException>;
  return name === 'NotAllowedError' && !/system/i.test(message ?? '');
}
