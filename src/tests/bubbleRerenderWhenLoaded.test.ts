import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import '@helpers/peerIdPolyfill';

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

const PEER_ID = 10;

function makeHarness() {
  const message = {_: 'message', peerId: PEER_ID, mid: 5, pFlags: {}};
  const edited = {...message, message: 'edited'};
  const bubble = document.createElement('div');
  const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {getMessageByPeer: () => edited},
    bubbles: {[makeFullMid(PEER_ID, 5)]: bubble},
    safeRenderMessage: vi.fn(async(): Promise<undefined> => undefined)
  });

  return {harness, bubble, message, edited};
}

test('the bubble still the list\'s: rendered again, as the message is now', () => {
  const {harness, bubble, message, edited} = makeHarness();
  harness.rerenderWhenLoaded(bubble, message);
  expect(harness.safeRenderMessage).toHaveBeenCalledWith({message: edited, reverse: true, bubble});
});

test('the message deleted, or the bubble sliced away, meanwhile: nothing is rendered', () => {
  const {harness, bubble, message} = makeHarness();
  harness.bubbles = {};
  harness.rerenderWhenLoaded(bubble, message);
  expect(harness.safeRenderMessage).not.toHaveBeenCalled();
});

test('the bubble rendered anew meanwhile: the old one is not rendered over it', () => {
  const {harness, bubble, message} = makeHarness();
  harness.bubbles[makeFullMid(PEER_ID, 5)] = document.createElement('div');
  harness.rerenderWhenLoaded(bubble, message);
  expect(harness.safeRenderMessage).not.toHaveBeenCalled();
});
