/*
 * A result the client cannot read — nested deeper than the parser's stack goes, say — reads the same way every
 * time it comes. Its request fails with that, instead of waiting for good and being sent again on every reconnect.
 */

import '../lib/crypto/crypto.worker';
import {TLSerialization} from '@lib/mtproto/tl_utils';
import {makeAuthorizedNetworker} from '@/tests/networkerHarness';

const RPC_RESULT = 0xf35c6d01;

/** The answer to `reqMsgId` with `result` as it comes. */
function rpcResult(reqMsgId: string, result: Uint8Array) {
  const serializer = new TLSerialization({mtproto: true});
  serializer.storeInt(RPC_RESULT, 'rpc_result');
  serializer.storeLong(reqMsgId, 'req_msg_id');
  serializer.storeRawBytes(result);
  return serializer.getBytes(true);
}

/** `textBold` nested `depth` times around `textEmpty`, as the server would send it. */
function deepRichTextBytes(depth: number) {
  const one = new TLSerialization();
  one.storeObject({_: 'textBold', text: {_: 'textEmpty'}}, 'RichText');
  const [bold, empty] = [one.getBytes(true).slice(0, 4), one.getBytes(true).slice(4, 8)];
  const bytes = new Uint8Array(4 * (depth + 1));
  for(let level = 0; level < depth; ++level) bytes.set(bold, level * 4);
  bytes.set(empty, depth * 4);
  return bytes;
}

test('a request whose result cannot be read fails, and nothing of it is left waiting', async() => {
  const networker = await makeAuthorizedNetworker();
  const promise = networker.wrapApiCall('help.getConfig');
  let error: ApiError;
  promise.catch((err) => error = err);
  const sentMessages = (networker as any).sentMessages as Record<string, any>;
  const [msgId] = Object.keys(sentMessages);
  sentMessages[msgId].resultType = 'RichText';

  const message = (networker as any).parseResponseMessageBody(rpcResult(msgId, deepRichTextBytes(100000)));
  expect(message.result).toEqual({_: 'rpc_error', error_code: 400, error_message: 'NETWORK_RESULT_UNREADABLE'});

  networker.processMessage(message, '7000000000000000000', undefined);
  await vi.waitFor(() => expect(error).toMatchObject({type: 'NETWORK_RESULT_UNREADABLE', code: 400}));
  expect(sentMessages[msgId]).toBeUndefined();
});

test('an answer that cannot be read does not take the answers after it in the same container with it', async() => {
  const networker = await makeAuthorizedNetworker();
  const sentMessages = (networker as any).sentMessages as Record<string, any>;

  const outcomes: Record<string, any> = {};
  const call = (name: string, resultType: string) => {
    const before = new Set(Object.keys(sentMessages));
    networker.wrapApiCall('help.getConfig').then(
      (result) => outcomes[name] = result,
      (error: ApiError) => outcomes[name] = error
    );
    const msgId = Object.keys(sentMessages).find((id) => !before.has(id));
    sentMessages[msgId].resultType = resultType;
    return msgId;
  };

  const unreadableMsgId = call('unreadable', 'RichText');
  const readableMsgId = call('readable', 'Bool');

  // * a constructor one level inside the answer that the schema does not have
  const one = new TLSerialization();
  one.storeObject({_: 'textBold', text: {_: 'textEmpty'}}, 'RichText');
  const unreadable = new Uint8Array(8);
  unreadable.set(one.getBytes(true).slice(0, 4));
  unreadable.set([0xef, 0xbe, 0xad, 0xde], 4);

  const readable = new TLSerialization();
  readable.storeObject({_: 'boolTrue'}, 'Bool');

  const members = [
    rpcResult(unreadableMsgId, unreadable),
    rpcResult(readableMsgId, readable.getBytes(true))
  ].map((body, idx) => ({msg_id: '700000000000000000' + (1 + 4 * idx), seq_no: 1 + idx * 2, body}));
  const container = (networker as any).generateContainerMessage(0, members).messageWithBody.body;

  let message: any;
  expect(() => message = (networker as any).parseResponseMessageBody(container)).not.toThrow();
  networker.processMessage(message, '7000000000000000009', undefined);

  await vi.waitFor(() => expect(Object.keys(outcomes)).toHaveLength(2));
  expect(outcomes.unreadable).toMatchObject({type: 'NETWORK_RESULT_UNREADABLE'});
  expect(outcomes.readable).toBe(true);
});
