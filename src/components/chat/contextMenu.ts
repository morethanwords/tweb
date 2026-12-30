import type {MyDocument} from '@appManagers/appDocsManager';
import type Chat from '@components/chat/chat';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import Modes from '@config/modes';
import ButtonMenu, {ButtonMenuItem, ButtonMenuItemOptions, ButtonMenuItemOptionsVerifiable, setButtonMenuItemDisabled} from '@components/buttonMenu';
import showDeleteMessagesPopup from '@components/popups/deleteMessages';
import showPinMessagePopup from '@components/popups/unpinMessage';
import {copyTextToClipboard} from '@helpers/clipboard';
import showSendNowPopup from '@components/popups/sendNow';
import toastError from '@components/toastError';
import {toastNew} from '@components/toast';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import findUpClassName from '@helpers/dom/findUpClassName';
import {isTranscriptOnDevice} from '@components/audioTranscription';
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
import SelectionSaver from '@helpers/selectionSaver';
import {getWidgetSelectedText} from '@lib/widgetSandbox/selection';
import {Message, Poll, Chat as MTChat, MessageEntity, MessageMedia, InputStickerSet, StickerSet, Document, Reaction, Photo, SponsoredMessage, TextWithEntities, TodoItem, TodoCompletion, MessageReplyHeader, PollAnswer} from '@layer';
import showSponsoredPopup from '@components/popups/sponsored';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware, ignoreCancelled, type Middleware} from '@helpers/middleware';
import middlewarePromise from '@helpers/middlewarePromise';
import PeerTitle from '@components/peerTitle';
import StackedAvatars from '@components/stackedAvatars';
import {IS_APPLE, IS_MOBILE} from '@environment/userAgent';
import showReactedListPopup from '@components/popups/reactedList';
import {ChatReactionsMenu, REACTION_CONTAINER_SIZE} from '@components/chat/reactionsMenu';
import {holdReactionFlight} from '@components/chat/reactionFlight';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import isChannelPostDiscussion from '@appManagers/utils/messages/isChannelPostDiscussion';
import {AppManagers} from '@lib/managers';
import positionMenu, {DEFAULT_MENU_WINDOW_MARGIN, limitMenuHeight, MenuPositionPadding, positionFloatingMenu} from '@helpers/positionMenu';
import {getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import mediaSizes from '@helpers/mediaSizes';
import clamp from '@helpers/number/clamp';
import contextMenuController from '@helpers/contextMenuController';
import {attachContextMenuListener} from '@helpers/dom/attachContextMenuListener';
import {getLinkFirstChild, holdLinkPlate} from '@helpers/dom/linkPress';
import filterAsync from '@helpers/array/filterAsync';
import appDownloadManager, {DownloadBlob} from '@lib/appDownloadManager';
import {NULL_PEER_ID, REPLIES_PEER_ID, SERVICE_PEER_ID} from '@appManagers/constants';
import {MyMessage} from '@appManagers/appMessagesManager';
import replaceContent from '@helpers/dom/replaceContent';
import wrapEmojiText, {wrapEmojiTextWithEntities} from '@lib/richTextProcessor/wrapEmojiText';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import showStickersPopup from '@components/popups/stickers';
import getMediaFromMessage, {getDocumentFromMessage} from '@appManagers/utils/messages/getMediaFromMessage';
import isMessageRestricted from '@appManagers/utils/messages/isMessageRestricted';
import canSaveMessageMedia, {hasMessageFile} from '@appManagers/utils/messages/canSaveMessageMedia';
import {addToProfileMusic, getSavedMusicDocument, removeFromProfileMusic} from '@components/savedMusicActions';
import {getRingtoneDocument, saveRingtone} from '@components/ringtoneActions';
import getGroupedText from '@appManagers/utils/messages/getGroupedText';
import getShownAlbum from '@appManagers/utils/messages/getShownAlbum';
import confirmationPopup, {PopupConfirmationOptions} from '@components/confirmationPopup';
import Icon from '@components/icon';
import {ChatInputReplyTo} from '@components/chat/input';
import {makeFullMid} from '@components/chat/bubbles';
import AppStatisticsTab from '@components/sidebarRight/tabs/statistics';
import {ChatType, isHistoryMessage, showsWholeAlbums, translatesOthersMessage} from './chatType';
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
import {listenRichMessageCopy, prepareMessagesForCopying} from '@components/chat/richMessageCopy';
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
import {hasSensitiveSpoiler} from '@components/wrappers/mediaSpoiler';
import {isMessageOrPeerSensitive} from '@helpers/isPeerSensitive';
import {MEDIA_SPOILER_CLASS} from '@components/wrappers/mediaSpoilerClass';
import {useIsFrozen} from '@stores/appState';
import {runWithHotReloadGuard} from '@lib/solidjs/runWithHotReloadGuard';
import {PartialByKeys} from '@types';
import {ContextMenuDeleteOptionText} from '@components/chat/contextMenuDeleteOptionText';
import getMarkupInSelection from '@helpers/dom/getMarkupInSelection';
import isNodeFullyInsideRange from '@helpers/dom/isNodeFullyInsideRange';
import parseEntities from '@lib/richTextProcessor/parseEntities';
import {concatTextsWithEntities} from '@lib/richTextProcessor/concatTextsWithEntities';
import {sliceTextWithEntities} from '@lib/richTextProcessor/sliceTextWithEntities';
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
import getPaidSuggestedPostType from '@appManagers/utils/messages/getPaidSuggestedPostType';
import canReplyToMessage from '@appManagers/utils/messages/canReplyToMessage';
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
import {hotHostsBy} from '@helpers/hotModule';

let rateTranscriptionTitleId = 0;

type ChatContextMenuButton = ButtonMenuItemOptions & {
  verify: () => boolean | Promise<boolean>,
  notDirect?: () => boolean,
  withSelection?: true,
  isSponsored?: true,
  welcome?: true,
  localName?: 'views' | 'emojis' | 'sponsorInfo' | 'sponsorAdditionalInfo'
};

export function getSponsoredMessageButtons(options: {
  message?: SponsoredMessage | MySponsoredPeer,
  handleReportAd: () => void,
  handleCopy?: () => void,
  extraVerify?: () => boolean,
  shownWithPremium?: boolean
}): ChatContextMenuButton[] {
  const {
    message,
    extraVerify = () => true,
    handleReportAd,
    handleCopy,
    shownWithPremium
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
      verify: () => extraVerify() && !canReport && !shownWithPremium,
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
      verify: () => extraVerify() && !!canReport && !shownWithPremium,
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
      onClick: () => message.sponsor_info && copyTextToClipboard(message.sponsor_info),
      verify: () => extraVerify() && !!message.sponsor_info,
      isSponsored: true
    }, {
      regularText: message.additional_info ? wrapEmojiText(message.additional_info) : undefined,
      separator: true,
      secondary: true,
      onClick: () => message.additional_info && copyTextToClipboard(message.additional_info),
      verify: () => extraVerify() && !!message.additional_info,
      isSponsored: true
    }]
}

const MESSAGE_TAP_TAKEN_SELECTOR = [
  '.name',
  '.peer-title',
  '.reply',
  '.document',
  '.audio',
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
  '[role="radio"]'
].join(', ');

function hasTextToCopy(message: Message.message) {
  return !!(message?.message || message?.rich_message) || isMessageRestricted(message);
}

function isMessageTapTaken(target: EventTarget) {
  return !!(target as HTMLElement).closest(MESSAGE_TAP_TAKEN_SELECTOR) || isRichMessageActionTarget(target);
}

export default class ChatContextMenu {
  private buttons: ChatContextMenuButton[];
  private element: HTMLElement | undefined;

  private isSelectable: boolean;
  private isSelected: boolean;
  private target: HTMLElement | null;
  private isTargetAGroupedItem: boolean;
  /** The medium pressed that is not the message's own `media`: a block of a rich message's page, a file of a poll. */
  private richMedia: CopyableMedia | undefined;
  private isTextSelected: boolean;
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
  private peerId: PeerId | undefined;
  private mid: number;
  private message: Message.message | Message.messageService;
  private messageFromLog: Message.message | Message.messageService | undefined;
  private mainMessage: Message.message | Message.messageService;
  private sponsoredMessage: SponsoredMessage;
  private noForwards: boolean;
  private checklistItem: {item: TodoItem, completion?: TodoCompletion} | undefined;
  private pollAnswer: {
    idx: number;
    value: PollAnswer.pollAnswer;
  } | undefined;

  private reactionsMenu: ChatReactionsMenu;
  private listenerSetter: ListenerSetter;
  private attachListenerSetter: ListenerSetter;

  private viewerPeerId: PeerId | undefined;
  private middleware: ReturnType<typeof getMiddleware>;
  private canOpenReactedList: boolean | undefined;

  private emojiInputsPromise: CancellablePromise<InputStickerSet.inputStickerSetID[]>;
  private groupedMessages: Message.message[] | undefined;
  private linkToMessage: Awaited<ReturnType<ChatContextMenu['getUrlToMessage']>>;
  private selectedMessagesText: PartialByKeys<NonNullable<Awaited<ReturnType<ChatContextMenu['getSelectedMessagesText']>>>, 'html'> | undefined;
  private selectedMessages: MyMessage[] | undefined;
  private avatarPeerId: number | undefined;
  private avatarElement: HTMLElement | undefined;
  private copyMediaButton: ChatContextMenuButton;

  private isLegacy: boolean;
  private messagePeerId: number | undefined;

  private canViewReadTime: boolean | undefined;
  private messageLanguage: Awaited<ReturnType<typeof detectLanguageForTranslation>>;
  private bubble?: HTMLElement;

  constructor(
    private chat: Chat,
    private managers: AppManagers
  ) {
    this.listenerSetter = new ListenerSetter();
    this.attachListenerSetter = new ListenerSetter();
    this.middleware = getMiddleware();
    listenRichMessageCopy();
  }

