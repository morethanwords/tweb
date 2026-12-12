import type {Mock} from 'vitest';

export default function dispatchedEvents(dispatchEvent: Mock, name: string) {
  return dispatchEvent.mock.calls.filter(([event]) => event === name).map(([, payload]) => payload);
}
