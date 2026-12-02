import type {MyDocument} from '@appManagers/appDocsManager';
import type Chat from '@components/chat/chat';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import Modes from '@config/modes';
import ButtonMenu, {ButtonMenuItem, ButtonMenuItemOptions, ButtonMenuItemOptionsVerifiable, setButtonMenuItemDisabled} from '@components/buttonMenu';
import showDeleteMessagesPopup from '@components/popups/deleteMessages';
import showPinMessagePopup from '@components/popups/unpinMessage';
import {copyTextToClipboard} from '@helpers/clipboard';
import showSendNowPopup from '@components/popups/sendNow';
import {toastNew} from '@components/toast';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import findUpClassName from '@helpers/dom/findUpClassName';
import {createRoot} from 'solid-js';
import usePeerTranslation from '@hooks/usePeerTranslation';
import getSelectionElementFromTarget from '@components/chat/getSelectionElementFromTarget';
import attachMessageTap from '@components/chat/messageTap';
import getBubbleFullMid from '@components/chat/getBubbleFullMid';
import {canReactToMessage, getQuickReaction, QuickReaction} from '@components/chat/quickReaction';
import {isRichMessageActionTarget} from '@components/chat/bubbles/richMessageTargets';
import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent, simulateClickEvent} from '@helpers/dom/clickEvent';
import isSelectionEmpty from '@helpers/dom/isSelectionEmpty';
import {getWidgetSelectedText} from '@lib/widgetSandbox/selection';
import {Message, Poll, Chat as MTChat, MessageEntity, MessageMedia, InputStickerSet, StickerSet, Document, Reaction, Photo, SponsoredMessage, TextWithEntities, TodoItem, TodoCompletion, MessageReplyHeader, PollAnswer} from '@layer';
import assumeType from '@helpers/assumeType';
import showSponsoredPopup from '@components/popups/sponsored';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import PeerTitle from '@components/peerTitle';
import StackedAvatars from '@components/stackedAvatars';
import {IS_APPLE, IS_MOBILE} from '@environment/userAgent';
import showReactedListPopup from '@components/popups/reactedList';
import {ChatReactionsMenu, REACTION_CONTAINER_SIZE} from '@components/chat/reactionsMenu';
import {holdReactionFlight} from '@components/chat/reactionFlight';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {AppManagers} from '@lib/managers';
import positionMenu, {MenuPositionPadding, positionFloatingMenu} from '@helpers/positionMenu';
import {getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import contextMenuController from '@helpers/contextMenuController';
import {attachContextMenuListener} from '@helpers/dom/attachContextMenuListener';
import {getLinkFirstChild, holdLinkPlate} from '@helpers/dom/linkPress';
import filterAsync from '@helpers/array/filterAsync';
import appDownloadManager, {DownloadBlob} from '@lib/appDownloadManager';
import {NULL_PEER_ID, REPLIES_PEER_ID, SERVICE_PEER_ID} from '@appManagers/constants';
import {MessagesStorageKey, MyMessage} from '@appManagers/appMessagesManager';
import replaceContent from '@helpers/dom/replaceContent';
import wrapEmojiText, {wrapEmojiTextWithEntities} from '@lib/richTextProcessor/wrapEmojiText';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import showStickersPopup from '@components/popups/stickers';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';
import canSaveMessageMedia from '@appManagers/utils/messages/canSaveMessageMedia';
import {addToProfileMusic, getSavedMusicDocument, removeFromProfileMusic} from '@components/savedMusicActions';
import getGroupedText from '@appManagers/utils/messages/getGroupedText';
import confirmationPopup, {PopupConfirmationOptions} from '@components/confirmationPopup';
import Icon from '@components/icon';
import {ChatInputReplyTo} from '@components/chat/input';
import {makeFullMid} from '@components/chat/bubbles';
import AppStatisticsTab from '@components/sidebarRight/tabs/statistics';
import {ChatType} from './chatType';
import {canEditMessageMediaWithEditor, getEditMediaLangKey} from './editMessageMedia';
import {formatFullSentTime} from '@helpers/date';
import showToggleReadDatePopup from '@components/popups/toggleReadDate';
import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import {canEditMemberTag} from '@appManagers/utils/chats/memberTag';
import openEditMemberTag from '@components/memberTag/openEditMemberTag';
import ReactionElement from '@components/chat/reaction';
import ReactionsElement from '@components/chat/reactions';
import createReactionContextMenu from '@components/chat/reactionContextMenu';
import InputField from '@components/inputField';
import getMainGroupedMessage from '@appManagers/utils/messages/getMainGroupedMessage';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import getRichSelection from '@helpers/dom/getRichSelection';
import {getSingleTextSelection} from '@components/chat/messageTextCopy';
import cancelSelection from '@helpers/dom/cancelSelection';
import {getRichQuoteSelection, makeRichQuoteOfSelection} from '@components/chat/richQuoteSelection';
import {listenRichMessageCopy} from '@components/chat/richMessageCopy';
import detectLanguageForTranslation from '@helpers/detectLanguageForTranslation';
import {getMessageSourceText} from '@stores/peerLanguage';
import {showAdReport, showMessageReport} from '@components/popups/reportAd';
import showAboutAdPopup from '@components/popups/aboutAd';
import attachPlainMessageEditor from '@components/chat/inputEditor/plainField';
import deepEqual from '@helpers/object/deepEqual';
import showStarReactionPopup from '@components/popups/starReaction';
import getUniqueCustomEmojisFromMessage from '@appManagers/utils/messages/getUniqueCustomEmojisFromMessage';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import {getFullDate} from '@helpers/date/getFullDate';
import {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import {MySponsoredPeer} from '@appManagers/appChatsManager';
import showChecklistPopup from '@components/popups/checklist';
import createSubmenuTrigger, {CreateSubmenuArgs} from '@components/createSubmenuTrigger';
import noop from '@helpers/noop';
import {isSensitive} from '@helpers/restrictions';
import {hasSensitiveSpoiler} from '@components/wrappers/mediaSpoiler';
import {useIsFrozen} from '@stores/appState';
import prepareTextWithEntitiesForCopying from '@helpers/prepareTextWithEntitiesForCopying';
import {runWithHotReloadGuard} from '@lib/solidjs/runWithHotReloadGuard';
import {PartialByKeys} from '@types';
import {ContextMenuDeleteOptionText} from '@components/chat/contextMenuDeleteOptionText';
import getMarkupInSelection from '@helpers/dom/getMarkupInSelection';
import isNodeFullyInsideRange from '@helpers/dom/isNodeFullyInsideRange';
import parseEntities from '@lib/richTextProcessor/parseEntities';
import {concatTextsWithEntities} from '@lib/richTextProcessor/concatTextsWithEntities';
import {shouldShufflePollOptions, shufflePollOptions} from './bubbleParts/pollMessageContent/shuffle';
import {truncateTextWithEntities} from '@lib/richTextProcessor/truncateTextWithEntities';
import {pollOptionToLink} from './bubbleParts/pollMessageContent/pollToOptionLink';
import {getPollVoteRestrictionPeerId} from '@appManagers/utils/polls/pollVoteRestriction';
import {getPollVoteRestrictionText} from './bubbleParts/pollMessageContent/pollVoteRestriction';
import {canViewPollStatistics as canViewPollStatisticsForMessage} from './bubbleParts/pollMessageContent/pollStatistics';
import {canCopyMediaToClipboard, CopyableMedia} from '@helpers/copyMediaToClipboard';
import {findRegisteredMediaPeekElement, getRegisteredMediaPeekSource} from '@components/mediaPeek/sources';
import copyMessageMediaWithFeedback from '@components/copyMessageMediaWithFeedback';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';
import isLocalMessage from '@appManagers/utils/messages/isLocalMessage';
import canReplyToMessage from '@appManagers/utils/messages/canReplyToMessage';
import {flattenRichMessageSummary, isRichMessagePart} from '@lib/richMessage';
import verifyMenuItem from '@helpers/verifyMenuItem';
import getStickeredMedia from '@appManagers/utils/stickers/getStickeredMedia';
import {getStickerSetInputById} from '@appManagers/utils/stickers/getStickerSetInput';
import getDocumentNameToCopy from '@appManagers/utils/docs/getDocumentNameToCopy';
import {copyPhoneNumber} from '@helpers/copyContact';
import getGiftMessageSendAction from '@appManagers/utils/messages/getGiftMessageSendAction';
import isContentProtected from '@lib/widgetSandbox/protection';
import getNoForwardsInfo from '@components/chat/noForwardsInfo';
import canLookupMessageAuthor from '@appManagers/utils/messages/canLookupMessageAuthor';
import canDeletePollAnswer from '@appManagers/utils/polls/canDeletePollAnswer';
import {serverNow} from '@helpers/tsNow';
import blockUserWithConfirmation from '@components/blockUser';
import {isWalletAvailable, isWalletReleased} from '@lib/wallet/release';

let rateTranscriptionTitleId = 0;

type ChatContextMenuButton = ButtonMenuItemOptions & {
  verify: () => boolean | Promise<boolean>,
  notDirect?: () => boolean,
  withSelection?: true,
  isSponsored?: true,
  // offered on a welcome message too (layer 229): its section only edits, copies and deletes
  welcome?: true,
  localName?: 'views' | 'emojis' | 'sponsorInfo' | 'sponsorAdditionalInfo'
};

export function getSponsoredMessageButtons(options: {
  message?: SponsoredMessage | MySponsoredPeer,
  handleReportAd: () => void,
  handleCopy?: () => void,
  extraVerify?: () => boolean,
}): ChatContextMenuButton[] {
  const {
    message,
    extraVerify = () => true,
    handleReportAd,
    handleCopy
  } = options;
  if(!message) return []

  const canReport = message._ === 'sponsoredPeer' ? true : message.pFlags.can_report;

  return [
    {
      icon: 'info',
      text: 'Chat.Message.Sponsored.What',
      onClick: () => {
        showSponsoredPopup();
      },
      verify: () => extraVerify() && !canReport,
      isSponsored: true
    }, {
      icon: 'info',
      text: 'AboutRevenueSharingAds',
      onClick: () => {
        showAboutAdPopup();
      },
      verify: () => extraVerify() && !!canReport,
      isSponsored: true
    }, {
      icon: 'hand',
      text: 'HideAd',
      onClick: () => {
        hotReloadGuard.showPremiumPopup({feature: 'no_ads'});
      },
      verify: () => extraVerify() && !canReport,
      isSponsored: true
    }, {
      icon: 'hand',
      text: 'ReportAd',
      onClick: handleReportAd,
      verify: () => extraVerify() && !!canReport,
      isSponsored: true
    }, {
      icon: 'crossround',
      text: 'RemoveAds',
      onClick: () => {
        hotReloadGuard.showPremiumPopup({feature: 'no_ads'});
      },
      verify: () => extraVerify() && !!canReport,
      isSponsored: true
    }, {
      icon: 'copy',
      text: 'Copy',
      onClick: handleCopy,
      verify: () => handleCopy != null && extraVerify(),
      isSponsored: true
    }, {
      regularText: message.sponsor_info ? wrapEmojiText(message.sponsor_info) : undefined,
      separator: true,
      secondary: true,
      onClick: () => copyTextToClipboard(message.sponsor_info),
      verify: () => extraVerify() && !!message.sponsor_info,
      isSponsored: true
    }, {
      regularText: message.additional_info ? wrapEmojiText(message.additional_info) : undefined,
      separator: true,
      secondary: true,
      onClick: () => copyTextToClipboard(message.additional_info),
      verify: () => extraVerify() && !!message.additional_info,
      isSponsored: true
    }]
}

// * what a tap on takes itself, never the message's menu: links, names, replies, media, controls of any kind (a rich
// * message's buttons and the media its page opens, a checklist's items). What takes a tap elsewhere stops its press
// * or cancels its click (`attachMessageTap`)
const MESSAGE_TAP_TAKEN_SELECTOR = [
  '.name',
  '.peer-title',
  '.reply',
  '.document',
  '.audio',
  // 'avatar-element',
  'a',
  '.bubble-beside-button',
  'replies-element',
  '[data-saved-from]:not(.bubble)',
  'poll-element',
  '.attachment',
  '.reply-markup-button',
  '.bubble-view-button',
  '.webpage',
  '.bubbles-group-avatar',
  '.bubble-service-button',
  '.time-widget-network',
  'reaction-element',
  '.code-header-button',
  'button',
  'input',
  'label',
  '[role="button"]',
  '[role="checkbox"]',
  // * a poll's answer of one choice
  '[role="radio"]'
].join(', ');

function isMessageTapTaken(target: EventTarget) {
  return !!(target as HTMLElement).closest(MESSAGE_TAP_TAKEN_SELECTOR) || isRichMessageActionTarget(target);
}

export default class ChatContextMenu {
  private buttons: ChatContextMenuButton[];
  private element: HTMLElement;

  private isSelectable: boolean;
  private isSelected: boolean;
  private target: HTMLElement;
  private isTargetAGroupedItem: boolean;
  /**
   * The media the pressed element shows when it belongs to a page rather than to the message - a rich
   * message's photos and videos are its page's blocks, and `message.media` holds nothing of them.
   */
  private richMedia: CopyableMedia;
  private isTextSelected: boolean;
  /** Text selected in the message's widget (getWidgetSelectedText): copied as it is, none of the text actions take it. */
  private isWidgetTextSelected: boolean;
  private isTextFromMultipleMessagesSelected: boolean;
  private selectedText: ReturnType<typeof getSingleTextSelection>;
  private isAnchorTarget: boolean;
  private isUsernameTarget: boolean;
  private isEmailTarget: boolean;
  private isSponsored: boolean;
  private isOverBubble: boolean;
  private isTag: boolean;
  private reactionElement: ReactionElement;
  private peerId: PeerId;
  private mid: number;
  private message: Message.message | Message.messageService;
  private messageFromLog: Message.message | Message.messageService;
  private mainMessage: Message.message | Message.messageService;
  private sponsoredMessage: SponsoredMessage;
  private noForwards: boolean;
  private checklistItem: {item: TodoItem, completion?: TodoCompletion};
  private pollAnswer: {
    idx: number;
    value: PollAnswer.pollAnswer;
  };

  private reactionsMenu: ChatReactionsMenu;
  private listenerSetter: ListenerSetter;
  private attachListenerSetter: ListenerSetter;

  private viewerPeerId: PeerId;
  private middleware: ReturnType<typeof getMiddleware>;
  private canOpenReactedList: boolean;

  private emojiInputsPromise: CancellablePromise<InputStickerSet.inputStickerSetID[]>;
  private groupedMessages: Message.message[];
  private linkToMessage: Awaited<ReturnType<ChatContextMenu['getUrlToMessage']>>;
  private selectedMessagesText: PartialByKeys<Awaited<ReturnType<ChatContextMenu['getSelectedMessagesText']>>, 'html'>;
  private selectedMessages: MyMessage[];
  private avatarPeerId: number;
  private avatarElement: HTMLElement;
  private copyMediaButton: ChatContextMenuButton;

  private isLegacy: boolean;
  private messagePeerId: number;

  private canViewReadTime: boolean;
  private messageLanguage: TranslatableLanguageISO;
  private bubble?: HTMLElement;

  constructor(
    private chat: Chat,
    private managers: AppManagers
  ) {
    this.listenerSetter = new ListenerSetter();
    this.attachListenerSetter = new ListenerSetter();
    this.middleware = getMiddleware();
    // * a selection in a rich message copies its blocks, by the keyboard as by Copy here
    listenRichMessageCopy();
  }

  public attachTo(element: HTMLElement) {
    this.attachListenerSetter.removeAll();

    if(IS_TOUCH_SUPPORTED/*  && false */) {
      // Reaction taps are handled by the inner bubbles delegate, which stops
      // the synthetic mousedown before it reaches this container. Listen to
      // touchstart in capture phase so a real hold can still open the same
      // reaction-specific menu without changing the normal tap behavior.
      attachContextMenuListener({
        element,
        callback: (e) => {
          // A hardware keyboard on a touch-capable device uses the same
          // synthetic contextmenu path as desktop, without a touchend to wait for.
          if(Modes.a11y && e.type === 'contextmenu' && !e.isTrusted) {
            if(!this.chat.selection.isSelecting) this.onContextMenu(e);
            return;
          }
          if(
            !this.chat.selection.isSelecting &&
            (e.target as HTMLElement).closest('reaction-element')
          ) {
            this.onContextMenu(e);
            const options = {
              capture: true,
              once: true
            };
            const listenerSetter = this.attachListenerSetter;
            function onTouchEnd(e: TouchEvent) {
              listenerSetter.removeManual(element, 'touchcancel', onTouchCancel, options);
              cancelEvent(e);
            }
            function onTouchCancel() {
              listenerSetter.removeManual(element, 'touchend', onTouchEnd, options);
            }
            listenerSetter.add(element)('touchend', onTouchEnd, options);
            listenerSetter.add(element)('touchcancel', onTouchCancel, options);
          }
        },
        listenerSetter: this.attachListenerSetter,
        listenerOptions: {capture: true}
      });

      attachMessageTap({
        element,
        listenerSetter: this.attachListenerSetter,
        getBubble: (e) => {
          if(this.chat.selection.isSelecting || isMessageTapTaken(e.target)) {
            return;
          }

          return getSelectionElementFromTarget(e.target);
        },
        canDoubleTap: (bubble) => !!this.getQuickReactionMessage(bubble) && this.quickReactions.get(bubble) !== null,
        onPress: (bubble) => void this.prepareQuickReaction(bubble),
        onTap: this.onContextMenu,
        onDoubleTap: (bubble) => {
          void this.sendQuickReaction(bubble).catch((error) => this.chat.log('quick reaction error', error));
        }
      });
    } else attachContextMenuListener({
      element,
      callback: this.onContextMenu,
      listenerSetter: this.attachListenerSetter
    });

    // * handle message deletion
    this.attachListenerSetter.add(rootScope)('history_delete', ({peerId, msgs}) => {
      if(peerId !== this.chat.peerId) {
        return;
      }

      if(this.mid && msgs.has(this.mid)) {
        contextMenuController.close();
        return;
      }

      if(this.chat.selection.isSelecting && this.selectedMessages) {
        const hasDeletedSelectedMessage = this.selectedMessages.some((message) => msgs.has(message.mid));
        if(hasDeletedSelectedMessage) {
          contextMenuController.close();
          return;
        }
      }

      if(this.groupedMessages) {
        const hasDeletedGroupedMessage = this.groupedMessages.some((message) => msgs.has(message.mid));
        if(hasDeletedGroupedMessage) {
          contextMenuController.close();
        }
      }
    });

    this.attachListenerSetter.add(rootScope)('ephemeral_history_delete', ({peerId, msgs}) => {
      if(peerId !== this.chat.peerId) {
        return;
      }

      if(this.mid && msgs.has(this.mid)) {
        contextMenuController.close();
        return;
      }

      if(this.groupedMessages?.some((message) => msgs.has(message.mid))) {
        contextMenuController.close();
      }
    });
  }

  /**
   * The message a double tap on a bubble can put a quick reaction on: one the reactions menu reacts to, but not in Saved
   * Messages, whose reactions are tags (the hover button does not come there either)
   */
  private getQuickReactionMessage(bubble: HTMLElement) {
    const {chat} = this;
    if(
      chat.selection.isSelecting ||
      chat.type === ChatType.Logs ||
      chat.type === ChatType.Static ||
      chat.peerId === rootScope.myId
    ) {
      return;
    }

    const message = chat.getMessage(getBubbleFullMid(bubble));
    return canReactToMessage(message) ? message : undefined;
  }

  // * the bubbles a double tap has a quick reaction for, or has none for (`null`), looked up anew as every press on them
  // * begins (the chat's reactions may have changed since): a tap waits for a second one only where it has one, or has
  // * not heard yet
  private quickReactions = new WeakMap<HTMLElement, QuickReaction | null>();
  private quickReactionLookups = new WeakSet<HTMLElement>();
  private async prepareQuickReaction(bubble: HTMLElement) {
    const {managers} = this;
    const message = this.getQuickReactionMessage(bubble);
    if(!message || this.quickReactionLookups.has(bubble)) return;
    this.quickReactionLookups.add(bubble);
    const quickReaction = await getQuickReaction(managers, message).catch(noop);
    this.quickReactionLookups.delete(bubble);
    this.quickReactions.set(bubble, quickReaction || null);
  }

  private async sendQuickReaction(bubble: HTMLElement) {
    const {chat, managers} = this;
    const message = this.getQuickReactionMessage(bubble);
    if(!message) return;
    const peerId = chat.peerId;
    const quickReaction = await getQuickReaction(managers, message);
    if(!quickReaction || chat.peerId !== peerId || !bubble.isConnected || chat.selection.isSelecting) return;
    chat.sendReaction(quickReaction);
  }

  public onContextMenu = (e: MouseEvent | Touch | TouchEvent) => {
    if(this.chat.type === ChatType.Static) return;

    let bubble: HTMLElement, contentWrapper: HTMLElement, avatar: HTMLElement;

    try {
      contentWrapper = findUpClassName(e.target, 'bubble-content-wrapper');
      bubble = contentWrapper ? contentWrapper.parentElement : findUpClassName(e.target, 'bubble');
      avatar = findUpClassName(e.target, 'bubbles-group-avatar') as HTMLElement || undefined;
    } catch(e) {}

    // ! context menu click by date bubble (there is no pointer-events)
    if((!bubble || bubble.classList.contains('bubble-first')) && !avatar) return;

    let element = this.element;
    // `!('touches' in e)` is the cross-realm-safe equivalent of `instanceof MouseEvent`: it stays true
    // for a Document PiP window's mouse event (whose constructor is a different realm, so `instanceof`
    // the main realm's MouseEvent is false) while still excluding TouchEvent/Touch — otherwise the
    // native browser context menu wasn't suppressed on right-click inside the popped-out client.
    if(!('touches' in e) && 'preventDefault' in e) (e as any).preventDefault();
    if(element && element.classList.contains('active')) {
      return false;
    }
    if(!('touches' in e) && 'cancelBubble' in e) (e as any).cancelBubble = true;

    let mid = avatar ? 0 : +bubble.dataset.mid;
    if(!mid && mid !== 0) {
      return;
    }

    if(avatar && !avatar.dataset.peerId) {
      toastNew({langPackKey: 'HidAccount'});
      return;
    }

    const paidReactionElement = (e.target as HTMLElement).closest('.reaction.is-paid');
    if(paidReactionElement) {
      showStarReactionPopup(bubble.dataset.peerId.toPeerId(), mid, this.chat);
      return;
    }

    const reactionElement = (e.target as HTMLElement).closest('reaction-element') as ReactionElement;
    const tagReactionElement = reactionElement?.classList.contains('reaction-tag') ? reactionElement : undefined;
    if(
      reactionElement &&
      !tagReactionElement &&
      !this.chat.selection.isSelecting &&
      !findUpClassName(e.target, 'tooltip')
    ) {
      const reactionsElement = reactionElement.parentElement as ReactionsElement;
      if(reactionsElement?.getContext) {
        const context = reactionsElement.getContext();
        const reaction = reactionElement.reactionCount.reaction;
        const canOpenReactionMenu =
          reaction._ === 'reactionCustomEmoji' ||
          !!context.reactions?.pFlags.can_see_list ||
          context.peerId.isUser();
        if(canOpenReactionMenu) {
          void this.openReactionContextMenu(reactionElement, reactionsElement);
          return;
        }
      }
    }

    let checklistItemId: number;
    const checklistItemElement = (e.target as HTMLElement).closest('[data-checklist-item-id]');
    if(checklistItemElement) {
      checklistItemId = +(checklistItemElement as HTMLElement).dataset.checklistItemId;
    }

    let pollOptionIdx: number;
    const pollOptionElement = (e.target as HTMLElement).closest('[data-poll-option-idx]');
    if(pollOptionElement) {
      pollOptionIdx = +(pollOptionElement as HTMLElement).dataset.pollOptionIdx;
    }

    const prepareForMessage = async() => {
      const isSponsored = this.isSponsored = mid < 0;
      this.isSelectable = this.chat.selection.canSelectBubble(bubble);
      this.messagePeerId = bubble ? bubble.dataset.peerId.toPeerId() : undefined;
      this.peerId = this.messagePeerId ?? this.chat.peerId;
      this.target = e.target as HTMLElement;
      // a widget's selected text is not the message's: copying it is all there is to do with it
      this.isWidgetTextSelected = !!(bubble && getWidgetSelectedText(bubble));
      this.isTextSelected = !this.isWidgetTextSelected && !isSelectionEmpty();
      this.isAnchorTarget = this.target.tagName === 'A' && (
        (this.target as HTMLAnchorElement).target === '_blank' ||
        this.target.classList.contains('anchor-url')
      );
      this.isEmailTarget = this.isAnchorTarget && (this.target as HTMLAnchorElement).href.startsWith('mailto:');
      this.isUsernameTarget = this.target.tagName === 'A' && this.target.classList.contains('mention');
      this.isTag = !!tagReactionElement;
      this.reactionElement = tagReactionElement as ReactionElement;

      if(this.isTag && !rootScope.premium) {
        hotReloadGuard.showPremiumPopup({feature: 'saved_tags'});
        return;
      }

      // * the message the selected text is of, the selection cut to its text: a triple click puts the
      // * selection's ends on the elements around a line, not in its text
      this.selectedText = this.isTextSelected ?
        getSingleTextSelection(getAppWindow().getSelection().getRangeAt(0), '.spoilers-container') :
        undefined;
      this.isTextFromMultipleMessagesSelected = this.isTextSelected && !this.selectedText;

      this.sponsoredMessage = isSponsored ? (bubble as any).message.sponsoredMessage : undefined;

      const mids = avatar ? [] : await this.chat.getMidsByMid(this.messagePeerId, mid);
      // * если открыть контекстное меню для альбома не по бабблу, и последний элемент не выбран, чтобы показать остальные пункты
      if(this.chat.selection.isSelecting && !contentWrapper && mid) {
        if(isSponsored) {
          return;
        }

        if(mids.length > 1) {
          const selectedMid = this.chat.selection.isMidSelected(this.messagePeerId, mid) ?
            mid :
            mids.find((mid) => this.chat.selection.isMidSelected(this.messagePeerId, mid));
          if(selectedMid) {
            mid = selectedMid;
          }
        }
      }

      this.isOverBubble = !!contentWrapper;

      this.avatarPeerId = avatar && avatar.dataset.peerId.toPeerId();
      this.avatarElement = avatar;

      // * an album item in the chat carries the mid of its own message; anything else wearing the class
      // * (a rich message's collage, whose items are blocks of a page) has none and the menu is the
      // * whole message's - `+undefined` as a mid left it with no message at all, and nothing opened
      const groupedItem = findUpClassName(this.target, 'grouped-item');
      const groupedItemMid = groupedItem && +groupedItem.dataset.mid;
      this.isTargetAGroupedItem = !!groupedItemMid;
      this.mid = groupedItemMid || mid;

      // * what the page registered for the element pressed, when a rich message's media was pressed
      this.richMedia = this.getTargetRichMedia();

      this.isLegacy = this.messagePeerId && this.messagePeerId !== this.peerId;
      this.isSelected = this.chat.selection.isMidSelected(this.messagePeerId, this.mid);
      this.message = avatar ? undefined : (bubble as any).message || this.chat.getMessageByPeer(this.messagePeerId, this.mid);
      this.groupedMessages = (this.message as Message.message)?.grouped_id ? await this.managers.appMessagesManager.getMessagesByGroupedId((this.message as Message.message).grouped_id) : undefined;
      if(!groupedItem && this.groupedMessages) this.message = getMainGroupedMessage(this.groupedMessages);
      this.mainMessage = this.groupedMessages ? getMainGroupedMessage(this.groupedMessages) : this.message;
      this.selectedMessages = this.chat.selection.isSelecting && !avatar ? await this.chat.selection.getSelectedMessages() : undefined;
      this.noForwards = this.message && !isSponsored && !(await Promise.all((this.selectedMessages || [this.message]).map((message) => this.managers.appMessagesManager.canForward(message)))).every(Boolean);
      this.viewerPeerId = undefined;
      this.canOpenReactedList = undefined;
      this.linkToMessage = await this.getUrlToMessage();
      this.selectedMessagesText = await this.getSelectedMessagesText();
      this.messageLanguage = await this.getMessageLanguage();
      this.bubble = findUpClassName(e.target, 'bubble');

      if(checklistItemId) {
        const media = (this.message as Message.message).media as MessageMedia.messageMediaToDo;
        this.checklistItem = {
          item: media.todo.list.find((item) => item.id === checklistItemId),
          completion: media.completions?.find((completion) => completion.id === checklistItemId)
        };
      } else {
        this.checklistItem = undefined;
      }

      if(pollOptionIdx !== undefined) {
        const media = (this.message as Message.message).media as MessageMedia.messageMediaPoll;
        const answer = media?.poll?.answers?.[pollOptionIdx];
        this.pollAnswer = answer?._ === 'pollAnswer' ? {idx: pollOptionIdx, value: answer} : undefined;
      } else {
        this.pollAnswer = undefined;
      }
    };

    const prepareForLog = async() => {
      const log = this.chat.bubbles.logsByBubble.get(bubble);
      try {
        const entry = await this.chat.bubbles.resolveAdminLog({
          log,
          noJsx: true
        });

        this.selectedMessagesText = await runWithHotReloadGuard(entry.getCopyText);
        this.messageFromLog = entry.type === 'default' ? entry.message : undefined;
      } catch{}
    };

    const openMenu = async() => {
      if(this.chat.type === ChatType.Logs) {
        await prepareForLog();
      } else {
        await prepareForMessage();
      }

      const initResult = await this.init();
      if(!initResult) {
        return;
      }

      element = initResult.element;
      const {cleanup, destroy, menuPadding, reactionsMenu, reactionsMenuPosition} = initResult;
      const reactionsCallbacks = reactionsMenu && ChatContextMenu.appendReactionsMenu({element, reactionsMenu, reactionsMenuPosition});

      const side: 'left' | 'right' = !bubble || bubble.classList.contains('is-in') ? 'left' : 'right';
      // bubble.parentElement.append(element);
      // appImManager.log('contextmenu', e, bubble, side);
      positionMenu((e as TouchEvent).touches ? (e as TouchEvent).touches[0] : e as MouseEvent, element, side, menuPadding);

      const cleanupHighlight = this.highlightPollAnswer();

      // * the menu belongs to a message, not to an avatar — highlight it the way it gets selected
      const activeElement = bubble && getSelectionElementFromTarget(e.target);
      activeElement && this.chat.bubbles.toggleActiveBubble(activeElement, true);
      // * and a link it was opened on lights its plate while it is open
      const releaseLinkPlate = holdLinkPlate(e.target);

      // if(reactionsMenu) {
      //   reactionsMenu.widthContainer.style.top = element.style.top;
      //   reactionsMenu.widthContainer.style.left = element.style.left;
      //   reactionsMenu.widthContainer.style.setProperty('--menu-width', element[reactionsMenuPosition === 'vertical' ? 'offsetHeight' : 'offsetWidth'] + 'px');
      //   element.parentElement.append(reactionsMenu.widthContainer);
      //   if(isReactionsMenuVisible) void reactionsMenu.container.offsetLeft; // reflow
      // }

      contextMenuController.openBtnMenu(element, () => {
        reactionsCallbacks?.onClose();
        cleanupHighlight?.();
        activeElement && this.chat.bubbles.toggleActiveBubble(activeElement, false);
        releaseLinkPlate?.();

        this.mid = 0;
        this.peerId = undefined;
        this.target = null;
        // * the chat outlives its bubbles: a kept bubble stayed in memory after it left the DOM
        this.bubble = undefined;
        // * the selection's message too: it points into the chat's bubbles as well
        this.selectedText = undefined;
        this.viewerPeerId = undefined;
        this.canOpenReactedList = undefined;
        cleanup();

        setTimeout(() => {
          destroy();
        }, 300);
      }, Modes.a11y ? (e.target as HTMLElement).closest<HTMLElement>('[tabindex], button, a[href]') || bubble : undefined);

      reactionsCallbacks?.onAfterInit();
    };

    openMenu();
  };

  private async openReactionContextMenu(
    reactionElement: ReactionElement,
    reactionsElement: ReactionsElement
  ) {
    this.cleanup();
    const middleware = this.middleware.get();
    const reactionListenerSetter = new ListenerSetter();
    const context = reactionsElement.getContext();
    const appDocument = getAppWindow().document;
    let pending = true;
    const cancelPending = () => {
      if(pending && middleware()) {
        this.middleware.clean();
      }
    };
    const removePendingListeners = () => {
      appDocument.removeEventListener('pointerdown', cancelPending, true);
      appDocument.removeEventListener('keydown', cancelPending, true);
    };
    appDocument.addEventListener('pointerdown', cancelPending, {capture: true, once: true});
    appDocument.addEventListener('keydown', cancelPending, {capture: true, once: true});
    middleware.onClean(removePendingListeners);
    reactionListenerSetter.add(rootScope)('history_delete', ({peerId, msgs}) => {
      if(peerId !== context.peerId || !msgs.has(context.mid)) {
        return;
      }

      if(pending) {
        this.middleware.clean();
      } else {
        contextMenuController.close();
      }
    });

    let result: Awaited<ReturnType<typeof createReactionContextMenu>>;
    try {
      result = await createReactionContextMenu({
        chat: this.chat,
        managers: this.managers,
        reactionElement,
        reactionsElement,
        middleware,
        listenerSetter: reactionListenerSetter
      });
    } catch(err) {
      reactionListenerSetter.removeAll();
      if(middleware()) {
        this.middleware.clean();
      }
      return;
    } finally {
      pending = false;
      removePendingListeners();
    }

    if(!middleware() || !result || contextMenuController.isOpened()) {
      result?.destroy();
      reactionListenerSetter.removeAll();
      return;
    }

    const {element, destroy} = result;
    this.element = element;
    element.id = 'reaction-contextmenu';
    getOverlayRoot().append(element);

    const bubble = reactionElement.closest('.bubble');
    const alignment = bubble?.classList.contains('is-in') ? 'start' : 'end';
    positionFloatingMenu(
      reactionElement.getBoundingClientRect(),
      element,
      `top-${alignment}`,
      [0, 8]
    );

    contextMenuController.openBtnMenu(element, () => {
      this.element = undefined;
      reactionListenerSetter.removeAll();
      this.middleware.clean();
      setTimeout(destroy, 300);
    }, reactionElement);
  }

  private highlightPollAnswer() {
    if(!this.pollAnswer || !this.bubble) return;

    const bubbleContext = this.chat.bubbles.contexts.get(this.bubble);
    if(!bubbleContext?.pollMessageContentControls) return;

    bubbleContext.pollMessageContentControls.highlightAnswer?.(this.pollAnswer.idx);

    return () => {
      bubbleContext.pollMessageContentControls.highlightAnswer?.(null);
    }
  }

  public cleanup() {
    this.listenerSetter.removeAll();
    this.reactionsMenu && this.reactionsMenu.cleanup();
    this.middleware.clean();
  }

  public destroy() {
    this.cleanup();
    this.attachListenerSetter.removeAll();
  }

  private async filterButtons(buttons: ChatContextMenu['buttons']) {
    return filterAsync(buttons, async(button) => {
      let good: boolean;

      if((this.isSponsored && !button.isSponsored) || (!this.isSponsored && button.isSponsored)) {
        return false;
      }

      if(this.chat.type === ChatType.Welcome && !button.welcome) {
        return false;
      }

      // if((appImManager.chatSelection.isSelecting && !button.withSelection) || (button.withSelection && !appImManager.chatSelection.isSelecting)) {
      if(this.chat.selection.isSelecting && !button.withSelection) {
        good = false;
      } else {
        good = this.isOverBubble || IS_TOUCH_SUPPORTED || true ?
          await verifyMenuItem(button) :
          button.notDirect && await verifyMenuItem(button) && button.notDirect();
      }

      return !!good;
    });
  }

  /**
   * "Add member tag" / "Edit member tag" under a sender's avatar (desktop): someone else's, with the
   * right to set it, never in a channel's discussion group. An admin's needs that admin to be mine
   * to edit, which only the participant itself tells
   */
  private getAvatarMemberTagButton(): ChatContextMenuButton {
    const peerId = this.avatarPeerId;
    const rank = this.avatarElement && this.chat.bubbles.getAvatarAuthorRank(this.avatarElement);
    const chatId = this.chat.peerId.isAnyChat() ? this.chat.peerId.toChatId() : undefined;
    return {
      icon: rank ? 'edit' : 'tag_add',
      text: rank ? 'MemberTag.EditMember' : 'MemberTag.AddMember',
      onClick: () => openEditMemberTag(chatId, peerId),
      verify: async() => {
        const chat = chatId && apiManagerProxy.getChat(chatId);
        if(!chat || !peerId.isUser() || peerId === rootScope.myId || (chat as MTChat.channel).pFlags.has_link) {
          return false;
        }

        const participant = rank && rank.role !== 'member' ?
          await this.managers.appProfileManager.getParticipant(chatId, peerId).catch((): undefined => undefined) :
          undefined;
        return canEditMemberTag(chat, peerId, rootScope.myId, participant);
      }
    };
  }

  private setButtons() {
    if(this.chat.type === ChatType.Logs) {
      this.buttons = [
        {
          icon: 'copy',
          text: 'Copy',
          onClick: this.onCopyClick,
          verify: () => !!this.selectedMessagesText
        },
        {
          icon: 'download',
          text: 'DownloadMedia',
          onClick: () => {
            const media = getMediaFromMessage(this.messageFromLog, true);
            if(!media) return;
            appDownloadManager.downloadToDisc({media, queueId: this.chat.bubbles.lazyLoadQueue.queueId});
          },
          verify: () => this.messageFromLog && !!getMediaFromMessage(this.messageFromLog)
        }
      ];
      return;
    }

    if(this.isTag) {
      const tagTitle = this.reactionElement.findTitle();
      const reactionCount = this.reactionElement.reactionCount;
      const renameTitle: LangPackKey = tagTitle ? 'SavedTagRenameTag' : 'SavedTagLabelTag';
      this.buttons = [{
        icon: 'tag_filter',
        text: 'SavedTagFilterByTag',
        onClick: () => {
          this.chat.initSearch({reaction: reactionCount.reaction});
        },
        verify: () => true
      }, {
        icon: 'tag_name',
        text: renameTitle,
        onClick: async() => {
          const inputField = new InputField({
            maxLength: 12,
            label: 'SavedTagLabelPlaceholder'
          });

          tagTitle && inputField.setOriginalValue(tagTitle);

          await confirmationPopup({
            titleLangKey: renameTitle,
            descriptionLangKey: 'SavedTagLabelTagText',
            button: {
              langKey: 'Save'
            },
            inputField
          });

          this.managers.appReactionsManager.updateSavedReactionTag(
            reactionCount.reaction,
            inputField.value
          );
        },
        verify: () => true
      }, {
        icon: 'tag_crossed',
        text: 'SavedTagRemoveTag',
        onClick: () => {
          this.chat.sendReaction({message: this.message, reaction: reactionCount.reaction});
        },
        verify: () => true,
        danger: true
      }, {
        // icon: 'smile',
        text: 'Loading',
        onClick: () => {
          this.emojiInputsPromise.then((inputs) => {
            showStickersPopup(inputs, true, this.chat.input);
          });
        },
        verify: () => reactionCount.reaction._ === 'reactionCustomEmoji',
        localName: 'emojis'
      }];
      return;
    }

    if(this.avatarPeerId !== undefined) {
      const getStack = () => this.chat.appImManager.getStackFromElement(this.target);
      const openPeer = () => {
        this.chat.appImManager.setInnerPeer({
          peerId: this.avatarPeerId,
          stack: getStack()
        });
      };

      this.buttons = [{
        icon: 'user',
        text: 'VoiceChat.OpenProfile',
        onClick: () => void hotReloadGuard.showPeerProfilePopup({
          peerId: this.avatarPeerId,
          stack: getStack()
        }),
        // * a forward's hidden author has no profile to open
        verify: () => this.avatarPeerId !== NULL_PEER_ID
      }, {
        icon: 'message',
        text: 'SendMessage',
        onClick: openPeer,
        verify: () => this.chat.peerId !== this.avatarPeerId && this.avatarPeerId.isUser()
      }, {
        icon: 'newgroup',
        text: 'OpenGroup2',
        onClick: openPeer,
        verify: () => this.chat.peerId !== this.avatarPeerId && this.managers.appPeersManager.isAnyGroup(this.avatarPeerId)
      }, {
        icon: 'newchannel',
        text: 'OpenChannel2',
        onClick: openPeer,
        verify: () => this.chat.peerId !== this.avatarPeerId && this.managers.appPeersManager.isBroadcast(this.avatarPeerId)
      }, {
        icon: 'mention',
        text: 'Mention',
        onClick: () => {
          this.chat.input.mentionUser(this.avatarPeerId, false);
        },
        verify: () => /* this.avatarPeerId.isUser() &&  */this.chat.canSend('send_plain')
      }, {
        icon: 'search',
        text: 'Search',
        onClick: () => {
          this.chat.initSearch({filterPeerId: this.avatarPeerId});
        },
        verify: () => this.chat.isAnyGroup
      }, this.getAvatarMemberTagButton()];
      return;
    }

    const isGif = this.getMessageDocument()?.type === 'gif';

    // * copying the selected text, or anything that hands it out to be copied (the search field)
    const canCopySelectedText = () => this.canCopyText() &&
      !!((this.message as Message.message).message || (this.message as Message.message).rich_message) &&
      this.isTextSelected;

    const verifyFavoriteSticker = async(toAdd: boolean) => {
      const doc = this.getMessageDocument();
      if(!doc?.sticker && !isGif) {
        return false;
      }

      const favedStickers = await (isGif ? this.managers.acknowledged.appGifsManager.getGifs() : this.managers.acknowledged.appStickersManager.getFavedStickersStickers());
      if(!favedStickers.cached) {
        return false;
      }

      const found = (await favedStickers.result).some((_doc) => _doc.id === doc.id);
      return toAdd ? !found : found;
    };

    const self = this;
    const pollVoteRestrictionsButton: ChatContextMenuButton = {
      onClick: noop,
      keepOpen: true,
      secondary: true,
      separatorDown: true,
      className: 'is-static',
      verify: async() => {
        const textElement = await this.getPollVoteRestrictionsText();
        if(!textElement) return false;

        pollVoteRestrictionsButton.textElement = textElement;
        return true;
      }
    };

    this.buttons = [this.createRateTranscriptionButton(), pollVoteRestrictionsButton, {
      // an anchored ephemeral message looks like any other, so the menu says first whose version
      // it is — above the choice to revert it (desktop's `InsertPollMenuLabel`, Android's hint)
      regularText: i18n('Ephemeral.AnchoredAbout'),
      className: 'ephemeral-context-about',
      secondary: true,
      separatorDown: true,
      // a label, not an action: keyboard focus starts at the first thing to do
      onClick: undefined,
      verify: () => isAnchoredEphemeralMessage(this.message)
    }, {
      // secondary: true,
      onClick: () => {
        if(this.canViewReadTime === false) {
          showToggleReadDatePopup(this.peerId, 'readTime');
        }
      },
      verify: () => this.peerId.isUser() && this.managers.appMessagesManager.canViewMessageReadParticipants(this.message),
      notDirect: () => true,
      localName: 'views',
      checkForClose: () => {
        return this.canViewReadTime !== undefined;
      }
    }, createSubmenuTrigger({
      options: {
        icon: 'more',
        get regularText() { return self.checklistItem ? wrapEmojiTextWithEntities(self.checklistItem.item.title) : undefined },
        verify: () => this.checklistItem !== undefined,
        separatorDown: true
      },
      createSubmenu: this.createChecklistItemSubmenu
    }) as ChatContextMenuButton, createSubmenuTrigger({
      options: {
        icon: 'more',
        get regularText() {
          if(!self.pollAnswer) return undefined;
          const truncated = truncateTextWithEntities(self.pollAnswer.value.text.text, self.pollAnswer.value.text.entities, 24);
          return wrapEmojiTextWithEntities({_: 'textWithEntities', ...truncated});
        },
        verify: () => this.pollAnswer !== undefined,
        separatorDown: true
      },
      createSubmenu: this.createPollAnswerSubmenu
    }) as ChatContextMenuButton, {
      icon: 'send2',
      text: 'MessageScheduleSend',
      onClick: this.onSendScheduledClick,
      verify: () => this.chat.type === ChatType.Scheduled && !this.message.pFlags.is_outgoing
    }, {
      icon: 'send2',
      text: 'Message.Context.Selection.SendNow',
      onClick: this.onSendScheduledClick,
      verify: () => this.chat.type === ChatType.Scheduled &&
        this.isSelected &&
        !this.chat.selection.selectionSendNowBtn.hasAttribute('disabled'),
      notDirect: () => true,
      withSelection: true
    }, {
      icon: 'schedule',
      text: 'MessageScheduleEditTime',
      onClick: () => {
        this.chat.input.scheduleSending(() => {
          assumeType<Message.message>(this.message);
          this.managers.appMessagesManager.editMessage(this.message, this.message.message, {
            scheduleDate: this.chat.input.scheduleDate,
            scheduleRepeatPeriod: this.chat.input.scheduleRepeatPeriod,
            entities: this.message.entities
          });

          this.chat.input.onMessageSent(false, false);
        }, new Date(this.message.date * 1000), (this.message as Message.message).schedule_repeat_period);
      },
      verify: () => this.chat.type === ChatType.Scheduled
    }, {
      icon: 'message_quote',
      text: 'Quote',
      onClick: this.onQuoteClick,
      verify: async() => /* await this.chat.canSend() && */
        !isEphemeralMessage(this.message) &&
        !isAnchoredEphemeralMessage(this.message) &&
        !isLocalMessage(this.message) &&
        this.hasComposer() &&
        !!((this.message as Message.message).message || (this.message as Message.message).rich_message) &&
        this.isTextSelected &&
        !this.isTextFromMultipleMessagesSelected &&
        // * the text shown is a translation, one's own messages' too: a quote is of the original
        !this.isShownTranslated() &&
        // * a reply that cannot be typed here goes to another chat, which a protected message never may
        (this.chat.bubbles.canForward(this.message) || await this.chat.canReplyHere()) &&
        // * a rich message's quote takes a date or a formula whole by itself
        ((this.message as Message.message).rich_message ? (() => {
          const selected = getRichQuoteSelection(this.selectedText.range);
          return !!selected && !!makeRichQuoteOfSelection(selected, Infinity);
        })() : (() => {
          const {date} = getMarkupInSelection(['date'], true);
          return !date.elements[0] || isNodeFullyInsideRange(getAppWindow().getSelection().getRangeAt(0), getLinkFirstChild(date.elements[0]));
        })())
    }, {
      icon: 'reply',
      text: 'Reply',
      onClick: this.onReplyClick,
      verify: async() => !this.isLegacy &&
        canReplyToMessage(this.message) &&
        // await this.chat.canSend() &&
        this.hasComposer() &&
        this.chat.type !== ChatType.Scheduled &&
        (this.chat.bubbles.canForward(this.message) || await this.chat.canReplyHere())/* ,
      cancelEvent: true */
    }, {
      icon: 'bubblereply',
      text: 'ViewReplies',
      textArgs: [(this.message as Message.message)?.replies?.replies],
      onClick: () => {
        this.chat.appImManager.openThread({
          peerId: this.message.peerId,
          threadId: this.message.mid,
          lastMsgId: 0
        });
      },
      verify: () => {
        // what an anchored message shows is not the post its replies belong to (desktop)
        if(this.chat.threadId || isAnchoredEphemeralMessage(this.message)) return false;
        const replies = (this.message as Message.message)?.replies;
        return !!(replies && !replies.pFlags.comments && replies.replies);
      }
    }, {
      icon: 'bubblereply',
      text: 'ViewAllReplies',
      onClick: () => {
        this.chat.appImManager.openThread({
          peerId: this.message.peerId,
          threadId: (this.message.reply_to as MessageReplyHeader.messageReplyHeader).reply_to_top_id,
          lastMsgId: this.message.mid
        });
      },
      verify: () => {
        if(this.chat.threadId) return false;
        const replies = (this.message as Message.message)?.replies;
        const replyTo = this.message?.reply_to as MessageReplyHeader.messageReplyHeader;
        return !!(!replies && replyTo?.reply_to_top_id);
      }
    }, {
      icon: isGif ? 'gifs' : 'favourites',
      text: isGif ? 'SaveToGIFs' : 'AddToFavorites',
      onClick: this.onFaveStickerClick.bind(this, false),
      verify: () => verifyFavoriteSticker(true)
    }, {
      icon: isGif ? 'crossgif' : 'crossstar',
      text: isGif ? 'Message.Context.RemoveGif' : 'DeleteFromFavorites',
      onClick: this.onFaveStickerClick.bind(this, true),
      verify: () => verifyFavoriteSticker(false)
    }, {
      icon: 'edit',
      text: 'Edit',
      welcome: true,
      onClick: this.onEditClick,
      verify: async() => (await this.managers.appMessagesManager.canEditMessage(this.message, 'text')) &&
        this.hasComposer() ||
        (this.message._ === 'message' && this.message.pFlags?.out && this.message.suggested_post && !this.message.suggested_post.pFlags?.accepted && !this.message.suggested_post.pFlags?.rejected)
    }, {
      icon: 'brush',
      text: getEditMediaLangKey(this.message as Message.message),
      onClick: this.onEditMediaClick,
      verify: async() => canEditMessageMediaWithEditor(this.message as Message.message) &&
        this.hasComposer() &&
        await this.managers.appMessagesManager.canEditMessage(this.message, 'text')
    }, {
      icon: 'plusround',
      text: 'ChecklistAddTasks',
      onClick: this.onAddTaskClick,
      verify: async() => {
        if(this.message._ !== 'message' || this.message.media?._ !== 'messageMediaToDo') return false
        if(this.message.pFlags.is_outgoing) return false
        return this.message.pFlags.out || this.message.media.todo.pFlags.others_can_append
      }/* ,
      cancelEvent: true */
    }, {
      icon: 'factcheck',
      text: (this.mainMessage as Message.message)?.factcheck ? 'EditFactCheck' : 'AddFactCheck',
      onClick: this.onEditFactCheckClick,
      verify: () => this.mainMessage && this.managers.appMessagesManager.canUpdateFactCheck(this.mainMessage.peerId, this.mainMessage.mid)
    }, {
      icon: 'copy',
      text: 'Copy',
      welcome: true,
      onClick: this.onCopyClick,
      verify: () => this.canCopyText() &&
        !!this.selectedMessagesText &&
        !this.isTextSelected &&
        !this.isWidgetTextSelected &&
        (!this.isAnchorTarget || (this.message as Message.message).message !== this.target.innerText)
    }, {
      icon: 'copy',
      text: 'Text.CopyLabel_PhoneNumber',
      onClick: () => copyPhoneNumber(this.getContactPhone()),
      verify: () => !!this.getContactPhone()
    }, this.createGiftMessageButton(), {
      icon: 'copy',
      text: 'Chat.CopySelectedText',
      welcome: true,
      onClick: this.onCopyClick,
      verify: () => (this.isWidgetTextSelected && this.canCopyText()) || canCopySelectedText()
    }, this.copyMediaButton = {
      icon: 'copy',
      text: 'MediaViewer.Context.Copy',
      welcome: true,
      onClick: this.onCopyMediaClick,
      verify: () => this.richMedia ?
        !this.contentNoForwards && canCopyMediaToClipboard(this.richMedia) :
        ChatContextMenu.canCopyMedia(
          this.message,
          this.target,
          this.contentNoForwards,
          this.chat.container
        ),
      keepOpen: true
    }, {
      icon: 'search',
      text: 'Chat.SearchSelected',
      onClick: () => {
        const selection = getAppWindow().getSelection();
        this.chat.initSearch({query: selection.toString()});
      },
      // * the search field would hand protected text out to be copied
      verify: canCopySelectedText
    }, {
      icon: 'copy',
      text: 'Message.Context.Selection.Copy',
      onClick: this.onCopyClick,
      verify: async() => {
        if(
          !this.isSelected ||
          this.noForwards
        ) {
          return false;
        }

        for(const [peerId, mids] of this.chat.selection.selectedMids) {
          const storageKey: MessagesStorageKey = `${peerId}_${this.chat.type === ChatType.Scheduled ? 'scheduled' : 'history'}`;
          for(const mid of mids) {
            const message = (await this.managers.appMessagesManager.getMessageFromStorage(storageKey, mid)) as Message.message;
            if(!!(message.message || message.rich_message)) {
              return true;
            }
          }
        }

        return false;
      },
      notDirect: () => true,
      withSelection: true
    }, {
      icon: 'copy',
      text: this.isEmailTarget ? 'Text.Context.Copy.Email' : 'CopyLink',
      welcome: true,
      onClick: this.onCopyAnchorLinkClick,
      verify: () => this.isAnchorTarget,
      withSelection: true
    }, {
      icon: 'copy',
      text: 'Text.Context.Copy.Username',
      welcome: true,
      onClick: () => {
        copyTextToClipboard(this.target.textContent);
      },
      verify: () => this.isUsernameTarget,
      withSelection: true
    }, {
      icon: 'copy',
      text: 'Text.Context.Copy.Hashtag',
      welcome: true,
      onClick: () => {
        copyTextToClipboard(this.target.textContent);
      },
      verify: () => this.target.classList.contains('anchor-hashtag'),
      withSelection: true
    }, {
      icon: 'premium_translate',
      text: 'TranslateMessage',
      onClick: async() => {
        // save values as they're removed immediately (while the promise is awaited)
        const peerId = this.peerId;
        const message = this.message;
        const messageLanguage = this.messageLanguage;
        const isTextSelected = this.isTextSelected;
        const noForwards = !this.canCopyText();

        if(!this.chat.peerTranslation.canTranslate(true)) {
          hotReloadGuard.showPremiumPopup({feature: 'translations'});
        } else {
          let textWithEntities: TextWithEntities;
          if(isTextSelected) {
            const {text, entities} = this.getQuotedText();
            textWithEntities = {_: 'textWithEntities', text, entities};
          }
          if(message?._ === 'message' && message.media?._ === 'messageMediaPoll') {
            textWithEntities = await this.getPollTextWithEntities(message);
          }

          const {openTranslatePopup} = await import('@components/popups/translate');
          openTranslatePopup({
            peerId: textWithEntities ? peerId : message.peerId,
            textWithEntities,
            message: textWithEntities ? undefined : message as Message.message,
            detectedLanguage: messageLanguage,
            noForwards
          }, SolidJSHotReloadGuardProvider);
        }
      },
      verify: () => !!this.messageLanguage
    }, {
      // * a transfer in a chat with someone: Grams back to them, as iOS offers it on the transfer itself
      icon: 'wallet',
      text: 'WalletSendMoney',
      onClick: () => {
        const userId = this.peerId.toUserId();
        import('@components/wallet').then(({default: showWalletPopup}) => showWalletPopup({send: {userId}, fromChat: true}));
      },
      verify: async() => isWalletReleased() &&
        this.message?._ === 'messageService' &&
        this.message.action._ === 'messageActionGramTransfer' &&
        this.peerId.isUser() &&
        this.peerId !== rootScope.myId &&
        this.chat.type === ChatType.Chat &&
        await this.managers.appUsersManager.isRegularUser(this.peerId.toUserId()) &&
        isWalletAvailable(await this.managers.apiManager.getAppConfig())
    }, {
      icon: 'link',
      text: 'MessageContext.CopyMessageLink1',
      onClick: this.onCopyLinkClick,
      verify: async() => !isEphemeralMessage(this.message) &&
        !isAnchoredEphemeralMessage(this.message) &&
        !this.isLegacy &&
        await this.managers.appPeersManager.isChannel(this.peerId) &&
        !this.chat.isMonoforum &&
        !isLocalMessage(this.message)
    }, {
      icon: 'pin',
      text: 'Message.Context.Pin',
      onClick: this.onPinClick,
      verify: async() => !isEphemeralMessage(this.message) &&
        !isAnchoredEphemeralMessage(this.message) &&
        !this.isLegacy &&
        !this.chat.isMonoforum &&
        !isLocalMessage(this.message) &&
        this.message._ !== 'messageService' &&
        !this.message.pFlags.pinned &&
        await this.managers.appPeersManager.canPinMessage(this.message.peerId) &&
        this.chat.type !== ChatType.Scheduled &&
        !useIsFrozen()
    }, {
      icon: 'unpin',
      text: 'Message.Context.Unpin',
      onClick: this.onUnpinClick,
      verify: async() => !isEphemeralMessage(this.message) &&
        !isAnchoredEphemeralMessage(this.message) &&
        (this.message as Message.message).pFlags.pinned &&
        await this.managers.appPeersManager.canPinMessage(this.message.peerId) &&
        !useIsFrozen()
    }, {
      icon: 'download',
      text: 'MediaViewer.Context.Download',
      welcome: true,
      onClick: () => this.richMedia ?
        appDownloadManager.downloadToDisc({media: this.richMedia}) :
        ChatContextMenu.onDownloadClick(
          this.message,
          this.contentNoForwards,
          this.chat.container
        ),
      verify: () => this.richMedia ?
        !this.contentNoForwards :
        ChatContextMenu.canDownload(
          this.message,
          this.target,
          this.contentNoForwards,
          this.chat.container
        )
    }, {
      icon: 'stickers',
      text: 'Message.Context.AttachedStickers',
      onClick: this.onAttachedStickersClick,
      verify: () => !!getStickeredMedia((this.message as Message.message)?.media)
    }, {
      icon: 'copy',
      text: 'Message.Context.CopyFilename',
      onClick: () => copyTextToClipboard(getDocumentNameToCopy(this.getMessageDocument())),
      verify: () => this.canCopyText() && !!getDocumentNameToCopy(this.getMessageDocument())
    }, {
      icon: 'note',
      text: 'SavedMusic.AddToProfile',
      onClick: () => addToProfileMusic(this.getSavedMusicDocId()),
      verify: () => this.verifySavedMusic(false)
    }, {
      icon: 'note_crossed',
      text: 'SavedMusic.RemoveFromProfile',
      onClick: () => removeFromProfileMusic(this.getSavedMusicDocId()),
      verify: () => this.verifySavedMusic(true)
    }, {
      icon: 'checkretract',
      text: 'Chat.Poll.Unvote',
      onClick: this.onRetractVote,
      verify: () => {
        const poll = (this.message as any).media?.poll as Poll;
        if(poll?.pFlags.closed || !poll?.chosenIndexes?.length) return false;

        return !poll.pFlags.revoting_disabled;
      }/* ,
      cancelEvent: true */
    }, {
      icon: 'stop',
      text: 'Chat.Poll.Stop',
      onClick: this.onStopPoll,
      verify: async() => {
        const poll = (this.message as any).media?.poll;
        return await this.managers.appMessagesManager.canEditMessage(this.message, 'poll') &&
          poll &&
          !poll.pFlags.closed &&
          !this.message.pFlags.is_outgoing;
      }/* ,
      cancelEvent: true */
    }, {
      icon: 'statistics_chart',
      text: 'ViewStatistics',
      onClick: this.onStatisticsClick,
      verify: this.canViewMessageStatistics
    }, {
      icon: 'statistics_chart',
      text: 'PollStats.View',
      onClick: this.onPollStatisticsClick,
      verify: async() => this.canViewPollStatistics() && !await this.canViewMessageStatistics()
    }, {
      icon: 'forward',
      text: 'Forward',
      onClick: this.onForwardClick, // let forward the message if it's outgoing but not ours (like a changelog)
      verify: () => !isAnchoredEphemeralMessage(this.message) &&
        !this.noForwards &&
        this.chat.type !== ChatType.Scheduled &&
        (!isLocalMessage(this.message) || this.message.fromId === SERVICE_PEER_ID) &&
        this.message._ !== 'messageService'
    }, {
      icon: 'forward',
      text: 'Message.Context.Selection.Forward',
      onClick: this.onForwardClick,
      verify: () => this.chat.selection.selectionForwardBtn &&
        this.isSelected &&
        !this.chat.selection.selectionForwardBtn.hasAttribute('disabled'),
      notDirect: () => true,
      withSelection: true
    }, {
      icon: 'download',
      text: 'Message.Context.Selection.Download',
      onClick: () => ChatContextMenu.onDownloadClick(
        this.selectedMessages,
        this.noForwards,
        this.chat.container
      ),
      verify: () => this.selectedMessages && ChatContextMenu.canDownload(
        this.selectedMessages,
        undefined,
        this.noForwards,
        this.chat.container
      ),
      withSelection: true
    }, {
      icon: 'flag',
      text: 'ReportChat',
      onClick: () => {
        const {selection} = this.chat;
        const selectedMids = selection.isSelecting && this.isSelected ? selection.selectedMids.get(this.messagePeerId) : undefined;
        showMessageReport(
          this.messagePeerId,
          selectedMids?.size ? [...selectedMids] : [this.mid],
          selectedMids?.size ? () => selection.cancelSelection() : undefined
        );
      },
      verify: () => !this.message.pFlags.out &&
        this.message._ === 'message' &&
        !isLocalMessage(this.message) &&
        (
          isEphemeralMessage(this.message) || isAnchoredEphemeralMessage(this.message) ?
            !this.chat.selection.isSelecting :
            this.managers.appPeersManager.isChannel(this.messagePeerId)
        ),
      notDirect: () => true,
      withSelection: true
    }, {
      icon: 'lock',
      text: 'BlockUser',
      onClick: () => blockUserWithConfirmation({
        peerId: this.getRepliesSenderPeerId(),
        fromRepliesMid: this.message.mid
      }),
      verify: () => this.getRepliesSenderPeerId() !== undefined
    }, {
      icon: 'select',
      text: 'Message.Context.Select',
      onClick: this.onSelectClick,
      verify: () => !this.isSelected && this.isSelectable,
      notDirect: () => true,
      withSelection: true
    }, {
      icon: 'select',
      text: 'Message.Context.Selection.Clear',
      onClick: this.onClearSelectionClick,
      verify: () => this.isSelected,
      notDirect: () => true,
      withSelection: true
    }, {
      onClick: () => {
        if(this.viewerPeerId && false) {
          this.chat.appImManager.setInnerPeer({
            peerId: this.viewerPeerId
          });
        } else if(this.canOpenReactedList) {
          showReactedListPopup(this.message as Message.message);
        } else {
          return false;
        }
      },
      verify: () => !this.peerId.isUser() &&
        !isEphemeralMessage(this.message) &&
        (!!(this.message as Message.message).reactions?.recent_reactions?.length || this.managers.appMessagesManager.canViewMessageReadParticipants(this.message)),
      notDirect: () => true,
      localName: 'views'
    }, {
      icon: 'rotate_right',
      text: 'Resend',
      onClick: () => this.handleRepay(),
      verify: () => 'repayRequest' in this.message && !!this.message.repayRequest
    }, {
      icon: 'delete',
      get className() {
        if(self.message?.ttl_period) return 'danger with-subtitle';
        return 'danger';
      },
      get regularText() {
        const content = new ContextMenuDeleteOptionText;
        content.feedProps({
          dateTimestamp: self.message.date,
          ttlPeriod: self.message.ttl_period || 0
        });
        return content;
      },
      welcome: true,
      onClick: this.onDeleteClick,
      verify: async() => !isAnchoredEphemeralMessage(this.message) &&
        this.managers.appMessagesManager.canDeleteMessage(this.message)
    }, {
      // an anchored ephemeral message is not deleted — dismissing it gives the reader back the
      // message the bot was standing in front of
      // what it does goes on a second line of the item itself, as in Android and desktop
      icon: 'rotate_left',
      className: 'danger with-subtitle',
      get regularText() {
        const container = document.createElement('span');
        container.classList.add('ephemeral-context-revert');
        const about = i18n('Ephemeral.Revert.About');
        about.classList.add('ephemeral-context-revert-about');
        container.append(i18n('Ephemeral.Revert'), about);
        return container;
      },
      onClick: () => {
        const {peerId, mid} = this.message;
        this.managers.appMessagesManager.deleteEphemeralMessage(peerId, mid);
      },
      verify: () => isAnchoredEphemeralMessage(this.message)
    }, {
      regularText: i18n('Ephemeral.About'),
      className: 'ephemeral-context-about',
      separator: true,
      secondary: true,
      onClick: noop,
      verify: () => isEphemeralMessage(this.message)
    }, {
      icon: 'delete',
      className: 'danger',
      text: 'Message.Context.Selection.Delete',
      onClick: this.onDeleteClick,
      verify: () => !!this.chat.selection.selectionDeleteBtn &&
        this.isSelected &&
        !this.chat.selection.selectionDeleteBtn.hasAttribute('disabled'),
      notDirect: () => true,
      withSelection: true
    },
    ...getSponsoredMessageButtons({
      message: this.sponsoredMessage,
      extraVerify: () => this.isSponsored,
      handleReportAd: () => {
        const {peerId, mid} = this.message;
        showAdReport(this.sponsoredMessage, () => {
          this.chat.bubbles.deleteMessagesByIds([makeFullMid(peerId, mid)], true)
        });
      },
      handleCopy: this.onCopyClick
    }),
    {
      // icon: 'smile',
      text: 'Loading',
      onClick: () => {
        this.emojiInputsPromise.then((inputs) => {
          showStickersPopup(inputs, true, this.chat.input);
        });
      },
      verify: () => !!this.getUniqueCustomEmojisFromMessage().length,
      notDirect: () => true,
      localName: 'emojis'
    }, this.createNoForwardsInfoButton(), this.createMessageAuthorButton()];
  }

  private getMessageDocument() {
    return ((this.message as Message.message)?.media as MessageMedia.messageMediaDocument)?.document as MyDocument;
  }

  private getContactPhone() {
    const media = (this.message as Message.message)?.media;
    return media?._ === 'messageMediaContact' ? media.phone_number : undefined;
  }

  /**
   * "Rate transcription" with 👍 and 👎 on top of the menu of a voice or round message whose
   * transcription is done and not rated yet (desktop's `Menu::RateTranscribe`)
   */
  private createRateTranscriptionButton(): ChatContextMenuButton {
    const button: ChatContextMenuButton = {
      onClick: undefined,
      verify: async() => {
        const {message} = this;
        const type = this.getMessageDocument()?.type;
        if(
          (type !== 'voice' && type !== 'round') ||
          !await this.managers.appMessagesManager.canRateTranscription(message.peerId, message.mid)
        ) {
          return false;
        }

        button.element = this.createRateTranscriptionElement(message.peerId, message.mid);
        return true;
      }
    };

    return button;
  }

  private createRateTranscriptionElement(peerId: PeerId, mid: number) {
    const {managers} = this;
    const container = document.createElement('div');
    container.classList.add('btn-menu-rate-transcription');
    container.setAttribute('role', 'group');

    const title = i18n('RateTranscription');
    title.classList.add('btn-menu-rate-transcription-title');
    title.id = `btn-menu-rate-transcription-${++rateTranscriptionTitleId}`;
    container.setAttribute('aria-labelledby', title.id);

    const buttons = document.createElement('div');
    buttons.classList.add('btn-menu-rate-transcription-buttons');
    ([[true, '👍', 'AccDescrRateTranscriptionUp'], [false, '👎', 'AccDescrRateTranscriptionDown']] as const).forEach(([good, emoji, label]) => {
      const [element] = ButtonMenuItem({
        className: 'btn-menu-rate-transcription-button',
        regularText: wrapEmojiText(emoji),
        onClick: () => {
          managers.appMessagesManager.rateTranscribedAudio(peerId, mid, good);
          toastNew({langPackKey: 'TranscriptionReportSent'});
        },
        options: {listenerSetter: this.listenerSetter}
      });
      element.setAttribute('aria-label', I18n.format(label, true));
      buttons.append(element);
    });

    const separator = document.createElement('hr');
    separator.setAttribute('role', 'separator');
    container.append(title, buttons, separator);
    return container;
  }

  /**
   * "Send a Gift" under a gift I got and "Send Another Gift" under one I sent, both opening the gifts
   * to send to the chat's peer (desktop's `AddGiftMessageAction`)
   */
  private createGiftMessageButton(): ChatContextMenuButton {
    let action: ReturnType<typeof getGiftMessageSendAction>;
    return {
      icon: 'gift',
      get text(): LangPackKey {
        return action === 'another' ? 'SendAnotherGift' : 'Chat.Menu.SendGift';
      },
      onClick: () => hotReloadGuard.showSendGiftPopup({peerId: this.message.peerId}),
      verify: async() => {
        const {message} = this;
        if(message?._ !== 'messageService') {
          return false;
        }

        action = getGiftMessageSendAction({
          message,
          peer: apiManagerProxy.getPeer(message.peerId),
          myId: rootScope.myId,
          premiumPurchaseBlocked: await apiManagerProxy.isPremiumPurchaseBlocked()
        });
        return !!action;
      }
    };
  }

  /** Who replied with a message of the Replies chat - the one it is forwarded from */
  private getRepliesSenderPeerId() {
    const message = this.message;
    if(message?._ !== 'message' || message.peerId !== REPLIES_PEER_ID || message.pFlags.is_outgoing) {
      return;
    }

    const fromId = message.fwd_from?.from_id;
    const peerId = fromId && getPeerId(fromId);
    return peerId && peerId !== rootScope.myId ? peerId : undefined;
  }

  /**
   * Why the message can be neither copied nor forwarded, at the bottom of its menu (desktop's
   * `AddSelectRestrictionAction`)
   */
  private createNoForwardsInfoButton(): ChatContextMenuButton {
    const button: ChatContextMenuButton = {
      className: 'is-static',
      secondary: true,
      separator: true,
      // a label, not an action
      onClick: undefined,
      verify: async() => {
        const {message, managers} = this;
        if(message?._ !== 'message' || message.pFlags.welcome_template) {
          return false;
        }

        const {peerId} = message;
        if(!message.pFlags.noforwards && !await managers.appPeersManager.noForwards(peerId)) {
          return false;
        }

        const userFull = peerId.isUser() ? await managers.appProfileManager.getCachedFullUser(peerId.toUserId()) : undefined;
        const info = getNoForwardsInfo({
          peer: apiManagerProxy.getPeer(peerId),
          userFullFlags: userFull?.pFlags
        });
        button.textElement = i18n(
          info.langPackKey,
          info.withName ? [new PeerTitle({peerId, onlyFirstName: true, dialog: false}).element] : undefined
        );
        return true;
      }
    };

    return button;
  }

  /**
   * "Sent by …" under a message an admin of the channel's direct messages posted as the channel, for
   * another admin: who of them it was, asked for once the menu is open, opening their profile
   * (desktop's `MakeMessageAuthorAction`)
   */
  private createMessageAuthorButton(): ChatContextMenuButton {
    let authorPeerId: PeerId;
    const button: ChatContextMenuButton = {
      icon: 'user',
      text: 'Loading',
      separator: true,
      onClick: () => {
        if(authorPeerId) {
          hotReloadGuard.showPeerProfilePopup({peerId: authorPeerId});
        }
      },
      verify: () => canLookupMessageAuthor(this.message, this.chat.isMonoforum && this.chat.canManageDirectMessages),
      onOpen: () => {
        const {element, textElement} = button;
        if(!element) {
          return;
        }

        const middleware = this.middleware.get();
        const {peerId, mid} = this.message;
        setButtonMenuItemDisabled(button, true);
        this.managers.appChatsManager.getMessageAuthor(peerId.toChatId(), mid).then((peerId) => {
          if(!middleware()) {
            return;
          }

          if(!peerId) {
            element.classList.add('hide');
            (button.separator as HTMLElement)?.classList?.add('hide');
            return;
          }

          authorPeerId = peerId;
          replaceContent(textElement, i18n('MessageAuthorSentBy', [new PeerTitle({peerId, dialog: false}).element]));
          setButtonMenuItemDisabled(button, false);
        });
      }
    };

    return button;
  }

  private createChecklistItemSubmenu = async({middleware}: CreateSubmenuArgs) => {
    const {item, completion} = this.checklistItem;
    const message = this.message as Message.message & {media: MessageMedia.messageMediaToDo};
    const canEdit = await this.managers.appMessagesManager.canEditMessage(message, 'text');
    const buttons: ButtonMenuItemOptionsVerifiable[] = [
      {
        icon: 'check',
        regularText: completion ? formatFullSentTime(completion.date) : undefined,
        separatorDown: true,
        verify: () => !!completion,
        onClick: noop
      },
      {
        icon: completion ? 'checklist_undone' : 'checklist_done',
        text: completion ? 'ChecklistUncheck' : 'ChecklistCheck',
        // * as the checklist's bubble takes it: not a forward of someone's, not yet delivered, not scheduled - and one's
        // * own checklist unless others may complete it too
        verify: () => !message.fwd_from && !message.pFlags.is_outgoing && !(message as Message.message).pFlags.is_scheduled &&
          (message.media.todo.pFlags.others_can_complete || this.chat.isOurMessage(message)),
        onClick: () => {
          this.managers.appMessagesManager.updateTodo({
            peerId: message.peerId,
            mid: message.mid,
            taskId: item.id,
            action: completion ? 'uncomplete' : 'complete'
          })
        }
      },
      {
        icon: 'copy',
        text: 'Copy',
        onClick: () => copyTextToClipboard(item.title.text)
      },
      {
        icon: 'edit',
        text: 'ChecklistEditItem',
        verify: () => canEdit,
        onClick: () => {
          showChecklistPopup({
            chat: this.chat,
            editMessage: message,
            focusItemId: item.id
          });
        }
      },
      {
        icon: 'delete',
        text: 'ChecklistDeleteItem',
        verify: () => canEdit,
        separator: true,
        danger: true,
        onClick: async() => {
          await this.managers.appMessagesManager.editMessage(message, message.message, {
            newMedia: {
              _: 'inputMediaTodo',
              todo: {
                ...message.media.todo,
                list: message.media.todo.list.filter((v) => v.id !== item.id)
              }
            }
          });
        }
      }
    ];

    const filteredButtons = await filterAsync(buttons, verifyMenuItem);

    if(!middleware()) return;

    return ButtonMenu({
      buttons: filteredButtons
    })
  }

  private createPollAnswerSubmenu = async({middleware}: CreateSubmenuArgs) => {
    const {managers} = this;
    const pollAnswer = this.pollAnswer?.value;
    const message = this.message as Message.message & {media: MessageMedia.messageMediaPoll};
    const deletePeriod = this.chat.appConfig.poll_answer_delete_period;
    const canReply = !this.isLegacy &&
      !message.pFlags.is_outgoing &&
      this.hasComposer() &&
      this.chat.type !== ChatType.Scheduled &&
      (this.chat.bubbles.canForward(message) || await this.chat.canReplyHere());
    const canCopyLink = !!this.linkToMessage;
    const canDelete = canDeletePollAnswer({
      poll: message.media.poll,
      answer: pollAnswer,
      myId: rootScope.myId,
      now: serverNow(await managers.timeManager.getServerTimeOffset()),
      deletePeriod
    });
    const addedByPeerId = pollAnswer?.added_by && getPeerId(pollAnswer.added_by);
    // * who added the option and when, opening their profile (desktop's and Android's row)
    const addedByButton: ButtonMenuItemOptionsVerifiable = addedByPeerId && {
      avatarInfo: {peerId: addedByPeerId},
      multiline: true,
      separator: true,
      regularText: i18n('PollAddedByAtTime', [
        new PeerTitle({peerId: addedByPeerId, onlyFirstName: true, dialog: false}).element,
        pollAnswer.date ? formatFullSentTime(pollAnswer.date, false) : ''
      ]),
      onClick: () => hotReloadGuard.showPeerProfilePopup({peerId: addedByPeerId})
    };

    const buttons: ButtonMenuItemOptionsVerifiable[] = [
      {
        icon: 'reply',
        text: 'Chat.Poll.ReplyToOption',
        verify: () => canReply,
        onClick: () => this.onReplyToPollOptionClick(pollAnswer)
      },
      {
        icon: 'copy',
        text: 'Chat.Poll.CopyOption',
        onClick: () => copyTextToClipboard(pollAnswer.text.text)
      },
      {
        icon: 'link',
        text: 'Chat.Poll.CopyOptionLink',
        verify: () => canCopyLink,
        onClick: () => {
          const {url, isPrivate} = this.linkToMessage;
          const optionParam = pollOptionToLink(pollAnswer.option);
          const fullUrl = url + (url.includes('?') ? '&' : '?') + 'option=' + optionParam;
          const key: LangPackKey = isPrivate ? 'LinkCopiedPrivateInfo' : 'LinkCopied';
          toastNew({langPackKey: key});
          copyTextToClipboard(fullUrl);
        }
      },
      {
        icon: 'delete',
        text: 'Chat.Poll.DeleteOption',
        danger: true,
        verify: () => canDelete,
        onClick: () => managers.appPollsManager.deletePollAnswer(message, pollAnswer.option)
      }
    ];

    if(addedByButton) {
      buttons.push(addedByButton);
    }

    const filteredButtons = await filterAsync(buttons, verifyMenuItem);

    if(!middleware()) return;
    // * the avatar's root goes with the submenu
    addedByButton && middleware.onClean(() => addedByButton.dispose?.());

    return ButtonMenu({
      buttons: filteredButtons
    })
  }

  private getSavedMusicDocId() {
    return getSavedMusicDocument(
      this.message,
      this.contentNoForwards
    )?.id;
  }

  private async verifySavedMusic(inProfile: boolean) {
    const docId = this.getSavedMusicDocId();
    if(!docId || useIsFrozen()) {
      return false;
    }

    return await this.managers.appSavedMusicManager.isInProfile(docId) === inProfile;
  }

  public static canDownload(
    message: MyMessage | MyMessage[],
    withTarget?: HTMLElement,
    noForwards?: boolean,
    container?: HTMLElement
  ): boolean {
    if(Array.isArray(message)) {
      return message.some((message) => ChatContextMenu.canDownload(message, withTarget, noForwards, container));
    }

    if(!canSaveMessageMedia(message, noForwards)) {
      return false;
    }

    const photo = ((message as Message.message).media as MessageMedia.messageMediaPhoto)?.photo as Photo.photo;
    const document = ((message as Message.message).media as MessageMedia.messageMediaDocument)?.document as Document.document;
    const isPhoto: boolean = !!photo;
    let isGoodType = false

    if(isPhoto) {
      isGoodType = true;
    } else {
      if(!document) {
        return false;
      }

      // isGoodType = doc.type && (['gif', 'video', 'audio', 'voice', 'sticker'] as MyDocument['type'][]).includes(doc.type)
      isGoodType = true;
    }

    let hasTarget = !withTarget || !!IS_TOUCH_SUPPORTED;

    if(isGoodType && withTarget) {
      hasTarget ||= !!(findUpClassName(withTarget, 'document') ||
        findUpClassName(withTarget, 'audio') ||
        findUpClassName(withTarget, 'media-sticker-wrapper') ||
        findUpClassName(withTarget, 'media-photo') ||
        findUpClassName(withTarget, 'media-video'));
    }

    if(container && (message as Message.message).restriction_reason && isSensitive((message as Message.message).restriction_reason)) {
      const item = container.querySelector(
        `[data-peer-id="${message.peerId}"][data-mid="${message.mid}"]`
      ) || container.querySelector(`[data-mid="${message.mid}"]:not([data-peer-id])`);
      return isGoodType && hasTarget && !!item && !hasSensitiveSpoiler(item as HTMLElement);
    }

    return isGoodType && hasTarget;
  }

  public static canCopyMedia(
    message: MyMessage,
    withTarget?: HTMLElement,
    noForwards?: boolean,
    container?: HTMLElement
  ) {
    return ChatContextMenu.canDownload(message, withTarget, noForwards, container) &&
      canCopyMediaToClipboard(getMediaFromMessage(message, true));
  }

  /**
   * Whether the section writes messages: the pinned messages show their bar in the composer's place, and start neither a
   * reply nor an edit there (tdesktop's Context::Pinned offers neither)
   */
  /** Whether the bubble shows the message's text translated: by its own peer's setting, as its body reads it */
  private isShownTranslated() {
    if(!this.chat.bubbles.contexts.get(this.bubble)?.canTranslate) return false;
    const {peerId} = this.message;
    if(peerId === this.chat.peerId) return this.chat.peerTranslation.enabled();
    // * a migrated group's history, in its supergroup, goes by the group's own
    return createRoot((dispose) => {
      const enabled = usePeerTranslation(peerId).enabled();
      dispose();
      return enabled;
    });
  }

  private hasComposer() {
    return !!this.chat.input.messageInput && this.chat.type !== ChatType.Pinned;
  }

  private getMessageWithText() {
    return (this.groupedMessages && getGroupedText(this.groupedMessages)) || this.message;
  }

  private getUniqueCustomEmojisFromMessage() {
    return getUniqueCustomEmojisFromMessage(this.getMessageWithText());
  }

  private async init() {
    this.cleanup();
    this.setButtons();

    const filteredButtons = await this.filterButtons(this.buttons);
    if(!filteredButtons.length) {
      return;
    }

    const element = this.element = await ButtonMenu({
      buttons: filteredButtons,
      listenerSetter: this.listenerSetter
    });
    element.id = 'bubble-contextmenu';
    element.classList.add('contextmenu');

    const viewsButton = filteredButtons.find((button) => button.localName === 'views');
    if(viewsButton && this.peerId.isUser()) {
      viewsButton.element.prepend(Icon('checks', 'btn-menu-item-icon'));
      const loader = document.createElement('div');
      loader.classList.add('btn-menu-item-loader', 'shimmer');
      viewsButton.textElement.append(loader);
      // viewsButton.element.classList.add('is-smaller');

      viewsButton.element.after(document.createElement('hr'));
      const delimiter = viewsButton.element.nextElementSibling;

      const middleware = this.middleware.get();
      this.managers.appMessagesManager.getOutboxReadDate(this.message.peerId, this.message.mid).then((outboxReadDate) => {
        if(!middleware()) {
          return;
        }

        this.canViewReadTime = true;
        // loader.replaceWith(i18n('PmRead'), ' ', formatFullSentTime(outboxReadDate.date, false, false));
        // loader.replaceWith(i18n('Chat.ContextMenu.Read'), ' ', formatFullSentTime(outboxReadDate.date, false, false));
        loader.replaceWith(formatFullSentTime(outboxReadDate.date, true, false));
      }, (err) => {
        if(!middleware()) {
          return;
        }

        if((err as ApiError).type !== 'YOUR_PRIVACY_RESTRICTED') {
          delimiter.remove();
          viewsButton.element.remove();
          return;
        }

        this.canViewReadTime = false;
        const when = i18n('PmReadShowWhen');
        when.classList.add('show-when');
        loader.replaceWith(i18n('Chat.ContextMenu.Read'), ' ', when);
      });
    } else if(viewsButton) {
      const reactions = (this.message as Message.message).reactions;
      const recentReactions = reactions?.recent_reactions;
      const isViewingReactions = !!recentReactions?.length;
      const participantsCount = await this.managers.appMessagesManager.canViewMessageReadParticipants(this.message) ?
        ((await this.managers.appPeersManager.getPeer(this.peerId)) as MTChat.chat).participants_count :
        undefined;
      const reactedLength = reactions ? reactions.results.reduce((acc, r) => acc + r.count, 0) : undefined;

      viewsButton.element.prepend(Icon(isViewingReactions ? 'reactions' : 'checks', 'btn-menu-item-icon'));
      const i18nElem = new I18n.IntlElement({
        key: isViewingReactions ? (
          participantsCount === undefined ? 'Chat.Context.ReactedFast' : 'Chat.Context.Reacted'
        ) : 'NobodyViewed',
        args: isViewingReactions ? (
          participantsCount === undefined ? [reactedLength] : [participantsCount, participantsCount]
        ) : undefined,
        element: viewsButton.textElement
      });

      let fakeText: HTMLElement;
      if(isViewingReactions) {
        if(participantsCount === undefined) {
          fakeText = i18n('Chat.Context.ReactedFast', [reactedLength]);
        } else {
          fakeText = i18n(
            recentReactions.length === participantsCount ? 'Chat.Context.ReactedFast' : 'Chat.Context.Reacted',
            [recentReactions.length, participantsCount]
          );
        }
      } else {
        fakeText = i18n('Loading');
      }

      fakeText.classList.add('btn-menu-item-text-fake');
      viewsButton.element.append(fakeText);

      const AVATAR_SIZE = 22;
      const MAX_AVATARS = 3;
      const PADDING_PER_AVATAR = 1.125;
      // * room for the avatars at the item's inline end - by the layout's direction, as a name's
      // * `dir="auto"` would turn a logical side around
      const avatarsPaddingSide = I18n.getIsRTL() ? 'paddingLeft' : 'paddingRight';
      i18nElem.element.style.visibility = 'hidden';
      i18nElem.element.style[avatarsPaddingSide] = isViewingReactions ? PADDING_PER_AVATAR * Math.min(MAX_AVATARS, recentReactions.length) + 'rem' : '1rem';
      const middleware = this.middleware.get();
      this.managers.appMessagesManager.getMessageReactionsListAndReadParticipants(this.message as Message.message).then((result) => {
        if(!middleware()) {
          return;
        }

        fakeText?.remove();

        const reactions = result.combined;
        const reactedLength = participantsCount === undefined ?
          result.reactionsCount :
          (
            isViewingReactions ?
              reactions.filter((reaction) => reaction.reaction).length :
              reactions.length
          );

        let fakeElem: HTMLElement;
        if(reactions.length === 1) {
          fakeElem = new PeerTitle({
            peerId: reactions[0].peerId,
            onlyFirstName: true,
            dialog: false
          }).element;

          if(!isViewingReactions || result.readParticipantDates.length <= 1) {
            this.viewerPeerId = reactions[0].peerId;
          }
        } else if(isViewingReactions) {
          const isFull = reactedLength === reactions.length || participantsCount === undefined;
          fakeElem = i18n(
            isFull ? 'Chat.Context.ReactedFast' : 'Chat.Context.Reacted',
            isFull ? [reactedLength] : [reactedLength, reactions.length]
          );
        } else {
          if(!reactions.length) {
            i18nElem.element.style.visibility = '';
          } else {
            fakeElem = i18n('MessageSeen', [reactions.length]);
          }
        }

        if(fakeElem) {
          fakeElem.style[avatarsPaddingSide] = PADDING_PER_AVATAR * Math.min(MAX_AVATARS, reactedLength) + 'rem';
          fakeElem.classList.add('btn-menu-item-text-fake');
          viewsButton.element.append(fakeElem);
        }

        if(reactions.length) {
          const avatars = new StackedAvatars({avatarSize: AVATAR_SIZE, middleware});
          avatars.render(recentReactions ? recentReactions.map((r) => getPeerId(r.peer_id)) : reactions.map((reaction) => reaction.peerId));
          viewsButton.element.append(avatars.container);

          // if(reactions.length > 1) {
          // if(isViewingReactions) {
          this.canOpenReactedList = true;
          // }
        }
      });
    }

    let menuPadding: MenuPositionPadding;
    let reactionsMenu: ChatReactionsMenu;
    let reactionsMenuPosition: 'horizontal' | 'vertical';
    if(
      this.chat.type !== ChatType.Logs &&
      canReactToMessage(this.message) &&
      !this.chat.selection.isSelecting &&
      !this.reactionElement
    ) {
      const reactions = this.message.reactions;
      const tags = this.message.peerId === rootScope.myId && (!reactions || reactions.pFlags.reactions_as_tags);
      const reactionsMessage = this.message._ === 'message' ?
        await this.managers.appMessagesManager.getGroupsFirstMessage(this.message) :
        this.message;
      reactionsMenuPosition = (IS_APPLE || IS_TOUCH_SUPPORTED) || true/*  && false */ ? 'horizontal' : 'vertical';
      reactionsMenu = this.reactionsMenu = new ChatReactionsMenu({
        managers: this.managers,
        type: reactionsMenuPosition,
        middleware: this.middleware.get(),
        onFinish: async(reaction) => {
          contextMenuController.close();
          reaction = await reaction;
          if(!reaction) {
            return;
          }

          if(reaction._ === 'reactionPaid') {
            showStarReactionPopup(reactionsMessage.peerId, reactionsMessage.mid, this.chat);
            return;
          }

          if(!rootScope.premium && tags) {
            hotReloadGuard.showPremiumPopup({feature: 'saved_tags'});
            return;
          }

          this.chat.sendReaction({message: reactionsMessage, reaction});
        },
        // what is set, rather than asked to get Premium for, flies to the message
        onPick: (reaction, source) => {
          if(rootScope.premium || !tags) {
            holdReactionFlight({reaction, source, message: reactionsMessage, scrollable: this.chat.bubbles.scrollable.container});
          }
        },
        isTags: tags
      });
      await reactionsMenu.init(reactionsMessage);
      // element.prepend(reactionsMenu.widthContainer);

      menuPadding = ChatContextMenu.getReactionsMenuPadding(reactionsMenuPosition);
    }

    const emojisButton = filteredButtons.find((button) => button.localName === 'emojis');
    if(emojisButton) {
      emojisButton.element.classList.add('is-multiline');
      emojisButton.element.parentElement.insertBefore(document.createElement('hr'), emojisButton.element);

      const setPadding = () => {
        menuPadding ??= {};
        menuPadding.bottom = 24;
      };

      const docIds = this.reactionElement ?
        [(this.reactionElement.reactionCount.reaction as Reaction.reactionCustomEmoji).document_id] :
        this.getUniqueCustomEmojisFromMessage();
      const inputsPromise = this.emojiInputsPromise = deferredPromise();

      await this.managers.appEmojiManager.getCachedCustomEmojiDocuments(docIds).then(async(docs) => {
        const p = async(docs: Document.document[]) => {
          const s: Map<StickerSet['id'], InputStickerSet.inputStickerSetID> = new Map();
          docs.forEach((doc) => {
            if(!doc || s.has(doc.stickerSetInput.id)) {
              return;
            }

            s.set(doc.stickerSetInput.id, doc.stickerSetInput);
          });

          const inputs = [...s.values()];
          inputsPromise.resolve(inputs);
          if(s.size === 1) {
            const result = await this.managers.acknowledged.appStickersManager.getStickerSet(inputs[0]);
            const promise = result.result.then((set) => {
              const el = i18n(
                this.isTag ? 'Reaction.Tag.From' : (this.reactionElement ? 'MessageContainsReactionPack' : 'MessageContainsEmojiPack'),
                [wrapEmojiText(set.set.title)]
              );
              replaceContent(emojisButton.textElement, el);
            });

            return result.cached ? promise : (setPadding(), undefined);
          }

          replaceContent(emojisButton.textElement, i18n('MessageContainsEmojiPacks', [s.size]));
        };

        if(docs.some((doc) => !doc)) {
          setPadding();
          this.managers.appEmojiManager.getCustomEmojiDocuments(docIds).then(p);
        } else {
          return p(docs);
        }
      });
      // emojisButton.element.append(i18n('Loading'));
    }

    // Mount into the active window's body so a context menu opened while the client is popped out
    // lands in the Document PiP window (positionMenu + contextMenuController then follow its realm).
    getOverlayRoot().append(element);
    this.buttons.forEach((button) => button.onOpen?.());

    return {
      element,
      cleanup: () => {
        this.cleanup();
        reactionsMenu && reactionsMenu.cleanup();
      },
      destroy: () => {
        element.remove();
        this.buttons.forEach((button) => button.onClose?.());
        reactionsMenu && reactionsMenu.widthContainer.remove();
      },
      menuPadding,
      reactionsMenu,
      reactionsMenuPosition
    };
  }

  private async getUrlToMessage() {
    if(!this.message || this.messagePeerId.isUser()) {
      return;
    }

    let threadMessage: Message.message;
    const {peerId, mid} = this.message;
    const threadId = this.chat.threadId;
    if(this.chat.type === ChatType.Discussion) {
      threadMessage = (await this.managers.appMessagesManager.getMessageByPeer(peerId, threadId)) as Message.message;
    }

    const isDiscussionFromChannel = !!(threadMessage?.fwd_from?.channel_post && threadMessage.fwd_from.saved_from_msg_id);
    const username = await this.managers.appPeersManager.getPeerUsername(isDiscussionFromChannel ? threadMessage.fromId : peerId);
    const msgId = getServerMessageId(mid);
    let url = 'https://t.me/';
    if(username) {
      url += username;
      if(isDiscussionFromChannel) url += `/${getServerMessageId(threadMessage.fwd_from.channel_post)}?comment=${msgId}`;
      else if(threadId) url += `/${getServerMessageId(threadId)}/${msgId}`;
      else url += '/' + msgId;
    } else {
      url += 'c/' + peerId.toChatId();
      if(threadMessage) url += `/${msgId}?thread=${getServerMessageId(threadMessage.mid)}`;
      else if(threadId) url += `/${getServerMessageId(threadId)}/${msgId}`;
      else url += '/' + msgId;
    }

    // * the item of an album the menu was opened on, not the album as a whole (tdlib: !for_album)
    if(this.isTargetAGroupedItem && this.groupedMessages?.length > 1) {
      url += (url.includes('?') ? '&' : '?') + 'single';
    }

    return {url, isPrivate: !username};
  }

  private async getSelectedMessagesText() {
    if(this.avatarPeerId || !isSelectionEmpty()) {
      return;
    }

    let rawMessages: (Message.message | SponsoredMessage.sponsoredMessage)[];
    if(this.isSponsored) {
      rawMessages = [this.sponsoredMessage];
    } else if(!this.chat.selection.isSelecting) {
      const message = this.getMessageWithText();
      if(!message) {
        return;
      }

      rawMessages = [message as Message.message];
    } else {
      // read selected messages from their own (scheduled vs history) storage; re-fetching by a
      // bare id resolves against history/global and can pull a same-id message from another peer
      // (e.g. copying in Scheduled would grab a message from a different chat)
      rawMessages = await this.chat.selection.getSelectedMessages() as Message.message[];
    }

    // sort by send time so the copied text follows the chronological order, not the selection order (#357)
    const messages = (rawMessages.filter((message) => {
      const richMessage = (message as Message.message)?.rich_message;
      return message?.message || richMessage;
    }) as Message.message[])
    .sort((a, b) => a.date - b.date || a.mid - b.mid);
    if(!messages.length) {
      return;
    }

    const meta = messages.length > 1 ? await Promise.all(messages.map(async(message) => {
      const peerTitle = await getPeerTitle({
        peerId: message.fromId,
        plainText: true
      });

      const date = getFullDate(new Date(message.date * 1000), {
        noSeconds: true,
        monthAsNumber: true,
        timeJoiner: ' ',
        leadingZero: true
      });

      return peerTitle + ', [' + date + ']';
    })) : [];

    // * one whole rich message is pasted as its blocks, a part of one (the rest not loaded) as its text
    const richMessage = messages.length === 1 && messages[0].rich_message;
    return prepareTextWithEntitiesForCopying(messages.map((message) => {
      if(message.rich_message) {
        const {text, entities} = flattenRichMessageSummary(message.rich_message);
        return {text, entities};
      }

      return {
        text: message.message,
        entities: (message as Message.message).totalEntities || message.entities
      };
    }), meta, richMessage && !isRichMessagePart(richMessage) ? richMessage.blocks : undefined);
  }

  private onSendScheduledClick = async() => {
    if(this.chat.selection.isSelecting) {
      simulateClickEvent(this.chat.selection.selectionSendNowBtn);
    } else {
      showSendNowPopup(this.peerId, await this.chat.getMidsByMid(this.messagePeerId, this.mid));
    }
  };

  private onReplyClick = async() => {
    const {peerId, message} = this;
    const replyTo = this.chat.input.getChatInputReplyToFromMessage(message);

    if(!await this.chat.canReplyHere()) {
      replyTo.replyToPeerId = peerId;
      this.chat.input.createReplyPicker(replyTo);
      return;
    }

    this.chat.input.initMessageReply(replyTo);
  };

  private onReplyToPollOptionClick = async(pollAnswer: PollAnswer.pollAnswer) => {
    const {peerId, message} = this;
    const replyTo = this.chat.input.getChatInputReplyToFromMessage(message);
    replyTo.replyToPollOption = pollAnswer.option;

    if(!await this.chat.canReplyHere()) {
      replyTo.replyToPeerId = peerId;
      this.chat.input.createReplyPicker(replyTo);
      return;
    }

    this.chat.input.initMessageReply(replyTo);
  };

  private onAttachedStickersClick = async() => {
    const {managers, chat} = this;
    const stickered = getStickeredMedia((this.message as Message.message).media);
    const sets = await managers.appStickersManager.getAttachedStickers(stickered.type, stickered.id).catch((): StickerSet.stickerSet[] => []);
    if(!sets.length) {
      return;
    }

    // * the packs popup shows one kind at a time: the stickers put on the media, else its emoji
    const isEmojis = sets.every((set) => set.pFlags.emojis);
    showStickersPopup(
      sets.filter((set) => !!set.pFlags.emojis === isEmojis).map((set) => getStickerSetInputById(set)),
      isEmojis,
      chat.input
    );
  };

  private onFaveStickerClick = (unfave?: boolean) => {
    const document = this.getMessageDocument();
    const docId = document.id;
    if(document.type === 'gif') {
      this.managers.appGifsManager.saveGif(docId, unfave);
    } else {
      this.managers.appStickersManager.faveSticker(docId, unfave);
    }
  };

  private onEditClick = () => {
    const message = this.getMessageWithText();
    if(message._ === 'message' && message.media?._ === 'messageMediaToDo') {
      showChecklistPopup({
        chat: this.chat,
        editMessage: message as any
      });
      return;
    }

    if(message?._ === 'message' && message.suggested_post) {
      this.chat.input.initSuggestPostChange(message.mid);
      return;
    }

    this.chat.input.initMessageEditing(this.isTargetAGroupedItem ? this.mid : message.mid);
  };

  private onEditMediaClick = () => {
    // the clicked album item, not the caption holder — its media is what was aimed at
    this.chat.input.initMessageMediaEditing(this.message.mid);
  };

  private onEditFactCheckClick = async() => {
    const {mainMessage: message} = this;
    const factCheck = (message as Message.message).factcheck;
    const buttonTextElement = new I18n.IntlElement({key: 'Done'});
    const buttonOptions: PopupConfirmationOptions['button'] = {
      text: buttonTextElement.element
    };

    const inputField = new InputField({
      placeholder: 'FactCheckPlaceholder',
      withLinebreaks: true,
      onRawInput: factCheck ? (value) => {
        buttonTextElement.compareAndUpdate({key: value ? 'Done' : 'Remove'});
        if(!buttonOptions.element) {
          return;
        }

        buttonOptions.element.classList.toggle('primary', !!value);
        buttonOptions.element.classList.toggle('danger', !value);
      } : undefined,
      canHaveFormatting: ['bold', 'italic', 'link']
    });

    const editor = attachPlainMessageEditor(inputField.input);
    if(factCheck) {
      inputField.setValueSilently(factCheck.text);
    }

    let text: string, entities: MessageEntity[];
    try {
      await confirmationPopup({
        titleLangKey: 'FactCheckDialog',
        inputField,
        button: buttonOptions,
        confirmShortcutIsSendShortcut: true
      });
      ({value: text, entities} = editor.getRichValue(true));
    } catch(err) {
      return;
    } finally {
      editor.destroy();
    }

    const newTextWithEntities: TextWithEntities = text ? {_: 'textWithEntities', text, entities} : undefined;
    if(factCheck && deepEqual(factCheck.text, newTextWithEntities)) {
      return;
    }

    this.managers.appMessagesManager.updateFactCheck(
      message.peerId,
      message.mid,
      newTextWithEntities
    ).then(() => {
      toastNew({
        langPackKey: text ? 'FactCheckEdited' : 'FactCheckDeleted'
      });
    });
  };

  /**
   * Whether the message's content may not be copied or saved: the chat's protection and the
   * message's own noforwards, as desktop's `hasCopyRestriction` — which is what `canForward`
   * already checks, ephemeral messages included (layer 229 made them forwardable). Two kinds
   * differ: a welcome template is the admins' own whatever the chat protects, and an anchored
   * message is never forwardable (what it shows is not its own) while its content is protected
   * like any other.
   */
  private get contentNoForwards() {
    return isContentProtected(this.message, {canForward: !this.noForwards, chatNoForwards: this.chat.noForwards});
  }

  private canCopyText() {
    return !this.contentNoForwards;
  }

  private onCopyClick = async() => {
    if(!this.isWidgetTextSelected && isSelectionEmpty()) {
      const {text, html} = this.selectedMessagesText;
      copyTextToClipboard(text, html);
    } else {
      getAppWindow().document.execCommand('copy');
      // cancelSelection();
    }
  };

  private onCopyMediaClick = () => {
    copyMessageMediaWithFeedback({
      message: this.message,
      media: this.richMedia,
      button: this.copyMediaButton
    });
  };

  /** What the page said the pressed element shows (`mediaPeek/sources`), for a rich message's media */
  private getTargetRichMedia() {
    const element = this.target && findRegisteredMediaPeekElement(this.target);
    const media = element && getRegisteredMediaPeekSource(element)?.media;
    return media as CopyableMedia;
  }

  private onCopyAnchorLinkClick = () => {
    let href = (this.target as HTMLAnchorElement).href;
    href = href.replace(/^mailto:/, '');
    copyTextToClipboard(href);
  };

  private onCopyLinkClick = () => {
    const {url, isPrivate} = this.linkToMessage;
    const key: LangPackKey = isPrivate ? 'LinkCopiedPrivateInfo' : 'LinkCopied';
    toastNew({langPackKey: key});
    copyTextToClipboard(url);
  };

  private onPinClick = () => {
    showPinMessagePopup(this.messagePeerId, this.mid);
  };

  private onUnpinClick = () => {
    showPinMessagePopup(this.messagePeerId, this.mid, true);
  };

  private onRetractVote = () => {
    this.managers.appPollsManager.sendVote(this.message as Message.message, []);
  };

  private onStopPoll = () => {
    this.managers.appPollsManager.stopPoll(this.message as Message.message);
  };

  private onAddTaskClick = async() => {
    if(!rootScope.premium) {
      hotReloadGuard.showPremiumPopup();
      return;
    }

    showChecklistPopup({
      chat: this.chat,
      editMessage: this.message as any,
      appending: true
    });
  };

  private onForwardClick = async() => {
    if(this.chat.selection.isSelecting) {
      simulateClickEvent(this.chat.selection.selectionForwardBtn);
    } else {
      const peerId = this.messagePeerId;
      const mids = this.isTargetAGroupedItem ? [this.mid] : await this.chat.getMidsByMid(peerId, this.mid);
      hotReloadGuard.showForwardPopup({
        [peerId]: mids
      });
    }
  };

  private onSelectClick = () => {
    this.chat.selection.toggleByElement(getSelectionElementFromTarget(this.target));
  };

  private onClearSelectionClick = () => {
    this.chat.selection.cancelSelection();
  };

  private onDeleteClick = async() => {
    if(this.chat.selection.isSelecting) {
      simulateClickEvent(this.chat.selection.selectionDeleteBtn);
      return;
    }

    const {message} = this;
    const {peerId, mid} = message;
    // if(TEST_BUBBLES_DELETION) {
    //   return this.chat.bubbles.deleteMessagesByIds(await this.chat.getMidsByMid(mid), true);
    // }

    showDeleteMessagesPopup(
      peerId,
      this.isTargetAGroupedItem ? [mid] : await this.chat.getMidsByMid(peerId, mid),
      this.chat.type
    );
  };

  private getQuotedText() {
    return getRichSelection(this.selectedText?.element ?? this.target, this.selectedText?.range);
  }

  private onQuoteClick = async() => {
    const messageWithText = this.getMessageWithText();
    if((messageWithText as Message.message).rich_message) {
      // * what the selection takes of the message as it is drawn, read before anything can change either
      const selected = this.selectedText && getRichQuoteSelection(this.selectedText.range);
      cancelSelection();
      const appConfig = await this.managers.apiManager.getAppConfig();
      const quote = selected && makeRichQuoteOfSelection(selected, appConfig.quote_length_max ?? 1024);
      if(quote) {
        await this.replyWithQuote(messageWithText, quote);
      }

      return;
    }

    let {text: value, entities = [], offset: startIndex} = this.getQuotedText();

    const appConfig = await this.managers.apiManager.getAppConfig();
    let maxLength = appConfig.quote_length_max ?? 1024;
    const whitespaceLength = value.length - value.trimEnd().length;
    if(whitespaceLength) { // * fix whitespace
      maxLength = Math.min(value.length - whitespaceLength, maxLength);
    }
    if(value.length > maxLength) { // * fix overflow
      value = value.slice(0, maxLength);
      entities = entities // * fix length for entities
      .filter((entity) => entity.offset < maxLength)
      .map((entity) => {
        if((entity.offset + entity.length) > maxLength) {
          entity.length = maxLength - entity.offset;
        }

        return entity;
      });
    }

    await this.replyWithQuote(messageWithText, {
      text: value,
      entities: entities.length ? entities : undefined,
      offset: startIndex
    });
  };

  private async replyWithQuote(message: MyMessage, quote: ChatInputReplyTo['replyToQuote']) {
    const replyTo = this.chat.input.getChatInputReplyToFromMessage(message, quote);

    if(!await this.chat.canReplyHere()) {
      replyTo.replyToPeerId = message.peerId;
      this.chat.input.createReplyPicker(replyTo);
      return;
    }

    this.chat.input.initMessageReply(replyTo);
  }

  private onStatisticsClick = () => {
    this.chat.topbar.appSidebarRight.createTab(AppStatisticsTab).open(this.messagePeerId.toChatId(), this.mid);
    this.chat.topbar.appSidebarRight.toggleSidebar(true);
  };

  private canViewMessageStatistics = async() => {
    // neither an ephemeral message nor one standing in for a post has the post's numbers (desktop)
    return !isEphemeralMessage(this.message) &&
      !isAnchoredEphemeralMessage(this.message) &&
      await this.managers.appPeersManager.isBroadcast(this.messagePeerId) &&
      await this.managers.appProfileManager.canViewStatistics(this.messagePeerId) &&
      !this.message.pFlags.is_outgoing;
  };

  private getPollVoteRestrictionsText = async() => {
    const media = this.message?._ === 'message' && this.message.media;
    if(!media || media._ !== 'messageMediaPoll' || media.poll.pFlags.closed) return;

    const poll = media.poll;
    const result = document.createElement('span');
    const appendRestriction = (restriction: ReturnType<typeof getPollVoteRestrictionText>) => {
      if(result.childNodes.length) result.append('\n');
      result.append(i18n(restriction.langPackKey, restriction.langPackArguments));
    };

    if(poll.pFlags.subscribers_only) {
      const sourcePeerId = getPollVoteRestrictionPeerId(this.message);
      const isBroadcast = sourcePeerId.isAnyChat() && await this.managers.appPeersManager.isBroadcast(sourcePeerId);
      const peerName = isBroadcast ? await getPeerTitle({
        peerId: sourcePeerId,
        plainText: true,
        managers: this.managers,
        useManagers: true
      }) : undefined;

      appendRestriction(getPollVoteRestrictionText(
        poll,
        peerName ? 'subscribersOnly' : 'subscribersJoinedTooRecently',
        peerName
      ));
    }

    if(poll.countries_iso2?.length) {
      appendRestriction(getPollVoteRestrictionText(poll, 'countries'));
    }

    return result.childNodes.length ? result : undefined;
  };

  private canViewPollStatistics = () => {
    return canViewPollStatisticsForMessage(
      this.message,
      ![ChatType.Logs, ChatType.Static, ChatType.Scheduled].includes(this.chat.type)
    );
  };

  private onPollStatisticsClick = () => {
    this.chat.topbar.appSidebarRight.createTab(AppStatisticsTab).open(this.messagePeerId, this.mid, undefined, 'poll');
    this.chat.topbar.appSidebarRight.toggleSidebar(true);
  };

  private async handleRepay() {
    if(!('repayRequest' in this.message) || !this.message.repayRequest) return;

    const {repayRequest} = this.message;
    const {paidMessageInterceptor} = this.chat.input;
    const preparedPaymentResult = await paidMessageInterceptor.prepareStarsForPayment(repayRequest.messageCount);

    if(preparedPaymentResult === PAYMENT_REJECTED) return;

    paidMessageInterceptor.confirmRepayRequests([repayRequest], preparedPaymentResult);
  }

  public static onDownloadClick(messages: MyMessage | MyMessage[], noForwards?: boolean, container?: HTMLElement): DownloadBlob | DownloadBlob[] {
    if(Array.isArray(messages)) {
      return messages.map((message) => {
        return this.onDownloadClick(message, noForwards, container) as any;
      });
    }

    if(!this.canDownload(messages, undefined, noForwards, container)) {
      return;
    }

    return appDownloadManager.downloadToDisc({media: getMediaFromMessage(messages, true)});
  };

  public static getReactionsMenuPadding(position: 'vertical' | 'horizontal') {
    const size = 36;
    const margin = 8;
    const totalSize = size + margin;
    let paddingLeft = 56;
    const paddingRight = 40;
    if(IS_TOUCH_SUPPORTED) {
      paddingLeft += 32;
    }

    let menuPadding: MenuPositionPadding;
    if(position === 'vertical') {
      menuPadding = {
        top: paddingLeft,
        // bottom: 36, // positionMenu will detect it itself somehow
        left: totalSize
      };
    } else {
      menuPadding = {
        top: totalSize,
        right: paddingRight,
        left: paddingLeft
      };
    }

    return menuPadding;
  }

  public static appendReactionsMenu({element, reactionsMenu, reactionsMenuPosition}: {
    element: HTMLElement,
    reactionsMenu: ChatReactionsMenu,
    reactionsMenuPosition: 'horizontal' | 'vertical'
  }) {
    let isReactionsMenuVisible = false;
    if(reactionsMenu) {
      const className = 'is-visible';
      isReactionsMenuVisible = reactionsMenu.container.classList.contains(className);
      if(isReactionsMenuVisible) reactionsMenu.container.classList.remove(className);

      if(reactionsMenuPosition === 'horizontal') {
        const offsetSize = element[/* reactionsMenuPosition === 'vertical' ? 'offsetHeight' :  */'offsetWidth'];
        // if(reactionsMenu.scrollable.container.scrollWidth > offsetWidth) {
        const INNER_CONTAINER_PADDING = 8;
        const visibleLength = (offsetSize - INNER_CONTAINER_PADDING) / REACTION_CONTAINER_SIZE;
        const nextVisiblePart = visibleLength % 1;
        const MIN_NEXT_VISIBLE_PART = 0.65;
        if(nextVisiblePart < MIN_NEXT_VISIBLE_PART) {
          const minSize = (offsetSize + (MIN_NEXT_VISIBLE_PART - nextVisiblePart) * REACTION_CONTAINER_SIZE) | 0;
          element.style[/* reactionsMenuPosition === 'vertical' ? 'minHeight' :  */'minWidth'] = minSize + 'px';
        }
        // }
      }
    }

    if(reactionsMenu) {
      const container = reactionsMenu.widthContainer;
      if(!IS_MOBILE) {
        const i = document.createElement('div');
        i.classList.add('btn-menu-items', 'btn-menu-transition');
        i.append(...Array.from(element.childNodes));
        element.classList.add('has-items-wrapper');
        element.append(container, i);
      } else {
        element.prepend(container);
      }

      container.style.setProperty('--height', container.offsetHeight + 'px');
    }

    return {
      onAfterInit: () => {
        if(isReactionsMenuVisible) {
          reactionsMenu.container.classList.add('is-visible');
        }
      },
      onClose: () => {
        if(reactionsMenu) {
          reactionsMenu.container.classList.remove('is-visible');
        }
      }
    };
  }

  private async getMessageLanguage() {
    if(this.chat.appConfig.freeze_since_date || this.selectedMessages || !this.message) return;

    if(this.message._ === 'message' && this.message.media?._ === 'messageMediaPoll') {
      const text = (await this.getPollTextWithEntities(this.message))?.text;
      if(!text) return;

      return detectLanguageForTranslation(text);
    }

    // Deliberately wider than desktop, which gates this entry on the plain `message` field and
    // therefore never offers it for a rich message (history_inner_widget: `originalText()` is
    // empty there). Here a rich message is translatable from the menu too, so detect the
    // language from what the message actually shows.
    return detectLanguageForTranslation(getMessageSourceText(this.message as Message.message));
  }

  private async getPollTextWithEntities(message: MyMessage) {
    if(message?._ !== 'message' || message.media?._ !== 'messageMediaPoll') return;

    const listDotText = '🔘 ';
    const listDotEntities = parseEntities(listDotText);
    const listDot: TextWithEntities = {_: 'textWithEntities', text: listDotText, entities: listDotEntities};
    const lineBreakText = '\n';
    const lineBreakEntities = parseEntities(lineBreakText);
    const lineBreak: TextWithEntities = {_: 'textWithEntities', text: lineBreakText, entities: lineBreakEntities};

    // Note: poll_update doesn't modify the message, so we're getting the poll and results separately
    const {poll, results} = await this.managers.appPollsManager.getPoll(message.media.poll.id);

    if(!poll) return;

    let answers = poll.answers.filter(answer => answer._ === 'pollAnswer');

    if(shouldShufflePollOptions(poll)) {
      answers = shufflePollOptions({
        options: answers,
        userId: rootScope.myId,
        pollId: poll.id
      });
    }

    const parts: TextWithEntities[] = [
      {
        _: 'textWithEntities',
        text: message.message,
        entities: message.entities
      },
      lineBreak,
      poll.question,
      lineBreak,
      ...answers.filter(answer => answer._ === 'pollAnswer').map(answer => concatTextsWithEntities([
        listDot,
        answer.text,
        lineBreak
      ])),
      ...(results?.solution ? [
        {
          _: 'textWithEntities',
          text: results.solution,
          entities: results.solution_entities ?? []
        } as TextWithEntities
      ] : [])
    ];

    return concatTextsWithEntities(parts);
  }
}

// a method edited here takes effect on the open chats' context menus, without a reload (see @helpers/hotRegistry)
if(import.meta.hot) import.meta.hot.accept();