  public attachTo(element: HTMLElement) {
    this.attachListenerSetter.removeAll();

    if(IS_TOUCH_SUPPORTED) {
      // the synthetic mousedown never reaches this container for reaction taps: capture touchstart so a real hold still opens the reaction menu
      attachContextMenuListener({
        element,
        callback: (e) => {
          // a hardware keyboard on a touch device takes the desktop contextmenu path, with no touchend to wait for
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
          if(this.chat.selection.isSelecting || !e.target || isMessageTapTaken(e.target)) {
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

    const onDelete = (peerId: PeerId, msgs: Set<number>) => {
      if(peerId !== this.chat.peerId) {
        return;
      }

      if(this.mid && msgs.has(this.mid)) {
        contextMenuController.close();
        return;
      }

      if(this.chat.selection.isSelecting && this.selectedMessages) {
        const hasDeletedSelectedMessage = this.selectedMessages.some((message) => message.mid !== undefined && msgs.has(message.mid));
        if(hasDeletedSelectedMessage) {
          contextMenuController.close();
          return;
        }
      }

      if(this.groupedMessages) {
        const hasDeletedGroupedMessage = this.groupedMessages.some((message) => message.mid !== undefined && msgs.has(message.mid));
        if(hasDeletedGroupedMessage) {
          contextMenuController.close();
        }
      }
    };

    // a scheduled message can have the id of a message in the history
    this.attachListenerSetter.add(rootScope)('history_delete', ({peerId, msgs}) => {
      if(this.chat.type !== ChatType.Scheduled) onDelete(peerId, msgs);
    });

    this.attachListenerSetter.add(rootScope)('scheduled_delete', ({peerId, mids}) => {
      if(this.chat.type === ChatType.Scheduled) onDelete(peerId, new Set(mids));
    });

    this.attachListenerSetter.add(rootScope)('ephemeral_history_delete', ({peerId, msgs}) => {
      if(peerId !== this.chat.peerId) {
        return;
      }

      if(this.mid && msgs.has(this.mid)) {
        contextMenuController.close();
        return;
      }

      if(this.groupedMessages?.some((message) => message.mid !== undefined && msgs.has(message.mid))) {
        contextMenuController.close();
      }
    });
  }

  /** Not in Saved Messages, whose reactions are tags. */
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

    const fullMid = getBubbleFullMid(bubble);
    if(!fullMid) return;
    const message = chat.getMessage(fullMid);
    return message && canReactToMessage(message) ? message : undefined;
  }

  private quickReactions = new WeakMap<HTMLElement, QuickReaction | null>();
  private quickReactionLookups = new WeakSet<HTMLElement>();
  private async prepareQuickReaction(bubble: HTMLElement) {
    const {managers} = this;
    const message = this.getQuickReactionMessage(bubble);
    if(!message || this.quickReactionLookups.has(bubble)) return;
    this.quickReactionLookups.add(bubble);
    const quickReaction = await getQuickReaction(managers, message, true).catch(noop);
    this.quickReactionLookups.delete(bubble);
    this.quickReactions.set(bubble, quickReaction || null);
  }

  private async sendQuickReaction(bubble: HTMLElement) {
    const {chat, managers} = this;
    const message = this.getQuickReactionMessage(bubble);
    if(!message) return;
    const peerId = chat.peerId;
    const quickReaction = await getQuickReaction(managers, message, true);
    if(!quickReaction || chat.peerId !== peerId || !bubble.isConnected || chat.selection.isSelecting) return;
    chat.sendReaction(quickReaction);
  }

  public onContextMenu = (e: MouseEvent | Touch | TouchEvent, link?: HTMLAnchorElement) => {
    if(this.chat.type === ChatType.Static) return;

    let bubble: HTMLElement | null | undefined, contentWrapper: HTMLElement | undefined, avatar: HTMLElement | undefined;

    try {
      contentWrapper = findUpClassName(e.target, 'bubble-content-wrapper');
      bubble = contentWrapper ? contentWrapper.parentElement : findUpClassName(e.target, 'bubble');
      avatar = findUpClassName(e.target, 'bubbles-group-avatar') as HTMLElement || undefined;
    } catch(e) {}

    // ! context menu click by date bubble (there is no pointer-events)
    if((!bubble || bubble.classList.contains('bubble-first')) && !avatar) return;

    let element = this.element;
    // `!('touches' in e)` instead of `instanceof MouseEvent`: a Document PiP window's events are of another realm
    if(!('touches' in e) && 'preventDefault' in e) (e as any).preventDefault();
    if(element && element.classList.contains('active')) {
      return false;
    }
    if(!('touches' in e) && 'cancelBubble' in e) (e as any).cancelBubble = true;

    let mid = avatar ? 0 : +(bubble?.dataset.mid ?? NaN);
    if(!mid && mid !== 0) {
      return;
    }
    if(link && (mid < 0 || this.chat.type === ChatType.Logs)) {
      return;
    }

    if(avatar && !avatar.dataset.peerId) {
      toastNew({langPackKey: 'HidAccount'});
      return;
    }

    const paidReactionElement = (e.target as HTMLElement).closest('.reaction.is-paid');
    if(paidReactionElement) {
      if(bubble?.dataset.peerId) {
        showStarReactionPopup(bubble.dataset.peerId.toPeerId(), mid, this.chat);
      }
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
          !!context.peerId?.isUser();
        if(canOpenReactionMenu) {
          void this.openReactionContextMenu(reactionElement, reactionsElement);
          return;
        }
      }
    }

    let checklistItemId: number | undefined;
    const checklistItemElement = (e.target as HTMLElement).closest<HTMLElement>('[data-checklist-item-id]');
    if(checklistItemElement?.dataset.checklistItemId !== undefined) {
      checklistItemId = +checklistItemElement.dataset.checklistItemId;
    }

    let pollOptionIdx: number | undefined;
    const pollOptionElement = (e.target as HTMLElement).closest<HTMLElement>('[data-poll-option-idx]');
    if(pollOptionElement?.dataset.pollOptionIdx !== undefined) {
      pollOptionIdx = +pollOptionElement.dataset.pollOptionIdx;
    }

    // * cancelled by the next menu, whose fields and listeners these are too, and by leaving the chat
    this.cleanup();
    const m = middlewarePromise(this.middleware.get(this.chat.getScreenMiddleware()));

    const prepareForMessage = async() => {
      const isSponsored = this.isSponsored = mid < 0;
      this.isSelectable = !!(bubble && this.chat.selection.canSelectBubble(bubble));
      const messagePeerId = this.messagePeerId = bubble?.dataset.peerId ? bubble.dataset.peerId.toPeerId() : undefined;
      const peerId = this.peerId = messagePeerId ?? this.chat.peerId;
      const target = this.target = link || e.target as HTMLElement;
      this.isWidgetTextSelected = !!(bubble && getWidgetSelectedText(bubble));
      this.isTextSelected = !this.isWidgetTextSelected && !isSelectionEmpty();
      this.isAnchorTarget = target.tagName === 'A' && (
        (target as HTMLAnchorElement).target === '_blank' ||
        target.classList.contains('anchor-url')
      );
      this.isEmailTarget = this.isAnchorTarget && (target as HTMLAnchorElement).href.startsWith('mailto:');
      this.isUsernameTarget = target.tagName === 'A' && target.classList.contains('mention');
      this.isTag = !!tagReactionElement;
      this.reactionElement = tagReactionElement as ReactionElement;

      if(this.isTag && !rootScope.premium) {
        hotReloadGuard.showPremiumPopup({feature: 'saved_tags'});
        return;
      }

      // a triple click puts the selection's ends on the elements around a line, not in its text
      const selection = this.isTextSelected ? getAppWindow().getSelection() : null;
      this.selectedText = selection?.rangeCount ?
        getSingleTextSelection(selection.getRangeAt(0), '.spoilers-container') :
        undefined;
      this.isTextFromMultipleMessagesSelected = this.isTextSelected && !this.selectedText;

      this.sponsoredMessage = isSponsored ? (bubble as any).message.sponsoredMessage : undefined;

      const mids = avatar || messagePeerId === undefined ? [] : await m(this.chat.getMidsByMid(messagePeerId, mid));
      if(this.chat.selection.isSelecting && !contentWrapper && mid) {
        if(isSponsored) {
          return;
        }

        if(mids.length > 1 && messagePeerId !== undefined) {
          const selectedMid = this.chat.selection.isMidSelected(messagePeerId, mid) ?
            mid :
            mids.find((mid) => mid !== undefined && this.chat.selection.isMidSelected(messagePeerId, mid));
          if(selectedMid) {
            mid = selectedMid;
          }
        }
      }

      this.isOverBubble = !!contentWrapper;

      this.avatarPeerId = avatar?.dataset.peerId ? avatar.dataset.peerId.toPeerId() : undefined;
      this.avatarElement = avatar;

      // a rich message's collage items have no mid of their own (`+undefined` left no message at all): the menu is the whole message's
      const groupedItem = findUpClassName(target, 'grouped-item') || (showsWholeAlbums(this.chat.type) ? undefined : bubble);
      const groupedItemMid = groupedItem?.dataset.mid ? +groupedItem.dataset.mid : undefined;
      this.isTargetAGroupedItem = !!groupedItemMid;
      this.mid = groupedItemMid || mid;

      this.isLegacy = !!(messagePeerId && messagePeerId !== peerId);
      this.isSelected = messagePeerId !== undefined && this.chat.selection.isMidSelected(messagePeerId, this.mid);
      this.message = avatar ? undefined : (bubble as any).message || (messagePeerId !== undefined ? this.chat.getMessageByPeer(messagePeerId, this.mid) : undefined);
      this.richMedia = this.getTargetRichMedia();
      const groupedId = (this.message as Message.message)?.grouped_id;
      this.groupedMessages = groupedId ? await m(this.managers.appMessagesManager.getMessagesByGroupedId(groupedId)) : undefined;
      if(!groupedItem && this.groupedMessages) this.message = getMainGroupedMessage(this.groupedMessages);
      this.mainMessage = this.groupedMessages ? getMainGroupedMessage(this.groupedMessages) : this.message;
      this.selectedMessages = this.chat.selection.isSelecting && !avatar ? await m(this.chat.selection.getSelectedMessages()) : undefined;
      this.noForwards = this.message && !isSponsored && !(await m(Promise.all((this.selectedMessages || [this.message]).map((message) => this.managers.appMessagesManager.canForward(message))))).every(Boolean);
      this.viewerPeerId = undefined;
      this.canOpenReactedList = undefined;
      this.canViewReadTime = undefined;
      this.linkToMessage = await m(this.getUrlToMessage());
      this.bubble = bubble ?? undefined;
      this.selectedMessagesText = await m(this.getSelectedMessagesText());
      this.messageLanguage = await m(this.getMessageLanguage());

      if(checklistItemId) {
        const media = (this.message as Message.message).media as MessageMedia.messageMediaToDo;
        const item = media.todo.list.find((item) => item.id === checklistItemId);
        this.checklistItem = item ? {
          item,
          completion: media.completions?.find((completion) => completion.id === checklistItemId)
        } : undefined;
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
      this.selectedMessagesText = undefined;
      this.messageFromLog = undefined;
      const log = bubble && this.chat.bubbles.logsByBubble.get(bubble);
      if(!log) return;
      try {
        const entry = await m(this.chat.bubbles.resolveAdminLog({
          log,
          noJsx: true
        }));
        if(!entry) return;

        this.selectedMessagesText = await m(runWithHotReloadGuard(entry.getCopyText));
        this.messageFromLog = entry.type === 'default' ? entry.message : undefined;
      } catch{}
    };

    const openMenu = async() => {
      if(this.chat.type === ChatType.Logs) {
        await m(prepareForLog());
      } else {
        await m(prepareForMessage());
      }

      const initResult = await this.init(m);
      if(!initResult) {
        return;
      }

      element = initResult.element;
      const {cleanup, destroy, menuPadding, reactionsMenu, reactionsMenuPosition} = initResult;
      const room = getAppWindow().innerHeight - (menuPadding?.top ?? 0) - DEFAULT_MENU_WINDOW_MARGIN * 2;
      const isTall = element.offsetHeight > room;
      const reactionsCallbacks = reactionsMenu && reactionsMenuPosition && ChatContextMenu.appendReactionsMenu({element, reactionsMenu, reactionsMenuPosition, wrapItems: isTall || undefined});
      // a phone on its side: the items scroll, the reactions stay over them
      if(isTall) limitMenuHeight(element.querySelector<HTMLElement>('.btn-menu-items') ?? element, room);

      const side: 'left' | 'right' = !bubble || bubble.classList.contains('is-in') ? 'left' : 'right';
      const strip = (mediaSizes.isMobile || IS_TOUCH_SUPPORTED) && reactionsMenuPosition === 'horizontal' ? reactionsMenu?.widthContainer : undefined;
      const width = strip && element.offsetWidth;
      // Reserve seven reactions and More (8 × 36px + 2px padding) on a cache miss so the open menu stays put.
      const stripWidth = strip?.classList.contains('is-visible') ? strip.offsetWidth : 290;
      positionMenu((e as TouchEvent).touches ? (e as TouchEvent).touches[0] : e as MouseEvent, element, side, menuPadding);
      if(strip && width && menuPadding?.right) {
        const margin = 6;
        const room = getAppWindow().innerWidth - width;
        const overhang = clamp(room - margin * 2, 0, menuPadding.right);
        const start = margin + Math.max(0, stripWidth - width - overhang);
        const end = margin + overhang;
        const rtl = I18n.getIsRTL();
        if(overhang < menuPadding.right) strip.style.setProperty('--bubble-side-offset', -overhang + 'px');
        element.style.left = clamp(parseFloat(element.style.left), rtl ? end : start, room - (rtl ? start : end)) + 'px';
      }

      const cleanupHighlight = this.highlightPollAnswer();

      const activeElement = bubble && e.target && getSelectionElementFromTarget(e.target);
      activeElement && this.chat.bubbles.toggleActiveBubble(activeElement, true);
      const releaseLinkPlate = e.target ? holdLinkPlate(e.target) : undefined;

      contextMenuController.openBtnMenu(element, () => {
        reactionsCallbacks?.onClose();
        cleanupHighlight?.();
        activeElement && this.chat.bubbles.toggleActiveBubble(activeElement, false);
        releaseLinkPlate?.();

        this.mid = 0;
        this.peerId = undefined;
        this.target = null;
        // the chat outlives its bubbles: drop the references into them
        this.bubble = undefined;
        this.selectedText = undefined;
        this.viewerPeerId = undefined;
        this.canOpenReactedList = undefined;
        cleanup();

        setTimeout(() => {
          destroy();
        }, 300);
      }, Modes.a11y ? (e.target as HTMLElement).closest<HTMLElement>('[tabindex], button, a[href]') || bubble || undefined : undefined);

      reactionsCallbacks?.onAfterInit();
    };

    openMenu().catch(ignoreCancelled);
    return true;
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
      if(peerId !== context.peerId || context.mid === undefined || !msgs.has(context.mid)) {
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

    const controls = this.chat.bubbles.contexts.get(this.bubble)?.pollMessageContentControls;
    if(!controls) return;

    controls.highlightAnswer?.(this.pollAnswer.idx);

    return () => {
      controls.highlightAnswer?.(null);
    };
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

  private filterButtons(buttons: ChatContextMenu['buttons']): Promise<ChatContextMenuButton[]> {
    return filterAsync(buttons, async(button) => {
      let good: boolean;

      if((this.isSponsored && !button.isSponsored) || (!this.isSponsored && button.isSponsored)) {
        return false;
      }

      if(this.chat.type === ChatType.Welcome && !button.welcome) {
        return false;
      }

      if(this.chat.selection.isSelecting && !button.withSelection) {
        good = false;
      } else {
        const {notDirect} = button;
        good = this.isOverBubble || IS_TOUCH_SUPPORTED || true ?
          await verifyMenuItem(button) :
          !!(notDirect && await verifyMenuItem(button) && notDirect?.());
      }

      return !!good;
    });
  }

  /** An admin's tag needs that admin to be mine to edit, which only the participant itself tells. */
  private getAvatarMemberTagButton(peerId: PeerId): ChatContextMenuButton {
    const rank = this.avatarElement && this.chat.bubbles.getAvatarAuthorRank(this.avatarElement);
    const chatId = this.chat.peerId.isAnyChat() ? this.chat.peerId.toChatId() : undefined;
    return {
      icon: rank ? 'edit' : 'tag_add',
      text: rank ? 'MemberTag.EditMember' : 'MemberTag.AddMember',
      onClick: () => chatId && openEditMemberTag(chatId, peerId),
      verify: async() => {
        const chat = chatId && apiManagerProxy.getChat(chatId);
        if(!chatId || !chat || !peerId.isUser() || peerId === rootScope.myId || (chat as MTChat.channel).pFlags.has_link) {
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
          verify: () => !!this.messageFromLog && !isMessageRestricted(this.messageFromLog as Message.message) && !!getMediaFromMessage(this.messageFromLog)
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
          this.chat.sendReaction({message: this.mainMessage, reaction: reactionCount.reaction});
        },
        verify: () => true,
        danger: true
      }, {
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
      const avatarPeerId = this.avatarPeerId;
      const getStack = () => this.target ? this.chat.appImManager.getStackFromElement(this.target) : undefined;
      const openPeer = () => {
        this.chat.appImManager.setInnerPeer({
          peerId: avatarPeerId,
          stack: getStack()
        });
      };

      this.buttons = [{
        icon: 'user',
        text: 'VoiceChat.OpenProfile',
        onClick: () => void hotReloadGuard.showPeerProfilePopup({
          peerId: avatarPeerId,
          stack: getStack()
        }),
        verify: () => avatarPeerId !== NULL_PEER_ID
      }, {
        icon: 'message',
        text: 'SendMessage',
        onClick: openPeer,
        verify: () => this.chat.peerId !== avatarPeerId && avatarPeerId.isUser()
      }, {
        icon: 'newgroup',
        text: 'OpenGroup2',
        onClick: openPeer,
        verify: () => this.chat.peerId !== avatarPeerId && this.managers.appPeersManager.isAnyGroup(avatarPeerId)
      }, {
        icon: 'newchannel',
        text: 'OpenChannel2',
        onClick: openPeer,
        verify: () => this.chat.peerId !== avatarPeerId && this.managers.appPeersManager.isBroadcast(avatarPeerId)
      }, {
        icon: 'mention',
        text: 'Mention',
        onClick: () => {
          this.chat.input.mentionUser(avatarPeerId, false);
        },
        verify: () => !this.chat.input.isFieldReplaced && this.chat.canSend('send_plain')
      }, {
        icon: 'search',
        text: 'Search',
        onClick: () => {
          this.chat.initSearch({filterPeerId: avatarPeerId});
        },
        verify: () => this.chat.isAnyGroup
      }, this.getAvatarMemberTagButton(avatarPeerId)];
      return;
    }

    const isGif = this.getMessageDocument()?.type === 'gif';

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
    const stopLabel = new I18n.IntlElement();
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
      regularText: i18n('Ephemeral.AnchoredAbout'),
      className: 'ephemeral-context-about',
      secondary: true,
      separatorDown: true,
      // a label, not an action: keyboard focus starts at the first thing to do
      onClick: undefined,
      verify: () => isAnchoredEphemeralMessage(this.message)
    }, {
      onClick: () => {
        if(this.canViewReadTime === false && this.peerId !== undefined) {
          showToggleReadDatePopup(this.peerId, 'readTime');
        }
      },
      verify: () => !!this.peerId?.isUser() && this.managers.appMessagesManager.canViewMessageReadParticipants(this.message),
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
      verify: () => this.chat.type === ChatType.Scheduled && !this.message.pFlags.is_outgoing && !getPaidSuggestedPostType(this.message)
    }, {
      icon: 'send2',
      text: 'Message.Context.Selection.SendNow',
      onClick: this.onSendScheduledClick,
      verify: () => this.chat.type === ChatType.Scheduled &&
        this.isSelected &&
        !!this.chat.selection.selectionSendNowBtn &&
        !this.chat.selection.selectionSendNowBtn.hasAttribute('disabled'),
      notDirect: () => true,
      withSelection: true
    }, {
      icon: 'schedule',
      text: 'MessageScheduleEditTime',
      onClick: () => {
        const message = this.message as Message.message;
        this.chat.input.scheduleSending(() => {
          const {scheduleDate, scheduleRepeatPeriod} = this.chat.input;
          this.managers.appMessagesManager.rescheduleMessage(message, scheduleDate!, scheduleRepeatPeriod);

          this.chat.input.onMessageSent(false, false);
        }, new Date(message.date * 1000), message.schedule_repeat_period, undefined, {
          canSendSilently: false
        });
      },
      // * a failed one is not on the server, and is never sent again
      verify: () => this.chat.type === ChatType.Scheduled && !(this.message as Message.message).error && !getPaidSuggestedPostType(this.message)
    }, {
      icon: 'message_quote',
      text: 'Quote',
      onClick: this.onQuoteClick,
      verify: async() =>
        this.isHistoryMessage() &&
        !isLocalMessage(this.message) &&
        this.hasComposer() &&
        !!((this.message as Message.message).message || (this.message as Message.message).rich_message) &&
        this.isTextSelected &&
        !this.isTextFromMultipleMessagesSelected &&
        !this.isWithheld() &&
        // * the text shown is a translation, one's own messages' too: a quote is of the original
        !this.isShownTranslated() &&
        await this.canReplyFrom(this.message) &&
        ((this.message as Message.message).rich_message ? (() => {
          const selected = this.selectedText && getRichQuoteSelection(this.selectedText.range);
          return !!selected && !!makeRichQuoteOfSelection(selected, Infinity);
        })() : (() => {
          const {date} = getMarkupInSelection(['date'], true);
          const firstChild = date.elements[0] && getLinkFirstChild(date.elements[0]);
          const selection = getAppWindow().getSelection();
          return !date.elements[0] || !!(firstChild && selection?.rangeCount && isNodeFullyInsideRange(selection.getRangeAt(0), firstChild));
        })())
    }, {
      icon: 'reply',
      text: 'Reply',
      onClick: this.onReplyClick,
      verify: async() => !this.isLegacy &&
        canReplyToMessage(this.message) &&
        this.hasComposer() &&
        this.chat.type !== ChatType.Scheduled &&
        await this.canReplyFrom(this.message)
    }, {
      icon: 'bubblereply',
      text: 'ViewReplies',
      textArgs: [(this.message as Message.message)?.replies?.replies ?? 0],
      onClick: () => {
        if(this.message.peerId === undefined || this.message.mid === undefined) return;
        this.chat.appImManager.openThread({
          peerId: this.message.peerId,
          threadId: this.message.mid,
          lastMsgId: 0
        });
      },
      verify: () => {
        if(this.chat.threadId || isAnchoredEphemeralMessage(this.message)) return false;
        const replies = (this.message as Message.message)?.replies;
        return !!(replies && !replies.pFlags.comments && replies.replies);
      }
    }, {
      icon: 'bubblereply',
      text: 'ViewAllReplies',
      onClick: () => {
        const threadId = (this.message.reply_to as MessageReplyHeader.messageReplyHeader)?.reply_to_top_id;
        if(this.message.peerId === undefined || threadId === undefined) return;
        this.chat.appImManager.openThread({
          peerId: this.message.peerId,
          threadId,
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
      verify: () => (!isGif || !this.contentNoForwards) && verifyFavoriteSticker(true)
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
        !!(this.message._ === 'message' && this.message.pFlags?.out && this.message.suggested_post && !this.message.suggested_post.pFlags?.accepted && !this.message.suggested_post.pFlags?.rejected)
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
        if(this.message.pFlags.is_outgoing || !this.isHistoryMessage()) return false
        return !!(this.message.pFlags.out || this.message.media.todo.pFlags.others_can_append);
      }
    }, {
      icon: 'factcheck',
      text: (this.mainMessage as Message.message)?.factcheck ? 'EditFactCheck' : 'AddFactCheck',
      onClick: this.onEditFactCheckClick,
      verify: () => this.mainMessage?.peerId !== undefined &&
        this.mainMessage.mid !== undefined &&
        this.isHistoryMessage() &&
        this.managers.appMessagesManager.canUpdateFactCheck(this.mainMessage.peerId, this.mainMessage.mid)
    }, {
      icon: 'copy',
      text: 'Copy',
      welcome: true,
      onClick: this.onCopyClick,
      verify: () => this.canCopyText() &&
        !!this.selectedMessagesText &&
        !this.isTextSelected &&
        !this.isWidgetTextSelected &&
        (!this.isAnchorTarget || (this.message as Message.message).message !== this.target?.innerText)
    }, {
      icon: 'copy',
      text: 'Text.CopyLabel_PhoneNumber',
      onClick: () => {
        const phone = this.getContactPhone();
        if(phone) copyPhoneNumber(phone);
      },
      verify: () => !!this.getContactPhone()
    }, this.createGiftMessageButton(), {
      icon: 'copy',
      text: 'Chat.CopySelectedText',
      welcome: true,
      // Safari clears the selection on mousedown, before Copy and Search can read it on click.
      options: {cancelMouseDown: true},
      onClick: this.onCopyClick,
      verify: () => (this.isWidgetTextSelected && this.canCopyText()) || canCopySelectedText()
    }, this.copyMediaButton = {
      icon: 'copy',
      text: 'MediaViewer.Context.Copy',
      welcome: true,
      onClick: this.onCopyMediaClick,
      verify: () => this.richMedia ?
        !this.contentNoForwards && canCopyMediaToClipboard(this.richMedia) :
        !this.isWithheld() && ChatContextMenu.canCopyMedia(
          this.message,
          this.target || undefined,
          this.contentNoForwards,
          this.chat.bubbles.container
        ),
      keepOpen: true
    }, {
      icon: 'search',
      text: 'Chat.SearchSelected',
      options: {cancelMouseDown: true},
      onClick: () => {
        const selection = getAppWindow().getSelection();
        if(selection) this.chat.initSearch({query: selection.toString()});
      },
      // Searching selected text would expose protected content in the search field.
      verify: canCopySelectedText
    }, {
      icon: 'copy',
      text: 'Message.Context.Selection.Copy',
      onClick: () => {
        if(this.onCopyClick() && !this.chat.selection.isReportSelection) {
          this.onClearSelectionClick();
        }
      },
      verify: async() => {
        if(
          !this.isSelected ||
          this.noForwards
        ) {
          return false;
        }

        return (await this.getShownSelectedMessages()).some(hasTextToCopy);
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
        this.target?.textContent && copyTextToClipboard(this.target.textContent);
      },
      verify: () => this.isUsernameTarget,
      withSelection: true
    }, {
      icon: 'copy',
      text: 'Text.Context.Copy.Hashtag',
      welcome: true,
      onClick: () => {
        this.target?.textContent && copyTextToClipboard(this.target.textContent);
      },
      verify: () => !!this.target?.classList.contains('anchor-hashtag'),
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
        const translatesById = this.translatesById();

        if(!this.chat.peerTranslation.canTranslate(true)) {
          hotReloadGuard.showPremiumPopup({feature: 'translations'});
        } else if(messageLanguage !== undefined) {
          let textWithEntities: TextWithEntities | undefined;
          if(isTextSelected) {
            const {text, entities = []} = this.getQuotedText();
            textWithEntities = {_: 'textWithEntities', text, entities};
          }
          if(message?._ === 'message' && message.media?._ === 'messageMediaPoll') {
            textWithEntities = await this.getPollTextWithEntities(message);
          }
          if(!textWithEntities && !translatesById) {
            const {message: text, totalEntities, entities = []} = message as Message.message;
            textWithEntities = {_: 'textWithEntities', text, entities: totalEntities ?? entities};
          }

          const resolvedPeerId = textWithEntities ? peerId : message.peerId;
          if(resolvedPeerId === undefined) return;

          const {openTranslatePopup} = await import('@components/popups/translate');
          openTranslatePopup({
            peerId: resolvedPeerId,
            textWithEntities,
            message: textWithEntities ? undefined : message as Message.message,
            detectedLanguage: messageLanguage || undefined,
            noForwards
          }, SolidJSHotReloadGuardProvider);
        }
      },
      // * a rich message is translated by its id alone
      verify: () => this.messageLanguage !== undefined &&
        (this.isHistoryMessage() || this.isTextSelected || !(this.message as Message.message).rich_message)
    }, {
      icon: 'wallet',
      text: 'WalletSendMoney',
      onClick: () => {
        if(this.peerId === undefined) return;
        const userId = this.peerId.toUserId();
        import('@components/wallet').then(({default: showWalletPopup}) => showWalletPopup({send: {userId}, fromChat: true}));
      },
      verify: async() => {
        const peerId = this.peerId;
        return isWalletReleased() &&
          this.message?._ === 'messageService' &&
          this.message.action._ === 'messageActionGramTransfer' &&
          peerId !== undefined &&
          peerId.isUser() &&
          peerId !== rootScope.myId &&
          this.chat.type === ChatType.Chat &&
          await this.managers.appUsersManager.isRegularUser(peerId.toUserId()) &&
          isWalletAvailable(await this.managers.apiManager.getAppConfig());
      }
    }, {
      icon: 'link',
      text: 'MessageContext.CopyMessageLink1',
      onClick: this.onCopyLinkClick,
      verify: async() => this.isHistoryMessage() &&
        !this.isLegacy &&
        this.peerId !== undefined &&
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
        this.message.peerId !== undefined &&
        await this.managers.appPeersManager.canPinMessage(this.message.peerId) &&
        this.chat.type !== ChatType.Scheduled &&
        !useIsFrozen()
    }, {
      icon: 'unpin',
      text: 'Message.Context.Unpin',
      onClick: this.onUnpinClick,
      verify: async() => !isEphemeralMessage(this.message) &&
        !isAnchoredEphemeralMessage(this.message) &&
        !!(this.message as Message.message).pFlags.pinned &&
        this.message.peerId !== undefined &&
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
          this.chat.bubbles.container
        ),
      verify: () => this.richMedia ?
        !this.contentNoForwards :
        !this.isWithheld() && ChatContextMenu.canDownload(
          this.message,
          // * a file is offered from anywhere in its bubble, as on Android; a photo or a video only from over it
          !hasMessageFile(this.message) && this.target || undefined,
          this.contentNoForwards,
          this.chat.bubbles.container
        )
    }, {
      icon: 'stickers',
      text: 'Message.Context.AttachedStickers',
      onClick: this.onAttachedStickersClick,
      verify: () => !!getStickeredMedia(this.getShownMedia())
    }, {
      icon: 'copy',
      text: 'Message.Context.CopyFilename',
      onClick: () => {
        const name = getDocumentNameToCopy(this.getMessageDocument());
        if(name) copyTextToClipboard(name);
      },
      verify: () => this.canCopyText() && !!getDocumentNameToCopy(this.getMessageDocument())
    }, {
      icon: 'note',
      text: 'SavedMusic.AddToProfile',
      onClick: () => {
        const docId = this.getSavedMusicDocId();
        if(docId) addToProfileMusic(docId);
      },
      verify: () => this.verifySavedMusic(false)
    }, {
      icon: 'note_crossed',
      text: 'SavedMusic.RemoveFromProfile',
      onClick: () => {
        const docId = this.getSavedMusicDocId();
        if(docId) removeFromProfileMusic(docId);
      },
      verify: () => this.verifySavedMusic(true)
    }, {
      icon: 'unmute',
      text: 'Ringtones.SaveForNotifications',
      onClick: () => {
        const docId = this.getRingtoneDocId();
        if(docId) saveRingtone(this.managers, docId);
      },
      verify: () => this.verifySaveRingtone()
    }, {
      icon: 'checkretract',
      text: 'Chat.Poll.Unvote',
      onClick: this.onRetractVote,
      verify: () => {
        const poll = (this.message as any).media?.poll as Poll;
        if(poll?.pFlags.closed || !poll?.chosenIndexes?.length || !this.isHistoryMessage()) return false;

        return !poll.pFlags.revoting_disabled;
      }
    }, {
      icon: 'stop',
      textElement: stopLabel.element,
      onClick: this.onStopPoll,
      verify: async() => {
        const {message} = this;
        if(message?._ !== 'message' || message.media?._ !== 'messageMediaPoll' ||
          message.media.poll.pFlags.closed || message.pFlags.is_outgoing) return false;

        if(!await this.managers.appMessagesManager.canEditMessage(message, 'poll')) return false;

        stopLabel.update({key: message.media.poll.pFlags.quiz ? 'Chat.Quiz.Stop' : 'Chat.Poll.Stop'});
        return true;
      }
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
      onClick: this.onForwardClick,
      verify: () => !isAnchoredEphemeralMessage(this.message) &&
        !this.noForwards &&
        this.chat.type !== ChatType.Scheduled &&
        (!isLocalMessage(this.message) || this.message.fromId === SERVICE_PEER_ID) &&
        this.message._ !== 'messageService'
    }, {
      icon: 'forward',
      text: 'Message.Context.Selection.Forward',
      onClick: this.onForwardClick,
      verify: () => !!this.chat.selection.selectionForwardBtn &&
        this.isSelected &&
        !this.chat.selection.selectionForwardBtn.hasAttribute('disabled'),
      notDirect: () => true,
      withSelection: true
    }, {
      icon: 'download',
      text: 'Message.Context.Selection.Download',
      onClick: () => {
        const downloads = this.selectedMessages && ChatContextMenu.onDownloadClick(
          this.selectedMessages,
          this.noForwards,
          this.chat.bubbles.container
        );
        if(Array.isArray(downloads) && downloads.length && !this.chat.selection.isReportSelection) {
          this.onClearSelectionClick();
        }
      },
      verify: () => !!this.selectedMessages && ChatContextMenu.canDownload(
        this.selectedMessages,
        undefined,
        this.noForwards,
        this.chat.bubbles.container
      ),
      withSelection: true
    }, {
      icon: 'flag',
      text: 'ReportChat',
      onClick: () => {
        const messagePeerId = this.messagePeerId;
        if(messagePeerId === undefined) return;
        const {selection} = this.chat;
        const selectedMids = selection.isSelecting && this.isSelected ? selection.selectedMids.get(messagePeerId) : undefined;
        showMessageReport(
          messagePeerId,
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
            this.isHistoryMessage() && this.messagePeerId !== undefined && this.managers.appPeersManager.isChannel(this.messagePeerId)
        ),
      notDirect: () => true,
      withSelection: true
    }, {
      icon: 'lock',
      text: 'BlockUser',
      onClick: () => {
        const peerId = this.getRepliesSenderPeerId();
        if(peerId === undefined) return;
        blockUserWithConfirmation({
          peerId,
          fromRepliesMid: this.message.mid
        });
      },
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
            peerId: this.viewerPeerId!
          });
        } else if(this.canOpenReactedList) {
          showReactedListPopup(this.mainMessage as Message.message);
        } else {
          return false;
        }
      },
      verify: () => this.peerId !== undefined &&
        !this.peerId.isUser() &&
        !isEphemeralMessage(this.message) &&
        !!this.mainMessage &&
        (!!(this.mainMessage as Message.message).reactions?.recent_reactions?.length || this.managers.appMessagesManager.canViewMessageReadParticipants(this.mainMessage)),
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
        if(peerId === undefined || mid === undefined) return;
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
          if(peerId !== undefined) {
            this.chat.bubbles.deleteMessagesByIds([makeFullMid(peerId, mid)], true);
          }
        });
      },
      handleCopy: this.onCopyClick
    }),
    {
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

  /** Whether the bubble shows a reason in place of its content. A withheld part of an album is never `message`, unless it is the first one */
  private isWithheld() {
    return !!this.message && isMessageRestricted(this.message as Message.message);
  }

  private getShownMedia() {
    return this.isWithheld() ? undefined : (this.message as Message.message)?.media;
  }

  private getMessageDocument() {
    return (this.getShownMedia() as MessageMedia.messageMediaDocument)?.document as MyDocument;
  }

  private getContactPhone() {
    const media = this.getShownMedia();
    return media?._ === 'messageMediaContact' ? media.phone_number : undefined;
  }

  private createRateTranscriptionButton(): ChatContextMenuButton {
    const button: ChatContextMenuButton = {
      onClick: undefined,
      verify: async() => {
        const {message, bubble} = this;
        const {peerId, mid} = message;
        const type = this.getMessageDocument()?.type;
        // * a scheduled message's id is one a message of the history may have too: the lookup holds the history's only.
        // * The rating is of the server's transcription: never offered over one this device made (the server's of the
        // * message may be known from before, another text)
        if(
          (type !== 'voice' && type !== 'round') ||
          (message as Message.message).pFlags.is_scheduled ||
          (bubble && isTranscriptOnDevice(bubble)) ||
          peerId === undefined ||
          mid === undefined ||
          !await this.managers.appMessagesManager.canRateTranscription(peerId, mid)
        ) {
          return false;
        }

        button.element = this.createRateTranscriptionElement(peerId, mid);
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

  private createGiftMessageButton(): ChatContextMenuButton {
    let action: ReturnType<typeof getGiftMessageSendAction>;
    return {
      icon: 'gift',
      get text(): LangPackKey {
        return action === 'another' ? 'SendAnotherGift' : 'Chat.Menu.SendGift';
      },
      onClick: () => this.message.peerId !== undefined && hotReloadGuard.showSendGiftPopup({peerId: this.message.peerId}),
      verify: async() => {
        const {message} = this;
        if(message?._ !== 'messageService' || message.peerId === undefined) {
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

  private getRepliesSenderPeerId() {
    const message = this.message;
    if(message?._ !== 'message' || message.peerId !== REPLIES_PEER_ID || message.pFlags.is_outgoing) {
      return;
    }

    const fromId = message.fwd_from?.from_id;
    const peerId = fromId && getPeerId(fromId);
    return peerId && peerId !== rootScope.myId ? peerId : undefined;
  }

  private createNoForwardsInfoButton(): ChatContextMenuButton {
    const button: ChatContextMenuButton = {
      className: 'is-static',
      secondary: true,
      separator: true,
      onClick: undefined,
      verify: async() => {
        const {message, managers} = this;
        if(message?._ !== 'message' || message.pFlags.welcome_template) {
          return false;
        }

        const {peerId} = message;
        if(peerId === undefined) {
          return false;
        }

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

  private createMessageAuthorButton(): ChatContextMenuButton {
    let authorPeerId: PeerId | undefined;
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
        if(!element || !textElement) {
          return;
        }

        const middleware = this.middleware.get();
        const {peerId, mid} = this.message;
        if(peerId === undefined || mid === undefined) {
          return;
        }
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
    if(!this.checklistItem) throw new Error('Cancelled');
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
        verify: () => !message.fwd_from && !message.pFlags.is_outgoing && !(message as Message.message).pFlags.is_scheduled &&
          (message.media.todo.pFlags.others_can_complete || this.chat.isOurMessage(message)),
        onClick: () => {
          if(message.peerId === undefined || message.mid === undefined) return;
          this.managers.appMessagesManager.updateTodo({
            peerId: message.peerId,
            mid: message.mid,
            taskId: item.id,
            action: completion ? 'uncomplete' : 'complete'
          });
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

    if(!middleware()) throw new Error('Cancelled');

    return ButtonMenu({
      buttons: filteredButtons
    });
  };

  private createPollAnswerSubmenu = async({middleware}: CreateSubmenuArgs) => {
    const {managers} = this;
    const pollAnswer = this.pollAnswer?.value;
    if(!pollAnswer) throw new Error('Cancelled');
    const message = this.message as Message.message & {media: MessageMedia.messageMediaPoll};
    const deletePeriod = this.chat.appConfig.poll_answer_delete_period;
    const canReply = !this.isLegacy &&
      !message.pFlags.is_outgoing &&
      this.hasComposer() &&
      this.chat.type !== ChatType.Scheduled &&
      await this.canReplyFrom(message);
    const canCopyLink = !!this.linkToMessage;
    const canDelete = this.isHistoryMessage() && canDeletePollAnswer({
      poll: message.media.poll,
      answer: pollAnswer,
      myId: rootScope.myId,
      now: serverNow(await managers.timeManager.getServerTimeOffset()),
      deletePeriod
    });
    const addedByPeerId = pollAnswer.added_by && getPeerId(pollAnswer.added_by);
    const addedByButton: ButtonMenuItemOptionsVerifiable | undefined = addedByPeerId ? {
      avatarInfo: {peerId: addedByPeerId},
      multiline: true,
      separator: true,
      regularText: i18n('PollAddedByAtTime', [
        new PeerTitle({peerId: addedByPeerId, onlyFirstName: true, dialog: false}).element,
        pollAnswer.date ? formatFullSentTime(pollAnswer.date, false) : ''
      ]),
      onClick: () => hotReloadGuard.showPeerProfilePopup({peerId: addedByPeerId})
    } : undefined;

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
          if(!this.linkToMessage) return;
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

    if(!middleware()) throw new Error('Cancelled');
    addedByButton && middleware.onClean(() => addedByButton.dispose?.());

    return ButtonMenu({
      buttons: filteredButtons
    });
  };

  private getSavedMusicDocId() {
    return this.isWithheld() ? undefined : getSavedMusicDocument(
      this.message,
      this.contentNoForwards
    )?.id;
  }

  private getRingtoneDocId() {
    return this.isWithheld() ? undefined : getRingtoneDocument(this.message, this.contentNoForwards)?.id;
  }

  private async verifySaveRingtone() {
    const docId = this.getRingtoneDocId();
    return !!docId && !useIsFrozen() && await this.managers.appRingtonesManager.canSaveRingtone(docId);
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
    const document = getDocumentFromMessage(message);
    const isPhoto: boolean = !!photo;
    let isGoodType = false

    if(isPhoto) {
      isGoodType = true;
    } else {
      if(!document) {
        return false;
      }

      isGoodType = true;
    }

    let hasTarget = !withTarget || !!IS_TOUCH_SUPPORTED;

    if(isGoodType && withTarget) {
      hasTarget ||= !!(findUpClassName(withTarget, 'document') ||
        findUpClassName(withTarget, 'audio') ||
        findUpClassName(withTarget, 'media-sticker-wrapper') ||
        findUpClassName(withTarget, 'media-photo') ||
        findUpClassName(withTarget, 'media-video') ||
        findUpClassName(withTarget, 'video-no-thumbnail') ||
        findUpClassName(withTarget, MEDIA_SPOILER_CLASS));
    }

    // * a spoiler hides the media from the eyes only, but 18+ is not saved until it is shown, as on Android
    if(container) {
      const element = container.querySelector<HTMLElement>(
        `[data-peer-id="${message.peerId}"][data-mid="${message.mid}"]`
      ) || container.querySelector<HTMLElement>(`[data-mid="${message.mid}"]:not([data-peer-id])`);
      // * an album's bubble has the mid of its first item, the others may still be covered
      const item = element?.querySelector<HTMLElement>(`.grouped-item[data-mid="${message.mid}"]`) || element;
      if(item && hasSensitiveSpoiler(item)) {
        return false;
      }

      // * a link preview is not drawn where links are hidden, nor in a list of links or once its bubble is unloaded:
      // * nothing there uncovers an 18+ one
      if((message as Message.message).media?._ === 'messageMediaWebPage' && (
        item?.dataset.hiddenLinks ||
        (!item?.classList.contains('has-webpage') && isMessageOrPeerSensitive(message as Message.message))
      )) {
        return false;
      }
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

  /** The pinned messages show their bar in the composer's place, and start neither a reply nor an edit there. */
  private isShownTranslated() {
    if(!this.bubble || !this.chat.bubbles.contexts.get(this.bubble)?.canTranslate) return false;
    const {peerId} = this.message;
    if(peerId === undefined) return false;
    if(peerId === this.chat.peerId) return this.chat.peerTranslation.enabled();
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
    return (showsWholeAlbums(this.chat.type) && this.groupedMessages && getGroupedText(getShownAlbum(this.groupedMessages))) || this.message;
  }

  private getUniqueCustomEmojisFromMessage() {
    return this.isWithheld() ? [] : getUniqueCustomEmojisFromMessage(this.getMessageWithText());
  }

  private async init(m: ReturnType<typeof middlewarePromise>) {
    this.setButtons();

    const filteredButtons = await m(this.filterButtons(this.buttons));
    if(!filteredButtons.length) {
      return;
    }

    const element = this.element = await m(ButtonMenu({
      buttons: filteredButtons,
      listenerSetter: this.listenerSetter
    }));
    element.id = 'bubble-contextmenu';
    element.classList.add('contextmenu');

    // Safari also clears the selection when the menu takes focus in accessibility mode.
    if(Modes.a11y && this.isTextSelected && filteredButtons.some(({text}) => text === 'Chat.CopySelectedText')) {
      const selection = new SelectionSaver();
      selection.save();
      this.listenerSetter.add(element)('focusin', () => {
        if(isSelectionEmpty()) selection.restore();
      });
    }

    const viewsButton = filteredButtons.find((button) => button.localName === 'views');
    if(viewsButton?.element && viewsButton.textElement) {
      const viewsElement = viewsButton.element;
      const viewsTextElement = viewsButton.textElement;
      if(this.peerId?.isUser()) {
        viewsElement.prepend(Icon('checks', 'btn-menu-item-icon'));
        const loader = document.createElement('div');
        loader.classList.add('btn-menu-item-loader', 'shimmer');
        viewsTextElement.append(loader);

        const delimiter = document.createElement('hr');
        viewsElement.after(delimiter);

        const middleware = this.middleware.get();
        if(this.message.peerId !== undefined && this.message.mid !== undefined) {
          this.managers.appMessagesManager.getOutboxReadDate(this.message.peerId, this.message.mid).then((outboxReadDate) => {
            if(!middleware()) {
              return;
            }

            this.canViewReadTime = true;
            loader.replaceWith(formatFullSentTime(outboxReadDate.date, true, false));
          }, (err) => {
            if(!middleware()) {
              return;
            }

            if((err as ApiError).type !== 'YOUR_PRIVACY_RESTRICTED') {
              delimiter.remove();
              viewsElement.remove();
              return;
            }

            this.canViewReadTime = false;
            const when = i18n('PmReadShowWhen');
            when.classList.add('show-when');
            loader.replaceWith(i18n('Chat.ContextMenu.Read'), ' ', when);
          });
        }
      } else {
        const mainMessage = this.mainMessage as Message.message;
        const reactions = mainMessage.reactions;
        const recentReactions = reactions?.recent_reactions;
        const isViewingReactions = !!recentReactions?.length;
        const peerId = this.peerId;
        const participantsCount = peerId !== undefined && await m(this.managers.appMessagesManager.canViewMessageReadParticipants(mainMessage)) ?
          ((await m(this.managers.appPeersManager.getPeer(peerId))) as MTChat.chat).participants_count :
          undefined;
        const reactedLength = reactions ? reactions.results.reduce((acc, r) => acc + r.count, 0) : 0;

        viewsElement.prepend(Icon(isViewingReactions ? 'reactions' : 'checks', 'btn-menu-item-icon'));
        const i18nElem = new I18n.IntlElement({
          key: isViewingReactions ? (
            participantsCount === undefined ? 'Chat.Context.ReactedFast' : 'Chat.Context.Reacted'
          ) : 'NobodyViewed',
          args: isViewingReactions ? (
            participantsCount === undefined ? [reactedLength] : [participantsCount, participantsCount]
          ) : undefined,
          element: viewsTextElement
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
        viewsElement.append(fakeText);

        const AVATAR_SIZE = 22;
        const MAX_AVATARS = 3;
        const PADDING_PER_AVATAR = 1.125;
        // by the layout's direction: a name's `dir="auto"` would turn a logical side around
        const avatarsPaddingSide = I18n.getIsRTL() ? 'paddingLeft' : 'paddingRight';
        i18nElem.element.style.visibility = 'hidden';
        i18nElem.element.style[avatarsPaddingSide] = isViewingReactions ? PADDING_PER_AVATAR * Math.min(MAX_AVATARS, recentReactions.length) + 'rem' : '1rem';
        const middleware = this.middleware.get();
        this.managers.appMessagesManager.getMessageReactionsListAndReadParticipants(mainMessage).then((result) => {
          if(!middleware()) {
            return;
          }

          fakeText?.remove();

          const {combined: reactions, reactionsCount} = result;
          const readCount = result.readParticipantDates.length;

          let fakeElem: HTMLElement | undefined;
          if(reactions.length === 1) {
            fakeElem = new PeerTitle({
              peerId: reactions[0].peerId,
              onlyFirstName: true,
              dialog: false
            }).element;

            if(!isViewingReactions || readCount <= 1) {
              this.viewerPeerId = reactions[0].peerId;
            }
          } else if(isViewingReactions) {
            fakeElem = reactionsCount >= readCount ?
              i18n('Chat.Context.ReactedFast', [reactionsCount]) :
              i18n('Chat.Context.Reacted', [reactionsCount, readCount]);
          } else {
            if(!reactions.length) {
              i18nElem.element.style.visibility = '';
            } else {
              fakeElem = i18n('MessageSeen', [reactions.length]);
            }
          }

          if(fakeElem) {
            const avatarCount = isViewingReactions ? reactionsCount : reactions.length;
            fakeElem.style[avatarsPaddingSide] = PADDING_PER_AVATAR * Math.min(MAX_AVATARS, avatarCount) + 'rem';
            fakeElem.classList.add('btn-menu-item-text-fake');
            viewsElement.append(fakeElem);
          }

          if(reactions.length) {
            const avatars = new StackedAvatars({avatarSize: AVATAR_SIZE, middleware});
            avatars.render(recentReactions ? recentReactions.map((r) => getPeerId(r.peer_id)) : reactions.map((reaction) => reaction.peerId));
            viewsElement.append(avatars.container);

            this.canOpenReactedList = true;
          }
        });
      }
    }

    let menuPadding: MenuPositionPadding | undefined;
    let reactionsMenu: ChatReactionsMenu | undefined;
    let reactionsMenuPosition: 'horizontal' | 'vertical' | undefined;
    if(
      this.chat.type !== ChatType.Logs &&
      canReactToMessage(this.message) &&
      !this.chat.selection.isSelecting &&
      !this.reactionElement
    ) {
      const reactionsMessage = this.message._ === 'message' ?
        await m(this.managers.appMessagesManager.getGroupsFirstMessage(this.message)) :
        this.message;
      reactionsMenuPosition = (IS_APPLE || IS_TOUCH_SUPPORTED) || true ? 'horizontal' : 'vertical';
      reactionsMenu = this.reactionsMenu = this.createReactionsMenu({
        message: reactionsMessage,
        type: reactionsMenuPosition,
        middleware: this.middleware.get(),
        close: () => contextMenuController.close()
      });
      const hasStrip = await m(reactionsMenu.init(reactionsMessage));
      if(hasStrip || !mediaSizes.isMobile) {
        menuPadding = ChatContextMenu.getReactionsMenuPadding(reactionsMenuPosition);
      }
    }

    const emojisButton = filteredButtons.find((button) => button.localName === 'emojis');
    if(emojisButton?.element && emojisButton.textElement) {
      const emojisElement = emojisButton.element;
      const emojisTextElement = emojisButton.textElement;
      emojisElement.classList.add('is-multiline');
      emojisElement.parentElement?.insertBefore(document.createElement('hr'), emojisElement);

      const setPadding = () => {
        menuPadding ??= {};
        menuPadding.bottom = 24;
      };

      const docIds = this.reactionElement ?
        [(this.reactionElement.reactionCount.reaction as Reaction.reactionCustomEmoji).document_id] :
        this.getUniqueCustomEmojisFromMessage();
      const inputsPromise = this.emojiInputsPromise = deferredPromise();

      await m(this.managers.appEmojiManager.getCachedCustomEmojiDocuments(docIds).then(async(docs) => {
        const p = async(docs: (Document.document | undefined)[]) => {
          const s: Map<StickerSet['id'], InputStickerSet.inputStickerSetID> = new Map();
          docs.forEach((doc) => {
            if(!doc?.stickerSetInput || s.has(doc.stickerSetInput.id)) {
              return;
            }

            s.set(doc.stickerSetInput.id, doc.stickerSetInput);
          });

          const inputs = [...s.values()];
          inputsPromise.resolve(inputs);
          if(s.size === 1) {
            const result = await this.managers.acknowledged.appStickersManager.getStickerSet(inputs[0]);
            const promise = result.result.then((set) => {
              if(!set) return;
              const el = i18n(
                this.isTag ? 'Reaction.Tag.From' : (this.reactionElement ? 'MessageContainsReactionPack' : 'MessageContainsEmojiPack'),
                [wrapEmojiText(set.set.title)]
              );
              replaceContent(emojisTextElement, el);
            });

            return result.cached ? promise : (setPadding(), undefined);
          }

          replaceContent(emojisTextElement, i18n('MessageContainsEmojiPacks', [s.size]));
        };

        if(docs.some((doc) => !doc)) {
          setPadding();
          this.managers.appEmojiManager.getCustomEmojiDocuments(docIds).then(p);
        } else {
          return p(docs);
        }
      }));
    }

    // mount into the active window's body so a menu opened while popped out lands in the Document PiP window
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

  /**
   * A protected message never goes to another chat, as a reply that cannot be typed here does, or one to another chat's
   * message found by a search over all of them
   */
  private async canReplyFrom(message: MyMessage) {
    // * `bubbles.canForward` goes by the open chat's rules, not by those of the message's own
    if(this.chat.isOtherChatsSearch && message.peerId !== this.chat.peerId) return !this.noForwards;
    return this.chat.bubbles.canForward(message) || await this.chat.canReplyHere(message);
  }

  private isHistoryMessage() {
    return isHistoryMessage(this.chat.type, this.message as Message.message);
  }

  private translatesById() {
    return translatesOthersMessage(this.chat.type, this.message as Message.message);
  }

  private async getUrlToMessage() {
    if(!this.message || !this.messagePeerId || this.messagePeerId.isUser() || !this.isHistoryMessage() || isLocalMessage(this.message)) {
      return;
    }

    // * a basic group's messages have no links: under its id t.me/c/ names a channel
    if(!await this.managers.appPeersManager.isChannel(this.messagePeerId)) {
      return;
    }

    let threadMessage: Message.message | undefined;
    const {peerId, mid} = this.message;
    if(peerId === undefined || mid === undefined) {
      return;
    }
    const threadId = this.chat.threadId;
    if(this.chat.type === ChatType.Discussion && threadId !== undefined) {
      threadMessage = (await this.managers.appMessagesManager.getMessageByPeer(peerId, threadId)) as Message.message | undefined;
    }

    const postHeader = isChannelPostDiscussion(threadMessage) ? threadMessage?.fwd_from : undefined;
    const channelPost = postHeader?.saved_from_msg_id;
    const usernamePeerId = postHeader?.saved_from_peer ? getPeerId(postHeader.saved_from_peer) : peerId;
    const username = await this.managers.appPeersManager.getPeerUsername(usernamePeerId);
    const msgId = getServerMessageId(mid);
    let url = 'https://t.me/';
    if(username) {
      url += username;
      if(channelPost) url += `/${getServerMessageId(channelPost)}?comment=${msgId}`;
      else if(threadId) url += `/${getServerMessageId(threadId)}/${msgId}`;
      else url += '/' + msgId;
    } else {
      url += 'c/' + peerId.toChatId();
      if(threadMessage?.mid !== undefined) url += `/${msgId}?thread=${getServerMessageId(threadMessage.mid)}`;
      else if(threadId) url += `/${getServerMessageId(threadId)}/${msgId}`;
      else url += '/' + msgId;
    }

    if(this.isTargetAGroupedItem && (this.groupedMessages?.length ?? 0) > 1) {
      url += (url.includes('?') ? '&' : '?') + 'single';
    }

    return {url, isPrivate: !username};
  }

  /** An album selected whole is selected with its withheld parts too, and is copied as it is shown */
  private async getShownSelectedMessages() {
    // read from the selection's own (scheduled vs history) storage: a bare id resolves against history and can pull a same-id message of another peer
    const selected = (await this.chat.selection.getSelectedMessages() as Message.message[])
    .sort((a, b) => a.date - b.date || (a.mid ?? 0) - (b.mid ?? 0));
    return showsWholeAlbums(this.chat.type) ? selected.filter((message) => {
      return !message.grouped_id || getShownAlbum(selected.filter(({grouped_id}) => grouped_id === message.grouped_id)).includes(message);
    }) : selected;
  }

  private withShownTranslation(message: Message.message, bubble: HTMLElement | null | undefined): Message.message {
    const translation = message.message && bubble && message.mid !== undefined ?
      this.chat.bubbles.getTranslatedText(bubble, message.mid) : undefined;
    return translation?.text ? {...message, message: translation.text, totalEntities: translation.entities} : message;
  }

  private async getSelectedMessagesText() {
    if(this.avatarPeerId || !isSelectionEmpty()) {
      return;
    }

    let rawMessages: (Message.message | SponsoredMessage.sponsoredMessage)[];
    if(this.isSponsored) {
      rawMessages = [this.sponsoredMessage];
    } else if(!this.chat.selection.isSelecting) {
      const message = this.getMessageWithText() as Message.message;
      if(!message) {
        return;
      }

      rawMessages = [this.withShownTranslation(message, this.bubble)];
    } else {
      rawMessages = await Promise.all((await this.getShownSelectedMessages()).map(async(message) => {
        const mounted = await this.chat.bubbles.getMountedBubble(message);
        return this.withShownTranslation(message, findUpClassName(mounted?.bubble, 'bubble'));
      }));
    }

    const messages = (rawMessages as Message.message[]).filter(hasTextToCopy);
    if(!messages.length) {
      return;
    }

    const meta = messages.length > 1 ? await Promise.all(messages.map(async(message) => {
      const peerTitle = await getPeerTitle({
        peerId: message.fromId ?? rootScope.myId,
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

    return prepareMessagesForCopying(messages, meta);
  }

  private onSendScheduledClick = async() => {
    if(this.chat.selection.isSelecting) {
      if(this.chat.selection.selectionSendNowBtn) {
        simulateClickEvent(this.chat.selection.selectionSendNowBtn);
      }
    } else {
      const {peerId, messagePeerId, mid} = this;
      if(peerId === undefined || messagePeerId === undefined) return;
      const mids = (await this.chat.getMidsByMid(messagePeerId, mid)).filter((mid): mid is number => mid !== undefined);
      showSendNowPopup(peerId, mids);
    }
  };

  private onReplyClick = () => this.replyTo();

  private onReplyToPollOptionClick = (pollAnswer: PollAnswer.pollAnswer) => this.replyTo(pollAnswer);

  private async replyTo(pollAnswer?: PollAnswer.pollAnswer) {
    const {peerId, message} = this;
    const replyTo = this.chat.input.getChatInputReplyToFromMessage(message);
    if(pollAnswer) replyTo.replyToPollOption = pollAnswer.option;

    if(!await this.chat.canReplyHere(message)) {
      replyTo.replyToPeerId ??= peerId;
      this.chat.input.createReplyPicker(replyTo);
      return;
    }

    this.chat.input.initMessageReply(replyTo);
  }

  private onAttachedStickersClick = async() => {
    const {managers, chat} = this;
    const stickered = getStickeredMedia((this.message as Message.message).media);
    if(!stickered) return;
    const sets = await managers.appStickersManager.getAttachedStickers(stickered.type, stickered.id).catch((): StickerSet.stickerSet[] => []);
    if(!sets.length) {
      return;
    }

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
      if(!unfave && this.contentNoForwards) return;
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
      if(message.mid !== undefined) this.chat.input.initSuggestPostChange(message.mid);
      return;
    }

    const editMid = this.isTargetAGroupedItem ? this.mid : message.mid;
    if(editMid !== undefined) this.chat.input.initMessageEditing(editMid);
  };

  private onEditMediaClick = () => {
    if(this.message.mid !== undefined) this.chat.input.initMessageMediaEditing(this.message.mid);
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
    if(factCheck?.text) {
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

    const newTextWithEntities: TextWithEntities | undefined = text ? {_: 'textWithEntities', text, entities} : undefined;
    if(factCheck && deepEqual(factCheck.text, newTextWithEntities)) {
      return;
    }

    const {peerId, mid} = message;
    if(peerId === undefined || mid === undefined) {
      return;
    }

    this.managers.appMessagesManager.updateFactCheck(
      peerId,
      mid,
      newTextWithEntities
    ).then(() => {
      toastNew({
        langPackKey: text ? 'FactCheckEdited' : 'FactCheckDeleted'
      });
    }, (err: ApiError) => toastError(err, 'fact check error', this.managers));
  };

  /**
   * A welcome template is the admins' own whatever the chat protects; an anchored message is never forwardable
   * (what it shows is not its own) while its content is protected like any other.
   */
  private get contentNoForwards() {
    return isContentProtected(this.message, {canForward: !this.noForwards, chatNoForwards: this.chat.noForwards});
  }

  private canCopyText() {
    return !this.contentNoForwards;
  }

  private onCopyClick = () => {
    if(!this.isWidgetTextSelected && isSelectionEmpty()) {
      if(!this.selectedMessagesText) return false;
      const {text, html} = this.selectedMessagesText;
      copyTextToClipboard(text, html);
      return true;
    }

    getAppWindow().document.execCommand('copy');
    return false;
  };

  private onCopyMediaClick = () => {
    copyMessageMediaWithFeedback({
      message: this.message,
      media: this.richMedia,
      button: this.copyMediaButton
    });
  };

  private getTargetRichMedia() {
    if(!this.target) return undefined;
    const element = findRegisteredMediaPeekElement(this.target);
    if(element) return getRegisteredMediaPeekSource(element)?.media as CopyableMedia;
    const message = this.message as Message.message;
    const hasOwnFiles = message?.rich_message || message?.media?._ === 'messageMediaPoll';
    return hasOwnFiles ? (findUpClassName(this.target, 'document') as any)?.doc as MyDocument : undefined;
  }

  private onCopyAnchorLinkClick = () => {
    let href = (this.target as HTMLAnchorElement | null)?.href;
    if(!href) return;
    href = href.replace(/^mailto:/, '');
    copyTextToClipboard(href);
  };

  private onCopyLinkClick = () => {
    if(!this.linkToMessage) return;
    const {url, isPrivate} = this.linkToMessage;
    const key: LangPackKey = isPrivate ? 'LinkCopiedPrivateInfo' : 'LinkCopied';
    toastNew({langPackKey: key});
    copyTextToClipboard(url);
    this.chat.bubbles.feedActions.copyLink(this.message as Message.message);
  };

  private onPinClick = () => {
    if(this.messagePeerId !== undefined) showPinMessagePopup(this.messagePeerId, this.mid);
  };

  private onUnpinClick = () => {
    if(this.messagePeerId !== undefined) showPinMessagePopup(this.messagePeerId, this.mid, true);
  };

  private onRetractVote = () => {
    this.managers.appPollsManager.sendVote(this.message as Message.message, []);
  };

  private onStopPoll = () => {
    const {message, managers} = this;
    if(message?._ !== 'message' || message.media?._ !== 'messageMediaPoll') return;
    const {quiz} = message.media.poll.pFlags;
    return confirmationPopup({
      titleLangKey: quiz ? 'Chat.Quiz.Stop.Confirm.Header' : 'Chat.Poll.Stop.Confirm.Header',
      description: i18n(quiz ? 'Chat.Quiz.Stop.Confirm.Text' : 'Chat.Poll.Stop.Confirm.Text'),
      button: {langKey: 'ChatAutomation.Stop'}
    }).then(() => managers.appPollsManager.stopPoll(message), noop);
  };

  private onAddTaskClick = async() => {
    if(!rootScope.premium) {
      hotReloadGuard.showPremiumPopup({feature: 'todo'});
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
      if(this.chat.selection.selectionForwardBtn) {
        simulateClickEvent(this.chat.selection.selectionForwardBtn);
      }
    } else {
      const peerId = this.messagePeerId, message = this.message as Message.message;
      if(peerId === undefined) return;
      const mids = this.isTargetAGroupedItem ?
        [this.mid] :
        (await this.chat.getMidsByMid(peerId, this.mid)).filter((mid): mid is number => mid !== undefined);
      hotReloadGuard.showForwardPopup({
        [peerId]: mids
      }, undefined, undefined, undefined, undefined, undefined, undefined, () => this.chat.bubbles.feedActions.copyLink(message));
    }
  };

  private onSelectClick = () => {
    if(this.target) this.chat.selection.toggleByElement(getSelectionElementFromTarget(this.target));
  };

  private onClearSelectionClick = () => {
    this.chat.selection.cancelSelection();
  };

  private onDeleteClick = async() => {
    if(this.chat.selection.isSelecting) {
      if(this.chat.selection.selectionDeleteBtn) {
        simulateClickEvent(this.chat.selection.selectionDeleteBtn);
      }
      return;
    }

    const {message} = this;
    const {peerId, mid} = message;
    if(peerId === undefined || mid === undefined) return;

    const mids = this.isTargetAGroupedItem ?
      [mid] :
      (await this.chat.getMidsByMid(peerId, mid)).filter((mid): mid is number => mid !== undefined);
    showDeleteMessagesPopup(
      peerId,
      mids,
      this.chat.type
    );
  };

  private getQuotedText() {
    const target = this.selectedText?.element ?? this.target;
    return getRichSelection(target!, this.selectedText?.range);
  }

  private onQuoteClick = async() => {
    const messageWithText = this.getMessageWithText();
    if((messageWithText as Message.message).rich_message) {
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
    if(whitespaceLength) {
      maxLength = Math.min(value.length - whitespaceLength, maxLength);
    }
    if(value.length > maxLength) {
      ({text: value, entities} = sliceTextWithEntities(value, entities, 0, maxLength, {keepCut: true}));
    }

    await this.replyWithQuote(messageWithText, {
      text: value,
      entities: entities.length ? entities : undefined,
      offset: startIndex
    });
  };

  private async replyWithQuote(message: MyMessage, quote: ChatInputReplyTo['replyToQuote']) {
    const replyTo = this.chat.input.getChatInputReplyToFromMessage(message, quote);

    if(!await this.chat.canReplyHere(message)) {
      replyTo.replyToPeerId = message.peerId;
      this.chat.input.createReplyPicker(replyTo);
      return;
    }

    this.chat.input.initMessageReply(replyTo);
  }

  private onStatisticsClick = () => {
    if(this.messagePeerId === undefined) return;
    this.chat.topbar.appSidebarRight.createTab(AppStatisticsTab).open(this.messagePeerId.toChatId(), this.mid);
    this.chat.topbar.appSidebarRight.toggleSidebar(true);
  };

  private canViewMessageStatistics = async() => {
    const peerId = this.messagePeerId;
    return peerId !== undefined &&
      this.isHistoryMessage() &&
      await this.managers.appPeersManager.isBroadcast(peerId) &&
      await this.managers.appProfileManager.canViewStatistics(peerId) &&
      !this.message.pFlags.is_outgoing;
  };

  private getPollVoteRestrictionsText = async() => {
    const media = this.getShownMedia();
    if(media?._ !== 'messageMediaPoll' || media.poll.pFlags.closed) return;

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
      this.isHistoryMessage()
    );
  };

  private onPollStatisticsClick = () => {
    if(this.messagePeerId === undefined) return;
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

  public static onDownloadClick(messages: MyMessage | MyMessage[], noForwards?: boolean, container?: HTMLElement): DownloadBlob | DownloadBlob[] | undefined {
    if(Array.isArray(messages)) {
      return messages.map((message) => {
        return this.onDownloadClick(message, noForwards, container);
      }).filter((blob): blob is DownloadBlob => !!blob && !Array.isArray(blob));
    }

    if(!this.canDownload(messages, undefined, noForwards, container)) {
      return;
    }

    const media = getMediaFromMessage(messages, true);
    if(!media) {
      return;
    }

    return appDownloadManager.downloadToDisc({media});
  };

  /** A pick in the strip, or in the whole set it expands to, reacts to `message` (a group's first one) */
  public createReactionsMenu({message, type = 'horizontal', middleware, close}: {
    message: MyMessage,
    type?: 'horizontal' | 'vertical',
    middleware: Middleware,
    close: () => void
  }) {
    const isTags = message.peerId === rootScope.myId && (!message.reactions || !!message.reactions.pFlags.reactions_as_tags);
    return new ChatReactionsMenu({
      managers: this.managers,
      type,
      middleware,
      onFinish: async(reaction) => {
        close();
        reaction = await reaction;
        if(!reaction) {
          return;
        }

        if(reaction._ === 'reactionPaid') {
          if(message.peerId !== undefined && message.mid !== undefined) {
            showStarReactionPopup(message.peerId, message.mid, this.chat);
          }
          return;
        }

        if(!rootScope.premium && isTags) {
          hotReloadGuard.showPremiumPopup({feature: 'saved_tags'});
          return;
        }

        this.chat.sendReaction({message, reaction, addToRecent: true});
      },
      onPick: (reaction, source) => {
        if(rootScope.premium || !isTags) {
          holdReactionFlight({reaction, source, message, scrollable: this.chat.bubbles.scrollable.container});
        }
      },
      isTags
    });
  }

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

  public static appendReactionsMenu({element, reactionsMenu, reactionsMenuPosition, wrapItems = !IS_MOBILE}: {
    element: HTMLElement,
    reactionsMenu: ChatReactionsMenu,
    reactionsMenuPosition: 'horizontal' | 'vertical',
    wrapItems?: boolean
  }) {
    let isReactionsMenuVisible = false;
    if(reactionsMenu) {
      const className = 'is-visible';
      isReactionsMenuVisible = reactionsMenu.container.classList.contains(className);
      if(isReactionsMenuVisible) reactionsMenu.container.classList.remove(className);

      if(reactionsMenuPosition === 'horizontal') {
        const offsetSize = element['offsetWidth'];
        const INNER_CONTAINER_PADDING = 8;
        const visibleLength = (offsetSize - INNER_CONTAINER_PADDING) / REACTION_CONTAINER_SIZE;
        const nextVisiblePart = visibleLength % 1;
        const MIN_NEXT_VISIBLE_PART = 0.65;
        if(nextVisiblePart < MIN_NEXT_VISIBLE_PART) {
          const minSize = (offsetSize + (MIN_NEXT_VISIBLE_PART - nextVisiblePart) * REACTION_CONTAINER_SIZE) | 0;
          element.style['minWidth'] = minSize + 'px';
        }
      }
    }

    if(reactionsMenu) {
      const container = reactionsMenu.widthContainer;
      if(wrapItems) {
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
    if(this.chat.appConfig.freeze_since_date || this.selectedMessages || !this.message || this.isWithheld()) return;

    if(this.message._ === 'message' && this.message.media?._ === 'messageMediaPoll') {
      const text = (await this.getPollTextWithEntities(this.message))?.text;
      if(!text) return;

      return detectLanguageForTranslation(text, true);
    }

    // deliberately wider than desktop, which gates this on the plain `message` field and never offers it for a rich message
    return detectLanguageForTranslation(getMessageSourceText(this.message as Message.message), true);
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
        entities: message.entities ?? []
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

if(import.meta.hot) {
  import.meta.hot.accept();
  hotHostsBy(import.meta.hot, '.chat.active', ChatContextMenu, {own: true});
}
