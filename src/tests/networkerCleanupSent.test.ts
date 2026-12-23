import '../lib/crypto/crypto.worker';
import noop from '@helpers/noop';
import MTPNetworker from '@lib/mtproto/networker';
import {makeAuthorizedNetworker} from '@/tests/networkerHarness';

const getSentMessages = (networker: MTPNetworker) => (networker as any).sentMessages as Record<string, any>;

async function makeSocketNetworker() {
  const networker = await makeAuthorizedNetworker();
  (networker as any).transport = {send: () => new Promise(noop)};
  return networker;
}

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

  // The budget allows a scan of all in-flight requests and catches scanning the list again on each send.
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

  networker.wrapMtpMessage({_: 'msgs_ack', msg_ids: ['1']}, {notContentRelated: true, canCleanup: true, noSchedule: true});
  answer(networker, msgId);

  expect(getSentMessages(networker)).toEqual({});
});
