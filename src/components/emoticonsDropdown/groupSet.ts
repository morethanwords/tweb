import {Chat, ChatFull, StickerSet} from '@layer';
import ListenerSetter from '@helpers/listenerSetter';
import rootScope from '@lib/rootScope';
import getGroupStickerSet from '@appManagers/utils/chats/getGroupStickerSet';
import hasRights from '@appManagers/utils/chats/hasRights';
import type {ReadingManagers} from '@lib/managers';

/** Not the set's id: the same set may sit in the user's own list, and the install / delete / reorder events address those by id. */
export const GROUP_SET_CATEGORY_ID = 'megagroup';

export type GroupSetState = {
  set?: StickerSet.stickerSet,
  canEdit: boolean,
  hidden: boolean
};

/** Resolving reads the chat's full info, so it stays off the chat-open path: `update` runs when the dropdown opens and when that chat's full info changes. */
export default class GroupSetController {
  private chatId: ChatId;
  private state: GroupSetState;
  private requestId = 0;

  constructor(private options: {
    managers: ReadingManagers,
    listenerSetter: ListenerSetter,
    isEmoji?: boolean,
    getPeerId: () => PeerId,
    isHidden: (chatId: ChatId, set: StickerSet.stickerSet) => boolean,
    isInstalled: (set: StickerSet.stickerSet) => boolean,
    render: (state: GroupSetState) => void,
    remove: () => void
  }) {
    options.listenerSetter.add(rootScope)('chat_full_update', (chatId) => {
      if(this.getChatId() === chatId) {
        this.update();
      }
    });
  }

  private getChatId() {
    const peerId = this.options.getPeerId();
    return peerId?.isAnyChat() ? peerId.toChatId() : undefined;
  }

  public getCurrentChatId() {
    return this.chatId;
  }

  public getCurrentSet() {
    return this.state?.set;
  }

  public async update() {
    const chatId = this.getChatId();
    const requestId = ++this.requestId;

    const state = chatId ? await this.resolve(chatId) : undefined;
    if(requestId !== this.requestId) {
      return;
    }

    this.chatId = chatId;
    this.setState(state);
  }

  private async resolve(chatId: ChatId): Promise<GroupSetState> {
    const [chatFull, chat] = await Promise.all([
      this.options.managers.appProfileManager.getChatFull(chatId),
      this.options.managers.appChatsManager.getChat(chatId)
    ]);

    const set = getGroupStickerSet(chatFull, this.options.isEmoji);
    // `change_info` alone reads a plain member's default rights and answers true for anyone: establish admin-ness first (tdesktop's canEditEmoji).
    // Only a supergroup can carry a pack
    const canEdit = this.options.isEmoji ?
      !!(chat as Chat.channel).pFlags?.megagroup &&
        hasRights(chat, 'just_admin') &&
        hasRights(chat, 'change_info') :
      !!(chatFull as ChatFull.channelFull)?.pFlags?.can_set_stickers;

    if(!set) {
      return canEdit ? {canEdit, hidden: false} : undefined;
    }

    if(!canEdit && this.options.isInstalled(set)) {
      return undefined;
    }

    const hidden = !canEdit && this.options.isHidden(chatId, set);
    return {set, canEdit, hidden};
  }

  public clear() {
    ++this.requestId;
    this.chatId = undefined;
    this.setState(undefined);
  }

  private setState(state?: GroupSetState) {
    const previous = this.state;
    if(
      previous?.set?.id === state?.set?.id &&
      previous?.canEdit === state?.canEdit &&
      previous?.hidden === state?.hidden &&
      !!previous === !!state
    ) {
      return;
    }

    if(previous) {
      this.options.remove();
    }

    this.state = state;
    if(state) {
      this.options.render(state);
    }
  }
}
