// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type ChatInput from '@components/chat/input';
import {openContextMenu} from '@/tests/helpers/contextMenuCapture';

const mocks = vi.hoisted(() => ({
  showNewMediaPopup: vi.fn()
}));

vi.mock('@helpers/dom/createContextMenu', () => import('@/tests/helpers/contextMenuCapture'));
vi.mock('@components/popups/newMedia', () => ({default: mocks.showNewMediaPopup}));
vi.mock('@components/popups/stickers', () => ({default: vi.fn()}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/emoticonsDropdown/tabs/emoji', () => ({getEmojiFromElement: vi.fn()}));
vi.mock('@stores/serverTime', () => ({getServerTime: vi.fn()}));
vi.mock('@lib/rootScope', () => ({
  default: {
    myId: 1,
    managers: {appDocsManager: {getDoc: async(id: string) => ({_: 'document', id})}}
  }
}));

import createStickersContextMenu from '@helpers/dom/createStickersContextMenu';

function composer(peerId: PeerId) {
  return {
    chat: {peerId},
    scheduleSending: vi.fn(),
    handOffForQuickSend: vi.fn(() => true),
    getDictationTurn: () => 3
  } as any as ChatInput & {scheduleSending: ReturnType<typeof vi.fn>};
}

test('a GIF\'s menu sends with a caption and schedules in the chat on screen when it is opened', async() => {
  const work = composer((10 as ChatId).toPeerId(true));
  const mom = composer((20 as UserId).toPeerId(false));
  let onScreen = work;
  createStickersContextMenu({listenTo: document.createElement('div'), getChatInput: () => onScreen, isGif: true});

  onScreen = mom;

  const gif = document.createElement('div');
  gif.classList.add('gif');
  gif.dataset.docId = '5';
  const buttons = await openContextMenu(gif);
  const press = (text: string) => {
    const button = buttons.find((button) => button.text === text);
    expect(button?.verify?.()).toBe(true);
    button!.onClick();
  };

  press('Chat.Send.WithCaption');
  expect(mocks.showNewMediaPopup.mock.lastCall?.[0]).toBe(mom.chat);

  press('Chat.Send.ScheduledMessage');
  expect(mom.scheduleSending).toHaveBeenCalledOnce();
  expect(work.scheduleSending).not.toHaveBeenCalled();
});

test('a sticker scheduled from its menu: the send after the picked time carries the press\'s dictation turn', async() => {
  const chatInput = composer((20 as UserId).toPeerId(false)) as any;
  chatInput.sendMessageWithDocument = vi.fn();
  createStickersContextMenu({listenTo: document.createElement('div'), getChatInput: () => chatInput, isGif: true});
  const gif = document.createElement('div');
  gif.classList.add('gif');
  gif.dataset.docId = '5';
  const buttons = await openContextMenu(gif);
  buttons.find((button) => button.text === 'Chat.Send.ScheduledMessage')!.onClick();
  expect(chatInput.handOffForQuickSend).toHaveBeenCalledOnce();
  expect(chatInput.scheduleSending.mock.lastCall[3]).toBe(3);
  chatInput.scheduleSending.mock.lastCall[0]();
  expect(chatInput.sendMessageWithDocument).toHaveBeenCalledWith(expect.objectContaining({dictationTurn: 3, force: true}));
});

test('a sticker scheduled from its menu while the dictation finishes waits: no scheduler opens', async() => {
  const chatInput = composer((20 as UserId).toPeerId(false)) as any;
  chatInput.handOffForQuickSend = vi.fn(() => false);
  createStickersContextMenu({listenTo: document.createElement('div'), getChatInput: () => chatInput, isGif: true});
  const gif = document.createElement('div');
  gif.classList.add('gif');
  gif.dataset.docId = '5';
  const buttons = await openContextMenu(gif);
  buttons.find((button) => button.text === 'Chat.Send.ScheduledMessage')!.onClick();
  expect(chatInput.scheduleSending).not.toHaveBeenCalled();
});
