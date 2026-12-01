/*
 * What waits for an answer is not gone through again with every message sent: over a socket each request and each
 * acknowledgement of an answer goes out on its own, so that would cost the square of what is in flight. What needs no
 * answer is still forgotten as soon as it goes out, and a container once what it held has been answered.
 */

import '../lib/crypto/crypto.worker';
import noop from '@helpers/noop';
import MTPNetworker from '@lib/mtproto/networker';
import {makeAuthorizedNetworker} from '@/tests/networkerHarness';

const getSentMessages = (networker: MTPNetworker) => (networker as any).sentMessages as Record<string, any>;

/** Over a socket that takes everything and answers nothing by itself. */
async function makeSocketNetworker() {
  const networker = await makeAuthorizedNetworker();
  (networker as any).transport = {send: () => new Promise(noop)};
  return networker;
}

/** Counts every entry of `sentMessages` that a walk over it (`Object.keys`, `for...in`) comes across. */
function countWalkedEntries(networker: MTPNetworker) {
  const counter = {walked: 0};
  (networker as any).sentMessages = new Proxy(getSentMessages(networker), {
    ownKeys(target) {
      const keys = Reflect.ownKeys(target);
      counter.walked += keys.length;
      return keys;
    }
  });

  return counter;
}

function sendRequests(networker: MTPNetworker, count: number) {
  for(let i = 0; i < count; ++i) {
    networker.wrapApiCall('help.getConfig').catch(noop);
  }
}

let serverMessages = 0;
function answer(networker: MTPNetworker, msgId: string) {
  networker.processMessage(
    {_: 'rpc_result', req_msg_id: msgId, result: {_: 'boolTrue'}},
    '7000000000000' + String(++serverMessages * 4 + 1).padStart(6, '0'),
    undefined
  );
}

beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date']});
  // * every request is logged with its params
  vi.spyOn(console, 'log').mockImplementation(noop);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('requests in flight cost each send a constant, not their number', async() => {
  const networker = await makeSocketNetworker();
  const counter = countWalkedEntries(networker);

  const COUNT = 500;
  sendRequests(networker, COUNT);

  const msgIds = Object.keys(getSentMessages(networker));
  expect(msgIds).toHaveLength(COUNT);
  counter.walked = 0;

  sendRequests(networker, COUNT);

  for(const msgId of msgIds) {
    answer(networker, msgId);
  }

  // * 500 sends and 500 answers with up to 1000 requests in flight: one walk over all of them is fine,
  // * one with every send is half a million
  expect(counter.walked).toBeLessThan(10 * COUNT);
});

test('acknowledgements are not kept once they are out', async() => {
  const networker = await makeSocketNetworker();

  networker.wrapApiCall('help.getConfig').catch(noop);
  const [msgId] = Object.keys(getSentMessages(networker));
  answer(networker, msgId);

  expect(getSentMessages(networker)).toEqual({});
});

test('a container goes once what it held is answered', async() => {
  const networker = await makeSocketNetworker();

  networker.wrapApiCall('help.getConfig', {}, {noSchedule: true} as any).catch(noop);
  networker.wrapApiCall('help.getConfig').catch(noop);

  const messages = Object.values(getSentMessages(networker));
  const requests = messages.filter((message) => !message.container);
  expect(messages).toHaveLength(3);
  expect(requests).toHaveLength(2);

  for(const {msg_id} of requests) {
    answer(networker, msg_id);
  }

  vi.setSystemTime(Date.now() + 1000);
  networker.wrapApiCall('help.getConfig').catch(noop);
  expect(Object.values(getSentMessages(networker)).filter((message) => message.container)).toEqual([]);
});

test('a container of acknowledgements only is not kept', async() => {
  const networker = await makeSocketNetworker();

  networker.wrapApiCall('help.getConfig').catch(noop);
  const [msgId] = Object.keys(getSentMessages(networker));

  // * the acknowledgement of the answer goes out with this one, in a container
  networker.wrapMtpMessage({_: 'msgs_ack', msg_ids: ['1']}, {notContentRelated: true, canCleanup: true, noSchedule: true});
  answer(networker, msgId);

  expect(getSentMessages(networker)).toEqual({});
});
