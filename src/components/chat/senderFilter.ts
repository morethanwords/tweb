import type {AdminLog} from '@appManagers/appChatsManager';
import type {MyMessage} from '@appManagers/appMessagesManager';
import type Chat from '@components/chat/chat';
import type {ChatFull, Message} from '@layer';
import type {MessageSenderFilter} from '@config/state';
import {batch, createSignal, untrack} from 'solid-js';
import apiManagerProxy from '@lib/apiManagerProxy';
import getPeerThreadKey from '@appManagers/utils/messages/getPeerThreadKey';
import isMessageFromBot from '@appManagers/utils/messages/isMessageFromBot';
import {ChatType} from '@components/chat/chatType';
import type getViewportSlice from '@helpers/dom/getViewportSlice';
import {isMessage} from '@components/chat/utils';

/** The most the server gives at once: what the filter hides takes no room, so a page has to reach further */
export const SENDER_FILTER_HISTORY_PAGE = 100;
/** Pages in a row with nothing to show, after which the history is loaded on only by request */
export const SENDER_FILTER_MAX_EMPTY_PAGES = 10;

type ViewportSlice = ReturnType<typeof getViewportSlice>;

const isBot = (peerId: PeerId) => !!apiManagerProxy.getUser(peerId.toUserId())?.pFlags.bot;

/**
 * Adds the hidden bubbles, which have no place on the screen, to a slice made of the shown ones. Past the first shown one
 * that stays they go with those cut, so that what is left has no holes. Where nothing is cut they stay: the next page is
 * loaded from the last of them
 *
 * @param elements all the bubbles, as they stand in the list
 */
export function addFilteredOutToSlice(slice: ViewportSlice, elements: HTMLElement[]): ViewportSlice {
  const {invisibleTop, visible, invisibleBottom} = slice;
  if(!visible.length) {
    return slice;
  }

  const toPart = (element: HTMLElement) => ({element, rect: element.getBoundingClientRect(), visibleRect: null as null});
  return {
    invisibleTop: invisibleTop.length ? elements.slice(0, elements.indexOf(visible[0].element)).map(toPart) : invisibleTop,
    visible,
    invisibleBottom: invisibleBottom.length ? elements.slice(elements.indexOf(visible[visible.length - 1].element) + 1).map(toPart) : invisibleBottom
  };
}

/**
 * Shows only people's or only bots' messages of a group. The server has no such filter, so the history loads as usual
 * and `BubbleGroup` hides what does not match. Kept on this device, by chat and topic
 */
export default class ChatSenderFilter {
  private saved = createSignal<MessageSenderFilter | undefined>();
  private suspended = createSignal(false);
  private paused = createSignal(false);
  private hiddenLength = createSignal(0);

  private hasSeenBot = false;
  private hiddenMids: Set<number> = new Set();
  private shownItems = 0;
  private emptyPages = 0;

  constructor(private chat: Chat) {}

  private get key() {
    return getPeerThreadKey(this.chat.peerId, this.chat.threadId);
  }

  /** What was chosen for the chat, in force or not */
  public getSaved() {
    return this.saved[0]();
  }

  /** What is in force now */
  public getValue() {
    return this.suspended[0]() ? undefined : this.saved[0]();
  }

  /** Too much was loaded with nothing to show, or a page failed to load */
  public isPaused() {
    return this.paused[0]();
  }

  public getHiddenLength() {
    return this.hiddenLength[0]();
  }

  public isAvailable() {
    const {chat} = this;
    return chat.type === ChatType.Chat && chat.isAnyGroup && !chat.isMonoforum && !chat.isPreview;
  }

  /** Whether there is what to tell apart: by the chat's list of bots, or by what is loaded */
  public hasBots() {
    const fullChat = untrack(() => this.chat.fullPeer()) as ChatFull.chatFull | ChatFull.channelFull | undefined;
    return this.hasSeenBot || !!fullChat?.bot_info?.length;
  }

  /** Takes the opened chat's choice: before any of its messages is rendered */
  public load() {
    batch(() => {
      this.saved[1](this.isAvailable() ? this.chat.appState.messageSenderFilters[this.key] : undefined);
      this.suspended[1](false);
      this.reset();
    });
    this.hasSeenBot = false;
  }

  public set(value: MessageSenderFilter | undefined) {
    this.chat.setAppState('messageSenderFilters', this.key, value);
    this.change(value, false);
  }

  /** Shows everything until the filter is resumed or the chat is opened again: for going to a message it hides */
  public suspend() {
    this.change(untrack(() => this.getSaved()), true);
  }

  public resume() {
    this.change(untrack(() => this.getSaved()), false);
  }

  public keepLooking() {
    this.emptyPages = 0;
    this.paused[1](false);
    this.chat.bubbles.checkHistoryEdges();
  }

  public hides(message: MyMessage | AdminLog) {
    const value = untrack(() => this.getValue());
    if(!value || !isMessage(message as MyMessage) || (message as Message.message).pFlags.sponsored) {
      return false;
    }

    return isMessageFromBot(message as MyMessage, isBot) !== (value === 'bots');
  }

  public onItem(message: MyMessage | AdminLog, isHidden: boolean) {
    if(!isMessage(message as MyMessage)) {
      return;
    }

    this.hasSeenBot ||= isMessageFromBot(message as MyMessage, isBot);
    if(!isHidden) {
      ++this.shownItems;
      this.emptyPages = 0;
      this.paused[1](false);
      return;
    }

    this.hiddenMids.add((message as MyMessage).mid!);
    this.hiddenLength[1](this.hiddenMids.size);
  }

  /** The message is gone, not just taken out of the list */
  public onDelete(mid: number) {
    if(this.hiddenMids.delete(mid)) {
      this.hiddenLength[1](this.hiddenMids.size);
    }
  }

  /**
   * Call as a page of history starts loading, and the result once it is there
   *
   * @param justLoad the page is only fetched ahead, not rendered
   */
  public trackPage(justLoad?: boolean) {
    const {shownItems} = this;
    return (isFailed?: boolean) => {
      if(!untrack(() => this.getValue())) {
        return;
      }

      // where all is hidden there is nothing to scroll, and so no way to ask for the failed page again
      if(!justLoad && (isFailed || (this.shownItems === shownItems && ++this.emptyPages >= SENDER_FILTER_MAX_EMPTY_PAGES))) {
        this.paused[1](true);
      }

      // nothing may have moved for the scroll to ask for the next one
      this.chat.bubbles.checkHistoryEdges();
    };
  }

  private change(saved: MessageSenderFilter | undefined, suspended: boolean) {
    batch(() => {
      this.saved[1](saved);
      this.suspended[1](suspended);
      this.reset();
      this.chat.bubbles.applySenderFilter();
    });
    this.chat.topbar.updateSenderFilterPlate();
  }

  private reset() {
    this.hiddenMids.clear();
    this.hiddenLength[1](0);
    this.emptyPages = 0;
    this.paused[1](false);
  }
}
