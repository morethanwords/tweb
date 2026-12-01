/*
 * The server may answer a `msg_resend_req` with `msgs_state_info` instead of the messages. The request is done
 * then, and nothing of it stays behind: neither the sent message nor the answers it was waiting for.
 */

import '@lib/crypto/crypto.worker';
import {makeAuthorizedNetworker} from '@/tests/networkerHarness';

test('msgs_state_info for a msg_resend_req drops the answers it was waiting for', async() => {
  const networker = await makeAuthorizedNetworker();
  const sentMessages = (networker as any).sentMessages as Record<string, any>;
  const sentResendReq = (networker as any).sentResendReq as Map<string, any>;

  const resendReq = {msg_id: '7000000000000000100', resending: new Set(['1000', '2000'])};
  sentMessages[resendReq.msg_id] = resendReq;
  sentResendReq.set('1000', resendReq);
  sentResendReq.set('2000', resendReq);
  const other = {msg_id: '7000000000000000200', resending: new Set(['3000'])};
  sentMessages[other.msg_id] = other;
  sentResendReq.set('3000', other);

  networker.processMessage({
    _: 'msgs_state_info',
    req_msg_id: resendReq.msg_id,
    info: new Uint8Array([1, 1])
  } as any, '7000000000000000300', undefined);

  expect(sentMessages[resendReq.msg_id]).toBeUndefined();
  expect([...sentResendReq.keys()]).toEqual(['3000']);
  expect(sentMessages[other.msg_id]).toBe(other);
});
