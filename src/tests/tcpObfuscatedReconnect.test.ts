import '@lib/polyfill';
import {createCipheriv, createDecipheriv} from 'node:crypto';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import abridgedPacketCodec from '@lib/mtproto/transports/abridged';
import TcpObfuscated from '@lib/mtproto/transports/tcpObfuscated';
import FakeConnection from '@/tests/helpers/fakeConnection';
import {registerInlineCrypto} from './api/inlineCrypto';

// A socket is obfuscated with a stream cipher whose keys are made anew for
// every connection, out of the 64 bytes that open it. Before a networker is
// attached (the handshake of a permanent or a temporary key) the transport
// keeps the requests it sent and sends them again once it has reconnected -
// so what it sends there has to be encrypted for the new connection, or the
// server reads noise and the handshake waits for an answer forever.

registerInlineCrypto();

// * a socket closing would otherwise send the controller pinging the real servers
vi.mock('@lib/mtproto/transports/controller', () => ({
  default: {setTransportOpened: () => {}, setTransportClosed: () => {}}
}));

// * the server's side of one connection: it takes its keys out of the opening 64 bytes
function serverOf(connection: FakeConnection) {
  const [init, ...packets] = connection.sent;
  const reversed = init.slice().reverse();
  const decipher = createDecipheriv('aes-256-ctr', init.slice(8, 40), init.slice(40, 56));
  const cipher = createCipheriv('aes-256-ctr', reversed.slice(8, 40), reversed.slice(40, 56));
  const head = new Uint8Array(decipher.update(init));
  expect([...head.slice(56, 60)]).toEqual([0xef, 0xef, 0xef, 0xef]);

  return {
    received: packets.map((packet) => abridgedPacketCodec.readPacket(new Uint8Array(decipher.update(packet)))),
    answer: (body: Uint8Array) => {
      const encrypted = new Uint8Array(cipher.update(abridgedPacketCodec.encodePacket(body)));
      connection.dispatchEvent('message', encrypted.buffer);
    }
  };
}

const waitFor = (check: () => boolean) => vi.waitFor(() => {
  if(!check()) throw new Error('not yet');
}, {timeout: 2000, interval: 5});

async function open(connection: FakeConnection) {
  connection.dispatchEvent('open');
  await waitFor(() => connection.sent.length >= 1);
}

// * the connection drops before the answer comes, and the transport opens another one
async function dropAndReopen(connection: FakeConnection) {
  connection.dispatchEvent('close');
  await waitFor(() => FakeConnection.instances.length === 2);
  const next = FakeConnection.instances[1];
  await open(next);
  return next;
}

const request = new Uint8Array([...Array(40)].map((_, i) => i + 1));
const response = new Uint8Array([...Array(24)].map((_, i) => 200 + i));

// * the server reads the request on `connection`, and its answer is the one the request gets
async function expectAnsweredOn(connection: FakeConnection, answered: Promise<Uint8Array>) {
  const server = serverOf(connection);
  expect(server.received).toEqual([request]);

  server.answer(response);
  expect(await answered).toEqual(response);
}

function makeTransport() {
  FakeConnection.instances.length = 0;
  // * no networker: a plain request waits for the answer the way the authorizer's do
  const transport = new TcpObfuscated(FakeConnection, 2, 'wss://test', '-test', 0);
  return {transport, first: FakeConnection.instances[0]};
}

