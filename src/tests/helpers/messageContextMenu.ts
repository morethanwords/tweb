import ChatContextMenu from '@components/chat/contextMenu';
import {ChatType} from '@components/chat/chatType';
import type {Message} from '@layer';

export type MessageContextMenuButton = {text?: string, verify: () => boolean | Promise<boolean>};

/**
 * The buttons of a message's menu by their text, as `ChatContextMenu` builds them on a hand-made chat that has a
 * composer and where I can send. A case's own chat fields go in `chat`, the menu's own in `menu`. Import the chat's UI
 * mocks (`@/tests/mocks/chatInputIntegrationUi`) before this.
 */
export function makeMessageContextMenuButtons(
  message: Message.message | Message.messageService,
  {chat, ...menu}: {chat?: Record<string, unknown>, [key: string]: unknown} = {}
) {
  const instance = Object.assign(Object.create(ChatContextMenu.prototype), {
    chat: {
      type: ChatType.Chat,
      peerId: message.peerId,
      input: {messageInput: document.createElement('div')},
      selection: {isSelecting: false},
      bubbles: {canForward: () => true},
      canSend: () => true,
      canReplyHere: async() => true,
      peerTranslation: {enabled: () => false},
      appConfig: {},
      ...chat
    },
    message,
    // * an instance's handler, bound while the buttons are built
    onFaveStickerClick: () => {},
    ...menu
  });

  instance.setButtons();
  return new Map((instance.buttons as MessageContextMenuButton[])
  .filter((button) => button.text)
  .map((button) => [button.text, button]));
}
