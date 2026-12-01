/*
 * An answer of the key exchange is signed by nobody, so reading it is bounded by its own length: nothing in it is
 * unpacked (the server packs none of them), and a vector is not given more items than the bytes left can hold.
 */

import gzipCompress from '@helpers/gzipCompress';
import gzipUncompress from '@helpers/gzipUncompress';
import {Authorizer} from '@lib/mtproto/authorizer';
import {TimeManager} from '@lib/mtproto/timeManager';
import {gzipPacked, TLDeserialization, TLSerialization} from '@lib/mtproto/tl_utils';

vi.mock('@helpers/gzipUncompress', async(importOriginal) => {
  const {default: original} = await importOriginal<typeof import('@helpers/gzipUncompress')>();
  return {default: vi.fn(original)};
});

const resPQ = {
  _: 'resPQ',
  nonce: new Uint8Array(16).fill(1),
  server_nonce: new Uint8Array(16).fill(2),
  pq: new Uint8Array([0x17, 0xED, 0x48, 0x94, 0x1A, 0x08, 0xF9, 0x81]),
  server_public_key_fingerprints: ['14101943622620965665']
};

/** What the authorizer makes of `body` sent back as the answer to a plain request. */
function answerPlain(body: Uint8Array) {
  const packet = new TLSerialization({mtproto: true});
  packet.storeLong('0', 'auth_key_id');
  packet.storeLong('7000000000000000001', 'msg_id');
  packet.storeInt(body.length, 'msg_len');
  packet.storeRawBytes(body);
  const answer = packet.getBytes(true);

  const authorizer = new Authorizer({timeManager: new TimeManager(), dcConfigurator: undefined});
  const transport = {send: async() => answer} as any;
  return (authorizer as any).sendPlainRequest(transport, new Uint8Array(20)) as Promise<TLDeserialization<string>>;
}

test('a plain answer as the server sends it is read', async() => {
  const body = new TLSerialization({mtproto: true});
  body.storeObject(resPQ, 'ResPQ');
  const deserializer = await answerPlain(body.getBytes(true));
  expect(deserializer.fetchObject('ResPQ')).toMatchObject({_: 'resPQ', server_public_key_fingerprints: resPQ.server_public_key_fingerprints});
});

test('a packed object in a plain answer is not unpacked', async() => {
  const packed = new TLSerialization({mtproto: true});
  packed.storeObject(['1', '2'], 'Vector<long>');

  const body = new TLSerialization({mtproto: true});
  body.storeInt(gzipPacked, 'gzip_packed');
  body.storeBytes(gzipCompress(packed.getBytes(true)), 'packed_data');

  const deserializer = await answerPlain(body.getBytes(true));
  vi.mocked(gzipUncompress).mockClear();
  expect(() => deserializer.fetchObject('Vector<long>')).toThrow();
  expect(gzipUncompress).not.toHaveBeenCalled();
});

test('a vector is not given more items than the bytes after its count can hold', () => {
  const body = new TLSerialization({mtproto: true});
  body.storeInt(0x1cb5c415, 'vector');
  body.storeInt(1000000, 'count');
  body.storeLong('1');
  body.storeLong('2');

  const deserializer = new TLDeserialization(body.getBytes(true), {mtproto: true});
  const fetchLong = vi.spyOn(deserializer, 'fetchLong');
  expect(() => deserializer.fetchObject('Vector<long>')).toThrow();
  expect(fetchLong).not.toHaveBeenCalled();
});