describe('a plain request over an obfuscated socket that reconnects', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('goes again encrypted for the new connection and gets its answer there', async() => {
    const {transport, first} = makeTransport();
    await open(first);

    const answered = transport.send(request) as any as Promise<Uint8Array>;
    await waitFor(() => first.sent.length === 2);
    expect(serverOf(first).received).toEqual([request]);

    const second = await dropAndReopen(first);
    await waitFor(() => second.sent.length === 2);
    await expectAnsweredOn(second, answered);

    transport.destroy();
  });

  test('is not sent with the old connection\'s bytes when it was being encrypted as that one went', async() => {
    const {transport, first} = makeTransport();
    await open(first);

    // * the encryption of the request is answered only once the next connection is open
    const held = deferredPromise<void>();
    const invokeCryptoNew = cryptoMessagePort.invokeCryptoNew.bind(cryptoMessagePort);
    let holding = true;
    vi.spyOn(cryptoMessagePort, 'invokeCryptoNew').mockImplementation(((payload: any) => {
      const result = invokeCryptoNew(payload);
      const [{data, operation}] = payload.args;
      if(holding && payload.method === 'aes-ctr-process' && operation === 'encrypt' && data.length !== 64) {
        holding = false;
        return held.then(() => result);
      }

      return result;
    }) as any);

    const answered = transport.send(request) as any as Promise<Uint8Array>;
    await waitFor(() => !holding);

    const second = await dropAndReopen(first);

    held.resolve();
    await waitFor(() => second.sent.length >= 2);
    // * a little longer, for anything else that would follow it
    await pause(50);

    expect(first.sent.length).toBe(1);
    await expectAnsweredOn(second, answered);

    transport.destroy();
  });
});

// The browser inflates a message before the transport sees it (permessage-deflate), so a few KB on the wire can be a
// packet of tens of MB, deobfuscated, decrypted and parsed whole before it is known to be genuine. One longer than any
// the server sends is not read, and the connection it came over is made anew.
describe('a packet longer than any the server sends', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('in the key exchange: not taken for the answer, which comes on the next connection', async() => {
    const {transport, first} = makeTransport();
    await open(first);

    let settled = false;
    const answered = transport.send(request) as any as Promise<Uint8Array>;
    answered.then(() => settled = true, () => settled = true);
    await waitFor(() => first.sent.length === 2);

    // * an answer of the key exchange is under 1 KB
    first.dispatchEvent('message', new ArrayBuffer(64 * 1024));
    await pause(20);
    expect(settled).toBe(false);
    expect(FakeConnection.instances.length).toBe(2);

    const second = FakeConnection.instances[1];
    await open(second);
    await waitFor(() => second.sent.length === 2);
    await expectAnsweredOn(second, answered);

    transport.destroy();
  });

  test('to a networker: one far longer than the key exchange has goes through, tens of MB do not', async() => {
    const {transport, first} = makeTransport();
    const onTransportData = vi.fn();
    transport.networker = {onTransportData, onTransportOpen: () => {}, setConnectionStatus: () => {}} as any;
    await open(first);

    // * (a file part is 1 MB: decrypted here in JS, that would take long)
    const part = new Uint8Array(128 * 1024).fill(7);
    serverOf(first).answer(part);
    await waitFor(() => onTransportData.mock.calls.length === 1);
    expect(onTransportData.mock.calls[0][0]).toEqual(part);
    expect(FakeConnection.instances.length).toBe(1);

    // * what would be deobfuscated of it is only noted
    const decoded: number[] = [];
    const invokeCryptoNew = cryptoMessagePort.invokeCryptoNew.bind(cryptoMessagePort);
    vi.spyOn(cryptoMessagePort, 'invokeCryptoNew').mockImplementation(((payload: any) => {
      const [{data}] = payload.args;
      if(payload.method === 'aes-ctr-process' && data.length > part.length) {
        decoded.push(data.length);
        return Promise.resolve(new Uint8Array(data.length));
      }

      return invokeCryptoNew(payload);
    }) as any);

    first.dispatchEvent('message', new ArrayBuffer(32 * 1024 * 1024));
    await pause(20);
    expect(decoded).toEqual([]);
    expect(onTransportData).toHaveBeenCalledTimes(1);
    expect(FakeConnection.instances.length).toBe(2);

    transport.destroy();
  });
});

describe('a socket that is still connecting when the transport lets go of it', () => {
  // * it would open later with nobody to hear it, and stay open for good
  test.each([
    ['is destroyed', (transport: TcpObfuscated) => transport.destroy()],
    ['reconnects', (transport: TcpObfuscated) => transport.forceReconnect()],
    ['changes its address', (transport: TcpObfuscated) => transport.changeUrl('wss://other')]
  ])('is closed when the transport %s', (_, letGo) => {
    const {transport, first} = makeTransport();
    const close = vi.spyOn(first, 'close');

    letGo(transport);

    expect(close).toHaveBeenCalledTimes(1);
    transport.destroy();
  });
});
