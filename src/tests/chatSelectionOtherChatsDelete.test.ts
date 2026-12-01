import '@/tests/mocks/chatSelectionUi';

const showDeleteMessagesPopup = vi.hoisted(() => vi.fn());

vi.mock('@components/popups/deleteMessages', () => ({default: showDeleteMessagesPopup}));
vi.mock('@components/singleTransition', () => ({default: vi.fn()}));
vi.mock('@helpers/dom/clickEvent', () => ({
  attachClickEvent: (element: HTMLElement, callback: (e: MouseEvent) => void) => element.addEventListener('click', callback)
}));
vi.mock('@components/popups', () => ({default: class PopupElement {}}));
vi.mock('@components/chat/controlPlate', () => ({
  default: ({left, center, right}: {left?: HTMLElement, center?: HTMLElement, right?: HTMLElement}) => {
    const plate = document.createElement('div');
    plate.append(...[left, center, right].filter(Boolean));
    return plate;
  }
}));

import '@helpers/peerIdPolyfill';
import ListenerSetter from '@helpers/listenerSetter';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import ChatSelection from '@components/chat/selection';
import {ChatType} from '@components/chat/chatType';

/**
 * A hashtag looked up in "My Messages" or "Public Posts" lists other chats' messages in the chat it was opened from.
 * Selected and deleted there, a message is deleted in its own chat - in the open one its number is another message, or
 * none - and found messages of several chats, having no chat in common, are not deleted together.
 */

const OPEN_CHANNEL_ID = (10 as ChatId).toPeerId(true);
const GROUP_ID = (20 as ChatId).toPeerId(true);
const OTHER_GROUP_ID = (30 as ChatId).toPeerId(true);

const flushPromises = async() => {
  for(let i = 0; i < 5; ++i) await Promise.resolve();
};

function createHarness(isOtherChatsSearch: boolean) {
  showDeleteMessagesPopup.mockClear();
  const root = document.createElement('div');
  document.body.append(root);

  const bubbleOf = (peerId: PeerId, mid: number) => root.appendChild(makeMessageBubble(peerId, mid));

  const input = {
    center: vi.fn().mockResolvedValue(undefined),
    chatInput: document.createElement('div'),
    inputContainer: document.createElement('div')
  };
  const bubbles = {getBubbleGroupedItems: (): HTMLElement[] => [], getRenderedHistory: (): string[] => [], skippedMids: new Set()};
  const chat = {
    input,
    bubbles,
    peerId: OPEN_CHANNEL_ID,
    type: isOtherChatsSearch ? ChatType.Search : ChatType.Chat,
    isOtherChatsSearch
  };
  const managers = {
    appMessagesManager: {cantForwardDeleteMids: vi.fn().mockResolvedValue({cantForward: false, cantDelete: false})}
  };
  const selection = new ChatSelection(chat as any, bubbles as any, input as any, managers as any);
  selection.attachListeners(root, new ListenerSetter());

  const select = async(...bubbles: HTMLElement[]) => {
    for(const bubble of bubbles) await selection.toggleByElement(bubble);
    await flushPromises();
  };
  const pressDelete = () => {
    selection.selectionDeleteBtn.click();
    return showDeleteMessagesPopup.mock.lastCall?.slice(0, 2);
  };

  return {bubbleOf, select, selection, pressDelete};
}

afterEach(() => {
  document.body.replaceChildren();
});

test('in a chat, the selected messages are deleted in it', async() => {
  const {bubbleOf, select, pressDelete} = createHarness(false);
  await select(bubbleOf(OPEN_CHANNEL_ID, 57));
  expect(pressDelete()).toEqual([OPEN_CHANNEL_ID, [57]]);
});

test('in a search over other chats, a found message is deleted in its own chat', async() => {
  const {bubbleOf, select, pressDelete} = createHarness(true);
  await select(bubbleOf(GROUP_ID, 57), bubbleOf(GROUP_ID, 58));
  expect(pressDelete()).toEqual([GROUP_ID, [57, 58]]);
});

test('in a search over other chats, messages of several chats are not deleted together', async() => {
  const {bubbleOf, select, selection, pressDelete} = createHarness(true);
  await select(bubbleOf(GROUP_ID, 57), bubbleOf(OTHER_GROUP_ID, 58));
  expect(selection.selectionDeleteBtn.hasAttribute('disabled')).toBe(true);
  expect(pressDelete()).toBeUndefined();
});
