import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';
import deferred from '@/tests/helpers/deferred';
import {getMiddleware} from '@helpers/middleware';

/**
 * In place of a channel's input stands Subscribe for one the user is not in and Mute for one they are. A subscriber may
 * send no more than a non-member, so joining changes no right the chat watches - and the button stayed Subscribe after
 * the join went through, until the chat was opened again.
 */

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

const CHAT_ID = 100 as ChatId;

function openChannel(pFlags: {broadcast?: true, left?: true}) {
  const channel = {_: 'channel', id: CHAT_ID, pFlags};
  const listeners = new Map<string, (...args: any[]) => any>();
  const input = {
    canSendPlain: () => false,
    willSendWebPage: false,
    layOut: vi.fn(),
    finishPeerChange: vi.fn(async(_options: {middleware: () => boolean}): Promise<VoidFunction> => input.layOut)
  };
  // * the bubbles' own layout put up: their resize observer is made then
  const createResizeObserver = vi.fn();
  // * the peer's, cleaned when the chat leaves it, and the message list's, cleaned by a jump within the chat too
  const peerMiddleware = getMiddleware();
  let listAlive = true;
  const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {
      peerId: CHAT_ID.toPeerId(true),
      peer: channel,
      type: ChatType.Chat,
      isForum: false,
      isBroadcast: !!pFlags.broadcast,
      appConfig: {},
      input,
      middlewareHelper: peerMiddleware,
      canSend: async() => false,
      hasMessages: () => true
    },
    chatInner: document.createElement('div'),
    container: document.createElement('div'),
    remover: document.createElement('div'),
    scrollable: {container: document.createElement('div')},
    listenerSetter: {add: () => (event: string, callback: (...args: any[]) => any) => listeners.set(event, callback)},
    getMiddleware: () => () => listAlive,
    setupReadMetrics: () => {},
    createResizeObserver
  });

  harness.constructPeerHelpers();
  return {
    channel,
    input,
    createResizeObserver,
    // * the chat laid out as it is now, as opening it does
    layOut: async() => (await harness.finishPeerChange())(),
    chatUpdate: () => listeners.get('chat_update')(CHAT_ID),
    leave: () => {
      peerMiddleware.clean();
      listAlive = false;
    },
    jump: () => listAlive = false
  };
}

test('joining a channel lays its input out again, though nothing more may be sent there', async() => {
  const {channel, input, layOut, chatUpdate} = openChannel({broadcast: true, left: true});
  await layOut();

  delete channel.pFlags.left;
  await chatUpdate();
  expect(input.finishPeerChange).toHaveBeenCalledOnce();
  expect(input.layOut).toHaveBeenCalledOnce();
});

test('leaving one does too', async() => {
  const {channel, input, layOut, chatUpdate} = openChannel({broadcast: true});
  await layOut();

  channel.pFlags.left = true;
  await chatUpdate();
  expect(input.finishPeerChange).toHaveBeenCalledOnce();
});

test('an update that changes neither leaves the input as it is', async() => {
  const {input, layOut, chatUpdate} = openChannel({broadcast: true, left: true});
  await layOut();

  await chatUpdate();
  expect(input.finishPeerChange).not.toHaveBeenCalled();
});

// * the update came while the input was being laid out again: what the chat does meanwhile
async function laidOutWhile(action: 'leave' | 'jump') {
  const opened = openChannel({broadcast: true, left: true});
  await opened.layOut();

  const laidOut = deferred<VoidFunction>();
  opened.input.finishPeerChange.mockReturnValueOnce(laidOut.promise);
  delete opened.channel.pFlags.left;
  const updated = opened.chatUpdate();
  await vi.waitFor(() => expect(opened.input.finishPeerChange).toHaveBeenCalledOnce());

  opened[action]();
  laidOut.resolve(opened.input.layOut);
  await updated;
  const [{middleware}] = opened.input.finishPeerChange.mock.calls[0];
  return {
    // * whether the input's layout knows it is still the chat's peer's: it sees to the rest itself
    inputLaidOutForThePeer: middleware(),
    bubblesLaidOut: opened.createResizeObserver.mock.calls.length === 2
  };
}

test('a chat gone to another peer while its input is laid out again puts none of the old one\'s layout up', async() => {
  expect(await laidOutWhile('leave')).toEqual({inputLaidOutForThePeer: false, bubblesLaidOut: false});
});

test('a jump to a message within the chat meanwhile keeps the layout', async() => {
  expect(await laidOutWhile('jump')).toEqual({inputLaidOutForThePeer: true, bubblesLaidOut: true});
});

test('a join and a leave before the first layout goes up: the chat is laid out for the leave, not for the join', async() => {
  const {channel, input, createResizeObserver, layOut, chatUpdate} = openChannel({broadcast: true, left: true});
  await layOut();

  const forJoin = deferred<VoidFunction>(), forLeave = deferred<VoidFunction>();
  input.finishPeerChange.mockReturnValueOnce(forJoin.promise).mockReturnValueOnce(forLeave.promise);
  delete channel.pFlags.left;
  const joined = chatUpdate();
  await vi.waitFor(() => expect(input.finishPeerChange).toHaveBeenCalledOnce());

  channel.pFlags.left = true;
  const left = chatUpdate();
  await vi.waitFor(() => expect(input.finishPeerChange).toHaveBeenCalledTimes(2));

  // * the join's layout comes last, made for a membership the chat no longer has
  forLeave.resolve(input.layOut);
  await left;
  forJoin.resolve(input.layOut);
  await joined;

  const [[{middleware: forJoinMiddleware}], [{middleware: forLeaveMiddleware}]] = input.finishPeerChange.mock.calls;
  expect({forJoin: forJoinMiddleware(), forLeave: forLeaveMiddleware()}).toEqual({forJoin: false, forLeave: true});
  // * the bubbles' layout put up once more, for the leave
  expect(createResizeObserver).toHaveBeenCalledTimes(2);
});
