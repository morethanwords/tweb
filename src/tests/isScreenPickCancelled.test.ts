import isScreenPickCancelled from '@lib/calls/helpers/isScreenPickCancelled';

test('only the picker closed by the user is a cancellation', () => {
  expect(isScreenPickCancelled(new DOMException('Permission denied', 'NotAllowedError'))).toBe(true);
  expect(isScreenPickCancelled(new DOMException('Permission denied by system', 'NotAllowedError'))).toBe(false);
  expect(isScreenPickCancelled(new DOMException('Could not start video source', 'NotReadableError'))).toBe(false);
  expect(isScreenPickCancelled(undefined)).toBe(false);
});
