import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {makeMessageContextMenuButtons} from '@/tests/helpers/messageContextMenu';
import {ChatType} from '@components/chat/chatType';
import type {Message} from '@layer';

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

  const byText = makeMessageContextMenuButtons(message, {
    chat: {type},
    isTextSelected: true,
    isTextFromMultipleMessagesSelected: false,
    managers: {appMessagesManager: {canEditMessage: async() => true}}
  });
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
