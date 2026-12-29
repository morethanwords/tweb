// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import type {Message} from '@layer';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import deferredPromise from '@helpers/cancellablePromise';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const PEER_ID = (-100).toPeerId();

function setup(messages: {mid: number, type?: 'voice' | 'round', played?: boolean}[]) {
  const stored = new Map(messages.map(({mid, type, played}) => [mid, {
    _: 'message',
    mid,
    peerId: PEER_ID,
    pFlags: {mentioned: true, media_unread: played ? undefined : true},
    media: type && {_: 'messageMediaDocument', pFlags: {}, document: {_: 'document', type}}
  } as unknown as Message.message]));

  // the messages in turn, over and over, as the manager gives them while they are unread
  let next = 0;
  const goToNextMention = vi.fn(async() => messages[next++ % messages.length].mid);
  const readMessages = vi.fn(async() => {});
  const setMessageId = vi.fn(async(): Promise<{promise: Promise<void>} | undefined> => undefined);
  const reobserveUnreadContent = vi.fn();
  const middlewareHelper = getMiddleware();
  const makeBox = (top: number) => {
    return Object.assign(document.createElement('div'), {getBoundingClientRect: () => ({top, right: 300, bottom: top + 100, left: 0})});
  };
  const container = makeBox(0), bubble = makeBox(0);
  const chat = {
    peerId: PEER_ID,
    type: ChatType.Chat,
    middlewareHelper,
    getMessageByPeer: (_peerId: PeerId, mid: number) => stored.get(mid),
    setMessageId,
    bubbles: {reobserveUnreadContent, container, getBubble: () => bubble}
  };
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat,
    inputContainer: document.createElement('div'),
    listenerSetter: new ListenerSetter(),
    getMiddleware: () => middlewareHelper.get(),
    managers: {appMessagesManager: {goToNextMention, readMessages}}
  });
  input.constructMentionButton();

  const press = () => input.goMentionBtn.click();
  // presses and waits for the message to be shown
  const visit = async() => {
    const shown = reobserveUnreadContent.mock.calls.length + 1;
    press();
    await vi.waitFor(() => expect(reobserveUnreadContent).toHaveBeenCalledTimes(shown));
  };

  const setBubbleTop = (top: number) => bubble.getBoundingClientRect = makeBox(top).getBoundingClientRect;

  return {press, visit, setBubbleTop, readMessages, goToNextMention, setMessageId, middlewareHelper};
}

describe('the button of mentions', () => {
  test.each(['voice', 'round'] as const)('reads a %s message with one when it goes on from it', async(type) => {
    const {visit, readMessages, goToNextMention} = setup([{mid: 11, type}, {mid: 12, type}]);
    await visit();
    expect(readMessages).not.toHaveBeenCalled();

    await visit();
    expect(readMessages.mock.calls).toEqual([[PEER_ID, [11]]]);
    // the next one is asked for with this one read
    expect(readMessages.mock.invocationCallOrder[0]).toBeLessThan(goToNextMention.mock.invocationCallOrder[1]);
  });

  test('leaves what is read on sight, or is read already, to itself', async() => {
    const {visit, readMessages} = setup([{mid: 11}, {mid: 12, type: 'voice', played: true}]);
    await visit();
    await visit();
    await visit();
    expect(readMessages).not.toHaveBeenCalled();
  });

  test('does not read a voice message that has not been shown yet', async() => {
    const {press, readMessages, setMessageId} = setup([{mid: 11, type: 'voice'}, {mid: 12, type: 'voice'}]);
    setMessageId.mockResolvedValueOnce({promise: deferredPromise<void>()});
    press();
    await vi.waitFor(() => expect(setMessageId).toHaveBeenCalledTimes(1));
    press();
    await vi.waitFor(() => expect(setMessageId).toHaveBeenCalledTimes(2));
    expect(readMessages).not.toHaveBeenCalled();
  });

  test('does not read a voice message the list is still scrolling to', async() => {
    const {visit, setBubbleTop, readMessages} = setup([{mid: 11, type: 'voice'}, {mid: 12, type: 'voice'}]);
    setBubbleTop(500);
    await visit();
    await visit();
    expect(readMessages).not.toHaveBeenCalled();
  });

  test('does not read the voice message of a topic left since', async() => {
    const {visit, readMessages, middlewareHelper} = setup([{mid: 11, type: 'voice'}, {mid: 12, type: 'voice'}]);
    await visit();
    middlewareHelper.clean();
    await visit();
    expect(readMessages).not.toHaveBeenCalled();
  });
});
