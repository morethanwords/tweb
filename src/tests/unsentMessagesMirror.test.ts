// @vitest-environment ./src/tests/domEnv.ts
import apiManagerProxy from '@lib/apiManagerProxy';

// * the proxy asks for its crypto worker as it is made, on import
vi.hoisted(() => {
  vi.stubGlobal('fetch', () => new Promise(() => {}));
});

const messages = (...storage: any[]) => ({'1_history': Object.fromEntries(storage.map((message, idx) => [idx, message]))});
const sent = {_: 'message', message: 'sent'};
const pending = {_: 'message', message: 'waits for the network', pending: true, pFlags: {is_outgoing: true}};

test.each([
  ['nothing is on its way', messages(sent, undefined), false],
  ['a message waits for the server', messages(sent, pending), true],
  ['a photo of an article is looked at', messages(sent, {...pending, pFlags: {}}), false],
  ['the message was refused', messages(sent, {...pending, error: {type: 'PEER_FLOOD'}}), false]
])('%s', (_, mirror, expected) => {
  (apiManagerProxy as any).mirrors.messages = mirror;
  expect(apiManagerProxy.hasUnsentMessages()).toBe(expected);
});
