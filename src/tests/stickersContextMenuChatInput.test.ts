import '@helpers/peerIdPolyfill';
import type ChatInput from '@components/chat/input';

const mocks = vi.hoisted(() => ({
  menuOptions: undefined as any,
  showNewMediaPopup: vi.fn()
}));

vi.mock('@helpers/dom/createContextMenu', () => ({
  default: (options: any) => {
    mocks.menuOptions = options;
    return {destroy: () => {}};
  }
}));
vi.mock('@components/popups/newMedia', () => ({default: mocks.showNewMediaPopup}));
vi.mock('@components/popups/stickers', () => ({default: vi.fn()}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/emoticonsDropdown/tabs/emoji', () => ({getEmojiFromElement: vi.fn()}));
vi.mock('@lib/rootScope', () => ({
  default: {
    myId: 1,
    managers: {appDocsManager: {getDoc: async(id: string) => ({_: 'document', id})}}
  }
}));

import createStickersContextMenu from '@helpers/dom/createStickersContextMenu';

/**
 * The emoji panel is one for every chat and for the stories viewer, and a tab's menu of GIFs and stickers is made once.
 * What it sends goes through the composer on screen when it is opened - not the one it was made with.
 */

function composer(peerId: PeerId) {
  return {
    chat: {peerId},
    scheduleSending: vi.fn()
  } as any as ChatInput & {scheduleSending: ReturnType<typeof vi.fn>};
}

test('a GIF\'s menu sends with a caption and schedules in the chat on screen when it is opened', async() => {
  const work = composer((10 as ChatId).toPeerId(true));
  const mom = composer((20 as UserId).toPeerId(false));
  let onScreen = work;
  createStickersContextMenu({listenTo: document.createElement('div'), getChatInput: () => onScreen, isGif: true});

  // * another chat is opened over the first one
  onScreen = mom;

  const gif = document.createElement('div');
  gif.classList.add('gif');
  gif.dataset.docId = '5';
  mocks.menuOptions.findElement({target: gif});
  await mocks.menuOptions.onOpen();

  const buttons = mocks.menuOptions.buttons as {text: string, onClick: () => void, verify: () => boolean}[];
  const press = (text: string) => {
    const button = buttons.find((button) => button.text === text);
    expect(button.verify()).toBe(true);
    button.onClick();
  };

  press('Chat.Send.WithCaption');
  expect(mocks.showNewMediaPopup.mock.lastCall[0]).toBe(mom.chat);

  press('Chat.Send.ScheduledMessage');
  expect(mom.scheduleSending).toHaveBeenCalledOnce();
  expect(work.scheduleSending).not.toHaveBeenCalled();
});
