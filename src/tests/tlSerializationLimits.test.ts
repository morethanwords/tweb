/*
 * A value TL cannot carry is refused before anything of it is written, so the request holding it never goes out:
 * a string or bytes have 24 bits for their length, and a long given as a string is a decimal number.
 */

import {TLDeserialization, TLSerialization} from '@lib/mtproto/tl_utils';
import {makeNetworker} from '@/tests/networkerHarness';

const MAX_LENGTH = 2 ** 24 - 1;
const MARK = 0x12345678;

describe('the length of a string or bytes', () => {
  test('the longest string comes back whole, with what follows it', () => {
    const serializer = new TLSerialization();
    serializer.storeString('a'.repeat(MAX_LENGTH));
    serializer.storeInt(MARK);

    const deserializer = new TLDeserialization(serializer.getBuffer());
    expect(deserializer.fetchString().length).toBe(MAX_LENGTH);
    expect(deserializer.fetchInt()).toBe(MARK);
  });

  test('the longest bytes come back whole, with what follows them', () => {
    const serializer = new TLSerialization();
    serializer.storeBytes(new Uint8Array(MAX_LENGTH).fill(1));
    serializer.storeInt(MARK);

    const deserializer = new TLDeserialization(serializer.getBuffer());
    expect(deserializer.fetchBytes().length).toBe(MAX_LENGTH);
    expect(deserializer.fetchInt()).toBe(MARK);
  });

  test('a longer string is refused, and nothing of it is written', () => {
    const serializer = new TLSerialization();
    serializer.storeInt(MARK);
    expect(() => serializer.storeString('a'.repeat(MAX_LENGTH + 1))).toThrow(expect.objectContaining({type: 'NETWORK_BAD_REQUEST'}));
    expect(serializer.getOffset()).toBe(4);
  });

  test('the length is counted in bytes of UTF-8', () => {
    const serializer = new TLSerialization();
    expect(() => serializer.storeString('я'.repeat((MAX_LENGTH + 1) / 2))).toThrow(expect.objectContaining({type: 'NETWORK_BAD_REQUEST'}));
    expect(serializer.getOffset()).toBe(0);
  });

  test('longer bytes are refused, and nothing of them is written', () => {
    const serializer = new TLSerialization();
    serializer.storeInt(MARK);
    expect(() => serializer.storeBytes(new Uint8Array(MAX_LENGTH + 1))).toThrow(expect.objectContaining({type: 'NETWORK_BAD_REQUEST'}));
    expect(() => serializer.storeBytes(new ArrayBuffer(MAX_LENGTH + 1))).toThrow(expect.objectContaining({type: 'NETWORK_BAD_REQUEST'}));
    expect(serializer.getOffset()).toBe(4);
  });

  test('a request with such a string is refused, and nothing of it waits to be sent', () => {
    const networker = makeNetworker();
    expect(() => networker.wrapApiCall('bots.invokeWebViewCustomMethod', {
      bot: {_: 'inputUserSelf'},
      custom_method: 'getStorageKeys',
      params: {_: 'dataJSON', data: JSON.stringify('a'.repeat(MAX_LENGTH))}
    })).toThrow(expect.objectContaining({type: 'NETWORK_BAD_REQUEST'}));

    expect((networker as any).sentMessages).toEqual({});
    expect((networker as any).pendingMessages).toEqual({});
  });
});

describe('a long given as a string', () => {
  function storeAndFetch(value: string) {
    const serializer = new TLSerialization();
    serializer.storeLong(value);
    return String(new TLDeserialization(serializer.getBuffer()).fetchLong());
  }

  test('decimal ones, signed or unsigned, are stored as they are', () => {
    expect(storeAndFetch('5368324170112345678')).toBe('5368324170112345678');
    expect(storeAndFetch('-5368324170112345678')).toBe('-5368324170112345678');
    expect(storeAndFetch('18446744073709551615')).toBe('-1');
    expect(storeAndFetch('')).toBe('0');
  });

  test.each([
    '1e1000000',
    '1E5',
    '0x10',
    '1.5',
    ' 1',
    '+1',
    '1'.repeat(21)
  ])('%s is refused', (value) => {
    const serializer = new TLSerialization();
    const startedAt = performance.now();
    expect(() => serializer.storeLong(value)).toThrow(expect.objectContaining({type: 'NETWORK_BAD_REQUEST'}));
    expect(performance.now() - startedAt).toBeLessThan(100);
    expect(serializer.getOffset()).toBe(0);
  });
});
