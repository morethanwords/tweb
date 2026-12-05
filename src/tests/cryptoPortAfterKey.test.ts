/*
 * A call that encrypts with the local data key hands the key over as its bytes, and exporting them takes a while. The
 * service worker's crypto port may be let go of and handed over again in it: the call goes to the port there once the
 * bytes are, never to one let go of, which would keep it for good.
 */
import {expect, test, vi} from 'vitest';
import {CryptoMessagePort} from '@lib/crypto/cryptoMessagePort';
import deferred from '@/tests/helpers/deferred';

const keyBytes = vi.hoisted(() => ({exported: undefined as Promise<Uint8Array>}));
vi.mock('@lib/crypto/utils/aesLocal', () => ({toLocalDataKeyBytes: () => keyBytes.exported}));

test('a call with the local data key goes to the crypto port there once the key\'s bytes are', async() => {
  const cryptoPort = new CryptoMessagePort<false>();
  const sendPorts: MessagePort[] = (cryptoPort as any).sendPorts;
  const before = new MessageChannel().port1, after = new MessageChannel().port1;
  sendPorts.push(before);
  const invoke = vi.spyOn(cryptoPort, 'invoke').mockReturnValue(new Promise(() => {}));

  const exported = deferred<Uint8Array>();
  keyBytes.exported = exported.promise;
  void cryptoPort.invokeCryptoNew({method: 'aes-local-decrypt', args: [{data: new Uint8Array(16), key: {} as CryptoKey}] as any});

  // * the port is let go of, and a new one handed over, while the bytes are exported
  sendPorts.splice(0, 1, after);
  exported.resolve(new Uint8Array(32));
  await vi.waitFor(() => expect(invoke).toHaveBeenCalled());

  expect(invoke.mock.calls[0][3] === after, 'the port there now').toBe(true);
  before.close();
  after.close();
});

test('a call made while no crypto port is there is asked again of the next one, should the one it went to go unanswered', async() => {
  const cryptoPort = new CryptoMessagePort<false>();
  const postMessage = vi.spyOn(cryptoPort as any, 'postMessage');
  const sentTo = (port: MessagePort) => postMessage.mock.calls.filter(([to]) => to === port || (Array.isArray(to) && to.includes(port)));

  // * none there: the service worker hands a new one over
  const data = new Uint8Array(16);
  void cryptoPort.invokeCryptoNew({method: 'aes-local-decrypt', args: [{data, key: new Uint8Array(32)}] as any, transfer: [data.buffer]});
  const first = new MessageChannel().port1, next = new MessageChannel().port1;
  cryptoPort.attachPort(first);
  await vi.waitFor(() => expect(sentTo(first).length).toBeGreaterThan(0));

  // * that one goes before it answers, and the next comes
  cryptoPort.detachPort(first);
  cryptoPort.attachPort(next);
  await new Promise((resolve) => setTimeout(resolve));

  expect(sentTo(next).length, 'asked of the next one').toBeGreaterThan(0);
  first.close();
  next.close();
});
