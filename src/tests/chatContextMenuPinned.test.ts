import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatContextMenu from '@components/chat/contextMenu';
import {ChatType} from '@components/chat/chatType';
import type {Message} from '@layer';

type Button = {text?: string, verify: () => boolean | Promise<boolean>};

/**
 * The menu of a message of my own with text, in a section of the given type whose composer exists (the pinned list
 * keeps the composer's element, only hidden under its "Unpin all" bar), where I can send and may edit the message
 */
async function verifiedButtons(type: ChatType) {
  const message = {
    _: 'message',
    mid: 10,
    peerId: (1).toPeerId(),
    date: 0,
    message: 'pinned text',
    pFlags: {out: true, pinned: true}
  } as any as Message.message;

  const chat = {
    type,
    peerId: message.peerId,
    input: {messageInput: document.createElement('div')},
    selection: {isSelecting: false},
    bubbles: {canForward: () => true},
    canSend: () => true,
    peerTranslation: {enabled: () => false},
    appConfig: {}
  };

  const menu = Object.assign(Object.create(ChatContextMenu.prototype), {
    chat,
    message,
    isTextSelected: true,
    isTextFromMultipleMessagesSelected: false,
    managers: {appMessagesManager: {canEditMessage: async() => true}},
    // * an instance's handler, bound while the buttons are built
    onFaveStickerClick: () => {}
  }) as any;

  menu.setButtons();
  const byText = new Map<string, Button>((menu.buttons as Button[]).filter((button) => button.text).map((button) => [button.text, button]));
  return {
    reply: !!await byText.get('Reply').verify(),
    edit: !!await byText.get('Edit').verify()
  };
}

test('the main chat offers to reply to and edit a message', async() => {
  expect(await verifiedButtons(ChatType.Chat)).toEqual({reply: true, edit: true});
});

test('the pinned messages offer neither a reply nor an edit: their section writes nothing', async() => {
  expect(await verifiedButtons(ChatType.Pinned)).toEqual({reply: false, edit: false});
});
