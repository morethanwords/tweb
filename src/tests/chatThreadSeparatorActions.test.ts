// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {MESSAGE_ID_OFFSET} from '@appManagers/constants';
import updateChatThreadSeparators from '@components/chat/bubbleParts/updateChatThreadSeparators';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import rootScope from '@lib/rootScope';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';

vi.mock('@components/generateTitleIcons', () => ({default: async() => undefined}));
vi.mock('@components/wrappers/messageActionTextNewUnsafe', () => ({wrapTopicIcon: () => document.createElement('i')}));
vi.mock('@lib/lottie/lottieLoader', () => ({default: {getAnimation: vi.fn()}}));

const peerId = (72 as ChatId).toPeerId(true);
const threadId = MESSAGE_ID_OFFSET + 42;

function mountTopic() {
  const setInnerPeer = vi.fn();
  rootScope.managers = {
    dialogsStorage: {getForumTopic: async() => ({id: threadId, title: 'Дом 2'})},
    appPeersManager: {isForum: () => true, isBotforum: () => false, isMonoforum: () => false}
  } as any;
  registerHotReloadGuard({PeerTitleTsx, appImManager: {setInnerPeer} as any});
  const container = document.createElement('div');
  const floatingSeparatorsContainer = document.createElement('div');
  const bubbles = {scrollable: {container}, floatingSeparatorsContainer, chat: {chatPaddingTop: [() => 48]}};
  const mid = MESSAGE_ID_OFFSET + 50;
  const bubble = makeMessageBubble(peerId, mid);
  container.append(bubble);
  document.body.append(container, floatingSeparatorsContainer);
  const message = {
    _: 'message', peerId, mid, message: 'Hello', pFlags: {},
    reply_to: {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: threadId}
  };
  updateChatThreadSeparators([{bubble, message}] as any, {peerId, isAllMessagesForum: true, bubbles} as any);
  return {container, floatingSeparatorsContainer, bubble, message, setInnerPeer};
}

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

test('both topic labels keep the number after the space', async() => {
  const {container, floatingSeparatorsContainer} = mountTopic();
  await vi.waitFor(() => expect(document.querySelectorAll('.peer-title')).toHaveLength(2));
  const titles = [container, floatingSeparatorsContainer].map((parent) => parent.querySelector('.peer-title')?.textContent);
  expect(titles).toEqual(['Дом 2', 'Дом 2']);
});

test('tapping the topic arrow opens the thread without opening the message menu', async() => {
  vi.doMock('@environment/touchSupport', () => ({default: true}));
  const {default: ChatContextMenu} = await import('@components/chat/contextMenu');
  const {container, bubble, message, setInnerPeer} = mountTopic();
  const menu = new ChatContextMenu({peerId, selection: {isSelecting: false}, getMessage: () => message} as any, {} as any);
  menu.onContextMenu = vi.fn();
  menu.attachTo(container);
  vi.useFakeTimers();
  const tap = (target: HTMLElement) => {
    target.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true}));
    target.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1}));
    vi.advanceTimersByTime(350);
  };
  try {
    tap(bubble);
    expect(menu.onContextMenu).toHaveBeenCalledOnce();
    tap(bubble.querySelector<HTMLElement>('chat-thread-separator .tgico')!);
    expect(setInnerPeer).toHaveBeenCalledWith(expect.objectContaining({peerId, threadId}));
    expect(menu.onContextMenu).toHaveBeenCalledOnce();
  } finally {
    menu.destroy();
  }
}, 120_000);
