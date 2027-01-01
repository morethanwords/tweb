import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import toastError from '@components/toastError';
import makeMediaPreviewsAccessible from '@helpers/dom/mediaPreviewAccessibility';
import type {AppImManager, ChatSavedPosition, ChatSetInnerPeerOptions, ChatSetPeerOptions} from '@lib/appImManager';
import type {HistoryResult, MyEphemeralMessage, MyMessage, RequestHistoryOptions} from '@appManagers/appMessagesManager';
import type {MyPhoto} from '@appManagers/appPhotosManager';
import type {MyDocument} from '@appManagers/appDocsManager';
import type Chat from '@components/chat/chat';
import type {BubbleElementAddons} from '@components/chat/types';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {logger} from '@lib/logger';
import tabId from '@config/tabId';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import {getConferenceCallPeerIds} from '@lib/calls/helpers/conferenceCallAction';
import BubbleGroups, {BubbleGroup, getReplyMarkupRows} from '@components/chat/bubbleGroups';
import createDateBubble from '@components/chat/dateBubble';
import showDatePickerPopup from '@components/popups/datePicker';
import confirmationPopup from '@components/confirmationPopup';
import {clearHistoryDaysWithConfirmation} from '@components/clearHistory';
import showStickersPopup from '@components/popups/stickers';
import ChatLoadingSkeleton, {
  ChatSkeletonOptions,
  ChatSkeletonVariant,
  measureAboveAnchorBottomPadding,
  SKELETON_OVERLAY_PADDING
} from '@components/chat/loadingSkeleton';
import applyWithoutTransition from '@helpers/dom/applyWithoutTransition';
import Scrollable, {SliceSides} from '@components/scrollable';
import StickyIntersector from '@components/stickyIntersector';
import animationIntersector from '@components/animationIntersector';
import mediaSizes from '@helpers/mediaSizes';
import {IS_ANDROID, IS_APPLE, IS_FIREFOX, IS_MOBILE, IS_SAFARI} from '@environment/userAgent';
import I18n, {FormatterArguments, i18n, langPack, LangPackKey, UNSUPPORTED_LANG_PACK_KEY, _i18n} from '@lib/langPack';
import {fireMessageEffectByBubble, MessageRender} from '@components/chat/messageRender';
import LazyLoadQueue from '@components/lazyLoadQueue';
import ListenerSetter from '@helpers/listenerSetter';
import showChatToast from '@components/chat/chatToast';
import {AudioElement, isAudioElement} from '@components/audio';
import {ChannelParticipant, Chat as MTChat, ChatParticipant, Document, Game, Message, MessageEntity,  MessageMedia,  MessageReplyHeader, Photo, PhotoSize, ReactionCount, SponsoredMessage, User, UserFull, WebPage, WebPageAttribute, Reaction, DocumentAttribute, InputStickerSet, TextWithEntities, FactCheck, WebDocument, MessageExtendedMedia, PeerSettings, ForumTopic, MessageAction, StarGift, KeyboardInlineButtonRow} from '@layer';
import {BOT_START_PARAM, BROADCAST_HISTORY_PAGE, NULL_PEER_ID, REPLIES_PEER_ID, SEND_WHEN_ONLINE_TIMESTAMP, SERVICE_PEER_ID, STAKE_DICE_EMOTICON, STARS_CURRENCY} from '@appManagers/constants';
import {FocusDirection, ScrollStartCallbackDimensions} from '@helpers/fastSmoothScroll';
import useHeavyAnimationCheck, {getHeavyAnimationPromise, dispatchHeavyAnimationEvent, interruptHeavyAnimation} from '@hooks/useHeavyAnimationCheck';
import {doubleRaf, fastRaf, fastRafPromise} from '@helpers/schedulers';
import sequentialDom from '@helpers/sequentialDom';
import throttleWith from '@helpers/schedulers/throttleWith';
import withTimeout from '@helpers/schedulers/withTimeout';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import memoizeAsyncWithTTL from '@helpers/memoizeAsyncWithTTL';
import RepliesElement from '@components/chat/replies';
import DEBUG from '@config/debug';
import Modes from '@config/modes';
import {SliceEnd} from '@helpers/slicedArray';
import PeerTitle, {createPeerTitleElement} from '@components/peerTitle';
import findUpClassName from '@helpers/dom/findUpClassName';
import {countFirstScreen, estimateBubbleHeight, FirstScreenPlace, getAlbumBubbleMessage, getBubbleHeightAtLeast, GetHeight, GetWidgetHeight, guessBubbleHeight, joinHistories, keepFrom, keepRange, measureTextWidth, MessageTextMetrics} from '@components/chat/firstScreenHistory';
import findUpTag from '@helpers/dom/findUpTag';
import {hideToast, toastNew} from '@components/toast';
import {getMiddleware, Middleware, MiddlewareHelper} from '@helpers/middleware';
import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent, CLICK_EVENT_NAME, isKeyboardClick, simulateClickEvent} from '@helpers/dom/clickEvent';
import ensureButtonSemantics from '@helpers/dom/ensureButtonSemantics';
import htmlToDocumentFragment from '@helpers/dom/htmlToDocumentFragment';
import reflowScrollableElement from '@helpers/dom/reflowScrollableElement';
import setInnerHTML, {setDirection} from '@helpers/dom/setInnerHTML';
import wrapLeftToRight from '@helpers/dom/wrapLeftToRight';
import highlightText, {findTextRect, TextHighlightMatch} from '@helpers/dom/textHighlight';
import whichChild from '@helpers/dom/whichChild';
import {animateSingle, cancelAnimationByKey, getAnimationInstance} from '@helpers/animation';
import assumeType from '@helpers/assumeType';
import debounce, {afterQuietPeriod} from '@helpers/schedulers/debounce';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import windowSize from '@helpers/windowSize';
import {formatPhoneNumber} from '@helpers/formatPhoneNumber';
import SetTransition from '@components/singleTransition';
import handleHorizontalSwipe from '@helpers/dom/handleHorizontalSwipe';
import findUpAttribute from '@helpers/dom/findUpAttribute';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import IS_CALL_SUPPORTED from '@environment/callSupport';
import IS_GROUP_CALL_SUPPORTED from '@environment/groupCallSupport';
import Button from '@components/button';
import getVisibleRect from '@helpers/dom/getVisibleRect';
import {InternalLink, INTERNAL_LINK_TYPE} from '@lib/internalLink';
import ReactionsElement, {REACTIONS_ELEMENTS} from '@components/chat/reactions';
import type ReactionElement from '@components/chat/reaction';
import LottiePlayer from '@lib/lottie/lottiePlayer';
import pause from '@helpers/schedulers/pause';
import ScrollSaver from '@helpers/scrollSaver';
import type {ChangeBubbleOptions} from '@components/chat/changeBubble';
import mergeEphemeralHistoryForRender from '@components/chat/mergeEphemeralHistoryForRender';
import placeEphemeralBadge, {
  shouldKeepSenderNameAcrossGroup,
  shouldRenderSenderNameWithEphemeralBadge
} from '@components/chat/placeEphemeralBadge';
import onDayChange from '@helpers/onDayChange';
import {getAppWindow, onAppWindowChange, onBeforeAppWindowChange} from '@helpers/appWindow';
import getObjectKeysAndSort from '@helpers/object/getObjectKeysAndSort';
import forEachReverse from '@helpers/array/forEachReverse';
import formatNumber from '@helpers/number/formatNumber';
import getViewportSlice from '@helpers/dom/getViewportSlice';
import SuperIntersectionObserver, {IntersectionCallback} from '@helpers/dom/superIntersectionObserver';
import generateFakeIcon from '@components/generateFakeIcon';
import copyFromElement from '@helpers/dom/copyFromElement';
import {getCodeBlockClickTarget, toggleCodeBlockWrap} from '@helpers/dom/codeBlockClick';
import pressCodeBlock from '@components/pressCodeBlock';
import setAttachmentSize, {EXPAND_TEXT_WIDTH} from '@helpers/setAttachmentSize';
import wrapWebPageDescription from '@components/wrappers/webPageDescription';
import wrapWebPageTitle from '@components/wrappers/webPageTitle';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import {wrapBusinessIntroLines} from '@components/chat/businessIntroPlaceholder';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import wrapWholeUrl from '@lib/richTextProcessor/wrapWholeUrl';
import countEmojiOnly from '@lib/richTextProcessor/countEmojiOnly';
import {MESSAGE_LINK_ENTITY_SELECTOR} from '@lib/richTextProcessor/filterDisabledEntities';
import wrapMessageActionTextNew from '@components/wrappers/messageActionTextNew';
import {isMentionReadOnSight} from '@appManagers/utils/messages/isMentionUnread';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import getReadMaxIdIfUnread from '@appManagers/utils/messages/getReadMaxIdIfUnread';
import isOwnMessage from '@appManagers/utils/messages/isOwnMessage';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import appDownloadManager from '@lib/appDownloadManager';
import WEB_PAGE_TYPES_WITHOUT_INSTANT_VIEW from '@appManagers/utils/webPage/typesWithoutInstantView';
import isWebPageMediaSmall from '@appManagers/utils/webPage/isWebPageMediaSmall';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';
import {getFakeUserIdForJustName, getPeerColorIndexById, getPeerColorIndexByPeer} from '@appManagers/utils/peers/getPeerColorById';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {AppManagers} from '@lib/managers';
import idleController from '@helpers/idleController';
import overlayCounter from '@helpers/overlayCounter';
import ReadMetricsTracker, {createReadMetricsActivity} from '@helpers/readMetricsTracker';
import {cancelContextMenuOpening} from '@helpers/dom/attachContextMenuListener';
import contextMenuController from '@helpers/contextMenuController';
import {AckedResult} from '@lib/superMessagePort';
import middlewarePromise from '@helpers/middlewarePromise';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import noop from '@helpers/noop';
import getGroupedText from '@appManagers/utils/messages/getGroupedText';
import getShownAlbum from '@appManagers/utils/messages/getShownAlbum';
import paymentsWrapCurrencyAmount, {GRAM_CURRENCY_SYMBOL, formatNanoton, nanotonToJsNumber} from '@helpers/paymentsWrapCurrencyAmount';
import {createPaymentPopup, type PopupPaymentHandle} from '@components/popups/payment';
import {paymentFinished} from '@components/popups/paymentHandle';
import toastPaymentError from '@components/popups/toastPaymentError';
import {NANOTON_DECIMALS} from '@helpers/nanoton';
import isInDOM from '@helpers/dom/isInDOM';
import getStickerEffectThumb from '@appManagers/utils/stickers/getStickerEffectThumb';
import attachMediaPeekListeners, {getMediaPeekDocSource, getMessageMediaPeekSource} from '@components/mediaPeek';
import {findRegisteredMediaPeekElement, getRegisteredMediaPeekSource} from '@components/mediaPeek/sources';
import {makeMediaSize, MediaSize} from '@helpers/mediaSize';
import wrapSticker from '@components/wrappers/sticker';
import computeStickerSetPreviewGrid from '@helpers/stickerSetPreviewGrid';
import wrapAlbum from '@components/wrappers/album';
import wrapDocument, {DOCUMENT_OPENED_EVENT} from '@components/wrappers/document';
import {ChatFeedActions, ChatFeedSink, FeedOpenTiming, getNewsVisitAttribution, notePlayPress, takePlayPress} from '@components/chat/feedActions';
import getFeedMediaKind, {FeedMediaKind} from '@components/chat/feedMediaKind';
import wrapGroupedDocuments from '@components/wrappers/groupedDocuments';
import wrapPhoto from '@components/wrappers/photo';
import wrapVideo from '@components/wrappers/video';
import isRTL from '@helpers/string/isRTL';
import NBSP from '@helpers/string/nbsp';
import DotRenderer from '@components/dotRenderer';
import toHHMMSS from '@helpers/string/toHHMMSS';
import {BatchProcessor} from '@helpers/sortedList';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';
import {isWebPageUrlMasked} from '@lib/richTextProcessor/isWhitelistedUrl';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import isMessageInThread from '@appManagers/utils/messages/isMessageInThread';
import {attachLinkSpoilerRevealButton, hasMediaSpoiler, onMediaSpoilerClick, wrapSensitiveStickerSpoiler} from '@components/wrappers/mediaSpoiler';
import attachMediaSpoiler from '@components/wrappers/attachMediaSpoiler';
import liteMode from '@helpers/liteMode';
import getSelectionElementFromTarget from '@components/chat/getSelectionElementFromTarget';
import getMediaDurationFromMessage from '@appManagers/utils/messages/getMediaDurationFromMessage';
import getParticipantRank from '@appManagers/utils/chats/getParticipantRank';
import getChatMembershipAction, {type ChatMembershipAction} from '@appManagers/utils/chats/getChatMembershipAction';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import {canHaveMemberTags, getMemberTagRole} from '@appManagers/utils/chats/memberTag';
import createBubbleNameRank, {BubbleNameRank} from '@components/chat/bubbleParts/bubbleNameRank';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import SwipeHandler, {getEvent} from '@components/swipeHandler';
import getSelectedText from '@helpers/dom/getSelectedText';
import {render} from 'solid-js/web';
import {createRoot, createEffect, createSignal, Signal, onCleanup, batch, on} from 'solid-js';
import {StoryPreview, wrapStoryMedia} from '@components/stories/preview';
import wrapReply from '@components/wrappers/reply';
import {modifyAckedPromise} from '@helpers/modifyAckedResult';
import callbackify from '@helpers/callbackify';
import {avatarNew, findUpAvatar} from '@components/avatarNew';
import Icon from '@components/icon';
import SendingStatusIcon, {SendingStatusIconState, setSendingStatusIconState} from '@components/sendingStatusIcon';
import wrapCallBubble from '@components/wrappers/callBubble';
import wrapUnsupportedMessagePlate from '@components/chat/bubbleParts/unsupportedMessagePlate';
import {FullMid, isSameMessage, makeFullMid, splitFullMid} from '@appManagers/utils/messages/fullMid';
import apiManagerProxy from '@lib/apiManagerProxy';
import getPeerPhoto from '@appManagers/utils/peers/getPeerPhoto';
import setBlankToAnchor from '@lib/richTextProcessor/setBlankToAnchor';
import addAnchorListener, {UNSAFE_ANCHOR_LINK_TYPES} from '@helpers/addAnchorListener';
import {formatDaysDuration, formatMonthsDuration} from '@helpers/date';
import {JSX} from 'solid-js';
import Giveaway, {getGiftAssetName, onGiveawayClick} from '@components/chat/giveaway';
import showGiftLinkPopup from '@components/popups/giftLink';
import getParents from '@helpers/dom/getParents';
import positionElementByIndex from '@helpers/dom/positionElementByIndex';
import shouldDisplayGiftCodeAsGift from '@helpers/shouldDisplayGiftCodeAsGift';
import anchorCallback from '@helpers/dom/anchorCallback';
import SimilarChannels from '@components/chat/similarChannels';
import clearMessageId from '@appManagers/utils/messageId/clearMessageId';
import refuseScheduledAction from './refuseScheduledAction';
import {ChatType, getNonHistoryStore, isConversationChatType, isHistoryMessage, isNonHistoryChatType, showsWholeAlbums, translatesOthersMessage, translatesOwnMessage} from './chatType';
import {isSavedDialog} from '@appManagers/utils/dialogs/isDialog';
import getFwdFromName from '@appManagers/utils/messages/getFwdFromName';
import isForwardOfForward from '@appManagers/utils/messages/isForwardOfForward';
import {ReactionLayoutType, stashFlightSource} from '@components/chat/reaction';
import {dropReactionFlights, holdReactionFlight} from '@components/chat/reactionFlight';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';
import getMainGroupedMessage from '@appManagers/utils/messages/getMainGroupedMessage';
import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';
import TranslatableMessage from '@components/translatableMessage';
import getUnreadReactions from '@appManagers/utils/messages/getUnreadReactions';
import hasUnreadPollVotes from '@appManagers/utils/messages/hasUnreadPollVotes';
import isUnreadByReadCursor from '@appManagers/utils/messages/isUnreadByReadCursor';
import {setPeerLanguageLoaded} from '@stores/peerLanguage';
import ButtonIcon from '@components/buttonIcon';
import showAboutAdPopup from '@components/popups/aboutAd';
import numberThousandSplitter, {numberThousandSplitterForStars} from '@helpers/number/numberThousandSplitter';
import wrapGeo from '@components/wrappers/geo';
import flatten from '@helpers/array/flatten';
import WebPageBox, {WebPageFooterButton} from '@components/wrappers/webPage';
import {makeContactPhoneFormatter} from '@components/wrappers/formatUserPhone';
import parseVcard, {isVcardPhoneType} from '@helpers/parseVcard';
import showContactDetailsPopup from '@components/popups/contactDetails';
import {copyPhoneNumber} from '@helpers/copyContact';
import showCreateContactPopup from '@components/popups/createContact';
import wrapPeerColorPattern from '@components/wrappers/peerColorPattern';
import showTooltip from '@components/tooltip';
import wrapTextWithEntities from '@lib/richTextProcessor/wrapTextWithEntities';
import clearfix from '@helpers/dom/clearfix';
import {setAppSettings} from '@stores/appSettings';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import findAndSplice from '@helpers/array/findAndSplice';
import partition from '@helpers/array/partition';
import filterUnique from '@helpers/array/filterUnique';
import generatePhotoForExtendedMediaPreview from '@appManagers/utils/photos/generatePhotoForExtendedMediaPreview';
import icon from '@components/icon';
import appMediaPlaybackController, {MediaSearchContext} from '@components/appMediaPlaybackController';
import {confirmSentRound, wrapRoundVideoBubble} from '@components/chat/bubbleParts/roundVideoBubble';
import {createMessageSpoilerOverlay, updateMessageSpoilerOverlays} from '@components/messageSpoilerOverlay';
import {getReplyQuote, getRichQuoteFlatText} from '@lib/richQuote';
import {getRichQuoteTextOffset} from '@components/chat/richQuoteSelection';
import {findRichQuotePage, getRichQuoteRest} from '@components/chat/richQuoteSources';
import {expandTextMatchDetails} from '@components/instantView/details';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import formatStarsAmount from '@appManagers/utils/payments/formatStarsAmount';
import {Sparkles} from '@components/sparkles';
import addPaidServiceMessage from '@components/chat/bubbleParts/paidServiceMessage';
import namedPromises from '@helpers/namedPromises';
import {getCurrentNewMediaPopup} from '@components/popups/newMedia';
import showStarGiftInfoPopup from '@components/popups/starGiftInfo';
import {StarGiftBubble, UniqueStarGiftWebPageBox} from '@components/chat/bubbles/starGift';
import {PremiumGiftBubble} from '@components/chat/bubbles/premiumGift';
import WalletChatCard from '@components/wallet/chatCard';
import {isWalletReleased} from '@lib/wallet/release';
import {ChatThemeGiftBubble} from '@components/chat/bubbles/chatThemeGift';
import {ChatWallPaperBubble} from '@components/chat/bubbles/chatWallPaper';
import {UnknownUserBubble} from '@components/chat/bubbles/unknownUser';
import {
  HIDDEN_LINK_ENTITY_TYPES,
  shouldHideMessageLinks,
  shouldHidePeerMessageLinks
} from '@components/chat/bubbles/hiddenLinks';
import ejectBubble from '@components/chat/bubbles/ejectBubble';
import {generateGradient, generateTail, getGuestChatViaFromId, getMid, isGuestChatMessage, isMessage, isMessageForVerificationBot, isVerificationBot} from '@components/chat/utils';
import {advanceOutgoingMessageGradient, holdOutgoingMessageGradient, measureOutgoingMessageGradientHold} from '@helpers/outgoingMessageGradient';
import OutgoingGradientUnion from '@components/chat/outgoingGradientUnion';
import {ChecklistBubble} from '@components/chat/bubbles/checklist';
import {getRestrictionReason} from '@helpers/restrictions';
import isPeerSensitive from '@helpers/isPeerSensitive';
import isMessageRestricted, {getMessageRestrictionReason, isMessageSensitive} from '@appManagers/utils/messages/isMessageRestricted';
import {getPriceChangedActionMessageLangParams} from '@lib/lang';
import addSuggestedPostServiceMessage, {checkIfNotMePosted} from '@components/chat/bubbleParts/suggestPostServiceMessage';
import addSuggestedPostReplyMarkup, {canHaveSuggestedPostReplyMarkup} from '@components/chat/bubbleParts/suggestedPostReplyMarkup';
import type {SeparatorIntersectorRoot} from '@components/chat/bubbleParts/chatThreadSeparator';
import BotforumNewTopic from '@components/chat/bubbleParts/botforumNewTopic';
import wrapServiceMediaBubble from '@components/chat/bubbleParts/serviceMediaBubble';
import addContinueLastTopicReplyMarkup from '@components/chat/bubbleParts/continueLastTopicReplyMarkup';
import {createInlineReplyMarkup} from '@components/chat/bubbleParts/replyMarkupLayout';
import {wrapTopicIcon} from '@components/wrappers/messageActionTextNewUnsafe';
import {getTransition} from '@config/transitions';
import {SuggestBirthdayBubble} from '@components/chat/bubbles/suggestBirthday';
import {AdminLog} from '@appManagers/appChatsManager';
import {renderComponent} from '@helpers/solid/renderComponent';
import {hotHost, hotHostsBy, rerenderHotHosts} from '@helpers/hotModule';
import type {CommittedFilters} from '@components/sidebarRight/tabs/adminRecentActions/filters';
import deepEqual from '@helpers/object/deepEqual';
import {setPeerColorToElement} from '@components/peerColors';
import {showStarGiftOfferButtons, StarGiftOfferBubble, StarGiftOfferReplyMarkup} from '@components/chat/bubbles/starGiftOffer';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import wrapDice from '@components/chat/bubbleParts/dice';
import offerDiceStake from '@components/chat/diceStake';
import captureChatSending from '@components/chat/captureChatSending';
import animateSomethingWithScroll from '@helpers/animateSomethingWithScroll';
import onQuoteClick from '@helpers/dom/onQuoteClick';
import showBoostPopup from '@components/popups/boost';
import {NoForwardsRequestContent, NoForwardsRequestReplyMarkup} from '@components/chat/bubbles/noForwardsRequest';
import tsNow from '@helpers/tsNow';
import {getServerTimeOffset} from '@stores/serverTime';
import wrapMessageForReply from '@components/wrappers/messageForReply';
import canSeeMessageMedia from '@lib/appManagers/utils/messages/canSeeMessageMedia';
import {PollMessageContentProps, PollMessageContentControls} from './bubbleParts/pollMessageContent';
import {createMutable} from 'solid-js/store';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';
import {linkToPollOption} from './bubbleParts/pollMessageContent/pollToOptionLink';
import {getSimulatedEvent} from '@helpers/dom/dispatchEvent';
import {richMessageToPage} from '@lib/richMessage';
import {getWidgetSource, isWidgetRenderingEnabled, whenWidgetRenderingEnabled} from '@lib/widgetSandbox/payload';
import {getWidgetHeightAtLeast, getWidgetKey, onWidgetHeightRemembered, WIDGET_MIN_WIDTH} from '@lib/widgetSandbox/sizing';
import {getManagersSession} from '@lib/accounts/getCurrentAccount';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {RichMessageBubble, RichMessageBubbleLayout, isRichMessageButtonTarget, isRichMessageTableTarget, isRichMessageTarget} from '@components/chat/bubbles/richMessage';
import getBubbleFullMid from '@components/chat/getBubbleFullMid';
import {getQuickReaction} from '@components/chat/quickReaction';
import attachHoverReactionsMenu, {type HoverReactionsMenu} from '@components/chat/hoverReactionsMenu';
import {isPagingSlideshowTarget} from '@components/slideshow';
import {isWidgetHorizontalDragTarget} from '@lib/widgetSandbox/gestures';
import {keepWidgetHeights} from '@lib/widgetSandbox/heights';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import isContentProtected from '@lib/widgetSandbox/protection';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';
import isLocalMessage from '@appManagers/utils/messages/isLocalMessage';
import canForwardMessage from '@components/chat/canForwardMessage';
import canReplyToMessage from '@appManagers/utils/messages/canReplyToMessage';
import isEphemeralMessageId from '@appManagers/utils/messageId/isEphemeralMessageId';
import {
  CommunityChangedServiceBubble
} from '@components/chat/bubbles/communityChanged';
import {
  createSolidMessageBody,
  makeSolidMessageBodySnapshot,
  SolidMessageBodyController
} from '@components/chat/bubbleParts/solidMessageBody';
import {
  getSolidMessageBodyStructure,
  hasMessageTextSpoilers
} from '@components/chat/bubbleParts/solidMessageShell';
import createWidgetEditHandler, {createPendingWidgetEditHandler} from '@components/chat/bubbleParts/widgetEdit';
import useReducedMotion from '@stores/reducedMotion';
import wheelDeltaToPixels from '@helpers/dom/wheelDeltaToPixels';
import {TEXT_LINK_ATTRIBUTE} from '@helpers/dom/linkPress';
import {EMOJI_TEXT_COLOR} from '@components/emoticonsDropdown/constants';
import SendFlights, {SEND_FLIGHT_SCROLL, type SendFlight} from '@components/chat/sendFlights';
import captureBubbleTransition, {
  BubbleChange,
  BubbleTransition,
  finishGrowth,
  followGrowth,
  noteGrowth
} from '@components/chat/bubbleTransitions';
import {fromOrigin, layOut} from '@components/chat/bubbleShape';
import {ChatTarget, getChatTarget, isSameChatTarget} from '@components/chat/chatTarget';
import {MEDIA_SPOILER_CLASS} from '@components/wrappers/mediaSpoilerClass';

// TODO: fix new message won't be rendered if an old one is rendering in the moment

type ScrollTiming = {duration: number, transition: (value: number) => number};

export type BubbleContext = {
  bubble: HTMLElement,
  bubbleContainer: HTMLElement,
  bubbles: ChatBubbles,
  attachmentDiv?: HTMLElement,
  isInUnread: boolean,
  isOutgoing: boolean,
  middleware: Middleware,
  messageMessage?: string,
  messageMedia?: MessageMedia,
  loadPromises: Promise<any>[],
  isOut: boolean,
  canHaveTail: boolean,
  isStandaloneMedia: boolean,
  mediaRequiresMessageDiv: boolean,
  pollMessageContentControls?: Partial<PollMessageContentControls>,
  canTranslate?: boolean,
  inlineButtonRows?: KeyboardInlineButtonRow[],

  releaseDice?: (value: number, onSettled?: () => void) => void
};

const getInlineButtonRows = (message: Message.message | Message.messageService) => {
  return message._ === 'message' ? getReplyMarkupRows(message) : undefined;
};

export {makeFullMid, splitFullMid};
export type {FullMid};

export const USER_REACTIONS_INLINE = false;
export const TEST_BUBBLES_DELETION = false;
const USE_MEDIA_TAILS = false;
type MESSAGE_ACTION_TYPE = Message.messageService['action']['_'];
type IGNORE_ACTION_KEY = MESSAGE_ACTION_TYPE;
type IGNORE_ACTION_VALUE = true | ((message: Message.messageService) => boolean);
const IGNORE_ACTIONS_ARRAY: [IGNORE_ACTION_KEY, IGNORE_ACTION_VALUE][] = [
  ['messageActionHistoryClear', true],
  ['messageActionChatCreate', (message) => !!message.pFlags.out],
  ['messageActionChannelMigrateFrom', true],
  ['messageActionChatMigrateTo', true],
  ['messageActionContactSignUp', true]
];
const IGNORE_ACTIONS = new Map(IGNORE_ACTIONS_ARRAY);

export const SERVICE_AS_REGULAR: Set<MESSAGE_ACTION_TYPE> = new Set();

if(IS_CALL_SUPPORTED) {
  SERVICE_AS_REGULAR.add('messageActionPhoneCall');
}

// a browser that cannot join the call falls back to the plain service message
if(IS_GROUP_CALL_SUPPORTED) {
  SERVICE_AS_REGULAR.add('messageActionConferenceCall');
}

const isStoryMentionMessage = (message: Message.message) => !!(message.media as MessageMedia.messageMediaStory)?.pFlags?.via_mention;
const isSelfDestructingMediaMessage = (message: Message.message) => !!(message.media as MessageMedia.messageMediaPhoto)?.ttl_seconds;
const isUnsupportedMessage = (message: Message.message) => message.media?._ === 'messageMediaUnsupported' && !message.rich_message;

function isDrawnAsService(message: Message.message | Message.messageService) {
  if(message._ !== 'message') {
    const action = (message as Message.messageService).action;
    return !action || !SERVICE_AS_REGULAR.has(action._);
  }

  return isStoryMentionMessage(message) || (isSelfDestructingMediaMessage(message) && !canSeeMessageMedia(message));
}

function isNeverDrawn(message: Message.message | Message.messageService) {
  if(!isDrawnAsService(message)) {
    return false;
  }

  const action = (message as Message.messageService).action;
  if(!action) {
    return false;
  }

  const ignoreAction = IGNORE_ACTIONS.get(action._);
  if(ignoreAction && (ignoreAction === true || ignoreAction(message as Message.messageService))) {
    return true;
  }

  return langPack.hasOwnProperty(action._) && !langPack[action._];
}

// keys include the tweb pseudo-types saveMessages renames messageActionChatEditPhoto into, hence Set<string>
const PHOTO_BUBBLE_ACTIONS: {[action: string]: {
  filter: 'inputMessagesFilterPhotoVideo' | 'inputMessagesFilterChatPhotos',
  useSearch?: boolean,
  suggest?: boolean
}} = {
  messageActionSuggestProfilePhoto: {filter: 'inputMessagesFilterPhotoVideo', useSearch: false, suggest: true},
  messageActionChatEditPhoto: {filter: 'inputMessagesFilterChatPhotos'},
  messageActionChannelEditPhoto: {filter: 'inputMessagesFilterChatPhotos'},
  messageActionChatEditVideo: {filter: 'inputMessagesFilterChatPhotos'},
  messageActionChannelEditVideo: {filter: 'inputMessagesFilterChatPhotos'}
};

let queueId = 0;

type GenerateLocalMessageType<IsService> = IsService extends true ? Message.messageService : Message.message;

const SPONSORED_MESSAGE_ID_OFFSET = 1;
// Match the iOS visit timeout.
const NEWS_VISIT_AWAY_LIMIT = 5 * 60e3;
export const STICKY_OFFSET = 3;
const SCROLLED_DOWN_THRESHOLD = 300;
// Seconds. A message this old when it comes waited for the line or for the computer to wake up: nobody was there to follow it. tdesktop counts a window as left after as long without input (offlineIdleTimeout)
const MISSED_MESSAGE_AGE = 30;
// more than its corner, so neither that nor where it is cut shows
const DOWNWARD_GROWTH_OVERSHOOT = 24;
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
const USER_PRESS_EVENTS = ['click', 'mousedown', 'auxclick', 'contextmenu', 'dragstart'] as const;

type DownwardHold = {element: HTMLElement, settle: () => void, release: () => void};
// short enough that a promise which never settles cannot brick the chat
const MEDIA_PROMISES_TIMEOUT = 10000;

type FirstScreen =
  {at: 'end'} |
  {at: 'message', mid: number} |
  {at: 'unread', readMaxId: number} |
  {at: 'position', mid: number, top: number};

type RenderSight = {
  isOutOfSight: (mid: number) => boolean,
  /** most likely: `isOutOfSight` is told of a message only once it is certain, and leaves a few that are not to be seen */
  isOnScreen?: (mid: number) => boolean,
  watch?: (mid: number, onOutOfSight: () => void) => () => void
};

const OUT_OF_SIGHT: RenderSight = {isOutOfSight: () => true};
// a page asked for by a scroll: how long its messages are rendered before the main thread is let go
const PAGE_RENDER_SLICE = 8;

// not the heights of the bubbles it showed: they go stale with an edit, a reaction, a poll, a quote opened, a translation
const messageTextMetrics: Map<string, MessageTextMetrics & {layout: string}> = new Map();

const getReadMaxIdKey = (peerId: PeerId, threadId?: number) => peerId + '_' + (threadId || '');

// * imported once: in the build every `import()` walks its chunk's ~300 dependencies again (~3 ms), once per poll
let pollMessageContentPromise: Promise<typeof import('./bubbleParts/pollMessageContent')> | undefined;
const loadPollMessageContent = () => pollMessageContentPromise ??= import('./bubbleParts/pollMessageContent').catch((err) => {
  pollMessageContentPromise = undefined;
  throw err;
});
const PEER_CHANGED_ERROR = new Error('peer changed');
const HIDDEN_LINKS_PENDING_ATTRIBUTE = 'data-hidden-links-pending';
const HIDDEN_LINKS_FALLBACK_ATTRIBUTE = 'data-hidden-links-fallback';

type TestPeerNonContactState = {userId: UserId, isNonContact: boolean};

type MessageLinkPolicyState = {
  peerId: PeerId,
  peerSettings?: PeerSettings,
  forceHide: boolean,
  callbacks: Set<() => void>
};

export function retainMessageLinkPolicyOnCleanup(
  samePeer: boolean,
  peerSettings?: PeerSettings,
  testPeerNonContactState?: TestPeerNonContactState
) {
  return samePeer ? {peerSettings, testPeerNonContactState} : {};
}

export function isTestPeerNonContactRequestCurrent(
  request: number,
  currentRequest: number,
  peerId: PeerId,
  currentPeerId: PeerId
) {
  return request === currentRequest && peerId === currentPeerId;
}

export function shouldForceHideNonContactLinkTest(
  peerId: PeerId,
  myId: PeerId,
  isBot: boolean,
  state?: TestPeerNonContactState
) {
  if(!peerId?.isUser() || peerId === myId || isBot) return false;
  return state?.userId === peerId.toUserId() ? state.isNonContact : true;
}

export function setBubbleHiddenLinksPending(bubble: HTMLElement, pending: boolean) {
  if(pending) {
    bubble.removeAttribute(HIDDEN_LINKS_FALLBACK_ATTRIBUTE);
    bubble.setAttribute(HIDDEN_LINKS_PENDING_ATTRIBUTE, '');
    return;
  }

  bubble.removeAttribute(HIDDEN_LINKS_PENDING_ATTRIBUTE);
}

// bound, not a closure: a closure keeps the render's scope, and every bubble scrolled past stayed in memory
function destroyDetachedBubble(bubble: WeakRef<HTMLElement>, middlewareHelper: MiddlewareHelper) {
  if(!bubble.deref()?.isConnected) middlewareHelper.destroy();
}

function setBubbleHiddenLinksFallback(bubble: HTMLElement, guarded: boolean) {
  bubble.toggleAttribute(HIDDEN_LINKS_FALLBACK_ATTRIBUTE, guarded);
}

export function cancelPendingHiddenLinksEvent(event: Event) {
  const target = event.target;
  if(!(target instanceof Element)) {
    return false;
  }

  const guardedBubble = target.closest(
    `[${HIDDEN_LINKS_PENDING_ATTRIBUTE}], [${HIDDEN_LINKS_FALLBACK_ATTRIBUTE}]`
  );
  // Shared contacts use the webpage box and must stay actionable when link navigation is held back.
  const navigationTarget = target.closest(`${MESSAGE_LINK_ENTITY_SELECTOR}, .webpage:not(.is-contact), .reply-markup-button`);
  if(!guardedBubble || !navigationTarget || !guardedBubble.contains(navigationTarget)) {
    return false;
  }

  event.preventDefault();
  event.stopImmediatePropagation();
  return true;
}

export function isBubbleUiCurrent(
  middleware: Middleware,
  bubble: HTMLElement,
  getBubble: (fullMid: FullMid) => HTMLElement
) {
  const fullMid = getBubbleFullMid(bubble);
  return middleware() && !!fullMid && getBubble(fullMid) === bubble;
}

export function disposeChatInnerMiddlewareAfterDetach(
  chatInner: HTMLElement,
  middlewareHelper: ReturnType<typeof getMiddleware>
) {
  if(!chatInner.isConnected) {
    middlewareHelper.destroy();
    return;
  }

  let waiting = true;
  const destroyIfDetached = () => {
    if(!waiting || chatInner.isConnected) return;
    waiting = false;
    observer.disconnect();
    // after the frame: the previous list's bubble teardown held this one's first frame back
    const destroy = () => middlewareHelper.destroy();
    if(document.hidden) destroy();
    else fastRaf(() => setTimeout(destroy, 0));
  };
  const observer = new MutationObserver(destroyIfDetached);
  observer.observe(chatInner.ownerDocument, {childList: true, subtree: true});
  middlewareHelper.onDestroy(() => {
    if(!waiting) return;
    waiting = false;
    observer.disconnect();
  });
}

const DO_NOT_SLICE_VIEWPORT = false;
const DO_NOT_SLICE_VIEWPORT_ON_RENDER = false;
const DO_NOT_SLICE_VIEWPORT_ON_SCROLL = IS_SAFARI;
const DO_NOT_UPDATE_MESSAGE_VIEWS = false;
const DO_NOT_UPDATE_MESSAGE_REACTIONS = false;
const DO_NOT_UPDATE_MESSAGE_REPLY = false;
const GLOBAL_MIDS = true;


const BIG_EMOJI_SIZES: {[size: number]: number} = {
  1: 96,
  2: 90,
  3: 84,
  4: 72,
  5: 60,
  6: 48,
  7: 36
};
const BIG_EMOJI_SIZES_LENGTH = Object.keys(BIG_EMOJI_SIZES).length;

const BUBBLE_HIGHLIGHT_DURATION = 2000;
const BUBBLE_TEXT_HIGHLIGHT_DURATION = 4000;
const BUBBLE_ACTIVE_DURATION = 200;
const BUBBLE_TEXT_HIGHLIGHT_SKIP = '.time, .reactions, .reply, .code-header, .webpage, .video-time';
// A file name is searchable, but a quote starts counting at the caption.
const BUBBLE_QUOTE_SKIP = `${BUBBLE_TEXT_HIGHLIGHT_SKIP}, .document-wrapper > :not(.document-message)`;

type MessageFocus = {
  textHighlight?: TextHighlightMatch,
  element?: HTMLElement
};

const TOPIC_ICON_SIZE = makeMediaSize(64, 64);

const webPageTypes: {[type in NonNullable<WebPage.webPage['type']>]?: LangPackKey} = {
  telegram_channel: 'Chat.Message.ViewChannel',
  telegram_megagroup: 'OpenGroup',
  telegram_bot: 'Chat.Message.ViewBot',
  telegram_botapp: 'Chat.Message.ViewApp',
  telegram_user: 'Chat.Message.SendMessage',
  telegram_chatlist: 'OpenChatlist',
  telegram_story: 'OpenStory',
  telegram_channel_boost: 'BoostLinkButton',
  telegram_group_boost: 'BoostLinkButton',
  telegram_giftcode: 'Open',
  telegram_chat: 'OpenGroup',
  telegram_livestream: 'VoipChannelJoinVoiceChatUrl',
  telegram_nft: 'StarGiftLinkButton',
  telegram_collection: 'StarGiftCollectionLinkButton',
  telegram_story_album: 'ViewStoryAlbum',
  telegram_megagroup_request: 'Chat.Message.RequestToJoin',
  telegram_channel_request: 'Chat.Message.RequestToJoin',
  telegram_chat_request: 'Chat.Message.RequestToJoin',
  telegram_stickerset: 'OpenStickers',
  telegram_call: 'JoinCall',
  telegram_aicomposetone: 'AiEditor.Chat.ViewStyle',
  telegram_botinvite: 'BotInvite.Title'
};

const STICKER_SET_PREVIEW_BOX_SIZE = 56;

const serviceMessageActionsWithReply: (MessageAction['_'])[] = [
  'messageActionTodoAppendTasks',
  'messageActionTodoCompletions',
  'messageActionPollAppendAnswer',
  'messageActionPollDeleteAnswer'
];

const webPageTypesSiteNames: {[type in NonNullable<WebPage.webPage['type']>]?: LangPackKey} = {
  telegram_livestream: 'PeerInfo.Action.LiveStream'
};

type Bubble = {
  bubble: HTMLElement,
  mids: Set<number>,
  groupedId?: string
};

type SolidMessageBodyEntry = {
  bubble: HTMLElement,
  controller: SolidMessageBodyController,
  message: Message.message,
  revision: number,
  structure: unknown,
  ownsTime: boolean,
  refreshPolicy: () => void,
  reconcileShell?: (message: Message.message) => void,
  ensureSpoilers?: () => void,
  updateSpoilers?: () => void
};

type StreamedMessageFinalMarker = {
  tempId: number,
  timeout: number
};

// A transaction's source stays the last visible bubble even when a new candidate supersedes a pending one.
type BubbleReplacementTransaction = {
  source: HTMLElement,
  fullMid: FullMid,
  rollbackFullMidBubble?: HTMLElement,
  previousFullMidSkipped: boolean,
  regroupMessage?: Message.message
};

type LocalHistoryResult = Omit<HistoryResult, 'messages'> & {messages?: (MyMessage | AdminLog)[]};
type MyHistoryResult = LocalHistoryResult | {history: number[]};

type EmptyPlaceholderType =
  | 'group'
  | 'saved'
  | 'noMessages'
  | 'noScheduledMessages'
  | 'welcomeMessages'
  | 'greeting'
  | 'restricted'
  | 'premiumRequired'
  | 'paidMessages'
  | 'directChannelMessages'
  | 'topic'
  | 'logs'
;

let resolveAdminLog: typeof import('./bubbleParts/adminLogsResolver').resolveAdminLog | undefined;
let adminLogResolverPromise: Promise<void> | undefined;

const ensureAdminLogResolver = () => {
  if(resolveAdminLog) return;

  return adminLogResolverPromise ??= (async() => {
    const module = await import('./bubbleParts/adminLogsResolver');
    resolveAdminLog = module.resolveAdminLog;
  })();
};

if(import.meta.hot) {
  import.meta.hot.accept('./bubbleParts/adminLogsResolver/index.tsx', (module: unknown) => {
    if(!module) return;
    const {resolveAdminLog: newResolveAdminLog} = module as unknown as typeof import('./bubbleParts/adminLogsResolver');

    resolveAdminLog = newResolveAdminLog;
    rerenderHotHosts('.bubble[data-mid]');
  });
}

function getMainMidForGrouped(mids: number[]) {
  return Math.min(...mids);
}

// * only an ad's video is watched here: a press on its picture or its advertiser's photo follows the ad's link, as anywhere on its box
const isAdPicture = (bubble: Element | null) => {
  const message = (bubble as any)?.message as Message.message | undefined;
  return !!message?.sponsoredMessage && (getMediaFromMessage(message, true) as MyDocument)?.type !== 'video';
};

const getSponsoredPhoto = (sponsoredMessage: SponsoredMessage) => {
  return sponsoredMessage.photo;
};

// a press cancelled on mousedown still has its click to come, which would follow the web page's link; only the primary button has one
function cancelWebPageLink(event: Event) {
  if(event.type !== 'click' && event.defaultPrevented && !(event as MouseEvent).button) {
    cancelClickOrNextIfNotClick(event);
  }
}

function getGroupedItemFullMid(bubble: HTMLElement, groupedItem?: HTMLElement | null) {
  const index = groupedItem ? +(groupedItem.dataset.index ?? -1) : -1;
  return {fullMid: getBubbleFullMid(index !== -1 ? bubble : groupedItem || bubble), index};
}

const EMPTY_FULL_MID = makeFullMid(NULL_PEER_ID, 0);

const SimulatedClickSymbol = Symbol('simulatedClick');

function appendBubbleTime(bubble: HTMLElement, element: HTMLElement, callback: () => void) {
  (bubble.timeAppenders ??= []).unshift({element, callback});
  callback();
}

// a message is `dir="auto"`: in RTL the last paragraph's own first strong letter decides how the time shares its line
function isBubbleTimeBlock(text: string) {
  return I18n.getIsRTL() ?
    !isRTL(text.slice(text.lastIndexOf('\n') + 1)) :
    isRTL(text, true);
}

const bubbleTimeTexts: WeakMap<HTMLElement, string> = new WeakMap();
const richBubbleTimeTexts: WeakMap<HTMLElement, string> = new WeakMap();
const richBubbleTimeReleases: WeakMap<HTMLElement, () => void> = new WeakMap();

function insertBeforeBubbleTime(timeSpan: HTMLElement, box: HTMLElement) {
  richBubbleTimeReleases.get(timeSpan)?.();
  timeSpan.before(box);
}

function placeBubbleTime(timeSpan: HTMLElement, text: string) {
  bubbleTimeTexts.set(timeSpan, text);
  timeSpan.classList.toggle('is-block', isBubbleTimeBlock(text));
}

function placeBubbleReactions(bubble: HTMLElement, reactionsElement: HTMLElement) {
  if(bubble.timeAppenders) findAndSplice(bubble.timeAppenders, ({element}) => element === reactionsElement);

  if(
    bubble.classList.contains('has-floating-time') ||
    bubble.classList.contains('service') ||
    bubble.classList.contains('is-unsupported')
  ) {
    reactionsElement.classList.add('is-outside');
    bubble.querySelector('.bubble-content-wrapper')!.append(reactionsElement);
    return;
  }

  reactionsElement.classList.remove('is-outside');
  const timeSpan = bubble.timeSpan;
  const messageDiv = bubble.querySelector('.message')!;

  if(bubble.classList.contains('is-multiple-documents')) {
    const documentContainer = messageDiv.lastElementChild as HTMLElement;
    let documentMessageDiv = documentContainer.querySelector('.document-message');

    if(!documentMessageDiv) {
      documentMessageDiv = document.createElement('div');
      documentMessageDiv.classList.add('document-message');
      documentContainer.querySelector('.document-wrapper')!.append(documentMessageDiv);
    }

    documentMessageDiv.append(reactionsElement);
  } else {
    messageDiv.append(reactionsElement);
  }

  if(timeSpan) {
    appendBubbleTime(bubble, reactionsElement, () => reactionsElement.append(timeSpan));
  }
}

function shouldShowUnknownUserPlaceholder(peerSettings?: PeerSettings) {
  return peerSettings?.phone_country || peerSettings?.registration_month;
}

type AddMessageSpoilerOverlayArgs = {
  mid: number;
  loadPromises?: Promise<void>[];
  messageDiv: HTMLDivElement;
  middleware: Middleware;
  canTranslate?: boolean;
};

type RenderLogArgs = {
  log: AdminLog;
  reverse?: boolean;
  bubble: HTMLElement;
  middleware: Middleware;
};

type RenderMessageArgs = {
  message: Message.message | Message.messageService;
  colorOriginalMessagePeerId?: PeerId;
  originalMessage?: Message.message | Message.messageService;
  reverse?: boolean;
  fakeServiceContent?: Node;
  additionalPromises?: Promise<any>[];
  logId?: string | number;
  bubble: HTMLElement;
  middleware: Middleware;
  previewOnly?: boolean;
  translated?: boolean;
  sight?: RenderSight;
};

type BubblesResolveAdminLogArgs = {
  log: AdminLog;
  noJsx?: false;
  promises: Promise<any>[];
  middleware: Middleware;
} | {
  log: AdminLog;
  noJsx: true;
};

export default class ChatBubbles {
  public container: HTMLDivElement;
  public chatInner: HTMLDivElement;
  public scrollable: Scrollable;
  public paddingTop: HTMLDivElement;
  public paddingBottom: HTMLDivElement;

  private getHistoryTopPromise?: Promise<boolean>;
  private getHistoryBottomPromise?: Promise<boolean>;


  private unreadOut = new Set<number>();
  private needUpdate: {replyToPeerId: PeerId, replyMid?: number, replyStoryId?: number, mid: number, peerId: PeerId, logId?: string | number}[] = [];

  private bubbles: {[fullMid: string]: HTMLElement} = {};
  private bubbleTextHighlights = new WeakMap<HTMLElement, () => void>();
  public skippedMids: Set<string> = new Set();
  public bubblesNewByGroupedId: {[groupId: string]: Bubble} = {};
  public bubblesNew: {[mid: string]: Bubble} = {};
  private dateMessages: {[timestamp: number]: {
    div: HTMLElement,
    firstTimestamp: number,
    container: HTMLElement,
    groupsLength: number,
    timeout?: number
  }} = {};

  private solidMessageBodies = new Map<HTMLElement, Map<number, SolidMessageBodyEntry>>();
  private paymentForms = new Map<FullMid, Promise<PopupPaymentHandle>>();
  private pendingStreamedMessageUpdates = new Map<FullMid, Message.message>();
  private pendingRerenders = new Map<FullMid, Omit<Parameters<ChatBubbles['safeRenderMessage']>[0], 'bubble'>>();
  private streamedMessageFinals = new Map<FullMid, StreamedMessageFinalMarker>();
  /** As Android's `welcomeTemplateFirst`: only the oldest welcome message says who sees them. */
  private welcomeFirstMid?: number;
  private streamFollowInvalidatedUntil = 0;
  private agentAnswerRoom?: HTMLElement;
  private agentQuestionBubble?: HTMLElement;
  private agentAnswerRoomWatch?: {
    inner?: HTMLElement,
    resize: ResizeObserver,
    mutation: MutationObserver,
    observed: Set<Element>
  };
  private testPeerNonContactState?: TestPeerNonContactState;
  private testPeerNonContactRequest = 0;
  private messageLinkPolicyState?: MessageLinkPolicyState;
  private messageLinkPolicyStates = new Set<MessageLinkPolicyState>();
  private hiddenLinksPendingBubbles = new Set<HTMLElement>();
  private pendingSolidMessageBodyLayouts = new Set<SolidMessageBodyEntry>();
  private toggleScrolling(scrolling: boolean) {
    this.chatInner.classList.toggle('is-scrolling', scrolling);
    this.floatingSeparatorsContainer?.classList.toggle('is-scrolling', scrolling);
  }

  private laidOutSolidMessageBodies = new WeakMap<SolidMessageBodyEntry, boolean>();
  private solidMessageBodyLayoutFrame?: {win: Window, id: number};
  private solidMessageBodyFollow?: object;
  private spoilerOverlayPromises = new WeakMap<HTMLElement, Promise<void>>();

  private scrolledDown = true;
  private finishScrolling = afterQuietPeriod(() => this.toggleScrolling(false), 1350);
  private releaseAnimations?: () => void;
  private resumeAnimations = afterQuietPeriod(() => {
    this.releaseAnimations?.();
    this.releaseAnimations = undefined;
  }, 300);

  private stickyIntersector?: StickyIntersector;

  public separatorIntersectorRoot: SeparatorIntersectorRoot;

  private unreaded: Map<HTMLElement, number> = new Map();
  private unreadedContent: Map<HTMLElement, number> = new Map();
  private unreadedSeen: Set<number> = new Set();
  private unreadedContentSeen: Set<number> = new Set();
  // `this.chat.peerId` flips before `cleanup()` clears the unreaded sets: deferred work compares against this snapshot, or mids of the old chat poison the new peer's historyStorage
  private unreadedChat?: ChatTarget;
  private readPromise?: Promise<void>;
  private readContentPromise?: Promise<void>;

  private bubbleGroups: BubbleGroups;

  private loadingSkeleton: ChatLoadingSkeleton | null = null;

  private messagesQueueOnRenderAdditional?: () => void;

  private firstUnreadBubble: HTMLElement | null = null;
  private firstUnreadFullMid?: FullMid;
  // Go Down can change firstUnreadFullMid or target a message that never had a visible divider.
  private unreadDelimiterFullMid?: FullMid;
  private attachedUnreadBubble?: boolean;
  /** The first message that has come to the end of the chat while nobody looked and has not been read since */
  private firstAwayFullMid?: FullMid;

  public lazyLoadQueue: LazyLoadQueue;

  private middlewareHelper = getMiddleware();
  private chatInnerMiddlewareHelper?: ReturnType<typeof getMiddleware>;

  private log: ReturnType<typeof logger>;

  public listenerSetter: ListenerSetter;

  private followStack: FullMid[] = [];

  private isHeavyAnimationInProgress = false;
  private scrollingToBubble?: HTMLElement;

  private isFirstLoad = true;
  private needReflowScroll?: boolean;

  private fetchNewPromise?: Promise<void>;

  private passEntities: Partial<{
    [_ in MessageEntity['_']]: boolean
  }> = {};

  private onAnimateLadder?: () => Promise<any> | void;
  private ladderAppearance?: CancellablePromise<void>;
  private resolveLadderAnimation?: () => Promise<any>;
  private ladderMountedIn?: Promise<void>;
  private finishActiveLadder?: () => void;
  private onLadderGroupsMounted?: () => void;
  private emptyPlaceholderBubble?: HTMLElement;

  private viewsMids: Set<FullMid> = new Set();
  private scheduleViewCounters: ReturnType<typeof throttleWith<VoidFunction>>;

  private readMetricsTracker: ReadMetricsTracker;
  private readMetricsBubbles: Map<HTMLElement, number> = new Map();
  public readonly feedActions = new ChatFeedActions(this.chat);
  private updateReadMetricsBatchScheduled?: boolean;

  private topPaddingHolds = 0;

  private getSponsoredMessagePromise?: Promise<void>;
  private ephemeralHistoryPromise?: Promise<MyEphemeralMessage[]>;
  private ephemeralHistoryLoaded = false;
  private openingEphemeralHistory?: ReturnType<ChatBubbles['requestEphemeralHistory']>;
  private ephemeralHistoryGeneration = 0;
  private pendingEphemeralHistory = 0;

  private previousStickyDate?: HTMLElement;

  private hoverBubble?: HTMLElement;
  private hoverReaction?: HTMLElement;
  private hoverReactionsMenu?: HoverReactionsMenu;
  private sliceViewportDebounced?: ReturnType<typeof afterQuietPeriod>;
  private resizeObserver?: ResizeObserver;
  private willScrollOnLoad?: boolean;
  public observer: SuperIntersectionObserver;

  // stored container-relative so it survives the move into the PiP window, whose viewport origin differs
  private reflowAnchor?: {element: HTMLElement, offset: number};
  private reflowWasAtEnd = true;
  private reflowWasWidth?: number;
  private reflowAnchorWidth?: number;
  private layoutMembership?: {peerId: PeerId, action?: ChatMembershipAction};
  private scrollableSize?: {width: number, height: number};
  private saveReflowScrollDebounced: ReturnType<typeof afterQuietPeriod>;
  private appWindowUnsubs: (() => void)[] = [];
  private disposeDirectionEffect: () => void;
  private disposeDayChange: () => void;

  private renderingMessages: Set<FullMid> = new Set();
  private setPeerCached?: boolean;
  private attachPlaceholderOnRender?: () => void;

  private myCountryCode?: string;

  private bubblesToReplace = new Map<HTMLElement, BubbleReplacementTransaction>();
  private updatePlaceholderPosition?: () => void;
  private setPeerOptions?: {lastMsgFullMid: FullMid, topMessageFullMid: FullMid, savedPosition?: ChatSavedPosition};

  private setPeerTempId: number = 0;

  private renderNewPromises: Set<Promise<any>> = new Set();
  public sendFlights: SendFlights;
  private gradientUnion: OutgoingGradientUnion;
  private updateGradient?: boolean;

  private extendedMediaMessages: Set<number> = new Set();
  private pollExtendedMediaMessagesPromise?: Promise<void>;

  private batchProcessor: BatchProcessor<Awaited<ReturnType<ChatBubbles['safeRenderMessage']>>>;

  // coalesces the read-cursor round-trip of a render burst: memoized until the next macrotask after it settles
  private getRenderReadMaxId = memoizeAsyncWithTTL(
    (peerId: PeerId, threadId?: number) => this.managers.appMessagesManager.getInboxReadMaxId(peerId, threadId),
    ([peerId, threadId]) => getReadMaxIdKey(peerId, threadId),
    0
  );

  // asked together with the history: asked by the first bubble, its answer came a frame later and every bubble waited for it
  private openingReadMaxId?: {key: string, promise: Promise<number | undefined>};

  private firstScreenRestPromise?: Promise<void>;

  private ranks?: Map<PeerId, BubbleNameRank>;
  private ranksChatId?: ChatId;
  private ranksFromMessages?: boolean;
  private pendingRankChanges?: Array<() => void>;
  private processRanks?: Set<() => void>;
  private rankRenderers?: Map<PeerId, Set<() => void>>;
  private canShowRanks?: boolean;

  /** Applies an edit to a bubble in place; `false` leaves it to the usual re-render. */
  private updateLocalOnEdit: Map<HTMLElement, (message: Message.message) => void | false> = new Map();
  public replySwipeHandler: SwipeHandler;

  private remover: HTMLDivElement;
  public floatingSeparatorsContainer: HTMLDivElement;

  private batchingModifying?: Array<() => void>;
  private batchingModified?: CancellablePromise<void>;
  private batchingTransitions?: Map<HTMLElement, BubbleChange>;
  private batchingDownward?: {bubble: HTMLElement, element: HTMLElement}[];
  private growingDownward?: HTMLElement;
  private downwardHold?: DownwardHold;
  private downwardGrowths = 0;
  private bubbleTransitionPromise?: Promise<void>;
  private bubbleTransition?: BubbleTransition;

  public changedMids: Map<number, number>;

  private peerSettings?: PeerSettings;

  private placeholderTopicIconContainer?: HTMLElement;

  private inChatQuery?: string;

  public committedLogsFilters?: CommittedFilters;

  public logsByBubble = new WeakMap<HTMLElement, AdminLog>();

  private logsBubbleByMid = new Map<number, {element: HTMLElement, priorityDate: number}>();

  public contexts: Map<HTMLElement, BubbleContext> = new Map();

  private webPageClickCallbacks: WeakMap<HTMLElement, (e: MouseEvent) => any> = new WeakMap();

  constructor(
    public chat: Chat,
    public managers: AppManagers
  ) {
    this.log = this.chat.log;

    this.listenerSetter = new ListenerSetter();

    if(isWidgetRenderingEnabled()) keepWidgetHeights(this.managers);

    this.saveReflowScrollDebounced = afterQuietPeriod(this.saveReflowScroll, 200);
    this.disposeDirectionEffect = createRoot((dispose) => {
      createEffect(on(I18n.isRTL, () => {
        this.placeBubbleTimesAnew();
        this.loadingSkeleton?.updateLayout();
      }, {defer: true}));
      return dispose;
    });
    this.disposeDayChange = onDayChange(this.updateDateLabels);
    // snapshot the scroll before the window flips (the DOM is still at the old size), then re-pin once it has settled
    this.appWindowUnsubs.push(onBeforeAppWindowChange(this.saveReflowScroll));
    this.appWindowUnsubs.push(onBeforeAppWindowChange(() => this.sendFlights?.abortAll()));
    this.appWindowUnsubs.push(onBeforeAppWindowChange(() => {
      this.bubbleTransition?.finish();
      finishGrowth();
    }));
    this.appWindowUnsubs.push(onAppWindowChange(() => {
      const win = getAppWindow();
      win.requestAnimationFrame(() => win.requestAnimationFrame(() => {
        this.restoreReflowScroll();
        this.reflowWasWidth = this.chatInner?.offsetWidth;
      }));
    }));
    // re-pin only when the column's width changed (what rewraps the bubbles); height changes are tracked by the ResizeObserver
    const onWidthChange = () => {
      const width = this.chatInner?.offsetWidth;
      if(!width) return;
      if(this.reflowWasWidth !== undefined && width !== this.reflowWasWidth) {
        this.restoreReflowScroll();
      }
      this.reflowWasWidth = width;
    };
    this.listenerSetter.add(mediaSizes)('resize', onWidthChange);
    // * only the column inside gets narrower then, neither the window nor the container
    this.listenerSetter.add(rootScope)('resizing_left_sidebar', onWidthChange);

    const myPhone = apiManagerProxy.getUser(rootScope.myId.toUserId())?.phone;
    this.myCountryCode = myPhone ? formatPhoneNumber(myPhone).code?.country_code : undefined;

    this.constructBubbles();
    this.gradientUnion = new OutgoingGradientUnion();
    this.gradientUnion.setInner(this.chatInner);

    this.batchProcessor = new BatchProcessor({
      log: this.log,
      process: (...args) => this.processBatch(...args),
      possibleError: PEER_CHANGED_ERROR
    });
    this.loadingSkeleton = new ChatLoadingSkeleton(
      this.chat.isPreview ? undefined : this.chat.appImManager?.appChatBackground
    );
    if(!this.chat.isPreview && this.chat.appImManager) {
      const onNavTransformEnd = (e: TransitionEvent) => {
        if(e.target === e.currentTarget && e.propertyName === 'transform') {
          this.loadingSkeleton?.updateLayout();
        }
      };
      if(this.chat.container) {
        this.listenerSetter.add(this.chat.container)('transitionend', onNavTransformEnd);
      }
      if(this.chat.appImManager.columnEl) {
        this.listenerSetter.add(this.chat.appImManager.columnEl)('transitionend', onNavTransformEnd);
      }
      if(typeof this.chat.appImManager.addEventListener === 'function') {
        this.listenerSetter.add(this.chat.appImManager)('tab_changing', () => {
          this.loadingSkeleton?.updateLayout();
        });
      }
    }
    this.lazyLoadQueue = new LazyLoadQueue(undefined, true);
    this.lazyLoadQueue.queueId = ++queueId;

    this.changedMids = new Map();
    this.sendFlights = new SendFlights({
      container: () => this.chat.container,
      composer: () => this.chat.input.chatInput,
      canFly: () => this.scrolledDown &&
        this.scrollable.loadedAll.bottom &&
        !this.chat.isPreview &&
        isConversationChatType(this.chat.type) &&
        !this.container.classList.contains('is-selecting'),
      viewportHeight: () => this.chat.bubblesViewport.getBoundingClientRect().height,
      scrollToEnd: () => {
        const {container} = this.scrollable;
        // the room under the list takes a while to shrink with the composer, and the list goes down with it
        const shrinking = [this.paddingBottom, this.agentAnswerRoom].reduce((sum, room) => {
          return room?.isConnected ? sum + room.offsetHeight - (parseFloat(room.style.height) || 0) : sum;
        }, 0);
        return Math.max(0, container.scrollHeight - container.clientHeight - container.scrollTop) -
          Math.max(0, shrinking) + this.chat.getBottomRoomSlide().left;
      },
      observed: () => [this.scrollable.container, this.chatInner, this.paddingTop, this.paddingBottom].filter(Boolean)
    });

    const invalidateStreamFollow = () => {
      this.streamFollowInvalidatedUntil = Date.now() + 450;
    };
    USER_SCROLL_EVENTS.forEach((event) => {
      this.listenerSetter.add(this.scrollable.container)(event, invalidateStreamFollow, {passive: true});
    });

    this.listenerSetter.add(rootScope)('streamed_message_finalize', ({draft, tempId, finalMessage}) => {
      this.pendingStreamedMessageUpdates.delete(makeFullMid(draft.peerId, tempId));
      if(
        finalMessage.peerId !== this.peerId ||
        (this.chat.type !== ChatType.Chat && this.chat.type !== ChatType.Discussion) ||
        this.chat.threadId && draft.threadId !== this.chat.threadId
      ) return;
      const fullMid = makeFullMid(finalMessage);
      const previous = this.streamedMessageFinals.get(fullMid);
      if(previous) window.clearTimeout(previous.timeout);
      const timeout = window.setTimeout(() => {
        if(this.streamedMessageFinals.get(fullMid)?.tempId === tempId) {
          this.streamedMessageFinals.delete(fullMid);
        }
      }, 30_000);
      this.streamedMessageFinals.set(fullMid, {tempId, timeout});
    });

    if(Modes.forceHideNonContactLinks) {
      this.listenerSetter.add(rootScope)('contacts_update', (userId) => {
        if(!this.peerId.isUser() || this.peerId.toUserId() !== userId) return;
        this.refreshTestPeerNonContactState(true);
      });
    }

    this.listenerSetter.add(rootScope)('history_update', async({storageKey, tempId, message}) => {
      if(this.chat.messagesStorageKey !== storageKey || this.chat.type === ChatType.Scheduled) {
        return;
      }

      const peerGeneration = this.setPeerTempId;
      const {mid} = message;
      const fullMid = makeFullMid(message);
      // read before the awaits: history_multiappend consumes this marker, so a later read would drop a final whose streamed draft got no bubble
      const isStreamedFinal = !!tempId && this.streamedMessageFinals.get(fullMid)?.tempId === tempId;
      const log = false ? this.log.bindPrefix('history_update-' + mid) : undefined;
      log && log('start');

      if(tempId && (this.renderNewPromises.size || this.messagesQueuePromise)) {
        if(this.renderNewPromises.size) {
          await Promise.allSettled(Array.from(this.renderNewPromises));
        }
        if(this.messagesQueuePromise) {
          await this.messagesQueuePromise.catch(noop);
        }
      }

      if(
        this.setPeerTempId !== peerGeneration ||
        this.chat.messagesStorageKey !== storageKey
      ) return;

      // registered before the async render result is committed: rekeying earlier makes the batch's temp-id check discard this bubble and suppresses the final message
      if(tempId && this.finalizeTypingMessage(message, tempId)) return;

      if(isStreamedFinal) {
        this.renderNewMessage(message);
        return;
      }

      const bubble = this.getBubble(fullMid);
      if(!bubble) return;

      if(this.renderNewPromises.size) {
        log && log.error('will await new messages render');
        await Promise.all(Array.from(this.renderNewPromises));
      }

      if(this.messagesQueuePromise) {
        log && log.error('messages render in process');
        await this.messagesQueuePromise;
      }

      if(
        this.setPeerTempId !== peerGeneration ||
        this.chat.messagesStorageKey !== storageKey
      ) return;

      if(this.getBubble(fullMid) !== bubble) return;

      const item = this.bubbleGroups.getItemByBubble(bubble);
      if(!item) {
        log && log.error('no item by bubble', bubble);
        return;
      } else if(item.mid === mid) {
        log && log.warn('wow what', item, mid);
        return;
      }

      if(this.updateGroupedMessage(bubble, message, {preserveScroll: false}) && this.scrollingToBubble) {
        this.scrollToEnd();
      }

      log && log('end');
    });

    this.listenerSetter.add(rootScope)('dialog_flush', ({peerId}) => {
      if(this.peerId === peerId) {
        this.deleteMessagesByIds(this.getRenderedHistory('asc'));
        this.checkIfEmptyPlaceholderNeeded(true);
      }
    });

    this.listenerSetter.add(rootScope)('message_sent', (e) => {
      const {storageKey, tempId, tempMessage, mid, message} = e;

      // ! can't use peerId to validate here, because id can be the same in 'scheduled' and 'chat' types
      if(this.chat.messagesStorageKey !== storageKey) {
        return;
      }

      this.changedMids.set(tempId, mid);
      this.sendFlights.rekey(tempMessage, message);

      this.needUpdate.forEach((obj) => {
        if(obj.peerId === tempMessage.peerId && obj.mid === tempId) {
          obj.mid = mid;
        }
      });

      const fullTempMid = makeFullMid(tempMessage);
      const fullMid = makeFullMid(message);

      let cancelledBubbleReplacement = false;
      let _bubble = this.getBubble(fullTempMid);
      if(_bubble) {
        const replacement = this.cancelPendingBubbleReplacement(_bubble);
        cancelledBubbleReplacement = replacement.cancelled;
        const bubble = _bubble = replacement.bubble;
        delete this.bubbles[fullTempMid];
        this.bubbles[fullMid] = bubble;
        bubble.dataset.mid = '' + mid;
        if(replacement.cancelled && message._ === 'message') {
          // a staging candidate can be cancelled before its render publishes the grouping snapshot: rebuild from the server message, or date/from/single/group come from the temporary item
          bubble.dataset.timestamp = '' + message.date;
          this.updateGroupedMessage(bubble, message, {regroup: true});
        } else if(this.chat.type === ChatType.Scheduled) {
          this.updateGroupedMessage(bubble, message);
        }

        const context = this.contexts.get(bubble);
        if(context) {
          if(context.releaseDice) {
            const {value, game_outcome} = (message as Message.message).media as MessageMedia.messageMediaDice;
            // * what a stake came to is known only now, and is told once the dice has shown it
            context.releaseDice(value, game_outcome && (() => {
              const bubble = this.getBubble(fullMid);
              const message = apiManagerProxy.getMessageFromStorage(storageKey, mid);
              if(bubble && message) this.safeRenderMessage({message, reverse: true, bubble});
            }));
          }
        }

        fastRaf(() => {
          const mid = +bubble.dataset.mid!;
          if(this.getBubble(fullMid) !== bubble || !bubble.classList.contains('is-outgoing')) {
            return;
          }

          bubble.classList.remove('is-outgoing');

          let status: Parameters<ChatBubbles['setBubbleSendingStatus']>[1];
          if(bubble.classList.contains('is-out')) {
            status = (this.peerId === rootScope.myId && this.chat.type !== ChatType.Scheduled) || !this.unreadOut.has(mid) ?
              'read' :
              'sent';
          }

          this.setBubbleSendingStatus(
            bubble,
            status
          );
        });
      }

      if(this.updateLocalOnEdit.get(_bubble)?.(message as Message.message) === false) {
        this.safeRenderMessage({message, reverse: true, bubble: _bubble});
      }

      if(_bubble && message._ === 'message') {
        // a link the server knows already comes back with its preview in the answer: the bubble drawn without it takes it in the `webPage` branch below
        const bringsWebPage = ((message.media as MessageMedia.messageMediaWebPage)?.webpage)?._ === 'webPage' &&
          !_bubble.querySelector('.web');
        // Keep the body's old structure when confirmation brings a preview so the webpage edit path can still detect and render it.
        this.updateSolidMessageBodyIdentity(_bubble, message, tempId, cancelledBubbleReplacement || bringsWebPage);
        if(cancelledBubbleReplacement) {
          this.retryCancelledBubbleReplacement(_bubble, message, fullMid);
        }
      }

      // * a text sent while the file was being uploaded goes first: once it is read, updateUnreadByDialog has taken the file out by its temporary id
      if(this.unreadOut.delete(tempId) || (_bubble && mid > (this.chat.getHistoryStorage()?.readOutboxMaxId ?? 0))) {
        this.unreadOut.add(mid);
      }

      if(this.chat.type === ChatType.Scheduled) {
        const timestamp = Date.now() / 1000 | 0;
        const maxTimestamp = tempMessage.date - 10;
        if(timestamp >= maxTimestamp) {
          this.deleteMessagesByIds([fullMid]);
        }
      }

      let messages: (Message.message | Message.messageService)[], tempIds: number[];
      const groupedId = (message as Message.message).grouped_id;
      if(groupedId) {
        messages = apiManagerProxy.getMessagesByGroupedId(groupedId);
        const mids = messages.map(({mid}) => mid!);
        const lastMid = mids[mids.length - 1];
        if(lastMid !== mid) {
          return;
        }

        _bubble = this.getBubble(message.peerId!, getMainMidForGrouped(mids));
        if(!_bubble) {
          return;
        }

        messages = getShownAlbum(messages as Message.message[]);
        tempIds = (Array.from(_bubble.querySelectorAll('.grouped-item')) as HTMLElement[]).map((el) => +el.dataset.mid!);
        (_bubble as any).maxBubbleMid = lastMid;
      } else {
        messages = [message];
        tempIds = [tempId];
        if(_bubble) {
          (_bubble as any).maxBubbleMid = mid;
        }
      }

      if(!_bubble) {
        return;
      }

      // an item's caption is a body of its own under the item's id: a body left under a temporary id is never translated
      const bodies = groupedId && this.solidMessageBodies.get(_bubble);
      if(bodies) for(const bodyMid of [...bodies.keys()]) {
        const sentMid = this.changedMids.get(bodyMid);
        const sent = sentMid !== undefined ? messages.find((message) => message?.mid === sentMid) : undefined;
        if(sent?._ === 'message') this.updateSolidMessageBodyIdentity(_bubble, sent, bodyMid);
      }

      const reactionsElements = Array.from(_bubble.querySelectorAll('reactions-element')) as ReactionsElement[];
      if(reactionsElements.length) {
        const mainMessage = apiManagerProxy.getGroupsFirstMessage(message as Message.message);
        if(mainMessage) {
          reactionsElements.forEach((reactionsElement) => {
            reactionsElement.changeContext(mainMessage);
          });
        }
      }

      (messages as Message.message[]).forEach((message, idx) => {
        if(!message) {
          return;
        }

        const tempId = tempIds[idx];
        const mid = message.mid;
        const bubble: HTMLElement = _bubble.querySelector(`.document-container[data-mid="${mid}"]`) || _bubble;

        if(message._ !== 'message') {
          return;
        }

        if(message.replies) {
          const repliesElement = _bubble.querySelector('replies-element') as RepliesElement;
          if(repliesElement) {
            repliesElement.message = message;
            repliesElement.init();
          }
        }

        const media = message.media ?? {} as MessageMedia.messageMediaEmpty;
        const doc = (media as MessageMedia.messageMediaDocument).document as Document.document;
        const poll = (media as MessageMedia.messageMediaPoll).poll;
        const webPage = (media as MessageMedia.messageMediaWebPage).webpage as WebPage.webPage;
        if(doc) {
          const documentContainer = bubble.querySelector<HTMLElement>(`.document-container[data-mid="${tempId}"]`);
          const div = documentContainer?.querySelector(`.document`);
          if(div && !tempMessage.media?.document?.thumbs?.length && doc.thumbs?.length) {
            getHeavyAnimationPromise().then(async() => {
              const timeSpan = div.querySelector('.time');
              const newDiv = await wrapDocument({
                message,
                middleware: bubble.middlewareHelper!.get(),
                fontSize: this.chat.appSettings.messagesTextSize
              });
              div.replaceWith(newDiv);

              if(timeSpan) {
                (newDiv.querySelector('.document') || newDiv).append(timeSpan);
              }
            });
          }

          if(documentContainer) {
            documentContainer.dataset.mid = '' + mid;
          }

          const element = bubble.querySelector(`.audio[data-mid="${tempId}"], .document[data-doc-id="${tempId}"], .media-round[data-mid="${tempId}"]`) as HTMLElement;
          if(element) {
            if(isAudioElement(element)) {
              element.replaceMessage(message);
            } else if(element.classList.contains('media-round')) {
              confirmSentRound(element, message);
            } else {
              element.dataset.docId = '' + doc.id;
              (element as any).doc = doc;
              (element as any).message = message;
            }
          }
        } else if(webPage?._ === 'webPage' && !bubble.querySelector('.web')) {
          // The preview changes scrollHeight, so checking isScrolledToEnd after it mounts would miss a reader who stayed put.
          const followFrom = this.scrollable.loadedAll.bottom && this.getLastBubble() === bubble &&
            (this.scrollingToBubble === this.chatInner || this.scrollable.isScrolledToEnd) ?
            this.scrollable.scrollPosition : undefined;
          onMessageEdit(message, true).then(async(result) => {
            if(followFrom !== undefined && result) {
              await this.messagesQueuePromise;
              if(this.scrollable.loadedAll.bottom && this.getLastBubble() === result.bubble && this.scrollable.scrollPosition >= followFrom) {
                this.scrollToBubbleEnd(result.bubble);
              }
            }
          });
        }

        if(groupedId) {
          const item = (bubble.querySelector(`.grouped-item[data-mid="${tempId}"]`) as HTMLElement) ||
            (bubble.classList.contains('document-container') ? bubble : undefined);
          if(item) {
            item.dataset.mid = '' + mid;
          }
        }
      });
    });

    const onMessageEdit = async(
      message: Message.message | Message.messageService,
      reverse = false
    ) => {
      const fullMid = makeFullMid(message);
      const bubble = this.getBubble(fullMid);
      if(!bubble) return;

      if(this.editInPlace(bubble, message)) return;

      if(this.chat.isMonoforum && message._ === 'message' && !canHaveSuggestedPostReplyMarkup(message)) {
        const group = bubble.closest('.bubbles-group');
        const cls = 'avatar-for-suggested-reply-markup';
        group?.querySelector(`.${cls}`)?.classList.remove(cls);
      }

      return this.safeRenderMessage({
        message,
        reverse,
        bubble
      });
    };

    this.listenerSetter.add(rootScope)('message_edit', ({storageKey, peerId, mid, message}) => {
      if(storageKey !== this.chat.messagesStorageKey) return;
      if(this.needUpdate.length) {
        const groupedId = (message as Message.message).grouped_id;
        this.updateMessageReply({peerId, mids: groupedId ? apiManagerProxy.getMidsByGroupedId(groupedId) : [mid]});
      }
      onMessageEdit(message);
    });

    this.listenerSetter.add(rootScope)('streamed_message_update', ({draft, message, initial}) => {
      if(
        draft.peerId !== this.peerId ||
        !this.isTransientMessageInCurrentChat(message)
      ) {
        return;
      }

      this.handleStreamedMessageUpdate(message, initial, onMessageEdit);
    });

    this.listenerSetter.add(rootScope)('streamed_message_remove', ({draft}) => {
      if(
        draft.peerId !== this.peerId ||
        (this.chat.type !== ChatType.Chat && this.chat.type !== ChatType.Discussion)
      ) {
        return;
      }

      const fullMid = makeFullMid(draft.peerId, draft.tempId);
      this.pendingStreamedMessageUpdates.delete(fullMid);
      this.deleteMessagesByIds([fullMid]);
      this.updateHasMessages();
    });

    this.listenerSetter.add(rootScope)('ephemeral_history_edit', ({storageKey, message}) => {
      if(
        storageKey !== this.chat.messagesStorageKey ||
        (this.chat.type !== ChatType.Chat && this.chat.type !== ChatType.Discussion)
      ) {
        return;
      }

      onMessageEdit(message);
    });

    this.listenerSetter.add(rootScope)('message_error', async({storageKey, tempId, peerId}) => {
      if(storageKey !== this.chat.messagesStorageKey) return;

      const fullTempMid = makeFullMid(peerId, tempId);
      const bubble = this.getBubble(fullTempMid);
      if(!bubble) return;


      await getHeavyAnimationPromise();
      if(this.getBubble(fullTempMid) !== bubble) return;

      bubble.classList.remove('is-outgoing');
      this.setBubbleSendingStatus(bubble, 'error');

      // * nothing is paid for a message that was not sent, whatever the reason
      const serviceMsgText = bubble.querySelector('.service-msg-i18n-element');
      if(!serviceMsgText) return;

      const i18nElement = I18n.weakMap.get(serviceMsgText as HTMLElement);
      if(!(i18nElement instanceof I18n.IntlElement)) return;

      i18nElement.update({
        key: 'PaidMessages.FailedToPayForMessage'
      });
    });

    this.listenerSetter.add(rootScope)('replies_short_update', (message) => this.onRepliesShortUpdate(message));

    this.listenerSetter.add(rootScope)('grouped_edit', (event) => this.onGroupedEdit(event));

    if(!DO_NOT_UPDATE_MESSAGE_REACTIONS) {
      this.listenerSetter.add(rootScope)('messages_reactions', async(arr) => {
        if(this.chat.type === ChatType.Scheduled || this.chat.type === ChatType.Welcome) {
          return;
        }

        const a = arr.map(async({message, changedResults}) => {
          if(this.peerId !== message.peerId && !GLOBAL_MIDS) {
            return;
          }

          const groupedId = (message as Message.message).grouped_id;
          if(groupedId && !showsWholeAlbums(this.chat.type)) {
            // Pinned album items can each show the reactions of the first item.
            const mids = await this.managers.appMessagesManager.getMidsByGroupedId(groupedId);
            if(mids[0] === message.mid) {
              return Array.from(this.getMountedGroupedBubbles(message.peerId!, mids), ({bubble}) => ({bubble, message, changedResults}));
            }
          }

          const result = await this.getMountedBubble(message);
          if(!result) {
            return;
          }

          return [{bubble: findUpClassName(result.bubble, 'bubble'), message, changedResults}];
        });

        const waitPromise = deferredPromise<void>();
        const modified = (await Promise.all(a)).flatMap((items) => items ?? []).map(({bubble, message, changedResults}) => {
          return this.modifyBubble(() => {
            if(bubble.dataset.ignoreReactions) {
              delete bubble.dataset.ignoreReactions;
              changedResults = [];
            }

            const unreadReactions = getUnreadReactions(message);
            if(unreadReactions) {
              changedResults = [];
            }

            // The chat and its replies can both have this message mounted, each with its own time.
            const set = REACTIONS_ELEMENTS.get(makeFullMid(message));
            const elements = set && Array.from(set).filter((element) => bubble.contains(element));
            if(elements?.length) {
              for(const element of elements) {
                element.update(message, changedResults, waitPromise);
                if(!message.reactions || !message.reactions.results.length) {
                  const parentElement = element.parentElement;
                  element.remove();

                  const timeSpan = element.querySelector('.time');
                  if(timeSpan && bubble.timeAppenders) {
                    findAndSplice(bubble.timeAppenders, ({element: el}) => el === element);
                    bubble.timeAppenders[0]?.callback();
                  }

                  if(
                    parentElement &&
                    parentElement.classList.contains('document-message') &&
                    !parentElement.childNodes.length
                  ) {
                    parentElement.remove();
                  }
                }
              }
            } else if(!message.reactions || !message.reactions.results.length) {
              return;
            } else {
              this.appendReactionsElementToBubble(bubble, message, message, changedResults, undefined, waitPromise);
            }

            if(unreadReactions) {
              this.setUnreadObserver('content', bubble, message.mid);
            }
          }, bubble, 'meta');
        });

        Promise.all(modified).then(() => waitPromise.resolve());
      });
    }

    !DO_NOT_UPDATE_MESSAGE_REPLY && this.listenerSetter.add(rootScope)('messages_downloaded', this.updateMessageReply);
    !DO_NOT_UPDATE_MESSAGE_REPLY && this.listenerSetter.add(rootScope)('stories_downloaded', this.updateMessageReply);

    attachMediaPeekListeners({
      listenTo: this.scrollable.container,
      listenerSetter: this.listenerSetter,
      findTarget: (target) => {
        if(this.chat.selection.isSelecting) return;
        const found = target.closest<HTMLElement>('.attachment.media-sticker-wrapper, .attachment.media-gif-wrapper, .poll-option-sticker.media-sticker-wrapper') ||
          (findUpClassName(target, 'attachment') && target.closest<HTMLElement>('.custom-emoji')) ||
          this.findMediaPeekTarget(target);
        if(found && !hasMediaSpoiler(found)) return found;
      },
      getSource: (element) => {
        if(isRichMessageTarget(element)) return getRegisteredMediaPeekSource(element);
        return element.dataset.docId ? getMediaPeekDocSource(element) : this.getMediaPeekSource(element);
      }
    });
    // Enter and Space come as a click with no mousedown, which the listener of a mouse's press below waits for.
    // Without the layer Enter in the chat is the composer's, a focused button or not.
    // Before the bubbles' own: that one can end the selection, and the press would then count twice.
    this.listenerSetter.add(this.scrollable.container)('click', (e) => {
      const codeTarget = Modes.a11y && isKeyboardClick(e) && e.target && getCodeBlockClickTarget(e.target);
      if(!codeTarget || this.chat.selection.isSelecting) return;
      cancelEvent(e);
      pressCodeBlock(codeTarget);
    });

    this.listenBubbleClicks(this.scrollable.container, this.listenerSetter);

    this.listenerSetter.add(this.scrollable.container)('mousedown', (e) => {
      if(e.button !== 0) return;

      const codeTarget = e.target && getCodeBlockClickTarget(e.target);
      if(codeTarget) {
        cancelEvent(e);
        if(!codeTarget.isWrapToggle) {
          copyFromElement(codeTarget.code);
        }

        const onClick = (e: MouseEvent) => {
          cancelEvent(e);

          if(codeTarget.isWrapToggle) {
            toggleCodeBlockWrap(codeTarget);
            return;
          }

          toastNew({
            langPackKey: 'CodeCopied',
            onClose: () => {
              detach();
            }
          });
        };

        const detach = attachClickEvent(
          window,
          onClick,
          {
            listenerSetter: this.listenerSetter,
            once: true,
            capture: true,
            ignoreMove: true
          }
        );
        return;
      }
    });

    const stuckContainers = new WeakSet<HTMLElement>();

    this.stickyIntersector = new StickyIntersector(this.scrollable.container, (stuck, target) => {
      if(stuck) stuckContainers.add(target);
      else stuckContainers.delete(target);

      let newStickyDate: HTMLElement | undefined;
      let latestTimestamp = -Infinity;
      for(const timestamp in this.dateMessages) {
        const dateMessage = this.dateMessages[timestamp];
        const ts = +timestamp;
        if(stuckContainers.has(dateMessage.container) && ts > latestTimestamp) {
          latestTimestamp = ts;
          newStickyDate = dateMessage.div;
        }
      }

      if(this.previousStickyDate !== newStickyDate) {
        if(this.previousStickyDate) {
          this.previousStickyDate.classList.remove('is-sticky');
        }

        newStickyDate?.classList.add('is-sticky');
        this.previousStickyDate = newStickyDate;
      }
    }, {rootMargin: this.viewportRootMargin});

    if(!DO_NOT_SLICE_VIEWPORT_ON_SCROLL) {
      this.sliceViewportDebounced = afterQuietPeriod(() => this.sliceViewport(), 3000);
    }

    let middleware: ReturnType<ChatBubbles['getMiddleware']> | undefined;
    useHeavyAnimationCheck(() => {
      this.isHeavyAnimationInProgress = true;
      this.lazyLoadQueue.lock();
      middleware = this.getMiddleware();
    }, () => {
      this.isHeavyAnimationInProgress = false;

      if(middleware?.()) {
        this.lazyLoadQueue.unlockAndRefresh();
      }
      this.loadingSkeleton?.updateLayout();

      middleware = undefined;
    }, this.listenerSetter);
  }

  private createChatInner() {
    const middlewareHelper = this.chatInnerMiddlewareHelper = this.chat.destroyMiddlewareHelper.get().create();
    const state = this.messageLinkPolicyState = this.createCurrentMessageLinkPolicyState();
    this.messageLinkPolicyStates.add(state);
    middlewareHelper.onDestroy(() => this.messageLinkPolicyStates.delete(state));
    return document.createElement('div');
  }

  private createCurrentMessageLinkPolicyState(): MessageLinkPolicyState {
    return {
      peerId: this.peerId,
      peerSettings: this.peerSettings,
      forceHide: this.shouldForceHideNonContactLinks(),
      callbacks: new Set()
    };
  }

  private syncCurrentMessageLinkPolicyState() {
    const peerId = this.peerId;
    const peerSettings = this.peerSettings;
    const forceHide = this.shouldForceHideNonContactLinks();
    for(const state of this.messageLinkPolicyStates) {
      if(state.peerId !== peerId) continue;

      const wasHidden = shouldHidePeerMessageLinks(peerId, state.peerSettings) || state.forceHide;
      state.peerSettings = peerSettings;
      state.forceHide = forceHide;
      const hidden = shouldHidePeerMessageLinks(peerId, peerSettings) || forceHide;
      if(wasHidden !== hidden && state !== this.messageLinkPolicyState) {
        state.callbacks.forEach((callback) => callback());
      }
    }
  }

  private createMessageLinkPolicyAccessor(
    message: Message.message | Message.messageService,
    state = this.messageLinkPolicyState || this.createCurrentMessageLinkPolicyState()
  ) {
    // captured per render generation: `chat.peerId` changes before the old chatInner is detached, and retained handlers would read the next peer's permissions
    return () => shouldHideMessageLinks(
      message,
      state.peerId,
      state.peerSettings,
      state.forceHide
    );
  }

  public hidesMessageLinks(message: Message.message | Message.messageService) {
    const state = this.messageLinkPolicyState;
    if(state?.peerId !== message.peerId) return;
    return this.createMessageLinkPolicyAccessor(message, state)();
  }

  private registerRetainedMessageLinkPolicy(
    state: MessageLinkPolicyState,
    bubble: HTMLElement,
    middleware: Middleware,
    hideLinks: () => boolean,
    refreshPolicy?: () => void
  ) {
    const update = () => {
      const hidden = hideLinks();
      if(hidden) bubble.dataset.hiddenLinks = '1';
      else delete bubble.dataset.hiddenLinks;
      setBubbleHiddenLinksPending(bubble, false);
      setBubbleHiddenLinksFallback(bubble, hidden);
      refreshPolicy?.();
    };
    state.callbacks.add(update);
    middleware.onDestroy(() => state.callbacks.delete(update));
  }

  private releaseChatInnerMiddleware() {
    const middlewareHelper = this.chatInnerMiddlewareHelper;
    if(!middlewareHelper) return;
    this.chatInnerMiddlewareHelper = undefined;
    disposeChatInnerMiddlewareAfterDetach(this.chatInner, middlewareHelper);
  }

  private constructBubbles() {
    const container = this.container = document.createElement('div');
    container.classList.add('bubbles', 'scrolled-down');

    const chatInner = this.chatInner = this.createChatInner();
    chatInner.classList.add('bubbles-inner');

    const removerContainer = document.createElement('div');
    removerContainer.classList.add('bubbles-remover-container');
    const remover = this.remover = document.createElement('div');
    remover.classList.add('bubbles-remover', 'bubbles-inner');
    removerContainer.append(remover);

    const floatingSeparatorsContainer = this.floatingSeparatorsContainer = document.createElement('div');
    floatingSeparatorsContainer.classList.add('bubbles-floating-separators-container');

    this.setScroll();

    container.append(removerContainer, this.scrollable.container, floatingSeparatorsContainer);
  }

  /** The host handles its own clicks outside bubbles. */
  public attachBubbleClicks(element: HTMLElement, listenerSetter: ListenerSetter) {
    const inBubble = (e: Event) => !!findUpClassName(e.target, 'bubble');
    this.cancelHiddenLinksIn(element, listenerSetter, inBubble);
    this.listenBubbleClicks(element, listenerSetter, inBubble);
  }

  /** On touch devices `attachClickEvent` can open a payment on mousedown, before click. */
  private cancelHiddenLinksIn(element: HTMLElement, listenerSetter: ListenerSetter, accepts?: (e: Event) => boolean) {
    USER_PRESS_EVENTS.forEach((type) => {
      listenerSetter.add(element)(type, (e) => (!accepts || accepts(e)) && cancelPendingHiddenLinksEvent(e), {capture: true});
    });
  }

  private listenBubbleClicks(element: HTMLElement, listenerSetter: ListenerSetter, accepts?: (e: Event) => boolean) {
    // A row's play button, or a round (not a button on it, as Transcribe): what asks to play.
    const onPlayPress = (e: Event) => {
      const target = e.target as HTMLElement;
      const control = target.closest?.('.audio-toggle') ? target.closest<HTMLElement>('.audio[data-mid]') :
        !target.closest?.('button') && target.closest?.<HTMLElement>('.media-round[data-mid]');
      if(control && (!accepts || accepts(e))) notePlayPress(this, control);
    };
    listenerSetter.add(element)(CLICK_EVENT_NAME, onPlayPress, {capture: true});
    if(CLICK_EVENT_NAME !== 'click') listenerSetter.add(element)('click', onPlayPress, {capture: true});
    listenerSetter.add(element)(DOCUMENT_OPENED_EVENT, (e) => {
      const {message, doc} = (e as CustomEvent<{message: Message.message, doc: MyDocument}>).detail;
      // A rich message's file row stands on a message of no chat: the file is the rich message's.
      const bubbleFullMid = !message?.peerId ? getBubbleFullMid(findUpClassName(e.target, 'bubble')) : undefined;
      const owner = message?.peerId ? message : (bubbleFullMid ? this.chat.getMessage(bubbleFullMid) as Message.message | undefined : undefined);
      const kind = getFeedMediaKind(doc);
      if(kind && owner) this.feedSink?.openMedia(owner, kind, 'none');
    });
    attachClickEvent(element, (e) => (!accepts || accepts(e)) && this.onBubblesClick(e), {listenerSetter});
    // Register after the bubble handler: even clicks it ignores can follow a masked link.
    listenerSetter.add(element)('click', (e) => (!accepts || accepts(e)) && this.onMaskedWebPageClick(e));
    listenerSetter.add(element)('keydown', (e: KeyboardEvent) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[role="button"]');
      if(!target || !element.contains(target) || (accepts && !accepts(e))) return;
      buttonKeyDown(e, target);
    });
  }

  public attachContainerListeners() {
    const container = this.container;

    this.cancelHiddenLinksIn(container, this.listenerSetter);

    if(this.chat.isPreview) {
      // preview is read-only: sponsored / menu / close buttons bind their own listeners and skip the delegates, so swallow in the capture phase
      this.listenerSetter.add(container)('click', (e) => {
        e.stopImmediatePropagation();
        e.preventDefault();
      }, {capture: true});
      return;
    }

    this.chat.contextMenu.attachTo(container);
    this.chat.selection.attachListeners(container, new ListenerSetter());
    this.feedActions.attach((type, listener, options) => this.listenerSetter.add(container)(type, listener as EventListener, options));

    if(DEBUG) {
      this.listenerSetter.add(container)('dblclick', (e) => {
        const bubble = e.target && getSelectionElementFromTarget(e.target);
        if(bubble) {
          const fullMid = getBubbleFullMid(bubble);

          if(TEST_BUBBLES_DELETION) {
            return fullMid ? this.deleteMessagesByIds([fullMid], true) : undefined;
          }

          this.log('debug message:', fullMid ? this.chat.getMessage(fullMid) : undefined);
          this.highlightBubble(bubble);
        }
      });
    }

    if(!IS_MOBILE && !TEST_BUBBLES_DELETION) {
      this.listenerSetter.add(container)('dblclick', async(e) => {
        if(
          !e.target ||
          this.chat.type === ChatType.Pinned ||
          this.chat.type === ChatType.Logs ||
          this.chat.selection.isSelecting ||
          !this.chat.input.canReplyByGesture()
        ) {
          return;
        }

        if(
          findUpClassName(e.target, 'attachment') ||
          findUpClassName(e.target, 'audio') ||
          findUpClassName(e.target, 'document') ||
          findUpClassName(e.target, 'is-contact') ||
          findUpClassName(e.target, 'time') ||
          findUpClassName(e.target, 'code-header-button') ||
          findUpClassName(e.target, 'reaction') ||
          findUpClassName(e.target, 'bubble-beside-button') ||
          findUpClassName(e.target, 'poll-message-content') ||
          isPagingSlideshowTarget(e.target) ||
          isRichMessageButtonTarget(e.target)
        ) {
          return;
        }

        const target = e.target as HTMLElement;
        let bubble = target.classList.contains('bubble') ?
          target :
          (target.classList.contains('document-selection') ? target.parentElement : null);

        const selectedText = getSelectedText();
        if(!bubble && (!selectedText.trim() || /^\s/.test(selectedText))) {
          bubble = findUpClassName(target, 'bubble');
        }

        if(bubble && !bubble.classList.contains('bubble-first')) {
          const fullMid = getBubbleFullMid(bubble);
          const message = fullMid ? this.chat.getMessage(fullMid) : undefined;
          if(!message || !this.canReplyToBubble(bubble)) {
            return;
          }

          this.replyToMessage(message);
        }
      });
    } else if(IS_TOUCH_SUPPORTED) {
      const controller = this.createReplySwipeController(container);
      this.replySwipeHandler = handleHorizontalSwipe({
        element: container,
        verifyTouchTarget: async(e) => {
          if(e.type === 'mousedown' ||
            this.chat.type === ChatType.Pinned ||
            this.chat.selection.isSelecting ||
            isRichMessageTableTarget(e.target) ||
            this.chat.input.isEditInPlaceOfButton) {
            return false;
          }

          const bubble = findUpClassName(e.target, 'bubble');
          if(!bubble ||
            bubble.classList.contains('service') ||
            bubble.classList.contains('is-sending') ||
            !this.canReplyToBubble(bubble) ||
            isPagingSlideshowTarget(e.target) ||
            isWidgetHorizontalDragTarget(e.target, getEvent(e).clientX) ||
            !(await this.chat.canReplyHere(this.chat.getMessage(getBubbleFullMid(bubble)!)))) {
            return false;
          }

          controller.prepare(bubble);
          return true;
        },
        onSwipe: (xDiff) => {
          controller.move(I18n.getIsRTL() ? -xDiff : xDiff);
        },
        onReset: (e) => {
          controller.reset(e?.type === 'touchcancel');
        },
        listenerOptions: {capture: true}
      });
    }

    if(!IS_MOBILE) {
      this.attachReplyWheelSwipe(container);
    }
  }

  private createReplySwipeController(container: HTMLElement) {
    const className = 'is-gesturing-reply';
    const MAX = 64;
    const replyAfter = MAX * .75;
    let shouldReply = false;
    let started = false;
    let target: HTMLElement | undefined;
    let icon: HTMLElement | undefined;
    let swipeAvatar: HTMLElement | undefined;

    // no DOM mutation here: a tap that never moves must not leave `is-gesturing-reply` or the icon behind (`begin` applies them on the first move)
    const prepare = (bubble: HTMLElement) => {
      target = bubble;
      swipeAvatar = undefined;
      started = false;

      try {
        const avatar = target.parentElement?.querySelector('.bubbles-group-avatar') as HTMLElement | null;
        if(avatar) {
          const visibleRect = getVisibleRect(avatar, target);
          if(visibleRect) {
            swipeAvatar = avatar;
          }
        }
      } catch(err) {}
    };

    const begin = () => {
      if(!target) return;
      // * read before it moves: the transform takes the pieces of its gradient in
      holdOutgoingMessageGradient([target]);
      [target, swipeAvatar].filter((element) => !!element).forEach((element) => {
        SetTransition({
          element,
          className,
          forwards: true,
          duration: 250
        });
        void element.offsetLeft;
      });

      if(!icon) {
        icon = Icon('reply_filled', 'bubble-gesture-reply-icon');
      } else {
        icon.classList.remove('is-visible', 'is-hiding');
        icon.style.opacity = '';
      }

      target.append(icon);
    };

    const move = (xDiff: number) => {
      if(!target) return;
      if(!started) {
        started = true;
        begin();
      }

      shouldReply = xDiff >= replyAfter;

      if(shouldReply && !icon!.classList.contains('is-visible')) {
        icon!.classList.add('is-visible');
      }
      icon!.style.opacity = '' + Math.min(1, xDiff / replyAfter);

      const x = -Math.max(0, Math.min(MAX, xDiff)) * (I18n.getIsRTL() ? -1 : 1);
      const transform = `translateX(${x}px)`;
      target.style.transform = transform;
      if(swipeAvatar) {
        swipeAvatar.style.transform = transform;
      }
      cancelContextMenuOpening();
    };

    // * a touch the browser takes away puts the message back without a reply, as on Android and iOS
    const reset = (cancelled?: boolean) => {
      if(cancelled) shouldReply = false;

      if(!started || !target) {
        target = swipeAvatar = undefined;
        return;
      }
      started = false;

      const _target = target;
      const _swipeAvatar = swipeAvatar;
      target = swipeAvatar = undefined;

      icon!.classList.add('is-hiding');

      const onTransitionEnd = () => {
        if(icon?.parentElement === _target) {
          icon.classList.remove('is-visible', 'is-hiding');
          icon.style.opacity = '';
          icon.remove();
        }
      };

      [_target, _swipeAvatar].filter((element) => !!element).forEach((element, idx) => {
        SetTransition({
          element,
          className,
          forwards: false,
          duration: 250,
          onTransitionEnd: idx === 0 ? onTransitionEnd : undefined
        });
      });

      fastRaf(() => {
        _target.style.transform = '';
        if(_swipeAvatar) {
          _swipeAvatar.style.transform = '';
        }

        if(shouldReply) {
          const fullMid = getBubbleFullMid(_target);
          const message = fullMid ? this.chat.getMessage(fullMid) : undefined;
          if(message && !(isEphemeralMessage(message) && message.pFlags.out)) {
            this.replyToMessage(message);
          }
          shouldReply = false;
        }
      });
    };

    return {MAX, prepare, move, reset};
  }

  private attachReplyWheelSwipe(container: HTMLElement) {
    const controller = this.createReplySwipeController(container);
    const {MAX} = controller;
    const SCALE = 0.25;
    // Wheel events have no release phase, so the idle timeout also ends a slow drag with no momentum tail.
    const IDLE_DELAY = 75;
    // strict: the slow-down at the end of an active push (fingers still down) also decays, so a short streak would fire before release
    const INERTIA_DECEL_EVENTS = 8;
    const INERTIA_PEAK_RATIO = 0.7;
    const INERTIA_MIN_PEAK = 12;
    const INERTIA_REACCEL_RATIO = 1.2;

    let axis: 'x' | 'y' | undefined;
    let offset = 0;
    let gesturing = false;
    let released = false;
    let prevAbs = -1, peakAbs = 0, decel = 0;

    const finish = () => {
      if(gesturing) {
        gesturing = false;
        controller.reset();
      }
    };

    const idle = debounce(() => {
      finish();
      axis = undefined;
      offset = 0;
      released = false;
      prevAbs = -1;
      peakAbs = decel = 0;
    }, IDLE_DELAY, false);

    // `scrollLeft` counts from the element's own start: 0 to max left to right, 0 to -max right to left
    const childCanScrollX = (from: HTMLElement, towardsRight: boolean) => {
      let element: HTMLElement | null = from;
      while(element && element !== container) {
        if(element.scrollWidth > element.clientWidth) {
          const style = window.getComputedStyle(element);
          const overflowX = style.overflowX;
          if(overflowX === 'auto' || overflowX === 'scroll') {
            const max = element.scrollWidth - element.clientWidth;
            const fromLeft = style.direction === 'rtl' ? max + element.scrollLeft : element.scrollLeft;
            if(towardsRight ? fromLeft < max - 1 : fromLeft > 1) {
              return true;
            }
          }
        }

        element = element.parentElement;
      }

      return false;
    };

    this.listenerSetter.add(container)('wheel', (e: WheelEvent) => {
      // Pinch zoom and Shift-wheel can produce deltas that look like a trackpad reply swipe.
      if(e.ctrlKey || e.metaKey || e.shiftKey) {
        return;
      }

      const isRTL = I18n.getIsRTL();
      const deltaX = wheelDeltaToPixels(e.deltaX, e.deltaMode, container.clientWidth) * (isRTL ? -1 : 1);

      if(axis === undefined) {
        // the opposite direction is left alone so the browser's back/forward swipe still works over the chat
        if(!e.target ||
          deltaX <= 0 ||
          Math.abs(deltaX) <= Math.abs(e.deltaY) ||
          this.chat.type === ChatType.Pinned ||
          this.chat.type === ChatType.Logs ||
          this.chat.selection.isSelecting ||
          !this.chat.input.canReplyByGesture() ||
          isRichMessageTableTarget(e.target) ||
          childCanScrollX(e.target as HTMLElement, !isRTL) ||
          isPagingSlideshowTarget(e.target)) {
          axis = 'y';
          idle();
          return;
        }

        const bubble = findUpClassName(e.target, 'bubble');
        if(!bubble ||
          bubble.classList.contains('service') ||
          bubble.classList.contains('is-sending') ||
          !this.canReplyToBubble(bubble)) {
          axis = 'y';
          idle();
          return;
        }

        axis = 'x';
        offset = 0;
        prevAbs = -1;
        peakAbs = decel = 0;
        gesturing = true;
        controller.prepare(bubble);
      }

      if(axis === 'y') {
        idle();
        return;
      }

      cancelEvent(e);

      // swallow the whole decaying inertia tail: telling a new swipe apart from it misreads momentum jitter as fresh input
      if(released) {
        idle();
        return;
      }

      offset = Math.max(0, Math.min(MAX, offset + deltaX * SCALE));
      controller.move(offset);

      const abs = Math.abs(deltaX);
      if(abs > peakAbs) peakAbs = abs;
      if(prevAbs >= 0) {
        if(abs < prevAbs) ++decel;
        else if(abs > prevAbs * INERTIA_REACCEL_RATIO) decel = 0;
      }
      prevAbs = abs;

      if(peakAbs >= INERTIA_MIN_PEAK &&
        decel >= INERTIA_DECEL_EVENTS &&
        abs < peakAbs * INERTIA_PEAK_RATIO) {
        released = true;
        finish();
      }

      idle();
    }, {passive: false, capture: true});
  }

  private async replyToMessage(message: MyMessage) {
    const middleware = this.getMiddleware();
    if(await this.chat.canReplyHere(message) && middleware()) {
      this.chat.input.initMessageReply(this.chat.input.getChatInputReplyToFromMessage(message));
    }
  }

  private canReplyToBubble(bubble: HTMLElement) {
    const fullMid = getBubbleFullMid(bubble);
    const message = fullMid ? this.chat.getMessage(fullMid) : undefined;
    return !!message && message.peerId === this.peerId && canReplyToMessage(message);
  }

  public constructPeerHelpers() {
    this.listenerSetter.add(rootScope)('history_append', async({storageKey, message}) => {
      if(storageKey !== this.chat.messagesStorageKey || this.chat.type === ChatType.Scheduled || this.chat.type === ChatType.Static || this.chat.type === ChatType.Logs || this.chat.type === ChatType.Pinned || this.keepsNoList) return;

      if(liteMode.isAvailable('chat_background')) {
        this.updateGradient = true;
      }

      if(this.chat.isBotforum && !this.chat.threadId && message._ === 'message' && message.pFlags.out && getMessageThreadId(message, {isBotforum: true})) {
        this.chat.setPeer({
          peerId: this.peerId,
          threadId: getMessageThreadId(message, {isBotforum: true})
        });
        return;
      }

      if(this.chat.threadId && getMessageThreadId(message, {isForum: this.chat.isForum}) !== this.chat.threadId) {
        return;
      }

      if(
        !this.chat.threadId &&
        this.chat.appImManager.chats.some((chat) => this.chat !== chat && chat.peerId === this.peerId && chat.threadId)
      ) {
        this.renderNewMessage(message);
        return;
      }

      if(!this.scrollable.loadedAll.bottom) {
        this.chat.setMessageId();
      } else {
        this.renderNewMessage(message, true, this.sendFlights.claim(message), true);
      }

      this.updateHasMessages();
    });

    this.listenerSetter.add(rootScope)('history_multiappend', (message) => {
      if(this.peerId !== message.peerId || isNonHistoryChatType(this.chat.type) || this.chat.type === ChatType.Pinned || this.keepsNoList) return;
      const streamedFinal = this.streamedMessageFinals.get(makeFullMid(message));
      if(streamedFinal) {
        window.clearTimeout(streamedFinal.timeout);
        this.streamedMessageFinals.delete(makeFullMid(message));
        this.updateHasMessages();
        return;
      }
      this.renderNewMessage(message);
      this.updateHasMessages();
    });

    this.listenerSetter.add(rootScope)('ephemeral_history_append', ({storageKey, message}) => {
      if(storageKey !== this.chat.messagesStorageKey) {
        return;
      }

      this.renderTransientHistoryMessage(message, true);
    });

    this.listenerSetter.add(rootScope)('history_delete', ({peerId, msgs}) => {
      if((peerId !== this.peerId && !GLOBAL_MIDS) || isNonHistoryChatType(this.chat.type) || this.keepsNoList) {
        return;
      }

      const mids = [...msgs.keys()];
      const fullMids = mids.map((mid) => makeFullMid(peerId, mid));
      this.deleteMessagesByIds(fullMids);
      this.updateMessageReply({
        peerId,
        mids
      });
    });

    this.listenerSetter.add(rootScope)('ephemeral_history_delete', ({peerId, msgs}) => {
      if(
        peerId !== this.peerId ||
        (this.chat.type !== ChatType.Chat && this.chat.type !== ChatType.Discussion)
      ) {
        return;
      }

      const mids = [...msgs];
      this.deleteMessagesByIds(mids.map((mid) => makeFullMid(peerId, mid)));
      this.updateMessageReply({peerId, mids});
      this.updateHasMessages();
    });

    this.listenerSetter.add(rootScope)('history_delete_key', ({historyKey, mid}) => {
      if(this.chat.historyStorage?.key !== historyKey) {
        return;
      }

      this.deleteMessagesByIds([makeFullMid(this.peerId, mid)]);
    });

    this.listenerSetter.add(rootScope)('dialog_unread', ({peerId}) => {
      if(peerId === this.peerId) {
        this.chat.input.setUnreadCount();

        getHeavyAnimationPromise().then(() => {
          this.updateUnreadByDialog();
        });
      }
    });

    this.listenerSetter.add(rootScope)('dialogs_multiupdate', (dialogs) => {
      if(!dialogs.has(this.peerId) || this.chat.monoforumThreadId || this.chat.type === ChatType.Scheduled || this.chat.type === ChatType.Welcome || this.chat.type === ChatType.Saved) {
        return;
      }

      this.chat.input.setUnreadCount();
    });

    this.listenerSetter.add(rootScope)('monoforum_dialogs_update', ({dialogs}) => {
      if(this.chat.type === ChatType.Scheduled || this.chat.type === ChatType.Saved) return;
      if(!dialogs.find(dialog => dialog.parentPeerId === this.peerId && dialog.peerId === this.chat.monoforumThreadId)) return;

      this.chat.input.setUnreadCount();
    });

    this.listenerSetter.add(rootScope)('dialog_notify_settings', (dialog) => {
      if(this.peerId !== dialog.peerId || this.chat.type === ChatType.Scheduled || this.chat.type === ChatType.Saved) {
        return;
      }

      this.chat.input.setUnreadCount();
    });

    let inputRefreshes = 0;
    const refreshInput = async() => {
      const refresh = ++inputRefreshes;
      const middleware = this.chat.middlewareHelper.get(() => refresh === inputRefreshes);
      this.layoutMembership = {peerId: this.peerId, action: getChatMembershipAction(this.chat.peer)};
      const [bubblesLayout, inputLayout] = await Promise.all([
        this.finishPeerChange(),
        this.chat.input.finishPeerChange({peerId: this.peerId, middleware})
      ]);

      if(middleware()) bubblesLayout();
      inputLayout();
    };

    const onContactRequirements = async(userId: UserId) => {
      const peerId = userId.toPeerId(false);
      if(peerId !== this.peerId) {
        return;
      }

      const middleware = this.getMiddleware();
      const {
        isUserBlocked,
        isPremiumRequired,
        starsAmount
      } = await namedPromises({
        isUserBlocked: this.managers.appProfileManager.isCachedUserBlocked(userId),
        isPremiumRequired: this.chat.isPremiumRequiredToContact(),
        starsAmount: this.managers.appUsersManager.getStarsAmount(userId)
      });

      if(!middleware()) return;

      const wasUserBlocked = this.chat.isUserBlocked;
      const wasPremiumRequired = this.chat.isPremiumRequired;
      const wasStarsAmount = this.chat.starsAmount;
      let refreshing = false;
      if(wasUserBlocked === undefined ? isUserBlocked : wasUserBlocked !== isUserBlocked) {
        this.chat.isUserBlocked = isUserBlocked;
        // * unblocked otherwise than by RESTART: the link's code must not be sent by a later jump in this chat
        if(wasUserBlocked) this.chat.input.startParam = undefined;
        refreshing = true;
      }

      const hasPremiumChanged = wasPremiumRequired === undefined ? isPremiumRequired : wasPremiumRequired !== isPremiumRequired;
      const hasStarsAmountChanged = wasStarsAmount === undefined ? starsAmount : wasStarsAmount !== starsAmount;

      this.chat.isPremiumRequired = isPremiumRequired;
      this.chat.starsAmount = starsAmount;

      if(hasPremiumChanged || hasStarsAmountChanged) {
        refreshing = true;
        this.cleanupPlaceholders();
        this.checkIfEmptyPlaceholderNeeded();
      }

      if(hasStarsAmountChanged) {
        getCurrentNewMediaPopup()?.setStarsAmount(starsAmount || 0);
      }

      if(refreshing) {
        refreshInput();
      }
    };

    this.listenerSetter.add(rootScope)('user_full_update', onContactRequirements);
    this.listenerSetter.add(rootScope)('premium_toggle', () => {
      const {peerId} = this;
      if(peerId && peerId.isUser()) onContactRequirements(peerId.toUserId());
    });

    this.listenerSetter.add(rootScope)('chat_participant_rank', ({chatId, userId, rank}) => this.onRankChange(chatId, () => {
      const peerId = userId.toPeerId(false);
      const role = this.ranks?.get(peerId)?.role || 'member';
      const defaultRank = role !== 'member' && apiManagerProxy.getChat(chatId)?._ === 'channel' ? (role === 'owner' ? 1 : 2) : '';
      this.setAuthorRank(peerId, {rank: rank || defaultRank, role});
    }));

    this.listenerSetter.add(rootScope)('chat_participant', ({channel_id, user_id, new_participant}) => this.onRankChange(channel_id, () => {
      const peerId = user_id.toPeerId(false);
      const role = getMemberTagRole(new_participant);
      // Restriction changes carry no member tag. Keep the known tag when the user's role stays member.
      if(role === 'member' && (this.ranks?.get(peerId)?.role ?? 'member') === 'member') {
        return;
      }

      const rank = new_participant ? getParticipantRank(new_participant) : undefined;
      this.setAuthorRank(
        peerId,
        role !== 'member' && rank !== undefined ? {rank, role} : undefined
      );
    }));

    this.listenerSetter.add(rootScope)('chat_full_update', (chatId) => this.onRankChange(chatId, async() => {
      if(apiManagerProxy.getChat(chatId)?._ !== 'chat') {
        return;
      }

      const ranks = this.ranks;
      const chatParticipants = await this.managers.appProfileManager.getParticipants({id: chatId}).catch((): undefined => undefined);
      if(!ranks || this.ranks !== ranks || !chatParticipants) {
        return;
      }

      const next = new Map<PeerId, BubbleNameRank>();
      (chatParticipants.participants as ChatParticipant[]).forEach((participant) => {
        if(participant.rank) {
          next.set(getParticipantPeerId(participant), {rank: participant.rank, role: getMemberTagRole(participant)});
        }
      });

      new Set([...ranks.keys(), ...next.keys()]).forEach((peerId) => {
        const was = ranks.get(peerId), is = next.get(peerId);
        if(was?.rank !== is?.rank || was?.role !== is?.role) {
          this.setAuthorRank(peerId, is);
        }
      });
    }));

    const refreshInputOnRights = async(force?: boolean) => {
      const middleware = this.getMiddleware();
      const hadRights = this.chatInner.classList.contains('has-rights');
      const hadPlainRights = this.chat.input.canSendPlain();
      const [hasRights, hasPlainRights] = await Promise.all([
        this.chat.canSend('send_messages'),
        this.chat.canSend('send_plain')
      ]);
      if(middleware() && (force || hadRights !== hasRights || hadPlainRights !== hasPlainRights)) {
        await refreshInput();
      }
    };

    this.listenerSetter.add(rootScope)('chat_update', async(chatId) => {
      const {peerId} = this;
      if(peerId !== chatId.toPeerId(true)) {
        return;
      }

      const middleware = this.getMiddleware();
      const chat = this.chat.peer;
      const {layoutMembership} = this;
      const membershipChanged = layoutMembership?.peerId === peerId && layoutMembership.action !== getChatMembershipAction(chat);
      const [canEmbedLinks] = await Promise.all([
        this.chat.canSend('embed_links'),
        refreshInputOnRights(membershipChanged)
      ]);
      if(!middleware()) return;

      if((canEmbedLinks && !this.chat.input.willSendWebPage) || (!canEmbedLinks && this.chat.input.willSendWebPage)) {
        this.chat.input.lastUrl = '';
        this.chat.input.onMessageInput();
      }

      if(!!(chat as MTChat.channel).pFlags.forum !== this.chat.isForum && this.chat.type === ChatType.Chat) {
        this.chat.peerId = 0;
        this.chat.appImManager.setPeer({peerId});
      }
    });

    this.listenerSetter.add(rootScope)('peer_history_flush', ({peerId, isReloading}) => {
      if(!isReloading || peerId !== this.peerId || isNonHistoryChatType(this.chat.type)) {
        return;
      }

      this.forgetLoadedBottom();
    });

    this.listenerSetter.add(rootScope)('topic_closed', ({peerId, threadId}) => {
      if(peerId === this.peerId && threadId === this.chat.threadId) {
        refreshInputOnRights();
      }
    });

    this.listenerSetter.add(rootScope)('history_reload', async(peerId) => {
      if(peerId !== this.peerId) {
        return;
      }

      this.onHistoryReload();
    });

    this.listenerSetter.add(rootScope)('state_cleared', () => {
      this.onHistoryReload();
    });

    this.listenerSetter.add(rootScope)('sponsored_messages_toggle', (enabled) => {
      this.onSponsoredMessagesToggle(enabled);
    });

    this.listenerSetter.add(rootScope)('settings_updated', ({key}) => {
      if(key === 'settings.emoji.big') {
        const fullMids = this.getRenderedHistory('desc');
        const m = fullMids.map((fullMid) => {
          const bubble = this.getBubble(fullMid);
          if(bubble.classList.contains('can-have-big-emoji')) {
            const {peerId, mid} = splitFullMid(fullMid);
            return {bubble, message: this.chat.getMessageByPeer(peerId, mid), fullMid};
          }
        });

        m.filter((item) => !!item).forEach(({bubble, message, fullMid}) => {
          if(this.getBubble(fullMid) !== bubble || !message) {
            return;
          }

          this.safeRenderMessage({
            message: message as Message.messageService,
            reverse: true,
            bubble
          });
        });
      }
    });

    !DO_NOT_UPDATE_MESSAGE_VIEWS && this.listenerSetter.add(rootScope)('messages_views', (arr) => {
      if(this.chat.type === ChatType.Scheduled || this.chat.type === ChatType.Welcome) return;

      for(const {peerId, views, forwards, mid} of arr) {
        if(this.peerId !== peerId && !GLOBAL_MIDS) continue;

        const bubble = this.getBubble(peerId, mid);
        if(!bubble) continue;
        const str = formatNumber(views, 1);
        const postViewsElements = Array.from(bubble.querySelectorAll<HTMLElement>('.post-views'));
        if(!postViewsElements.length) continue;
        const counterChanged = postViewsElements.some((postViews) => postViews.textContent !== str);

        // Resolve the views elements inside the batch because an edit earlier in that batch can rebuild the time.
        const update = () => {
          bubble.querySelector<MessageRender.TimeInner>('.time-inner')?.updateViewsTooltip?.(views, forwards);
          if(counterChanged) bubble.querySelectorAll<HTMLElement>('.post-views').forEach((postViews) => postViews.textContent = str);
        };
        if(counterChanged || this.batchingTransitions?.has(bubble)) this.modifyBubble(update, bubble, 'meta');
        else update();
      }
    });

    // * the list goes on under the top bar and the message field: what is only there has not been seen
    this.observer = new SuperIntersectionObserver({root: this.scrollable.container, rootMargin: this.viewportRootMargin});

    let wasCovered = overlayCounter.isDarkOverlayActive;
    this.listenerSetter.add(overlayCounter)('change', () => {
      if(wasCovered && !overlayCounter.isDarkOverlayActive) {
        // Closing the viewer need not change the intersection, and the list may have moved underneath it.
        for(const unread of [this.unreaded, this.unreadedContent]) {
          for(const target of unread.keys()) this.observer.reobserve(target);
        }
      }
      wasCovered = overlayCounter.isDarkOverlayActive;
    });

    this.scheduleViewCounters = throttleWith((send: VoidFunction) => setTimeout(send, 1000), () => {
      const fullMids = [...this.viewsMids];
      this.viewsMids.clear();

      const byPeers: Map<PeerId, number[]> = new Map();
      fullMids.forEach((fullMid) => {
        const {peerId, mid} = splitFullMid(fullMid);
        let mids = byPeers.get(peerId);
        if(!mids) {
          byPeers.set(peerId, mids = []);
        }

        mids.push(mid);
      });

      byPeers.forEach((mids, peerId) => {
        this.managers.appMessagesManager.incrementMessageViews(peerId, mids);
      });
    });

    this.setupReadMetrics();
    this.setupFeedPlays();

    this.listenerSetter.add(rootScope)('peer_pinned_messages', ({peerId, threadId, mids, pinned, unpinAll}) => {
      if(peerId !== this.peerId) {
        return;
      }

      // scheduled messages are none of the history's: their ids may coincide
      if(this.chat.type === ChatType.Scheduled || this.chat.type === ChatType.Welcome) {
        return;
      }

      if(this.chat.type !== ChatType.Pinned) {
        const isInThread = (bubble: HTMLElement) => {
          const message = threadId && this.chat.getMessageByPeer(peerId, +bubble.dataset.mid!);
          return !threadId || (!!message && getMessageThreadId(message, {isForum: this.chat.isForum}) === threadId);
        };
        const getPinned = () => new Set(
          Array.from(this.chatInner.querySelectorAll<HTMLElement>('.bubble .time-pinned'))
          .map((icon) => findUpClassName(icon, 'bubble'))
          .filter(isInThread)
        );
        if(unpinAll) {
          const middleware = this.getMiddleware();
          this.modifyBubble(() => middleware() && getPinned().forEach((bubble) => this.setBubblePinned(bubble, false)));
          getPinned().forEach((bubble) => this.modifyBubble(noop, bubble, 'meta'));
          return;
        }

        for(const bubble of new Set((mids || []).map((mid) => this.getBubble(peerId, mid)))) {
          if(!bubble?.timeSpan) continue;
          this.modifyBubble(() => this.setBubblePinned(bubble, !!pinned), bubble, 'meta');
        }

        return;
      }

      if(mids) {
        if(!pinned) {
          this.deleteMessagesByIds(mids.map((mid) => makeFullMid(peerId, mid)));
        }
      }
    });

    const onUpdate = async() => {
      this.chat.topbar.setTitle((await this.managers.appMessagesManager.getScheduledMessagesStorage(this.peerId)).size);
    };

    this.listenerSetter.add(rootScope)('scheduled_new', (message) => {
      if(this.chat.type !== ChatType.Scheduled || message.peerId !== this.peerId) return;

      this.renderNewMessage(message);
      onUpdate();
    });

    this.listenerSetter.add(rootScope)('scheduled_delete', ({peerId, mids}) => {
      if(this.chat.type !== ChatType.Scheduled || peerId !== this.peerId) return;

      this.deleteMessagesByIds(mids.map((mid) => makeFullMid(peerId, mid)));
      onUpdate();
    });

    this.listenerSetter.add(rootScope)('welcome_message_new', (message) => {
      if(this.chat.type !== ChatType.Welcome || message.peerId !== this.peerId) return;
      this.welcomeFirstMid ??= message.mid;
      this.renderNewMessage(message);
    });

    this.listenerSetter.add(rootScope)('welcome_messages_delete', async({peerId, mids}) => {
      if(this.chat.type !== ChatType.Welcome || peerId !== this.peerId) return;

      // the next one is read first: it takes the chip over before its neighbour's removal regroups the bubbles
      if(this.welcomeFirstMid !== undefined && mids.includes(this.welcomeFirstMid)) {
        const [firstMid] = await this.managers.appMessagesManager.getWelcomeMessagesMids(peerId);
        if(this.peerId !== peerId || this.chat.type !== ChatType.Welcome) return;
        this.welcomeFirstMid = firstMid;
        const bubble = firstMid && this.getBubble(makeFullMid(peerId, firstMid));
        const message = bubble && this.chat.getMessage(firstMid);
        if(message) await this.safeRenderMessage({message, bubble});
      }

      this.deleteMessagesByIds(mids.map((mid) => makeFullMid(peerId, mid)));
    });
  }

  private get peerId() {
    return this.chat.peerId;
  }

  /**
   * News reuses one channel to render posts from many. Loading or polling its history would keep an unrelated
   * channel active for the lifetime of the feed.
   */
  private get keepsNoList() {
    return this.chat.type === ChatType.News;
  }

  public get messagesQueuePromise() {
    return this.batchProcessor.queuePromise;
  }

  /**
   * After a gap the messages between the last one here and the next to come are not known: put right under it, the next would hide
   * them for good, as the list goes on loading from its last message. Not `setLoaded`: it loads before the chat is read anew
   */
  private forgetLoadedBottom() {
    this.scrollable.loadedAll.bottom = false;
    this.updateScrolledDown();
  }

  private async onHistoryReload() {
    // scheduled, welcome, admin log and static messages are not the chat's history: their ids asked for as the history's come back as other messages or none
    if(isNonHistoryChatType(this.chat.type)) {
      return;
    }

    this.forgetLoadedBottom();
    const middleware = this.getMiddleware();
    const {peerId} = this;
    const wasLikeGroup = this.chat.isLikeGroup;
    const isLikeGroup = await this.chat._isLikeGroup(peerId);
    if(!middleware()) return;
    this.chat.isLikeGroup = isLikeGroup;
    // * undefined, not false, when nothing changed: it is called as `finishPeerChange?.()` below
    const finishPeerChange = wasLikeGroup !== isLikeGroup ? await this.finishPeerChange() : undefined;
    if(!middleware()) return;

    const fullMids = this.getRenderedHistory('desc', true);
    const mids = fullMids.map((fullMid) => splitFullMid(fullMid).mid);
    this.managers.appMessagesManager.reloadMessages(peerId, mids).then((messages) => {
      if(!middleware()) return;

      const toDelete: FullMid[] = [];
      messages.forEach((message, idx) => {
        const fullMid = fullMids[idx];
        if(message) {
          const bubble = this.getBubble(peerId, message.mid);
          if(!bubble) return;

          this.safeRenderMessage({
            message,
            reverse: true,
            bubble
          });
        } else {
          toDelete.push(fullMid);
        }
      });

      finishPeerChange?.();
      if(finishPeerChange) {
        this.bubbleGroups.groups.forEach((group) => {
          if(!this.chat.isLikeGroup) {
            group.destroyAvatar();
          } else if(this.isAvatarNeeded(group.firstItem.message)) {
            group.createAvatar(group.firstItem.message);
          }
        });
      }

      this.deleteMessagesByIds(toDelete);

      this.setLoaded('top', false);
      this.setLoaded('bottom', false);
      this.scrollable.checkForTriggers();
    });
  }

  private getMessageWidgetKey(message: Message.message, accountNumber = getManagersSession(this.chat.managers).accountNumber) {
    return getWidgetKey(accountNumber, message.peerId!, message.mid!, getNonHistoryStore(this.chat.type, message));
  }

  /** Heights are lower bounds: never more than the bubble gets. */
  private measureFirstScreen(historyResult: LocalHistoryResult | {history: number[]}) {
    const items: (number | MyMessage | AdminLog)[] = (historyResult as LocalHistoryResult).messages || historyResult.history;
    const messages = items.map((item) => (typeof(item) === 'number' ? this.chat.getMessage(item) : item) as Message.message | Message.messageService);
    const {width, height} = this.getScrollableSize();

    const layout = this.getLayoutKey(width);
    const metrics = messageTextMetrics.get(this.getTextMetricsKind());
    const textMetrics = !this.isTextTranslated() && metrics?.layout === layout ? metrics : undefined;
    const accountNumber = getManagersSession(this.chat.managers).accountNumber;
    const getWidgetHeight: GetWidgetHeight | undefined = isWidgetRenderingEnabled() ? (message, media) => {
      return getWidgetHeightAtLeast(media, this.getMessageWidgetKey(message, accountNumber), layout);
    } : undefined;
    const withAlbum = (getHeight: GetHeight): GetHeight => (message, inAlbum) => {
      const groupedId = (message as Message.message)?.grouped_id;
      const album = inAlbum && groupedId ? apiManagerProxy.getMessagesByGroupedId(groupedId) : undefined;
      return getHeight(album?.length ? getAlbumBubbleMessage(album) : message, inAlbum);
    };

    const getHeight = withAlbum((message, inAlbum) => {
      return textMetrics ? estimateBubbleHeight(message, textMetrics, inAlbum, getWidgetHeight) : getBubbleHeightAtLeast(message, inAlbum, getWidgetHeight);
    });

    const {messagesTextSize} = this.chat.appSettings;
    const likelyMetrics = textMetrics ?? {
      font: messagesTextSize + 'px Roboto',
      lineHeight: messagesTextSize * 1.3125,
      lineWidth: Math.min(width, mediaSizes.active.regular.width)
    };
    const guessHeight = withAlbum((message, inAlbum) => guessBubbleHeight(message, likelyMetrics, inAlbum, getWidgetHeight));

    return {items, messages, height, getHeight, guessHeight};
  }

  private getFirstScreen({chatType, peerId, savedPosition, followingUnread, readMaxId, isTarget, isJump, lastMsgFullMid}: {
    chatType: ChatType,
    peerId: PeerId,
    savedPosition?: ChatSavedPosition,
    followingUnread: boolean,
    readMaxId: number,
    isTarget: boolean,
    isJump: boolean,
    lastMsgFullMid: FullMid
  }): FirstScreen | undefined {
    if(chatType !== ChatType.Chat) {
      return;
    } else if(savedPosition?.mids) {
      const {anchor} = savedPosition;
      return anchor && {at: 'position', mid: splitFullMid(anchor.fullMid).mid, top: anchor.top};
    } else if(followingUnread) {
      return {at: 'unread', readMaxId};
    } else if(!isJump) {
      return {at: 'end'};
    } else if(isTarget) {
      const target = splitFullMid(lastMsgFullMid);
      return target.peerId === peerId ? {at: 'message', mid: target.mid} : undefined;
    }
  }

  private placeFirstScreen(messages: (Message.message | Message.messageService)[], firstScreen: FirstScreen, height: number): {index: number, place: FirstScreenPlace} | undefined {
    const top = this.chat.chatPaddingTop[0](), bottom = this.chat.chatPaddingBottom[0]();
    const margin = 4;
    let index: number;
    switch(firstScreen.at) {
      case 'end':
        return {index: 0, place: 'end'};
      case 'message':
        index = messages.findIndex((message) => message?.mid === firstScreen.mid);
        return index === -1 ? undefined : {index, place: {center: top + (height - top - bottom) / 2}};
      case 'unread':
        for(index = messages.length - 1; index >= 0; --index) {
          const message = messages[index];
          const groupedId = (message as Message.message)?.grouped_id;
          const mid = groupedId ? apiManagerProxy.getMidsByGroupedId(groupedId)[0] ?? message.mid : message?.mid;
          if(mid === undefined || mid <= firstScreen.readMaxId || isNeverDrawn(message)) continue;
          const out = isDrawnAsService(message) ? message.pFlags.out : this.chat.isOutMessage(message);
          if(!out) {
            return {index, place: {top: top + margin}};
          }
        }

        return;
      case 'position':
        index = messages.findIndex((message) => message?.mid === firstScreen.mid);
        return index === -1 ? undefined : {index, place: {top: firstScreen.top}};
    }
  }

  /** @param newestMid the last message of the chat, which is shown below the history and is not in it */
  private cutToFirstScreen(historyResult: LocalHistoryResult | {history: number[]}, firstScreen: FirstScreen, newestMid?: number): {
    cut?: {beyond?: LocalHistoryResult | {history: number[]}, hasNewer: boolean, oldestMid: number},
    sight?: RenderSight & {dispose: () => void}
  } {
    const {items, messages, height, getHeight, guessHeight} = this.measureFirstScreen(historyResult);
    const placed = height && items.length ? this.placeFirstScreen(messages, firstScreen, height) : undefined;
    if(!placed) {
      return {};
    }

    const isEnd = (historyResult as LocalHistoryResult).isEnd || {};
    const count = (margin: number) => countFirstScreen(messages, placed.index, placed.place, height, margin, isEnd, getHeight);
    const getItemMid = (item: typeof items[number]) => typeof(item) === 'number' ? item : (item as MyMessage).mid!;
    const mids = items.map(getItemMid);
    const newest = placed.place === 'end' && newestMid && !mids.includes(newestMid) && this.chat.getMessage(newestMid);
    const shown = newest ? [newest as Message.message, ...messages] : messages;
    const paddings = this.chat.chatPaddingTop[0]() + this.chat.chatPaddingBottom[0]();
    const likely = countFirstScreen(shown, placed.index, placed.place, height, -paddings, isEnd, guessHeight);
    const onScreen = new Set(shown.slice(likely.newest, likely.oldest + 1).map((message) => message?.mid));
    const sight = {
      ...this.watchFirstScreenSight(mids, () => count(0)),
      isOnScreen: (mid: number) => onScreen.has(mid)
    };

    const first = count(this.scrollable.onScrollOffset);
    if(first.newest === 0 && first.oldest === items.length - 1) {
      return {sight};
    }

    const beyond = count(height * 2);
    const whole = {...historyResult};
    Object.assign(historyResult, keepRange(whole, first.newest, first.oldest));
    return {
      cut: {
        beyond: beyond.newest === first.newest && beyond.oldest === first.oldest ? undefined : joinHistories(
          keepRange(whole, beyond.newest, first.newest - 1),
          keepRange(whole, first.oldest + 1, beyond.oldest)
        ),
        hasNewer: beyond.newest !== first.newest,
        oldestMid: getItemMid(items[beyond.oldest])
      },
      sight
    };
  }

  private watchFirstScreenSight(mids: number[], countInSight: () => {newest: number, oldest: number}): RenderSight & {dispose: () => void} {
    const counted = new Set(mids);
    let inSight: Set<number>;
    const countSight = () => {
      const {newest, oldest} = countInSight();
      inSight = new Set(mids.slice(newest, oldest + 1));
    };
    const isOutOfSight = (mid: number) => counted.has(mid) && !inSight.has(mid);
    countSight();

    const watchers = new Map<number, () => void>();
    let stopListening: () => void;
    const recount = () => {
      countSight();
      for(const [mid, onOutOfSight] of watchers) {
        if(isOutOfSight(mid)) {
          watchers.delete(mid);
          onOutOfSight();
        }
      }
    };

    return {
      isOutOfSight,
      watch: (mid, onOutOfSight) => {
        watchers.set(mid, onOutOfSight);
        stopListening ??= onWidgetHeightRemembered(throttleWith(queueMicrotask, recount));

        return () => watchers.delete(mid);
      },
      dispose: () => {
        watchers.clear();
        stopListening?.();
      }
    };
  }

  private renderFirstScreen<T extends LocalHistoryResult | {history: number[]}>(
    historyResult: T,
    firstScreen: FirstScreen | undefined,
    render: (historyResult: T, sight?: RenderSight) => Promise<void>,
    newestMid?: number
  ) {
    const {cut, sight} = firstScreen ? this.cutToFirstScreen(historyResult, firstScreen, newestMid) : {};
    const promise = render(historyResult, sight);
    if(sight) promise.finally(sight.dispose).catch(noop);
    let restPromise: Promise<void> | undefined;
    const beyond = cut?.beyond;
    if(beyond) {
      const middleware = this.getMiddleware();
      // after the chat is set and has slid in: what nobody sees yet would hold that up
      restPromise = this.firstScreenRestPromise = promise
      .then(() => this.chat.setPeerPromise)
      .then(() => new Promise<void>((resolve) => fastRaf(() => setTimeout(resolve, 0))))
      .then(() => getHeavyAnimationPromise())
      .then(async() => {
        if(!middleware()) return;
        // it goes from the first screen up: with newer messages in it too, a gap would stand below till the last one
        await this.performHistoryResult(beyond, true, true, OUT_OF_SIGHT, !cut.hasNewer);
        if(!middleware()) return;
        // the browser keeps what is on screen in place as bubbles go in above it: that is no scroll of the user's, which would show the date over the list
        this.scrollable.lastScrollPosition = this.scrollable.scrollPosition;
      }).catch(noop).finally(() => {
        if(this.firstScreenRestPromise === restPromise) {
          this.firstScreenRestPromise = undefined;
        }
      });
    }

    return {promise, restPromise, cut};
  }

  public getScrollAnchor(): ChatSavedPosition['anchor'] {
    const top = this.getTopBubble();
    const fullMid = top && getBubbleFullMid(top.element);
    return fullMid ? {fullMid, top: top.offset} : undefined;
  }

  /** Also prunes offscreen messages. Near the end the default opening position already suffices. */
  public getScrollPosition(): ChatSavedPosition | undefined {
    const {scrollable} = this;
    if(
      (scrollable.loadedAll.bottom && (
        scrollable.getDistanceToEnd() <= 16 ||
        // * left as a message was scrolling in
        (this.scrolledDown && this.isScrollingToEnd()) ||
        !this.isReadingAboveEnd()
      )) ||
      !this.getRenderedLength()
    ) {
      return;
    }

    this.sliceViewport(true);
    return {
      mids: this.getRenderedHistory('desc', true, false).map((fullMid) => splitFullMid(fullMid).mid),
      top: scrollable.scrollPosition,
      anchor: this.getScrollAnchor()
    };
  }

  private isScrollingToEnd() {
    const {scrollingToBubble} = this;
    return !!scrollingToBubble && (
      scrollingToBubble === this.getLastBubble() ||
      scrollingToBubble === this.chatInner ||
      scrollingToBubble === this.agentAnswerRoom
    );
  }

  private isReadingAboveEnd() {
    const {visible, invisibleBottom} = this.getViewportSlice();
    if(invisibleBottom.length) return true;
    const last = visible[visible.length - 1];
    return !!last && last.rect.bottom - this.chat.bubblesViewport.getBoundingClientRect().bottom > 16;
  }

  private getTextMetricsKind() {
    return this.chat.isBroadcast ? 'channel' : 'chat';
  }

  // a translation shown in place of the text is not the text the model measures: such a chat counts by the lowest a bubble can be
  private isTextTranslated() {
    return !!(this.chat.appState.translatedPeers[this.peerId] || this.chat.peerTranslation.enabled());
  }

  private getLayoutKey(width: number) {
    return width + '_' + this.chat.appSettings.messagesTextSize;
  }

  private getScrollableSize() {
    return this.scrollableSize ?? {
      width: this.scrollable.container.clientWidth,
      height: this.scrollable.container.clientHeight
    };
  }

  private rememberLayout() {
    const width = this.scrollableSize?.width;
    if(!width || this.isTextTranslated()) {
      return;
    }

    const layout = this.getLayoutKey(width);
    const kind = this.getTextMetricsKind();
    const known = messageTextMetrics.get(kind);
    let metrics: MessageTextMetrics | undefined = known?.layout === layout ? known : undefined;
    for(const bubble of this.chatInner.querySelectorAll<HTMLElement>('.bubbles-date-group .bubble[data-mid]:not(.is-date)')) {
      const element = bubble.querySelector<HTMLElement>('.message');
      if(!element) continue;
      const message = this.chat.getMessage(+bubble.dataset.mid!) as Message.message;
      if(
        !message?.message ||
        message.entities?.some((entity) => entity._ === 'messageEntityBlockquote' || entity._ === 'messageEntityPre') ||
        bubble.matches('.photo, .video, .has-webpage, .poll-message, .is-album, .sticker, .round, .emoji-big') ||
        bubble.querySelector('.attachment, .document-container, .reply-summary')
      ) {
        continue;
      }

      const lineWidth = element.clientWidth;
      if(metrics && lineWidth <= metrics.lineWidth) {
        continue;
      }

      const style = getComputedStyle(element);
      const font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(' ');
      const lineHeight = parseFloat(style.lineHeight);
      // Only learn the maximum width from natural wrapping. Explicit line breaks can occur in narrower bubbles.
      // * by a tenth more: a line that only just fits may measure a little wider on a canvas
      if(lineHeight && message.message.split('\n').some((paragraph) => measureTextWidth(paragraph, font) > lineWidth * 1.1)) {
        metrics = {font, lineHeight, lineWidth};
      }
    }

    if(metrics && metrics !== known) {
      messageTextMetrics.set(kind, {...metrics, layout});
    }
  }

  public createScrollSaver(reverse = true) {
    const scrollSaver = new ScrollSaver(
      this.scrollable,
      '.bubble:not(.is-date):not(.is-sponsored):not(.botforum-new-topic-bubble)',
      reverse
    );
    return scrollSaver;
  }

  private getTopBubble(): {element: HTMLElement, offset: number} | undefined {
    const container = this.scrollable.container;
    const cTop = container.getBoundingClientRect().top;
    const bubbles = container.querySelectorAll<HTMLElement>('.bubble:not(.is-date):not(.is-sponsored):not(.botforum-new-topic-bubble)');
    for(const bubble of bubbles) {
      const rect = bubble.getBoundingClientRect();
      if(rect.bottom > cTop + 1) {
        return {element: bubble, offset: rect.top - cTop};
      }
    }
  }

  private pinBubble(element: HTMLElement, offset: number) {
    const scrollable = this.scrollable;
    const delta = element.getBoundingClientRect().top - scrollable.container.getBoundingClientRect().top - offset;
    if(Math.abs(delta) > 0.5) {
      scrollable.setScrollPositionSilently(scrollable.scrollPosition + delta);
    }
  }

  private saveReflowScroll = () => {
    const scrollable = this.scrollable;
    if(!scrollable) return;
    this.reflowWasAtEnd = scrollable.isScrolledToEnd;
    this.reflowAnchor = undefined;
    // * a chat whose history was not at hand is measured before its list is in the page, and has no width then
    this.reflowAnchorWidth = this.chatInner.offsetWidth;
    this.reflowWasWidth ||= this.reflowAnchorWidth;
    if(this.reflowWasAtEnd) return;
    this.reflowAnchor = this.getTopBubble();
  };

  private restoreReflowScroll = () => {
    const scrollable = this.scrollable;
    if(!scrollable) return;
    if(this.reflowWasAtEnd) {
      scrollable.setScrollPositionSilently(scrollable.scrollSize);
      return;
    }
    const anchor = this.reflowAnchor;
    if(!anchor?.element.isConnected) return;
    this.pinBubble(anchor.element, anchor.offset);
  };

  private unreadedObserverCallback = (entry: IntersectionObserverEntry) => {
    if(entry.isIntersecting) {
      const target = entry.target as HTMLElement;
      const mid = this.unreaded.get(target);
      if(mid !== undefined) {
        this.onUnreadedInViewport('history', target, mid);
      }
    }
  };

  private unreadedContentObserverCallback = (entry: IntersectionObserverEntry) => {
    if(entry.isIntersecting) {
      const target = entry.target as HTMLElement;
      const mid = this.unreadedContent.get(target);
      if(mid !== undefined) {
        this.onUnreadedInViewport('content', target, mid);
      }
    }
  };

  private viewsObserverCallback = (entry: IntersectionObserverEntry) => {
    if(entry.isIntersecting && !this.chat.isCovered) {
      this.observer.unobserve(entry.target, this.viewsObserverCallback);
      this.onViewed(entry.target as HTMLElement);
    }
  };

  private onViewed(target: HTMLElement) {
    if(this.chat.isPreview) return;

    const fullMid = getBubbleFullMid(findUpClassName(target, 'bubble'));
    if(!fullMid) return;

    if(this.sponsoredMessagesMids.includes(fullMid)) {
      const {mid} = splitFullMid(fullMid);
      const msg = this.sponsoredMessages.find((msg) => msg.mid === mid);
      const sponsoredMessage = (msg as Message.message)?.sponsoredMessage;

      if(sponsoredMessage && !sponsoredMessage.viewed) {
        sponsoredMessage.viewed = true;
        this.managers.appMessagesManager.viewSponsoredMessage(sponsoredMessage.random_id).catch(() => {
          sponsoredMessage.viewed = false;
        });
      }

      return;
    }

    this.viewsMids.add(fullMid);
    this.scheduleViewCounters();
  }

  private guestChatHintShown = false;

  private guestChatHintObserverCallback = (entry: IntersectionObserverEntry) => {
    if(!entry.isIntersecting) {
      return;
    }

    const bubble = entry.target as HTMLElement;

    if(this.chat.isPreview || this.guestChatHintShown) {
      this.observer.unobserve(bubble, this.guestChatHintObserverCallback);
      return;
    }

    const shownTimes = this.chat.appSettings.seenTooltips.guestBotPrivacy || 0;
    if(shownTimes >= 2) {
      this.observer.unobserve(bubble, this.guestChatHintObserverCallback);
      return;
    }

    const nameNode = bubble.querySelector<HTMLElement>('.name .peer-title');
    const anchor = nameNode?.offsetParent ? nameNode : bubble;

    // the observer fires on any pixel of the bubble, even while the name is under the topbar or below the fold: wait until the name has cleared the topbar; the counter is not spent until the hint is shown
    const scrollRect = this.scrollable.container.getBoundingClientRect();
    const topbarBottom = this.chat.topbar?.container.getBoundingClientRect().bottom ?? scrollRect.top;
    const visibleTop = Math.max(scrollRect.top, topbarBottom);
    const anchorRect = anchor.getBoundingClientRect();
    const roomForTooltip = 48;
    if(anchorRect.top - roomForTooltip < visibleTop || anchorRect.top > scrollRect.bottom) {
      return;
    }

    this.observer.unobserve(bubble, this.guestChatHintObserverCallback);
    this.guestChatHintShown = true;
    setAppSettings('seenTooltips', 'guestBotPrivacy', shownTimes + 1);

    showTooltip({
      element: anchor,
      container: bubble,
      mountOn: bubble,
      absolute: true,
      vertical: 'top',
      textElement: i18n('BotCantReadChatTooltip'),
      paddingX: 8,
      auto: true,
      useOverlay: false
    });
  };

  private setupReadMetrics() {
    this.readMetricsTracker = new ReadMetricsTracker(({peerId, metric}) => {
      this.managers.appMessagesManager.reportReadMetrics(peerId, metric);
    });

    const updateScreenActive = () => {
      this.readMetricsTracker.setScreenActive(this.chat.appImManager.chat === this.chat && !overlayCounter.isOverlayActive);
      this.feedActions.setInFront(this.readMetricsTracker.active);
    };
    updateScreenActive();

    let awaySince = 0;
    const updateAppActive = () => {
      const active = !getAppWindow().document.hidden && getAppWindow().document.hasFocus();
      if(!active) {
        awaySince ||= Date.now();
      } else if(awaySince) {
        if(Date.now() - awaySince > NEWS_VISIT_AWAY_LIMIT) this.chat.newsVisit = undefined;
        awaySince = 0;
      }
      this.readMetricsTracker.setAppActive(active);
      this.feedActions.setInFront(this.readMetricsTracker.active);
    };
    updateAppActive();

    this.listenerSetter.add(document)('visibilitychange', updateAppActive);
    this.listenerSetter.add(window)('blur', updateAppActive);
    this.listenerSetter.add(window)('focus', updateAppActive);
    this.listenerSetter.add(this.chat.appImManager)('chat_changing', updateScreenActive);
    this.listenerSetter.add(overlayCounter)('change', updateScreenActive);

    const activityEvents: (keyof HTMLElementEventMap)[] = ['pointermove', 'pointerdown', 'touchstart', 'touchmove', 'wheel', 'keydown'];
    activityEvents.forEach((event) => {
      this.listenerSetter.add(this.chat.container)(event, this.registerReadMetricsActivity, {passive: true});
    });
  }

  private registerReadMetricsActivity = createReadMetricsActivity(() => this.readMetricsTracker);

  private get feedSink(): ChatFeedSink {
    return this.chat.feedSink ?? this.feedActions;
  }

  /** Media of `message` opened in a part of its bubble with a way of its own (a rich message's block). */
  public openFeedMedia(message: Message.message, kind: FeedMediaKind, timing: FeedOpenTiming) {
    this.feedSink?.openMedia(message, kind, timing);
  }

  // A voice message, a round or a track played by a press on it here is an open, timed by its listening (tdesktop).
  private setupFeedPlays() {
    this.listenerSetter.add(appMediaPlaybackController)('play', (details) => {
      const kind = takePlayPress(this, details) && getFeedMediaKind(details.doc);
      if(kind) this.feedSink?.openMedia(details.message, kind, 'played', {media: details.media});
    });
  }

  private readMetricsObserverCallback = (entry: IntersectionObserverEntry) => {
    const bubble = entry.target as HTMLElement;
    if(entry.isIntersecting) {
      if(!this.readMetricsBubbles.has(bubble)) {
        const fullMid = getBubbleFullMid(bubble);
        if(!fullMid) {
          return;
        }

        this.readMetricsBubbles.set(bubble, splitFullMid(fullMid).mid);
      }
    } else {
      this.readMetricsBubbles.delete(bubble);
    }

    this.scheduleReadMetricsBatch();
  };

  public scheduleReadMetricsBatch() {
    if(this.updateReadMetricsBatchScheduled || !this.readMetricsTracker) {
      return;
    }

    this.updateReadMetricsBatchScheduled = true;
    fastRaf(() => {
      this.updateReadMetricsBatchScheduled = false;
      this.updateReadMetricsBatch();
    });
  }

  private updateReadMetricsBatch() {
    const tracker = this.readMetricsTracker;
    if(!tracker || !this.scrollable) {
      return;
    }

    const rect = this.scrollable.container.getBoundingClientRect();
    const visit = this.chat.newsVisit;
    tracker.startBatch(this.peerId, rect.top, rect.bottom);
    this.readMetricsBubbles.forEach((mid, bubble) => {
      if(!bubble.isConnected) {
        return;
      }

      const bubbleRect = bubble.getBoundingClientRect();
      if(bubbleRect.bottom <= rect.top || bubbleRect.top >= rect.bottom) {
        return;
      }

      tracker.push(mid, bubbleRect.top, bubbleRect.height, visit && {
        attribution: {surface: 'channel', ...getNewsVisitAttribution(visit, mid)}
      });
    });
    tracker.endBatch();
  }

  private _stickerEffectObserverCallback = (entry: IntersectionObserverEntry, callback: IntersectionCallback, selector: string) => {
    if(entry.isIntersecting) {
      this.observer.unobserve(entry.target, callback);

      const bubble = entry.target as HTMLElement;
      const landed = this.sendFlights.whenLanded(bubble);
      const attachmentDiv = landed ? undefined : bubble.querySelector<HTMLElement>(selector);
      Promise.all([getHeavyAnimationPromise(), landed]).then(() => {
        const element = landed ? bubble.querySelector<HTMLElement>(selector) : attachmentDiv;
        if(element && isInDOM(element)) {
          simulateClickEvent(element);
        }
      });
    }
  };

  private stickerEffectObserverCallback = (entry: IntersectionObserverEntry) => {
    this._stickerEffectObserverCallback(entry, this.stickerEffectObserverCallback, '.attachment');
  };

  private messageEffectObserverCallback = (entry: IntersectionObserverEntry) => {
    this._stickerEffectObserverCallback(entry, this.messageEffectObserverCallback, '.bubble-name-time .time-effect, .time-inner .time-effect');
  };

  private createResizeObserver() {
    if(!('ResizeObserver' in window) || this.resizeObserver) {
      return;
    }

    const container = this.scrollable.container;
    let wasHeight = 0, wasInnerWidth = 0;
    let resizing = false;
    let skip = false;
    let scrolled = 0;
    let part = 0;
    let rAF = 0;

    const onResizeEnd = () => {
      const height = container.offsetHeight;
      const isScrolledDown = this.scrollable.isScrolledToEnd;
      if(height !== wasHeight && (!skip || !isScrolledDown)) { // * fix opening keyboard while ESG is active, offsetHeight will change right between 'start' and this first frame
        part += wasHeight - height;
      }

      if(part) {
        this.scrollable.setScrollPositionSilently(this.scrollable.scrollPosition + Math.round(part));
      }

      wasHeight = height;
      scrolled = 0;
      rAF = 0;
      part = 0;
      resizing = false;
      skip = false;

      this.scheduleReadMetricsBatch();
    };

    const setEndRAF = (single: boolean) => {
      if(rAF) window.cancelAnimationFrame(rAF);
      rAF = window.requestAnimationFrame(single ? onResizeEnd : () => {
        rAF = window.requestAnimationFrame(onResizeEnd);
      });
    };

    const processEntries: ResizeObserverCallback = (entries) => {
      const {width: containerWidth, height: containerHeight} = entries[0].contentRect;
      this.scrollableSize = {width: containerWidth, height: containerHeight};
      this.updateAgentAnswerRoom();
      const innerWidth = this.chatInner.offsetWidth;
      const isRewrapped = innerWidth !== (wasInnerWidth || this.reflowAnchorWidth || innerWidth);
      wasInnerWidth = innerWidth;

      if(skip) {
        setEndRAF(false);
        return;
      }

      const entry = entries[0];
      const height = entry.contentRect.height;

      if(!wasHeight) {
        wasHeight = height;
        return;
      }

      // * turned or resized both ways: the re-pin by the same width has put the place back for the new height as well
      if(isRewrapped) {
        wasHeight = height;
        part = 0;
        return;
      }

      const realDiff = wasHeight - height;
      let diff = realDiff + part;
      const _part = diff % 1;
      diff -= _part;

      if(!resizing) {
        resizing = true;

        if(realDiff < 0 && this.scrollable.isScrolledToEnd) {
          part = -realDiff;

          skip = true;
          setEndRAF(false);
          return;
        }
      }

      scrolled += diff;

      if(diff) {
        const needScrollTop = this.scrollable.scrollPosition + diff;
        this.scrollable.setScrollPositionSilently(needScrollTop);
      }

      setEndRAF(false);

      part = _part;
      wasHeight = height;
    };

    const resizeObserver = this.resizeObserver = new ResizeObserver(processEntries);
    resizeObserver.observe(container);
  }

  private destroyResizeObserver() {
    const resizeObserver = this.resizeObserver;
    if(!resizeObserver) {
      return;
    }

    resizeObserver.disconnect();
    this.resizeObserver = undefined;
  }

  private updateMessageReply = async(options: {
    peerId: PeerId,
    mids?: number[],
    ids?: number[]
  }) => {
    const middleware = this.getMiddleware();
    await getHeavyAnimationPromise();
    if(!middleware()) return;

    const callbacks: (() => Promise<any>)[] = [];

    const peerId = options.peerId;
    const ids = options.mids || options.ids;
    if(!ids) return;
    const needUpdate = this.needUpdate;
    const property: keyof typeof needUpdate[0] = options.mids ? 'replyMid' : 'replyStoryId';
    const promises = ids.map((id) => {
      const filtered: typeof needUpdate[0][] = [];
      forEachReverse(needUpdate, (obj, idx) => {
        if(obj[property] === id && (obj.replyToPeerId === peerId || !peerId)) {
          filtered.push(obj);
        }
      });

      const promises = filtered.map(async({peerId, mid, replyMid, replyToPeerId, logId}) => {
        const fullMid = makeFullMid(peerId, mid);
        const logFullMid = logId ? makeFullMid(peerId, +logId) : undefined;
        const bubble = this.getBubble(fullMid) || (logFullMid && this.getBubble(logFullMid));
        if(!bubble) return;

        const [message, originalMessage] = await Promise.all([
          this.chat.getMessage(fullMid) as Message.message,
          replyMid && this.managers.appMessagesManager.getMessageByPeer(replyToPeerId, replyMid) as Promise<Message.message>
        ]);

        callbacks.push(async() => {
          const promise = MessageRender.setReply({
            chat: this.chat,
            bubble,
            message,
            logId,
            middleware: bubble.middlewareHelper!.get(),
            lazyLoadQueue: this.lazyLoadQueue,
            needUpdate: this.needUpdate,
            isStandaloneMedia: bubble.classList.contains('just-media'),
            isOut: bubble.classList.contains('is-out'),
            fromUpdate: true,
            swap: (callback) => this.modifyBubble(callback, bubble, 'meta')
          });

          if(!originalMessage) {
            return promise;
          }

          await promise;

          const maxMediaTimestamp = getMediaDurationFromMessage(originalMessage);
          const timestamps = bubble.querySelectorAll<HTMLAnchorElement>('.timestamp');
          if(maxMediaTimestamp) {
            timestamps.forEach((timestamp) => {
              const value = +timestamp.dataset.timestamp!;
              if(value < maxMediaTimestamp) {
                timestamp.classList.remove('is-disabled');
              } else {
                timestamp.removeAttribute('href');
              }
            });
          }
        });
      });

      return Promise.all(promises);
    });

    await Promise.all(promises);
    if(!middleware() || !callbacks.length) return;

    await Promise.all(callbacks.map((callback) => callback()));
  };

  private onBubblesMouseMove = async(e: MouseEvent) => {
    if(this.hoverReactionsMenu?.isOpen()) {
      return;
    }

    const content = findUpClassName(e.target, 'bubble-content');
    if(!(
      this.chat.type !== ChatType.Scheduled &&
      this.chat.type !== ChatType.Welcome &&
      this.chat.type !== ChatType.Static &&
      content &&
      !this.chat.selection.isSelecting &&
      !findUpClassName(e.target, 'service') &&
      !findUpClassName(e.target, 'bubble-beside-button') &&
      this.peerId !== rootScope.myId
    )) {
      this.unhoverPrevious();
      return;
    }

    const bubble = findUpClassName(content, 'bubble');
    if(!this.chat.selection.canSelectBubble(bubble)) {
      this.unhoverPrevious();
      return;
    }

    let {hoverBubble, hoverReaction} = this;
    if(bubble === hoverBubble) {
      return;
    }

    this.unhoverPrevious();

    hoverBubble = this.hoverBubble = bubble;
    hoverReaction = this.hoverReaction;
    if(hoverReaction) {
      if(hoverReaction.dataset.loaded) {
        this.setHoverVisible(hoverReaction, true);
      }

      return;
    }

    // A native button takes focus on click and changes its box, so use one only when the keyboard layer needs it.
    hoverReaction = this.hoverReaction = Button('bubble-hover-reaction', {noRipple: true, ariaLabel: 'DoubleTapSetting', asDiv: !Modes.a11y});
    const middlewareHelper = hoverReaction.middlewareHelper = (bubble.middlewareHelper?.get() ?? this.getMiddleware()).create();
    const middleware = middlewareHelper.get(() => this.hoverReaction === hoverReaction);

    const stickerWrapper = document.createElement('div');
    stickerWrapper.classList.add('bubble-hover-reaction-sticker');
    hoverReaction.append(stickerWrapper);

    content.append(hoverReaction);

    const fullMid = getBubbleFullMid(bubble);
    const bubbleMessage = fullMid ? this.chat.getMessage(fullMid) : undefined;
    if(bubbleMessage?._ !== 'message' || isEphemeralMessage(bubbleMessage)) {
      this.unhoverPrevious();
      return;
    }

    Promise.all([
      getQuickReaction(this.managers, bubbleMessage),
      apiManagerProxy.getAvailableReactions(),
      pause(400)
    ]).then(async([quickReaction, availableReactions]) => {
      if(!quickReaction) {
        hoverReaction.remove();
        return;
      }

      const {message, reaction} = quickReaction;

      const availableReaction = reaction._ === 'reactionEmoji' ? availableReactions.find((r) => r.reaction === reaction.emoticon) : undefined;
      const doc = availableReaction?.select_animation ?? await this.managers.appEmojiManager.getCustomEmojiDocument((reaction as Reaction.reactionCustomEmoji).document_id);
      if(!middleware() || !doc) {
        return;
      }
      hoverReaction.setAttribute('aria-label', availableReaction?.title || doc?.stickerEmojiRaw || I18n.format('DoubleTapSetting', true));
      stickerWrapper.setAttribute('aria-hidden', 'true');

      wrapSticker({
        div: stickerWrapper,
        doc,
        width: 18,
        height: 18,
        needUpscale: true,
        middleware,
        group: this.chat.animationGroup,
        withThumb: false,
        needFadeIn: false
      }).then(({render}) => render).then((player) => {
        assumeType<LottiePlayer>(player);

        const onFirstFrame = () => {
          if(!middleware()) {
            return;
          }

          hoverReaction.dataset.loaded = '1';
          this.setHoverVisible(hoverReaction, true);
        };

        if(Array.isArray(player)) {
          onFirstFrame();
        } else {
          player.addEventListener('firstFrame', onFirstFrame, {once: true});
        }

        attachClickEvent(hoverReaction, (e) => {
          cancelEvent(e);

          stashFlightSource(reaction, hoverReaction);
          holdReactionFlight({reaction, source: hoverReaction, message, scrollable: this.scrollable.container});
          this.chat.sendReaction({
            message: message as Message.message,
            reaction
          });
          this.unhoverPrevious();
        }, {listenerSetter: this.listenerSetter});

        if(middleware()) {
          this.hoverReactionsMenu = attachHoverReactionsMenu({
            chat: this.chat,
            message,
            button: hoverReaction,
            middleware,
            onLeave: this.unhoverPrevious
          });
        }
      }, noop);
    });
  };

  public setReactionsHoverListeners() {
    this.listenerSetter.add(contextMenuController)('toggle', this.unhoverPrevious);
    this.listenerSetter.add(overlayCounter)('change', this.unhoverPrevious);
    this.listenerSetter.add(this.chat.selection)('toggle', this.unhoverPrevious);
    this.listenerSetter.add(this.container)('mousemove', this.onBubblesMouseMove);
  }

  private setHoverVisible(hoverReaction: HTMLElement, visible: boolean) {
    if(hoverReaction.parentElement) {
      hoverReaction.parentElement.classList.toggle('hover-reaction-visible', visible);
    }

    SetTransition({
      element: hoverReaction,
      className: 'is-visible',
      forwards: visible,
      duration: 200,
      onTransitionEnd: visible ? undefined : () => {
        hoverReaction.remove();
        hoverReaction.middlewareHelper?.destroy();
      },
      useRafs: visible ? 2 : 0
    });
  }

  private unhoverPrevious = () => {
    const {hoverBubble, hoverReaction} = this;
    this.hoverReactionsMenu?.close();
    this.hoverReactionsMenu = undefined;
    if(hoverBubble) {
      if(hoverReaction) {
        this.setHoverVisible(hoverReaction, false);
      }
      this.hoverBubble =
        this.hoverReaction =
        undefined;
    }
  };

  public setStickyDateManually() {
  }

  public getRenderedLength() {
    return this.getRenderedHistory().length;
  }

  private onUnreadedInViewport(type: 'history' | 'content', target: HTMLElement, mid: number) {
    if(this.chat.isCovered || overlayCounter.isDarkOverlayActive) return;
    const history = type === 'history';
    (history ? this.unreadedSeen : this.unreadedContentSeen).add(mid);
    this.observer.unobserve(target, history ? this.unreadedObserverCallback : this.unreadedContentObserverCallback);
    this.readUnreaded(type);
  }

  private isUnreadedChatChanged() {
    const {unreadedChat, chat} = this;
    return unreadedChat && !isSameChatTarget(unreadedChat, chat);
  }

  private readUnreaded(type: 'history' | 'content') {
    if(this.chat.isPreview) return;
    const readPromiseKey = type === 'history' ? 'readPromise' : 'readContentPromise';
    if(this[readPromiseKey]) return;

    const unreadedSeenKey = type === 'history' ? 'unreadedSeen' : 'unreadedContentSeen';

    const middleware = this.getMiddleware();
    const readPromise: Promise<void> = idleController.getFocusPromise().then(async() => {
      if(!middleware() || this.isUnreadedChatChanged()) return;
      if(this.chat.isMainChat && this.chat.appImManager.chat !== this.chat) {
        // A notification can put another chat on top while we wait. Check the original targets again on Back.
        const unreaded = type === 'history' ? this.unreaded : this.unreadedContent;
        for(const [target, mid] of unreaded) {
          if(this[unreadedSeenKey].has(mid)) this.setUnreadObserver(type, target, mid);
        }
        this[unreadedSeenKey].clear();
        this[readPromiseKey] = undefined;
        return;
      }

      const {peerId, threadId, monoforumThreadId} = this.chat;

      let callback: () => Promise<any>;
      if(type === 'history') {
        this.firstAwayFullMid = undefined;
        let maxId = Math.max(...Array.from(this[unreadedSeenKey]));

        if(this.scrollable.loadedAll.bottom) {
          const rendered = this.getRenderedHistory('desc', true);
          const bubblesMaxId = rendered.length ? splitFullMid(rendered[0]).mid : -1;
          if(maxId >= bubblesMaxId) {
            maxId = Math.max(this.chat.getHistoryMaxId() || 0, maxId);
            if(!middleware()) return;
          } else if(rendered.every((fullMid) => splitFullMid(fullMid).mid <= maxId || this.chat.getMessage(fullMid)?.pFlags?.out)) {
            // * own messages under the last one that came are read with it; one that came since and is not rendered yet is not
            maxId = bubblesMaxId;
          }
        }

        this.unreaded.forEach((mid, target) => {
          if(mid <= maxId) {
            this.observer.unobserve(target, this.unreadedObserverCallback);
            this.unreaded.delete(target);
          }
        });

        if(DEBUG) {
          this.log('will readHistory by maxId:', maxId);
        }

        callback = () => this.managers.appMessagesManager.readHistory({peerId, maxId, threadId, monoforumThreadId});
      } else {
        for(const [target, mid] of this.unreadedContent) {
          if(this.unreadedContentSeen.has(mid)) this.unreadedContent.delete(target);
        }
        // * by the message's own chat: a supergroup shows those of the group it came from, which has ids of its own
        const readContents = new Map<PeerId, number[]>();
        for(const mid of this.unreadedContentSeen) {
          const message = this.chat.getMessage(mid);
          const seen = message ? this.getMidsReadOnSight(message) : [];
          if(seen.length) {
            const mids = readContents.get(message!.peerId!);
            if(mids) mids.push(...seen);
            else readContents.set(message!.peerId!, seen);
          }
        }

        if(DEBUG) {
          this.log('will readMessages', readContents);
        }

        callback = () => Promise.all([...readContents].map(([peerId, mids]) => this.managers.appMessagesManager.readMessages(peerId, mids)));
      }

      this[unreadedSeenKey].clear();

      const promise = callback();

      return promise.catch((err: any) => {
        this.log.error('read err:', type, err);
        callback();
      }).finally(() => {
        if(!middleware()) return;
        this[readPromiseKey] = undefined;

        if(this[unreadedSeenKey].size) {
          this.readUnreaded(type);
        }
      });
    }).catch((err) => {
      // a throw before the read went out must not keep this chat's reads latched: the next message seen tries again, not at once, which would throw the same way
      this.log.error('read unreaded err:', type, err);
      if(middleware() && this[readPromiseKey] === readPromise) {
        this[readPromiseKey] = undefined;
      }
    });
    this[readPromiseKey] = readPromise;
  }

  /** One form a message until it ends: nothing comes back for a press that finds it open */
  private async openPaymentForm(message: Message.message, isReceipt: boolean, paidMedia?: MessageMedia.messageMediaPaidMedia) {
    const key = makeFullMid(message);
    if(this.paymentForms.has(key)) return;

    try {
      const opening = this.managers.appPaymentsManager.getInputInvoiceByPeerId(message.peerId!, message.mid!).then((inputInvoice) => {
        return createPaymentPopup({message, inputInvoice, isReceipt, paidMedia});
      });

      this.paymentForms.set(key, opening);
      return await forgetSettledRequest(this.paymentForms, key, opening, opening.then(paymentFinished));
    } catch(err) {
      toastPaymentError(err as ApiError, 'payment form error', this.managers);
    }
  }

  public onBubblesClick = async(e: Event) => {
    if(this.chat.isPreview) return;
    let target = e.target as HTMLElement;
    let bubble: HTMLElement | null = null, bubbleFullMid: FullMid | undefined;
    try {
      bubble = findUpClassName(target, 'bubble');
      if(bubble) {
        bubbleFullMid = getBubbleFullMid(bubble);
      }
    } catch(err) {}

    const stack = this.chat.appImManager.getStackFromElement(target);
    const additionalSetPeerProps: Partial<ChatSetInnerPeerOptions> = {stack};

    if(!bubble && !this.chat.selection.isSelecting) {
      const avatar = findUpClassName(target, 'user-avatar');
      if(!avatar?.dataset.peerId) {
        return;
      }

      const peerId = avatar.dataset.peerId.toPeerId();
      if(peerId === NULL_PEER_ID) {
        toastNew({langPackKey: 'HidAccount'});
      } else if((apiManagerProxy.getPeer(peerId) as MTChat.channel)?.pFlags?.broadcast) {
        this.chat.appImManager.setInnerPeer({...additionalSetPeerProps, peerId});
      } else {
        void hotReloadGuard.showPeerProfilePopup({peerId, stack});
      }
      return;
    }

    if(!bubble) {
      return;
    }

    if(bubble.classList.contains('is-date') && findUpClassName(target, 'bubble-content')) {
      // * the calendar goes through the history, which pinned and scheduled messages are not a list of
      if(!this.chat.container.classList.contains('can-click-date')) {
        return;
      }

      if(bubble.classList.contains('is-fake')) {
        bubble = bubble.previousElementSibling as HTMLElement;
      }

      if(bubble.classList.contains('is-sticky') && !this.chatInner.classList.contains('is-scrolling')) {
        return;
      }

      for(const timestamp in this.dateMessages) {
        const d = this.dateMessages[timestamp];
        if(d.div === bubble) {
          const {type, savedReaction, peerId, threadId, monoforumThreadId} = this.chat;
          // * the days are cleared in the whole history, so only a list showing all of it offers that
          const canDeleteDays = type === ChatType.Chat && !savedReaction?.length &&
            peerId.isUser() && !threadId && !monoforumThreadId;
          showDatePickerPopup({
            initDate: new Date(+timestamp),
            onPick: this.onDatePick,
            peerId,
            threadId: this.chat.type === ChatType.Saved ? threadId : monoforumThreadId,
            canMultiSelect: canDeleteDays,
            multiSelectAction: canDeleteDays ? {
              langKey: 'Calendar.ClearHistory',
              isDanger: true,
              callback: (fromTs, toTs) => clearHistoryDaysWithConfirmation({
                peerId,
                managers: this.managers,
                minDate: fromTs,
                maxDate: toTs
              })
            } : undefined
          });
          break;
        }
      }

      return;
    }

    const widgetNetwork = findUpClassName(target, 'time-widget-network');
    if(widgetNetwork) {
      showTooltip({
        element: widgetNetwork,
        container: this.keepsNoList ? findUpClassName(widgetNetwork, 'bubbles-inner') : this.container,
        vertical: 'top',
        textElement: i18n('Widget.NetworkMarker')
      });
      return;
    }

    const timeEffect = findUpClassName(target, 'time-effect');
    if(timeEffect) {
      fireMessageEffectByBubble({timeEffect, bubble, e, scrollable: this.scrollable});
      return;
    }

    if(!IS_TOUCH_SUPPORTED && findUpClassName(target, 'time')) {
      this.chat.selection.toggleByElement(bubble);
      return;
    }

    const attachmentDiv = findUpClassName(target, 'attachment') as HTMLElement;
    if(
      bubble &&
      bubble.dataset.dice &&
      attachmentDiv
    ) {
      const canSend = await this.chat.canSend('send_stickers');
      const emoticon = bubble.dataset.dice;
      setTimeout(() => {
        const {close} = showTooltip({
          element: attachmentDiv,
          container: this.container,
          vertical: 'top',
          textElement: i18n(
            canSend ? 'Dice.Tooltip' : 'Dice.Tooltip.CantSend',
            canSend ? [
              wrapEmojiText(emoticon),
              anchorCallback(async() => {
                close();
                const sendingParams = await this.chat.input.takeSendingParams();
                if(sendingParams) this.managers.appMessagesManager.sendText({...sendingParams, text: emoticon});
              })
            ] : [wrapEmojiText(emoticon)]
          ),
          auto: true
        });
      }, 0);
      return;
    }

    // ! Trusted - due to audio autoclick
    if(this.chat.selection.isSelecting && e.isTrusted) {
      if(bubble.classList.contains('service') && bubbleFullMid === undefined) {
        return;
      }

      const element = findUpClassName(target, 'grouped-item') || bubble;
      this.chat.selection.cancelElementClick(e, element);

      if(IS_TOUCH_SUPPORTED && this.chat.selection.selectedText) {
        this.chat.selection.selectedText = undefined;
        return;
      }

      this.chat.selection.toggleByElement(element);
      return;
    }

    const callDiv: HTMLElement = findUpClassName(target, 'bubble-call');
    if(callDiv) {
      const conferenceMsgId = +(callDiv.dataset.conferenceMsgId ?? 0);
      if(conferenceMsgId) {
        // as tdesktop: the conference is resolved from its invite on any click; `joinConference` owns the support gate, the confirmation and the dead-link toast
        this.chat.appImManager.joinConference({
          _: 'inputGroupCallInviteMessage',
          msg_id: conferenceMsgId
        }, {
          inviterPeerId: bubbleFullMid ? this.chat.getMessage(bubbleFullMid)?.fromId : undefined
        }).catch(noop);
      } else {
        this.chat.appImManager.callUser(this.peerId.toUserId(), callDiv.dataset.type as any);
      }

      return;
    }

    const buyButton: HTMLElement = findUpClassName(target, 'is-buy');
    if(buyButton) {
      cancelEvent(e);

      const message = bubbleFullMid ? this.chat.getMessage(bubbleFullMid) : undefined;
      if(!message) {
        return;
      }

      if(refuseScheduledAction(message as Message.message)) return;

      const media = (message as Message.message).media;
      const paidMedia = media?._ === 'messageMediaPaidMedia' ? media : undefined;

      const popup = await this.openPaymentForm(message as Message.message, buyButton.classList.contains('is-receipt'), paidMedia);
      if(popup && paidMedia) {
        popup.addEventListener('finish', async(result) => {
          if(result === 'paid') {
            showChatToast({
              icon: 'cash_circle',
              title: i18n('StarsMediaPurchaseCompleted'),
              textElement: i18n('StarsMediaPurchaseCompletedInfo', [
                paidMedia.stars_amount,
                await wrapPeerTitle({peerId: (message as Message.message).fwdFromId || message.peerId!})
              ]),
              duration: 5000
            });
          }
        });
      }
      return;
    }

    const mediaSpoiler: HTMLElement = findUpClassName(target, MEDIA_SPOILER_CLASS);
    if(mediaSpoiler) {
      onMediaSpoilerClick({
        event: e,
        mediaSpoiler
      });
      // * one in a web page's preview lies inside its link, which the click after a touch would follow
      if(findUpClassName(mediaSpoiler, 'webpage')) {
        cancelWebPageLink(e);
      }

      return;
    }

    const reactionElement = findUpTag(target, 'REACTION-ELEMENT') as ReactionElement;
    if(reactionElement) {
      if(findUpClassName(target, 'tooltip')) {
        return;
      }

      cancelEvent(e);
      if(reactionElement.classList.contains('is-inactive')) {
        return;
      }

      const reactionsElement = reactionElement.parentElement as ReactionsElement;
      const reactionCount = reactionsElement.getReactionCount(reactionElement);
      const {reaction} = reactionCount;

      if(reactionsElement.getType() === ReactionLayoutType.Tag) {
        if(!rootScope.premium) {
          hotReloadGuard.showPremiumPopup({feature: 'saved_tags'});
          return;
        }

        const search = this.chat.searchSignal();
        if(search?.reaction && reactionsEqual(search.reaction, reaction)) {
          this.chat.contextMenu.onContextMenu(e as MouseEvent);
          return;
        }

        this.chat.initSearch({reaction: reaction});
      } else {
        const message = reactionsElement.getContext();
        this.chat.sendReaction({message, reaction});
      }

      return;
    }

    const stickerEmojiEl = isRichMessageButtonTarget(target) ?
      undefined :
      findUpAttribute(target, 'data-sticker-emoji');
    if(
      stickerEmojiEl &&
      stickerEmojiEl.parentElement?.querySelectorAll('[data-sticker-emoji]').length === 1 &&
      bubble.classList.contains('emoji-big')
    ) {
      this.chat.appImManager.onEmojiStickerClick({
        event: e,
        container: stickerEmojiEl,
        managers: this.managers,
        middleware: this.getMiddleware(),
        peerId: this.peerId
      }).then((firedAnimation) => {
        if(firedAnimation) {
          return;
        }

        this.openEmojiPackByTarget(stickerEmojiEl);
      });

      return;
    } else if(stickerEmojiEl) {
      this.openEmojiPackByTarget(stickerEmojiEl);
      return;
    }

    const quoteDiv: HTMLElement = findUpClassName(target, 'quote-like-collapsable');
    if(quoteDiv && !getCodeBlockClickTarget(target)) {
      const isGood = onQuoteClick(e, quoteDiv, this.scrollable, () => this.createScrollSaver(true));
      if(isGood) {
        return;
      }
    }

    const commentsDiv: HTMLElement = findUpClassName(target, 'replies');
    if(commentsDiv) {
      if(this.peerId === REPLIES_PEER_ID) {
        const message = bubbleFullMid ? this.chat.getMessage(bubbleFullMid) as Message.message : undefined;
        const replyTo = message?.reply_to as MessageReplyHeader.messageReplyHeader | undefined;
        const lastMsgId = message?.fwd_from?.saved_from_msg_id;
        if(!message || !replyTo?.reply_to_peer_id) return;
        const peerId = getPeerId(replyTo.reply_to_peer_id);
        const threadId = replyTo.reply_to_top_id;
        if(threadId) {
          this.chat.appImManager.openThread({
            peerId,
            lastMsgId,
            threadId
          });
        } else {
          this.chat.appImManager.setInnerPeer({
            ...additionalSetPeerProps,
            peerId,
            lastMsgId
          });
        }
      } else {
        const message1 = bubbleFullMid ? this.chat.getMessage(bubbleFullMid) : undefined;
        if(!message1 || isLocalMessage(message1)) return;
        const middleware = this.chat.getScreenMiddleware();
        // * of two posts pressed in a row the last one's comments open, as in tdesktop
        const isStillWanted = this.chat.appImManager.askForPeer();
        const message = await this.managers.appMessagesManager.getMessageWithReplies(message1 as Message.message);
        const replies = message.replies;
        if(replies?.channel_id) {
          this.managers.appMessagesManager.getDiscussionMessage(message.peerId!, message.mid!).then((message) => {
            if(!message || !middleware() || !isStillWanted()) return;
            this.chat.appImManager.setInnerPeer({
              ...additionalSetPeerProps,
              peerId: replies.channel_id!.toPeerId(true),
              type: ChatType.Discussion,
              threadId: (message as MyMessage).mid
            });
          });
        }
      }

      return;
    }

    const via = findUpClassName(target, 'is-via');
    if(via) {
      const el = via.querySelector('.peer-title') as HTMLElement;
      if(target === el || findUpAsChild(target, el)) {
        // the scheduled messages' field does not follow the chat's draft, which would be overwritten unseen
        if(this.chat.type !== ChatType.Scheduled && this.chat.input.canTypePlain()) {
          const message = el.innerText + ' ';
          this.managers.appDraftsManager.setDraft(this.peerId, this.chat.threadId, message);
        }

        cancelEvent(e);
        return;
      }
    }

    const memberTag = findUpClassName(target, 'is-member-tag');
    if(memberTag) {
      cancelEvent(e);
      const message = bubbleFullMid ? this.chat.getMessage(bubbleFullMid) as Message.message : undefined;
      const rank = message && this.getMessageRank(message);
      if(message && rank?.role && this.ranksChatId !== undefined && message.fromId !== undefined) {
        const options = {chatId: this.ranksChatId, peerId: message.fromId, rank: memberTag.textContent || '', role: rank.role};
        import('@components/popups/memberTagInfo').then(({default: showMemberTagInfoPopup}) => showMemberTagInfoPopup(options));
      }

      return;
    }

    const nameDiv = findUpClassName(target, 'peer-title') ||
      findUpAvatar(target) ||
      findUpClassName(target, 'selector-user') ||
      findUpAttribute(target, 'data-saved-from') ||
      findUpAttribute(target, 'data-follow');
    if(nameDiv && nameDiv !== bubble) {
      // with Ctrl or Cmd held the browser opens a name or a mention in a new tab: PeerTitle `link` lets that click through
      if(nameDiv.tagName === 'A' && (nameDiv as HTMLAnchorElement).href && ((e as MouseEvent).ctrlKey || (e as MouseEvent).metaKey)) {
        return;
      }

      target = nameDiv || target;
      const peerIdStr = target.dataset.peerId || target.getAttribute('peer') || target.dataset.key || target.dataset.follow;
      const savedFrom = target.dataset.savedFrom as FullMid;
      if(typeof(peerIdStr) === 'string' || savedFrom) {
        cancelEvent(e);
        if(savedFrom) {
          const {peerId, mid} = splitFullMid(savedFrom);
          if(target.classList.contains('is-receipt-link')) {
            const message = await this.managers.appMessagesManager.getMessageByPeer(peerId.toPeerId(), +mid);
            if(message) {
              this.openPaymentForm(message as Message.message, true);
            }
          } else if(target.classList.contains('is-game-link')) {
            const gameMessage = await this.managers.appMessagesManager.getMessageByPeer(peerId.toPeerId(), +mid);
            if(gameMessage?._ === 'message' && !this.createMessageLinkPolicyAccessor(gameMessage)()) {
              this.chat.appImManager.playGame(gameMessage as Message.message);
            }
          } else {
            this.chat.appImManager.setInnerPeer({
              ...additionalSetPeerProps,
              peerId: peerId.toPeerId(),
              lastMsgId: +mid
            });
          }
        } else if(peerIdStr !== undefined) {
          const peerId = peerIdStr.toPeerId();
          const message = bubbleFullMid ? this.chat.getMessage(bubbleFullMid) as Message.message | undefined : undefined;

          if(peerId !== NULL_PEER_ID) {
            // only who the thread is with: a forward's author or a mentioned one may have no thread here
            const shouldOpenAsMonoforum = this.chat.isMonoforum && this.chat.canManageDirectMessages &&
              !!message && getMessageThreadId(message) === peerId;

            this.chat.appImManager.setInnerPeer({
              ...additionalSetPeerProps,
              peerId: shouldOpenAsMonoforum ? this.peerId : peerId,
              monoforumThreadId: shouldOpenAsMonoforum ? peerId : undefined
            });
            this.chat.appImManager.clickIfSponsoredMessage((bubble as any).message);
          } else {
            toastNew({langPackKey: message?.fwd_from?.pFlags?.imported ? 'ImportedInfo' : 'HidAccount'});
          }
        }
      }

      return;
    }

    if(bubble.classList.contains('sticker') && target.parentElement?.classList.contains('attachment')) {
      const message = bubbleFullMid ? this.chat.getMessage(bubbleFullMid) : undefined;

      const doc = ((message as Message.message | undefined)?.media as MessageMedia.messageMediaDocument | undefined)?.document as Document.document | undefined;

      if(doc?.stickerSetInput) {
        showStickersPopup(doc.stickerSetInput, undefined, this.chat.input);
      }

      return;
    }

    let pollOptionEl: HTMLElement | null;
    if(target.closest('.poll-option-sticker') && (pollOptionEl = target.closest('[data-poll-option-idx]'))) {
      const message = bubbleFullMid ? this.chat.getMessage(bubbleFullMid) : undefined;
      const idx = +(pollOptionEl.dataset.pollOptionIdx ?? 0);

      if(idx !== undefined && message?._ === 'message' && message.media?._ === 'messageMediaPoll') {
        const {poll} = await this.managers.appPollsManager.getPoll(message.media.poll.id);
        const answer = poll?.answers?.[idx];
        if(answer?.media?._ === 'messageMediaDocument' && answer.media.document?._ === 'document' && answer.media.document?.stickerSetInput) {
          showStickersPopup(answer.media.document.stickerSetInput, undefined, this.chat.input);
        }
      }
    }

    if(this.checkTargetForMediaViewer(target, e)) {
      cancelClickOrNextIfNotClick(e);
      return;
    }

    const webPageContainer = findUpClassName(target, 'webpage') as HTMLAnchorElement;
    if(webPageContainer) {
      if(findUpClassName(target, 'webpage-name-tip')) {
        return;
      }

      if(findUpClassName(target, 'webpage-preview-resizer') && !isAdPicture(bubble)) {
        e.preventDefault();
        return;
      }

      this.dispatchWebPageClick(webPageContainer, e as MouseEvent);
      return;
    }

    if(['IMG', 'DIV', 'SPAN'].indexOf(target.tagName) === -1) target = findUpTag(target, 'DIV');

    if(['DIV', 'SPAN'].indexOf(target.tagName) !== -1) {
      if(target.classList.contains('goto-original')) {
        const savedFrom = bubble.dataset.savedFrom as FullMid;
        const {peerId, mid} = splitFullMid(savedFrom);
        this.chat.appImManager.setInnerPeer({
          ...additionalSetPeerProps,
          // * the chat the pinned list is of, and the message's own: they differ for a pin of the group it was before
          ...(this.chat.type === ChatType.Pinned ? {...getChatTarget(this.chat), lastMsgPeerId: peerId} : {peerId}),
          lastMsgId: mid
        });
        return;
      } else if(target.classList.contains('forward')) {
        const message = bubbleFullMid ? this.chat.getMessage(bubbleFullMid) : undefined;
        if(!message || isLocalMessage(message)) return;
        hotReloadGuard.showForwardPopup({
          [message.peerId!]: await this.managers.appMessagesManager.getMidsByMessage(message)
        }, undefined, undefined, undefined, undefined, undefined, undefined, () => {
          if(message._ === 'message') this.feedActions.copyLink(message);
        });
        return;
      }

      let isReplyClick = false;

      try {
        isReplyClick = !!(e.target as HTMLElement).closest('.reply, .bubble.service.is-reply');
      } catch(err) {}

      if(isReplyClick && bubble.classList.contains('is-reply')) {
        let replyTo: MessageReplyHeader | undefined;
        let message: Message.message | undefined;

        if(this.chat.type === ChatType.Logs) {
          const log = this.logsByBubble.get(bubble);
          const entry = log ? this.resolveAdminLogUnsafe({log, noJsx: true}) : null;
          if(!entry || entry.type !== 'default' || entry.message._ !== 'message') return;
          message = entry.message;
          replyTo = entry.message.reply_to;
        } else {
          message = bubbleFullMid ? this.chat.getMessage(bubbleFullMid) as Message.message : undefined;
          replyTo = message?.reply_to;
        }

        if(!message || !replyTo) return;

        if(replyTo._ === 'messageReplyStoryHeader') {
          const target = bubble.querySelector('.reply-media');
          const peerId = getPeerId(replyTo.peer);
          hotReloadGuard.createStoriesViewerWithPeer({
            target: () => target,
            peerId,
            id: replyTo.story_id
          });
          return;
        }

        if(replyTo.reply_to_msg_deleted) {
          toastNew({langPackKey: 'DeletedMessageToast'});
          return;
        }

        let replyToMid = replyTo.reply_to_msg_id;
        if(!replyToMid) {
          toastNew({langPackKey: replyTo.pFlags.quote ? 'QuotePrivate' : 'ReplyPrivate'});
          return;
        }

        let replyToPeerId = replyTo.reply_to_peer_id ?
          getPeerId(replyTo.reply_to_peer_id) :
          this.chat.type === ChatType.Logs ?
            this.peerId :
            message.peerId!;

        if(this.isReplyToOwnList(replyTo)) {
          await this.goToOwnListReply(makeFullMid(replyToPeerId, replyToMid));
          return;
        }

        const isElsewhere = !!replyTo.reply_to_peer_id &&
          this.chat.type !== ChatType.Logs &&
          this.chat.type !== ChatType.News &&
          this.chat.isReplyElsewhere(replyToPeerId);

        const middleware = this.chat.getScreenMiddleware();
        if(this.chat.type === ChatType.Discussion && !this.chat.isForum && !isElsewhere) {
          ({peerId: replyToPeerId, mid: replyToMid} = await this.getDiscussionReplyTarget(replyToPeerId, replyToMid));
          if(!middleware()) return;
        }

        if(bubbleFullMid) this.followStack.push(bubbleFullMid);

        if(this.chat.type === ChatType.Logs) {
          let existingMessage: MyMessage | undefined;
          replyToMid = await this.managers.appMessagesIdsManager.generateMessageId(replyToMid, this.chat.isChannel ? this.peerId.toChatId() : undefined);

          try {
            existingMessage = await this.managers.appMessagesManager.reloadMessage(replyToPeerId, replyToMid);
          } catch{}

          if(!middleware()) return;
          if(!existingMessage) {
            const existingLogBubble = this.logsBubbleByMid.get(replyToMid);
            if(!existingLogBubble) return;
            this.scrollToBubble(existingLogBubble.element, 'center');
            this.highlightBubble(existingLogBubble.element);
            return;
          }
        }

        const replyQuote = replyTo.pFlags.quote && getReplyQuote(replyTo);
        const isOtherChat = this.chat.type === ChatType.News || this.chat.isOtherChatsSearch;
        const options: ChatSetInnerPeerOptions = {
          ...additionalSetPeerProps,
          peerId: replyToPeerId,
          lastMsgId: replyToMid,
          pollOption: replyTo.poll_option,
          highlight: replyQuote ? {
            type: 'quote',
            text: replyQuote.text,
            offset: replyQuote.offset,
            source: replyQuote.rich && getRichQuoteFlatText(replyQuote.rich)
          } : undefined
        };

        if(isElsewhere) {
          this.chat.appImManager.open(options, middleware);
          return;
        }

        this.chat.appImManager.setInnerPeer({
          ...options,
          type: isConversationChatType(this.chat.type) ? this.chat.type : undefined,
          threadId: isOtherChat ? undefined : this.chat.threadId,
          monoforumThreadId: isOtherChat ? undefined : this.chat.monoforumThreadId
        });

        return;
      }
    }

    if(bubbleFullMid) {
      const message = this.chat.getMessage(bubbleFullMid);
      const action = (message as Message.messageService)?.action;
      if(action?._ === 'messageActionBoostApply') {
        showBoostPopup(this.peerId);
        return;
      }
    }
  };

  private async getDiscussionReplyTarget(peerId: PeerId, mid: number) {
    const historyResult = await this.managers.appMessagesManager.getHistory({
      peerId,
      threadId: this.chat.threadId,
      limit: 1,
      offsetId: 1,
      addOffset: -1
    });

    const firstMid = historyResult.history[0];
    const message = firstMid ? this.chat.getMessageByPeer(peerId, firstMid) as Message.message : undefined;
    return message?.fwd_from?.channel_post === mid ? {peerId: message.peerId!, mid: message.mid!} : {peerId, mid};
  }

  private openEmojiPackByTarget(stickerEmojiEl: HTMLElement) {
    const docId = stickerEmojiEl.dataset.docId;
    if(!docId) return;
    this.managers.appEmojiManager.getCustomEmojiDocument(docId).then((doc) => {
      if(!doc) return;
      const attribute = doc.attributes.find((attribute) => attribute._ === 'documentAttributeCustomEmoji') as DocumentAttribute.documentAttributeCustomEmoji;
      if(!attribute) {
        return;
      }

      const inputStickerSet = attribute.stickerset as InputStickerSet.inputStickerSetID;
      showStickersPopup(inputStickerSet, true, this.chat.input);
    });
  }

  private findMediaPeekTarget(target: HTMLElement) {
    if(this.chat.type === ChatType.Logs || target.closest('.ckin__controls, .ckin__fullscreen, .inline-video-play')) return;
    // a video without a thumbnail never gets `media-container`; its bubble is a `video` one before anything loads
    return isRichMessageTarget(target) ?
      findRegisteredMediaPeekElement(target) :
      target.closest<HTMLElement>('.album-item, .attachment.media-container, .webpage-preview.media-container, .bubble.video:not(.is-album) :is(.attachment, .webpage-preview)');
  }

  private getMediaPeekSource(element: HTMLElement) {
    const bubble = findUpClassName(element, 'bubble');
    if(!bubble || bubble.classList.contains('story')) return;
    const {fullMid, index} = getGroupedItemFullMid(bubble, element.classList.contains('album-item') ? element : undefined);
    return getMessageMediaPeekSource(fullMid && this.chat.getMessage(fullMid), index === -1 ? undefined : index);
  }

  public checkTargetForMediaViewer(target: HTMLElement, e?: Event, mediaTimestamp?: number) {
    const bubble = findUpClassName(target, 'bubble');
    const documentDiv = findUpClassName(target, 'document-with-thumb');

    if(this.chat.type === ChatType.Logs || isRichMessageTarget(target)) return;

    if((e as any)?.[SimulatedClickSymbol]) return;

    const simulateClickEvent = (target: HTMLElement) => {
      const event = getSimulatedEvent(CLICK_EVENT_NAME);
      (event as any)[SimulatedClickSymbol] = true;
      target.dispatchEvent(event);
    };

    // the press is the download's, nothing after it may act on it: a web page's preview would follow its link with the click after a touch press; a middle or right one, or the app's own simulateClickEvent, has no click to come
    const pressPreloader = (preloader: HTMLElement, event: Event) => {
      simulateClickEvent(preloader);
      cancelEvent(event);
      return !(event as MouseEvent).button && event.isTrusted;
    };

    let pollViewerTarget: HTMLElement | null;
    if(pollViewerTarget = target.closest('[data-poll-viewer-idx]')) {
      const preloader = pollViewerTarget.querySelector<HTMLElement>('.preloader-container');
      if(preloader && e) {
        return pressPreloader(preloader, e);
      }

      const bubbleContext = this.contexts.get(bubble), idx = +pollViewerTarget.dataset.pollViewerIdx!;
      const pollMedia = bubbleContext?.pollMessageContentControls?.getMedia?.(idx);
      const pollKind = pollMedia && getFeedMediaKind(pollMedia);
      if(pollKind) {
        const pollFullMid = getBubbleFullMid(bubble);
        const pollMessage = pollFullMid ? this.chat.getMessage(pollFullMid) : undefined;
        if(pollMessage?._ === 'message') {
          this.feedSink?.openMedia(pollMessage, pollKind, 'away');
        }
      }
      bubbleContext?.pollMessageContentControls?.openMediaViewer?.(idx);
      return true;
    } else if(target.closest('.poll-message-content')) {
      return;
    }

    // * Enter on the play button is a click on the button itself, a pointer goes through it to the picture or its spoiler
    const playButton = target.closest('.video-play');
    if(playButton && hasMediaSpoiler(playButton.parentElement!)) {
      return;
    }

    if(
      (target.tagName === 'IMG' && !target.classList.contains('emoji') && !target.classList.contains('document-thumb')) ||
      target.classList.contains('album-item') ||
      target.classList.contains('album-item-media') ||
      (target.tagName === 'VIDEO' && !bubble.classList.contains('round')) ||
      (documentDiv && !documentDiv.querySelector('.preloader-container')) ||
      target.closest('.video-no-thumbnail') ||
      playButton ||
      target.classList.contains('canvas-thumbnail')
    ) {
      if(isAdPicture(bubble)) return;

      const groupedItem = findUpClassName(target, 'album-item') || findUpClassName(target, 'document-container');
      const preloader = (groupedItem || bubble).querySelector<HTMLElement>('.preloader-container');
      if(preloader && e && (preloader.contains(target) || !target.closest('.media-video-mini'))) {
        return pressPreloader(preloader, e);
      }

      cancelEvent(e);
      const {fullMid: fullMessageId, index: groupedItemIndex} = getGroupedItemFullMid(bubble, groupedItem);
      if(!fullMessageId) return;
      let message = this.chat.getMessage(fullMessageId), isSponsored = false;
      if(!message) {
        if(splitFullMid(fullMessageId).mid < 0) {
          message = (bubble as any).message;
          isSponsored = true;
        } else {
          this.log.warn('no message by messageId:', fullMessageId);
          return;
        }
      }

      if(!message) {
        return;
      }

      if(bubble.classList.contains('story')) {
        const container = findUpAttribute(target, 'data-story-peer-id');
        if(!container?.dataset.storyPeerId || !container.dataset.storyId) return;
        const storyPeerId = container.dataset.storyPeerId.toPeerId();
        const storyId = +container.dataset.storyId;
        hotReloadGuard.createStoriesViewerWithPeer({
          target: () => container.querySelector('.media-container-aspecter') || target,
          peerId: storyPeerId,
          id: storyId
        });
        return;
      }

      const SINGLE_MEDIA_CLASSNAME = 'single-media';
      const pressedNewsBubble = this.chat.type === ChatType.News ? bubble : undefined;
      const isSingleMedia = !!pressedNewsBubble || bubble.classList.contains(SINGLE_MEDIA_CLASSNAME);

      const f = documentDiv ? (media: any) => {
        return hotReloadGuard.AppMediaViewer.isMediaCompatibleForDocumentViewer(media);
      } : (media: any) => {
        return media._ === 'photo' || ['video', 'gif'].includes(media.type);
      };

      const skipSensitive = !this.chat.isSensitive && !isMessageSensitive(message);
      const targets: {element: HTMLElement, mid: number, peerId: PeerId, fullMid: string, index?: number}[] = [];
      const fullMids = isSingleMedia ? [fullMessageId] : this.getRenderedHistory('asc').map((fullMid) => {
        const bubble = this.getBubble(fullMid);
        if(!isSingleMedia && bubble.classList.contains(SINGLE_MEDIA_CLASSNAME)) {
          return;
        }

        const message = this.chat.getMessage(fullMid);
        if(!message || isMessageRestricted(message as Message.message)) return;
        const media = getMediaFromMessage(message);

        if(skipSensitive && isMessageSensitive(message)) {
          return;
        }

        return media && f(media) && fullMid;
      }).filter((fullMid): fullMid is FullMid => !!fullMid);

      fullMids.forEach((fullMid) => {
        let bubble = pressedNewsBubble ?? (this.skippedMids.has(fullMid) ? undefined : this.getBubble(fullMid));
        if(!bubble) {
          bubble = this.chatInner.querySelector<HTMLElement>(`.grouped-item:not(.album-item)[data-mid="${fullMid}"]`) || undefined;
          if(bubble) {
            bubble = findUpClassName(bubble, 'bubble');
          }
        }

        if(!bubble) {
          return;
        }

        let selector: string;
        if(documentDiv) {
          selector = '.document-container';
        } else if(bubble.classList.contains('is-album')) {
          // The first loaded image in the attachment can belong to a later tile.
          selector = '.album-item';
        } else {
          const withTail = bubble.classList.contains('with-media-tail');
          selector = '.webpage-preview, ' + (withTail ? '.bubble__media-container' : '.attachment');
        }

        const elements = Array.from(bubble.querySelectorAll(selector)) as HTMLElement[];
        const parents: Set<HTMLElement> = new Set();
        if(documentDiv) {
          elements.forEach((element) => {
            if(skipSensitive && isMessageSensitive(message)) {
              return;
            }

            const documentFullMid = getBubbleFullMid(element);
            const ico = element.querySelector<HTMLElement>('.document-ico');
            if(!documentFullMid || !ico) return;
            targets.push({
              element: ico,
              mid: +element.dataset.mid!,
              peerId: splitFullMid(documentFullMid).peerId,
              fullMid: documentFullMid
            });
          });
        } else {
          const hasAspecter = !!bubble.querySelector('.media-container-aspecter');
          elements.forEach((element) => {
            // The fitted frame and its blurred backdrop can both be canvases until the cover loads.
            const frame = hasAspecter ? element.querySelector<HTMLElement>('.media-container-aspecter') : element;
            if(!frame) return;
            element = frame.querySelector('video, img') ||
              (hasAspecter && frame.querySelector('.canvas-thumbnail')) || frame;
            const albumItem = findUpClassName(element, 'album-item');
            const parent = albumItem || element.parentElement;
            if(!parent || parents.has(parent)) return;
            parents.add(parent);
            const _fullMid = groupedItemIndex !== -1 ? fullMid : getBubbleFullMid(albumItem || element) || fullMid;
            const {peerId, mid} = splitFullMid(_fullMid);
            targets.push({
              element,
              mid,
              peerId,
              fullMid: _fullMid,
              index: albumItem ? +(albumItem.dataset.index ?? -1) : undefined
            });
          });
        }
      });

      forEachReverse(targets, (target, idx, arr) => {
        const foundIndex = arr.findIndex((t) => t.element === target.element);
        if(foundIndex !== idx) {
          arr.splice(foundIndex, 1);
        }
      });

      const idx = groupedItemIndex === -1 ? targets.findIndex((t) => t.fullMid === fullMessageId) : targets.findIndex((t) => t.index === groupedItemIndex);

      if(DEBUG) {
        this.log('open mediaViewer single with ids:', fullMids, idx, targets);
      }

      if(!targets[idx]) {
        this.log('no target for media viewer!', target);
        return;
      }

      // the second click of a double one, while the viewer the first one opened is not drawn yet
      if((e as MouseEvent)?.detail > 1 && (window as any).appMediaViewer) return true;

      // A cross-chat search must page through its results only. Live messages and adjacent media in the open
      // chat don't belong to that list.
      const {isOtherChatsSearch} = this.chat;
      // Before the viewer opens: it puts the chat away, which is what times the open.
      const openedKind = !isSponsored && getFeedMediaKind(getMediaFromMessage(message, true, targets[idx].index) as MyDocument);
      if(openedKind) this.feedSink?.openMedia(message as Message.message, openedKind, 'away');
      const viewer = new hotReloadGuard.AppMediaViewer(undefined, isSponsored);
      viewer.fromNews = !!pressedNewsBubble;
      viewer.onOpenChat = this.chat.feedSink?.openChat;
      viewer.setSearchContext({
        threadId: isOtherChatsSearch ? undefined : this.chat.threadId,
        peerId: pressedNewsBubble ? message.peerId! : isOtherChatsSearch ? NULL_PEER_ID : this.peerId,
        monoforumThreadId: isOtherChatsSearch ? undefined : this.chat.monoforumThreadId,
        inputFilter: {_: documentDiv ? 'inputMessagesFilterDocument' : 'inputMessagesFilterPhotoVideo'},
        useSearch: !isNonHistoryChatType(this.chat.type) && !isSingleMedia && !isOtherChatsSearch,
        skipSensitive,
        isScheduled: this.chat.type === ChatType.Scheduled
      })
      .openMedia({
        message: message,
        index: targets[idx].index,
        target: targets[idx].element,
        fromRight: 0,
        reverse: true,
        prevTargets: targets.slice(0, idx),
        nextTargets: targets.slice(idx + 1),
        mediaTimestamp
      });
      return true;
    }
  }

  public async onGoDownClick() {
    if(this.followStack.length) {
      const middleware = this.getMiddleware();
      const slice = this.followStack.slice();
      const messages = await Promise.all(slice.map((fullMid) => this.chat.getMessage(fullMid)));
      if(!middleware()) return;

      const bottomPosition = this.getViewportBottomPosition();

      slice.forEach((fullMid, idx) => {
        const message = messages[idx];

        const bubble = this.getBubble(fullMid);
        let bad = true;
        if(bubble) {
          const rect = bubble.getBoundingClientRect();
          bad = (windowSize.height / 2) > rect.top;
        } else if(message) {
          bad = this.isScrolledPast(fullMid, bottomPosition);
        }

        if(bad) {
          this.followStack.splice(this.followStack.indexOf(fullMid), 1);
        }
      });
    }

    if(!this.followStack.length) {
      this.chat.setMessageId();
      return;
    }

    this.followStack.sort((a, b) => splitFullMid(b).mid - splitFullMid(a).mid);

    const {peerId, mid} = splitFullMid(this.followStack.pop()!);
    this.chat.setMessageId({lastMsgId: mid, lastMsgPeerId: peerId});
  }

  private getViewportBottomPosition() {
    const onScreen = this.getViewportSlice().visible;
    for(let i = onScreen.length - 1; i >= 0; --i) {
      const position = this.bubbleGroups.getItemByBubble(onScreen[i].element)?.timelineKey.position;
      if(position !== undefined) {
        return position;
      }
    }
  }

  private isScrolledPast(fullMid: FullMid, bottomPosition: number | undefined) {
    return bottomPosition !== undefined && splitFullMid(fullMid).mid <= bottomPosition;
  }

  public getBubbleByPoint(verticalSide: 'top' | 'bottom') {
    const slice = this.getViewportSlice();
    const item = slice.visible[verticalSide === 'top' ? 0 : slice.visible.length - 1];
    return item?.element;
  }

  public async getGroupedBubble(peerId: PeerId, groupId: string) {
    const mids = await this.managers.appMessagesManager.getMidsByGroupedId(groupId);
    return this.getMountedGroupedBubbles(peerId, mids).next().value;
  }

  private *getMountedGroupedBubbles(peerId: PeerId, mids: number[]) {
    for(const mid of mids) {
      const fullMid = makeFullMid(peerId, mid);
      const bubble = this.getBubble(fullMid);
      if(bubble && !this.skippedMids.has(fullMid)) {
        yield {bubble, peerId, mid};
      }
    }
  }

  private renderGroupedItem(message: MyMessage) {
    const groupedId = (message as Message.message).grouped_id;
    if(!groupedId || !showsWholeAlbums(this.chat.type)) {
      return;
    }

    const messages = apiManagerProxy.getMessagesByGroupedId(groupedId);
    for(const {mid} of messages) {
      const fullMid = makeFullMid(message.peerId!, mid);
      const bubble = this.getBubble(fullMid);
      if(!bubble || this.skippedMids.has(fullMid)) {
        continue;
      }

      const groupedLength = (bubble as BubbleElementAddons).groupedLength;
      if(groupedLength !== undefined && groupedLength >= messages.length) {
        return false;
      }

      return this.rerenderGroupedBubble(bubble, fullMid, getMainGroupedMessage(messages));
    }
  }

  /** The scheduled, history and welcome stores have ids of the same numbers: a bubble of another store under the same id is another message. */
  private isOfShownStore(message: Message.message) {
    return !!message?.pFlags.is_scheduled === (this.chat.type === ChatType.Scheduled) &&
      this.chat.type !== ChatType.Welcome;
  }

  private onRepliesShortUpdate(message: Message.message) {
    if(this.peerId !== message.peerId || !this.isOfShownStore(message)) return;
    const bubble = this.getBubble(makeFullMid(message));
    if(!bubble || !message.replies) return;
    this.modifyBubble(() => this.setBubbleRepliesCount(bubble, message.replies!.replies), bubble, 'meta');
  }

  private onGroupedEdit({peerId, messages, deletedMids}: BroadcastEvents['grouped_edit']) {
    if(peerId !== this.peerId || !this.isOfShownStore(messages[0]) || !showsWholeAlbums(this.chat.type)) {
      return;
    }

    const mids = messages.map(({mid}) => mid!);
    const oldMids = mids.concat(Array.from(deletedMids));
    const wasMainMid = getMainMidForGrouped(oldMids);
    const wasFullMid = makeFullMid(peerId, wasMainMid);
    const bubble = this.getBubble(wasFullMid);
    if(!bubble) {
      return;
    }

    const mainMid = getMainMidForGrouped(mids);
    const mainMessage = messages.find((message) => message.mid === mainMid);
    if(mainMessage) {
      this.rerenderGroupedBubble(bubble, wasFullMid, mainMessage);
    }
  }

  private rerenderGroupedBubble(bubble: HTMLElement, fullMid: FullMid, mainMessage: Message.message) {
    if(fullMid !== makeFullMid(mainMessage)) {
      if(this.bubbles[fullMid] === bubble) {
        delete this.bubbles[fullMid];
      }

      this.updateGroupedMessage(bubble, mainMessage);
    }

    return this.safeRenderMessage({
      message: mainMessage,
      reverse: true,
      bubble
    });
  }

  public getBubbleGroupedItems(bubble: HTMLElement) {
    return Array.from(bubble.querySelectorAll('.grouped-item')) as HTMLElement[];
  }

  public async getMountedBubble(fullMid: FullMid | Message.message | Message.messageService) {
    let message: Message.message | Message.messageService | undefined, peerId: PeerId, mid: number;
    if(typeof(fullMid) === 'string') {
      const d = splitFullMid(fullMid);
      peerId = d.peerId;
      mid = d.mid;
      message = this.chat.getMessageByPeer(peerId, mid);
    } else {
      message = fullMid;
      peerId = message.peerId!;
      mid = message.mid!;
      fullMid = makeFullMid(peerId, mid);
    }

    if(!message) {
      return;
    }

    const groupedId = (message as Message.message).grouped_id;
    if(groupedId) {
      const a = await this.getGroupedBubble(peerId, groupedId);
      if(a) {
        a.bubble = a.bubble.querySelector(`.document-container[data-mid="${mid}"]`) || a.bubble;
        return a;
      }
    }

    const bubble = this.getBubble(fullMid);
    if(!bubble || this.skippedMids.has(fullMid)) return;

    return {bubble, peerId, mid};
  }

  private findNextMountedBubbleByMsgId(fullMid: FullMid, prev?: boolean) {
    if(this.chat.type === ChatType.Search) {
      const fullMids = this.getRenderedHistory('desc', true);
      const idx = fullMids.indexOf(fullMid);
      if(idx === -1) return;
      const nextFullMid = fullMids[idx + (prev ? -1 : 1)];
      return this.getBubble(nextFullMid);
    }

    const fullMids = this.getRenderedHistory(prev ? 'desc' : 'asc', true);

    let filterCallback: (_mid: FullMid) => boolean;
    if(prev) filterCallback = (_mid) => splitFullMid(_mid).mid < splitFullMid(fullMid).mid;
    else filterCallback = (_mid) => splitFullMid(fullMid).mid < splitFullMid(_mid).mid;

    const foundMid = fullMids.find((fullMid) => {
      if(!filterCallback(fullMid)) return false;
      return !!this.getBubble(fullMid)?.parentElement;
    });

    return foundMid ? this.getBubble(foundMid) : undefined;
  }

  private isMessageInCurrentThread(message: MyMessage) {
    const {threadId, monoforumThreadId, isForum, isBotforum} = this.chat;
    return isMessageInThread(message, {peerId: this.peerId, threadId, monoforumThreadId, isForum, isBotforum});
  }

  private isTransientMessageInCurrentChat(message: MyMessage) {
    return (
      this.chat.type === ChatType.Chat ||
      this.chat.type === ChatType.Discussion
    ) && this.isMessageInCurrentThread(message);
  }

  private handleStreamedMessageUpdate(
    message: Message.message,
    initial: boolean,
    onMessageEdit: (message: Message.message) => unknown
  ) {
    if(initial) {
      // a streamed draft is a transient overlay: it must never enter history_append, which can navigate an unloaded chat to the bottom
      this.renderTransientHistoryMessage(message);
      return;
    }

    const fullMid = makeFullMid(message);
    if(this.renderingMessages.has(fullMid)) {
      // `renderMessage` can await before mounting the body: keep only the latest revision and reconcile it when that render settles, instead of a competing render `safeRenderMessage` would discard
      this.pendingStreamedMessageUpdates.set(fullMid, message);
      return;
    }

    onMessageEdit(message);
  }

  private reconcilePendingStreamedMessageUpdate(fullMid: FullMid) {
    const pending = this.pendingStreamedMessageUpdates;
    const message = pending?.get(fullMid);
    if(!message) return;
    pending.delete(fullMid);

    if(!this.isTransientMessageInCurrentChat(message)) return;
    const bubble = this.getBubble(fullMid);
    if(bubble) {
      if(!this.updateSolidMessageBody(bubble, message)) {
        void this.safeRenderMessage({message, bubble});
      }
      return;
    }

    this.renderTransientHistoryMessage(message);
  }

  private renderTransientHistoryMessage(message: MyMessage, reloadEphemeralHistory = false) {
    if(!this.isTransientMessageInCurrentChat(message)) {
      return;
    }

    if(!this.scrollable.loadedAll.bottom || !this.chatInner.parentElement) {
      if(reloadEphemeralHistory) {
        this.ephemeralHistoryLoaded = false;
        ++this.ephemeralHistoryGeneration;
      }
      return;
    }

    if(liteMode.isAvailable('chat_background')) {
      this.updateGradient = true;
    }

    const middleware = this.getMiddleware();
    const scrolledDown = this.scrolledDown || this.scrollable.isScrolledToEnd;
    void this.renderNewMessage(message, scrolledDown).then(() => {
      if(middleware()) {
        this.updateHasMessages();
      }
    });
  }

  private hasRenderedEphemeralMessages() {
    return this.bubbleGroups.itemsArr.some(({message}) => isEphemeralMessage(message));
  }

  private requestEphemeralHistory() {
    const peerId = this.peerId;
    const threadId = this.chat.threadId || undefined;
    const generation = this.ephemeralHistoryGeneration;
    const promise = this.managers.appMessagesManager.getEphemeralHistory({peerId, threadId});
    promise.catch(noop);
    return {peerId, threadId, generation, promise};
  }

  private getEphemeralHistoryMessages() {
    if(this.ephemeralHistoryPromise) {
      return this.ephemeralHistoryPromise;
    }

    const middleware = this.getMiddleware();
    const peerId = this.peerId;
    const generation = this.ephemeralHistoryGeneration;
    const opening = this.openingEphemeralHistory;
    this.openingEphemeralHistory = undefined;
    const request = opening?.peerId === peerId && opening.threadId === (this.chat.threadId || undefined) &&
      opening.generation === generation ? opening : this.requestEphemeralHistory();
    const promise: Promise<MyEphemeralMessage[]> = request.promise.then((mids) => {
      if(!middleware() || peerId !== this.peerId) {
        return [];
      }

      this.ephemeralHistoryLoaded = generation === this.ephemeralHistoryGeneration;
      return mids
        .map((mid) => this.chat.getMessageByPeer(peerId, mid))
        .filter((message): message is MyEphemeralMessage => (
          isEphemeralMessage(message) &&
          this.isMessageInCurrentThread(message)
        ));
    }).catch((err) => {
      this.log.error('load ephemeral history error', err);
      return [] as MyEphemeralMessage[];
    });

    this.ephemeralHistoryPromise = promise;
    void promise.finally(() => {
      if(this.ephemeralHistoryPromise === promise) {
        this.ephemeralHistoryPromise = undefined;
      }
    });

    return promise;
  }

  private loadEphemeralHistory() {
    if(
      this.ephemeralHistoryLoaded ||
      !this.scrollable.loadedAll.bottom ||
      !this.chatInner.parentElement ||
      (this.chat.type !== ChatType.Chat && this.chat.type !== ChatType.Discussion)
    ) {
      return this.ephemeralHistoryPromise;
    }

    const middleware = this.getMiddleware();
    return this.getEphemeralHistoryMessages().then(async(messages) => {
      messages = messages.filter((message) => this.isMessageInCurrentThread(message));
      const scrolledDown = this.scrolledDown || this.scrollable.isScrolledToEnd;
      await Promise.all(messages.map((message) => (
        this.renderNewMessage(message, scrolledDown)
      )));
      if(!middleware()) {
        return;
      }

      this.updateHasMessages();
      this.scrollable.onScroll();
    });
  }

  public getRenderedHistory(
    sort: 'asc' | 'desc' = 'desc',
    clearLocal?: boolean,
    clearOutgoing = clearLocal
  ) {
    let history = flatten(
      this.bubbleGroups.groups.map((group) => group.items.map((item) => this.makeFullMid(item.message)))
    );

    if(sort === 'asc') {
      history.reverse();
    }

    if(clearLocal || clearOutgoing) {
      history = history.filter((fullMid) => {
        const {peerId, mid} = splitFullMid(fullMid);
        const isEphemeral = isEphemeralMessageId(mid) ||
          isEphemeralMessage(this.chat.getMessageByPeer(peerId, mid));
        return (
          (!clearLocal || (mid > 0 && !isEphemeral)) &&
          (!clearOutgoing || clearMessageId(mid, false) === mid)
        );
      });
    }

    return history;
  }

  public loadMoreHistory(top: boolean, justLoad = false) {
    if(
      !this.peerId ||
      this.chat.setPeerPromise ||
      this.firstScreenRestPromise ||
      this.isHeavyAnimationInProgress ||
      (top && (this.getHistoryTopPromise || this.scrollable.loadedAll.top)) ||
      (!top && (this.getHistoryBottomPromise || this.scrollable.loadedAll.bottom))
    ) {
      return;
    }

    const history = this.getRenderedHistory('asc', true);

    if(!history.length) {
      history.push(EMPTY_FULL_MID);
    }

    if(top) {
      if(DEBUG) {
        this.log('Will load more (up) history by id:', history[0], 'maxId:', history[history.length - 1], justLoad);
      }

      this.getHistory1(history[0], true, undefined, undefined, justLoad, undefined, undefined, true);
    } else {
      if(DEBUG) {
        this.log('Will load more (down) history by id:', history[history.length - 1], justLoad);
      }

      this.getHistory1(history[history.length - 1], false, true, undefined, justLoad, undefined, undefined, true);
    }
  }

  private onScroll = (ignoreHeavyAnimation?: boolean, scrollDimensions?: ScrollStartCallbackDimensions, forceDown?: boolean) => {
    if(this.isHeavyAnimationInProgress) {
      this.sliceViewportDebounced?.clearTimeout();

      if(this.scrolledDown && !ignoreHeavyAnimation) {
        return;
      }
    } else {
      this.chat.topbar.pinnedMessage?.setCorrectIndexThrottled(this.scrollable.lastScrollDirection);
      this.sliceViewportDebounced?.();
      this.setStickyDateManually();
    }

    if(scrollDimensions && scrollDimensions.distanceToEnd < SCROLLED_DOWN_THRESHOLD && this.scrolledDown) {
      return;
    }

    const distanceToEnd = forceDown ? 0 : scrollDimensions?.distanceToEnd ?? this.scrollable.getDistanceToEnd();
    if((this.scrollable.lastScrollDirection !== 0 && distanceToEnd > 0) || scrollDimensions || forceDown) {
      this.toggleScrolling(true);
      this.finishScrolling(scrollDimensions?.duration);
      // As the Android client on a slow phone (`stopAllHeavyOperations`): they take the processor from the messages being drawn, which leaves
      // bare wallpaper in the place of those. Not with a video playing aloud among them: paused, it would lose its sound.
      if(IS_ANDROID && (this.releaseAnimations || !this.hasAudibleVideo())) {
        this.releaseAnimations ??= animationIntersector.holdUnder(this.scrollable.container);
        this.resumeAnimations(scrollDimensions?.duration);
      }
    }

    this.updateScrolledDown(distanceToEnd, forceDown);

    // user activity is fed only by real input events: the scroll handler does not register it
    this.scheduleReadMetricsBatch();
  };

  private hasAudibleVideo() {
    return Array.from(this.chatInner.querySelectorAll('video')).some((video) => !video.paused && !video.muted);
  }

  private updateScrolledDown(distanceToEnd = this.scrollable.getDistanceToEnd(), forceDown?: boolean) {
    const held = this.downwardHold?.element;
    if(held) distanceToEnd += Math.max(0, held.scrollHeight - held.clientHeight);
    if(distanceToEnd < SCROLLED_DOWN_THRESHOLD && (forceDown || this.scrollable.loadedAll.bottom || this.chat.setPeerPromise || !this.peerId)) {
      this.container.classList.add('scrolled-down');
      this.scrolledDown = true;
    } else if(this.container.classList.contains('scrolled-down')) {
      this.container.classList.remove('scrolled-down');
      this.scrolledDown = false;
    }
    this.updateGoDownVisibility();
  }

  public setScroll() {
    if(this.scrollable) {
      this.destroyScrollable();
    }

    this.scrollable = new Scrollable(undefined, 'IM', 300);
    // A fling passes 300 px in a frame or two and stopped at the edge until the page was in. Less than what `getViewportSlice` keeps
    // (two heights), or a list cut to it would ask for the page again at once.
    this.scrollable.loadAheadHeights = 1.5;
    this.scrollable.container.classList.add('bubbles-scrollable');
    // the history is a scroll that has to be in the tab order (the arrows scroll it, `shouldPreserveKeyboardFocus`): a stop with no role and name announces nothing
    if(Modes.a11y) this.scrollable.container.tabIndex = 0;
    this.scrollable.container.setAttribute('role', 'region');
    _i18n(this.scrollable.container, 'AccDescr.MessageHistory', undefined, 'aria-label');
    this.setLoaded('top', false, false);
    this.setLoaded('bottom', false, false);

    this.paddingTop = document.createElement('div');
    this.paddingTop.classList.add('bubbles-padding', 'bubbles-padding-top');
    this.paddingTop.style.height = this.chat.chatPaddingTop[0]() + 'px';

    this.paddingBottom = document.createElement('div');
    this.paddingBottom.classList.add('bubbles-padding', 'bubbles-padding-bottom');
    this.paddingBottom.style.height = this.chat.chatPaddingBottom[0]() + 'px';

    this.scrollable.container.append(this.paddingTop, this.chatInner, this.paddingBottom);

    this.scrollable.onAdditionalScroll = this.onScroll;
    this.scrollable.onScrolledTop = () => this.loadMoreHistory(true);
    this.scrollable.onScrolledBottom = () => this.loadMoreHistory(false);
    // Listen to scroll directly because the scrollable's callback can be deferred during heavy animations.
    this.listenerSetter.add(this.scrollable.container)('scroll', () => this.saveReflowScrollDebounced(), {passive: true});
  }

  public updateUnreadByDialog() {
    const historyStorage = this.chat.getHistoryStorage();
    const maxId = this.peerId === rootScope.myId ? historyStorage?.readMaxId : historyStorage?.readOutboxMaxId;
    if(!maxId) return;

    for(const mid of this.unreadOut) {
      if(mid > 0 && mid <= maxId) {
        const fullMid = makeFullMid(this.peerId, mid);
        const bubble = this.getBubble(fullMid);
        if(!bubble) {
          continue;
        }

        this.unreadOut.delete(mid);

        if(bubble.classList.contains('is-outgoing') || bubble.classList.contains('is-error')) {
          continue;
        }

        this.setBubbleSendingStatus(bubble, 'read');
      }
    }
  }

  // the observer holds what it watches: a bubble ejected while still watched stayed in memory with its DOM until the chat was left
  private unobserveBubble(bubble: HTMLElement) {
    const {observer} = this;
    if(!observer) {
      return;
    }

    for(const target of [bubble, bubble.timeSpan]) {
      if(!target) continue;
      observer.unobserve(target, this.unreadedObserverCallback);
      this.unreaded.delete(target);
      observer.unobserve(target, this.unreadedContentObserverCallback);
      this.unreadedContent.delete(target);
    }

    observer.unobserve(bubble, this.viewsObserverCallback);
    observer.unobserve(bubble, this.readMetricsObserverCallback);
    this.readMetricsBubbles.delete(bubble);
    observer.unobserve(bubble, this.stickerEffectObserverCallback);
    observer.unobserve(bubble, this.messageEffectObserverCallback);
    observer.unobserve(bubble, this.guestChatHintObserverCallback);
  }

  private ejectWatchedBubble(bubble: HTMLElement) {
    this.unobserveBubble(bubble);
    ejectBubble(bubble);
  }

  public destroyBubble(
    bubble: HTMLElement,
    animate?: boolean,
    fullMid = getBubbleFullMid(bubble),
    deferredGroups?: Set<BubbleGroup>
  ) {
    const replacement = this.findPendingBubbleReplacement(bubble);
    if(replacement) {
      const {candidate, transaction} = replacement;
      this.bubblesToReplace.delete(candidate);
      if(this.bubbles[transaction.fullMid] === candidate) {
        delete this.bubbles[transaction.fullMid];
      }
      this.skippedMids.delete(transaction.fullMid);
      this.bubbleGroups.changeBubbleByBubble(candidate, transaction.source);
      this.hiddenLinksPendingBubbles.delete(candidate);
      this.ejectWatchedBubble(candidate);
      bubble = transaction.source;
      fullMid = getBubbleFullMid(bubble) || fullMid;
    }

    let placeholder: HTMLElement | undefined, canBeDeleted: {
      element: HTMLElement,
      parentElement: HTMLElement,
      index: number,
      rect: DOMRect,
      marginBottom?: number,
      previousElement?: HTMLElement,
      previousSameKindElement?: HTMLElement
    }[] | undefined, wasScrollSize = 0, padding: ReturnType<ChatBubbles['setTopPadding']> | undefined;
    let historyTop: HTMLElement | null = null, wasHistoryTop = 0;
    if(animate && bubble.isConnected) {
      const goodSelectors: string[] = ['.bubbles-date-group', '.bubbles-group', '.bubble'];
      canBeDeleted = [bubble, ...getParents(bubble, goodSelectors[0])].map((element, idx, arr) => {
        const length = arr.length;
        const selectors = goodSelectors.slice(0, length - idx);
        const sameKind = Array.from(arr[length - 1].parentElement!.querySelectorAll<HTMLElement>(selectors.join(' ')));
        const previousSameKindElement = sameKind[sameKind.indexOf(element) - 1];
        return {
          element,
          parentElement: element.parentElement!,
          index: whichChild(element, false),
          rect: element.getBoundingClientRect(),
          previousElement: element.previousElementSibling as HTMLElement,
          marginBottom: parseInt(window.getComputedStyle(element).marginBottom),
          previousSameKindElement
        };
      });

      padding = this.setTopPadding();
      wasScrollSize = this.scrollable.scrollSize;
      historyTop = this.chatInner.querySelector<HTMLElement>(':scope > .bubbles-date-group');
      wasHistoryTop = historyTop ? historyTop.getBoundingClientRect().top + this.scrollable.scrollPosition : 0;
      placeholder = document.createElement('div');
      placeholder.classList.add('bubble-delete-placeholder');
    }

    if(fullMid) {
      if(this.getBubble(fullMid) === bubble) { // have to check because can clear bubble with same id later
        delete this.bubbles[fullMid];
      }

      this.skippedMids.delete(fullMid);
    }
    this.hiddenLinksPendingBubbles.delete(bubble);

    if(this.firstUnreadBubble === bubble) {
      this.firstUnreadBubble = null;
    }

    const scrollSaver = canBeDeleted ? this.createScrollSaver(false) : undefined;
    scrollSaver?.save();

    this.bubbleGroups.removeAndUnmountBubble(bubble, deferredGroups);
    this.unobserveBubble(bubble);

    bubble.timeAppenders = bubble.timeSpan = undefined;

    if(canBeDeleted && placeholder && scrollSaver && padding) {
      let deletingItem: typeof canBeDeleted[0] | undefined;
      canBeDeleted.forEach((item) => {
        if(!item.element.parentElement) {
          deletingItem = item;
        }
      });

      if(!deletingItem) {
        bubble.middlewareHelper?.destroy();
        padding.unsetPadding?.();
        return;
      }

      // a history shorter than the screen stands at the list's end: what goes out of it moves what is above it down, so the placeholder needs its height or the history jumps
      const scrollSize = this.scrollable.scrollSize;
      const historyTopMoved = historyTop?.parentElement ?
        historyTop.getBoundingClientRect().top + this.scrollable.scrollPosition - wasHistoryTop :
        0;
      const height = wasScrollSize - scrollSize + historyTopMoved;
      const isDeletingOnlyBubble = deletingItem === canBeDeleted[0];
      const isGroupLastBubble = bubble.classList.contains('is-group-last');
      const isGroupFirstBubble = bubble.classList.contains('is-group-first');

      placeholder.style.cssText = `width: 100%; height: ${height}px;`;
      // Measure from the remover container, whose negative inset extends past the visible viewport.
      const removerRect = this.remover.parentElement!.getBoundingClientRect();
      deletingItem.element.style.cssText = `position: absolute; z-index: 0; left: 0; right: 0; top: ${deletingItem.rect.top - removerRect.top}px; height: ${deletingItem.rect.height}px;`;

      this.remover.append(deletingItem.element);

      canBeDeleted.forEach((item) => {
        if(!item.element.parentElement) {
          positionElementByIndex(item.element, item.parentElement, item.index, -1);
        }
      });

      if(deletingItem.previousElement && !deletingItem.previousElement.parentElement && canBeDeleted[0].previousSameKindElement) {
        canBeDeleted[0].previousSameKindElement.after(placeholder);
      } else {
        positionElementByIndex(placeholder, deletingItem.parentElement, deletingItem.index, -1);
      }

      scrollSaver.restore();
      scrollSaver.save();

      const {duration, easing} = getTransition('standard');
      const options: KeyframeAnimationOptions = {duration, fill: 'forwards', easing};

      const avatarContainer = isDeletingOnlyBubble && isGroupLastBubble && !isGroupFirstBubble && deletingItem.parentElement.querySelector<HTMLElement>('.bubbles-group-avatar');
      // * fix jumping floating avatar when height reaches 0px
      const placeholderAnimation = placeholder.animate([{height: '0.01px', marginBottom: '0px'}], options);
      const deletionAnimation = deletingItem.element.animate([{opacity: 0}], options);
      const avatarAnimation = avatarContainer ? avatarContainer.animate([{transform: `translateY(-${deletingItem.marginBottom}px)`}, {transform: `translateY(-${deletingItem.marginBottom}px)`}], options) : undefined;
      const promises = [placeholderAnimation, deletionAnimation, avatarAnimation].filter((animation): animation is Animation => !!animation).map((animation) => animation.finished);
      const _placeholder = placeholder;
      const _deletingItem = deletingItem;
      const _padding = padding;
      const promise = Promise.all(promises).then(() => {
        _placeholder.remove();
        _deletingItem.element.remove();
        avatarAnimation?.cancel();
        bubble.middlewareHelper?.destroy();
        getHeavyAnimationPromise().then(() => {
          _padding.unsetPadding?.();
        });
      });

      this.animateSomethingWithScroll(promise, scrollSaver, placeholder);
    } else {
      bubble.middlewareHelper?.destroy();
    }
  }

  public animateSomethingWithScroll(promise: Promise<any>, scrollSaver?: ScrollSaver, resizeTarget?: Element) {
    if(!scrollSaver) {
      scrollSaver = this.createScrollSaver(true);
      scrollSaver.save();
    }

    animateSomethingWithScroll(promise, this.scrollable, scrollSaver, resizeTarget);
  }

  public deleteMessagesByIds(fullMids: FullMid[], permanent = true, ignoreOnScroll?: boolean) {
    let releaseBatch: (() => void) | undefined;
    if(permanent && this.chat.selection.isSelecting) {
      fullMids.forEach((fullMid) => {
        const {peerId, mid} = splitFullMid(fullMid);
        releaseBatch = this.chat.selection.deleteSelectedMids(peerId, [mid], true) ?? releaseBatch;
      });
    }

    fullMids = fullMids.filter((fullMid) => {
      return !!this.getBubble(fullMid);
    });

    if(!fullMids.length) {
      releaseBatch?.();
      return;
    }

    const rendered = this.getRenderedHistory('desc');
    const indexes: Record<FullMid, number> = {};
    rendered.forEach((mid, idx) => indexes[mid] = idx);

    const animate = permanent && liteMode.isAvailable('animations');
    const showRegroup = animate ? this.captureRegroup(fullMids.map((fullMid) => this.getBubble(fullMid))) : undefined;
    // each mount goes through the whole list, which is cut by tens of messages at a time
    const groups = animate ? undefined : new Set<BubbleGroup>();
    fullMids
    .slice()
    .sort((a, b) => (indexes[a] ?? 0) - (indexes[b] ?? 0))
    .forEach((fullMid) => {
      const bubble = this.getBubble(fullMid);
      this.destroyBubble(bubble, animate, undefined, groups);
    });
    if(groups) this.bubbleGroups.mountUnmountGroups([...groups]);

    this.scrollable.ignoreNextScrollEvent();
    releaseBatch?.();

    animationIntersector.checkAnimations(false, this.chat.animationGroup);
    this.deleteEmptyDateGroups();
    showRegroup?.();

    if(!ignoreOnScroll) {
      this.scrollable.onScroll();
    }
  }

  private captureRegroup(deleting: HTMLElement[]) {
    const deleted = new Set(deleting);
    const bubbles = Array.from(this.chatInner.querySelectorAll<HTMLElement>('.bubble[data-mid]'));
    const beside = new Set<HTMLElement>();
    const addFirst = (from: number, step: 1 | -1) => {
      for(let index = from + step; index >= 0 && index < bubbles.length; index += step) {
        if(!deleted.has(bubbles[index])) {
          beside.add(bubbles[index]);
          return;
        }
      }
    };

    for(const bubble of deleting) {
      const index = bubbles.indexOf(bubble);
      if(index !== -1) {
        addFirst(index, -1);
        addFirst(index, 1);
      }
    }

    if(!beside.size) {
      return;
    }

    const transition = this.bubbleTransitionPromise ? undefined : captureBubbleTransition({
      bubbles: beside,
      container: this.scrollable.container,
      busy: (bubble) => !!this.sendFlights?.whenLanded(bubble),
      textOf: () => false,
      regrouping: true
    });
    const measureAvatars = transition ? this.captureGroupAvatars(beside) : undefined;
    return () => {
      // Measure the avatar destinations before starting the bubble transition, which can change their measured positions.
      const putAvatars = measureAvatars?.();
      this.showBubbleTransition(transition);
      putAvatars?.();
    };
  }

  private captureGroupAvatars(beside: Iterable<HTMLElement>) {
    const getAvatar = (bubble: HTMLElement) => {
      return bubble.parentElement?.querySelector<HTMLElement>(':scope > .bubbles-group-avatar-container > .bubbles-group-avatar');
    };

    const avatars: {avatar: HTMLElement, bubble: HTMLElement, rect: DOMRect}[] = [];
    for(const bubble of beside) {
      const avatar = getAvatar(bubble);
      if(avatar && !avatars.some((item) => item.avatar === avatar)) {
        avatars.push({avatar, bubble, rect: avatar.getBoundingClientRect()});
      }
    }

    return () => {
      const gone = avatars.filter(({avatar}) => !avatar.isConnected);
      if(!gone.length) {
        return;
      }

      const removerRect = this.remover.getBoundingClientRect();
      const ways = gone.map(({avatar, bubble, rect}) => {
        const kept = bubble.isConnected ? getAvatar(bubble) : undefined;
        return {avatar, rect, way: kept ? kept.getBoundingClientRect().top - rect.top : 0};
      });

      return () => {
        const {duration, easing} = getTransition('standard');
        const motion = liteMode.isAvailable('motion');
        for(const {avatar, rect, way} of ways) {
          const holder = document.createElement('div');
          holder.style.cssText = 'position: absolute; z-index: 1;';
          layOut(holder, fromOrigin(rect, {x: removerRect.left, y: removerRect.top}));
          holder.append(avatar);
          this.remover.append(holder);
          const animation = holder.animate([
            {opacity: 1, transform: 'none'},
            {opacity: 0, transform: motion ? `translateY(${way}px)` : 'none'}
          ], {duration, easing, fill: 'forwards'});
          const remove = () => holder.remove();
          animation.finished.then(remove, remove);
        }
      };
    };
  }

  /** Polled only for what can be seen, as tdesktop: not a chat another is opened over, a column a phone has left, nor a hidden tab */
  private isPollingPaused() {
    const {appImManager} = this.chat;
    const isOffScreen = appImManager.chats.includes(this.chat) &&
      (appImManager.chat !== this.chat || !appImManager.isChatColumnShown());
    return isOffScreen || getAppWindow().document.hidden;
  }

  private pollExtendedMediaMessages() {
    if(this.isPollingPaused()) {
      return;
    }

    const mids = Array.from(this.extendedMediaMessages).filter((mid) => this.getBubble(this.peerId, mid));
    return mids.length ? this.managers.appMessagesManager.getExtendedMedia(this.peerId, mids) : undefined;
  }

  private setExtendedMediaMessagesPollInterval() {
    if(this.pollExtendedMediaMessagesPromise || !this.extendedMediaMessages.size) {
      return;
    }

    this.pollExtendedMediaMessagesPromise = pause(30000)
    .then(() => this.pollExtendedMediaMessages())
    .catch(noop)
    .then(() => {
      this.pollExtendedMediaMessagesPromise = undefined;
      this.setExtendedMediaMessagesPollInterval();
    });
  }

  // the room stays while anything that asked for it is on its way: taking it back as the first scroll ends left a second with nothing to scroll
  private setTopPadding(middleware = this.getMiddleware()) {
    if(this.topPaddingHolds) {
      return this.holdTopPadding(middleware);
    }

    let isPaddingNeeded = false;
    if(this.chat.type !== ChatType.Scheduled) {
      const {clientHeight, scrollHeight} = this.scrollable.container;
      isPaddingNeeded = clientHeight === scrollHeight;

      if(isPaddingNeeded) {
        // on top of the list's least height (`.bubbles-inner` is `content-box`), so what fills the list keeps its height
        this.chatInner.style.paddingTop = clientHeight + 'px';
        this.scrollable.setScrollPositionSilently(scrollHeight);
        return this.holdTopPadding(middleware);
      }
    }

    return {isPaddingNeeded, unsetPadding: undefined as (() => void) | undefined};
  }

  private holdTopPadding(middleware: Middleware) {
    ++this.topPaddingHolds;
    let released = false;
    return {
      isPaddingNeeded: true,
      unsetPadding: () => {
        if(released || !middleware()) {
          return;
        }

        released = true;
        if(!--this.topPaddingHolds) {
          this.chatInner.style.paddingTop = '';
        }
      }
    };
  }

  private renderNewMessage(message: MyMessage, scrolledDown?: boolean, sendFlight?: SendFlight, sent?: boolean) {
    const promise = this._renderNewMessage(message, scrolledDown, sendFlight, sent);
    this.renderNewPromises.add(promise);
    promise.catch(noop).finally(() => {
      this.renderNewPromises.delete(promise);
      if(sendFlight && !sendFlight.launched) {
        sendFlight.abort(true);
      }
    });
    return promise;
  }

  private async _renderNewMessage(message: MyMessage, scrolledDown?: boolean, sendFlight?: SendFlight, sent?: boolean) {
    if(!this.scrollable.loadedAll.bottom) {
      // the end of the history can be in what is put in after the chat has opened
      const openingPromise = this.chat.setPeerPromise || this.firstScreenRestPromise;
      if(openingPromise) {
        const middleware = this.getMiddleware();
        openingPromise.then(() => {
          if(!middleware()) return;
          const newMessage = this.chat.getMessageByPeer(message.peerId!, message.mid!);
          if(newMessage) {
            this.renderNewMessage(newMessage);
          }
        });
      }

      return;
    }

    if(this.chat.threadId && getMessageThreadId(message, {isForum: this.chat.isForum}) !== this.chat.threadId) {
      return;
    }

    if(this.chat.monoforumThreadId && getMessageThreadId(message) !== this.chat.monoforumThreadId) return;

    const {savedReaction} = this.chat;
    if(savedReaction?.length) {
      const {reactions} = message as Message.message;
      const foundReaction = reactions?.results && savedReaction.every((reaction) => {
        return reactions.results.some((reactionCount) => reactionsEqual(reactionCount.reaction, reaction));
      });

      if(!foundReaction) {
        return;
      }
    }

    const fullMid = makeFullMid(message);
    if(this.getBubble(fullMid)) {
      return;
    }

    // * the line is told of before the page of history it stands in is here, and that page brings it too:
    // * put up alone, it would take the page between itself and the posts below, and hold the view up there
    if(
      message._ === 'messageService' &&
      message.action._ === 'messageActionChannelJoined' &&
      !this.scrollable.loadedAll.top &&
      !this.getRenderedHistory('asc', true).some((fullMid) => splitFullMid(fullMid).mid < message.mid!)
    ) {
      return;
    }

    const groupedBubbleRender = this.renderGroupedItem(message);
    if(groupedBubbleRender === false) {
      return;
    }
    // ! should scroll even without new messages

    const isSponsored = message._ === 'message' && message.pFlags.sponsored;
    if(isSponsored) {
      scrolledDown = false;
    } else if(!scrolledDown) {
      scrolledDown = this.scrolledDown && (!this.scrollingToBubble || this.isScrollingToEnd());
    }

    if(
      scrolledDown &&
      !message.pFlags.out &&
      !isNonHistoryChatType(this.chat.type) &&
      (idleController.isIdle || tsNow(true) - message.date >= MISSED_MESSAGE_AGE)
    ) {
      this.firstAwayFullMid ??= fullMid;
    }

    // * a hidden tab draws nothing: what came meanwhile is put in only on the return
    const {firstAwayFullMid} = this;
    const middleware = this.getMiddleware();
    const downwardGrowths = this.downwardGrowths, duringDownwardGrowth = !!this.growingDownward;
    if(isEphemeralMessage(message) && this.emptyPlaceholderBubble) {
      const placeholder = this.emptyPlaceholderBubble;
      this.emptyPlaceholderBubble = undefined;
      this.cleanupPlaceholders(placeholder);
    }

    const {isPaddingNeeded, unsetPadding} = scrolledDown ? this.setTopPadding(middleware) : {};

    if(scrolledDown) {
      // a forward/reply send collapses the input helper, starting chat.preservePaddingScroll(): that pin would follow the new bubble down and leave the animated scrollToEnd() nothing to animate
      this.chat.cancelPreservePaddingScroll();
    }

    const promise = groupedBubbleRender ?
      groupedBubbleRender.then(() => this.messagesQueuePromise) :
      this.performHistoryResult({history: [message]}, false, undefined, scrolledDown ? undefined : OUT_OF_SIGHT);
    if(scrolledDown) {
      promise.then(() => {
        if(!middleware()) return;
        const unsetPaddingInPlace = () => {
          if(!isPaddingNeeded || !middleware()) return;
          // * others hold it still: nothing moves yet
          if(this.topPaddingHolds > 1) return unsetPadding?.();
          const scrollSaver = this.createScrollSaver(false);
          scrollSaver.save();
          unsetPadding?.();
          scrollSaver.restore();
        };

        // A downward growth may finish while this message renders. The arrival must still leave the reader at the opened post.
        if((downwardGrowths !== this.downwardGrowths || duringDownwardGrowth) && !sent) {
          unsetPaddingInPlace();
          return;
        }

        let bubble: HTMLElement | undefined;
        if(this.chat.type === ChatType.Scheduled) {
          bubble = this.getBubble(fullMid);
        }

        // the composer may have shrunk since the message came, pinning the view to the bottom: the pin would jump to the new end before the scroll below starts
        this.chat.cancelPreservePaddingScroll();
        // The server may have assigned the final ID before the bubble mounted.
        const sentBubble = () => this.getBubble(message.peerId!, this.changedMids.get(message.mid!) ?? message.mid!);
        // As on iOS, scroll the question to the top and stream the answer below it.
        const agentQuestion = this.chat.isAgent && message._ === 'message' && message.pFlags.out ? sentBubble() : undefined;
        if(agentQuestion) {
          this.reserveAgentAnswerRoom(agentQuestion);
        }

        const intoAgentAnswerRoom = !agentQuestion && this.hasAgentAnswerRoom() && this.updateAgentAnswerRoom();
        const awayStop = firstAwayFullMid && !message.pFlags.out && !intoAgentAnswerRoom ? this.getAwayStop(firstAwayFullMid) : undefined;
        if(awayStop) {
          this.attachUnreadBubble(awayStop, getBubbleFullMid(awayStop)!, true);
          this.scrollToFirstUnread(awayStop).then(() => {
            unsetPaddingInPlace();
            // * already in its place, the list scrolls no more and would go on as one at its end
            if(middleware()) this.updateScrolledDown();
          });
          return;
        }

        const promise = agentQuestion ?
          this.scrollToBubble(
            agentQuestion,
            'start',
            undefined,
            sendFlight ? SEND_FLIGHT_SCROLL.duration : undefined,
            undefined,
            sendFlight ? SEND_FLIGHT_SCROLL.transition : undefined
          ) :
          intoAgentAnswerRoom ?
            Promise.resolve() :
            bubble ? this.scrollToBubbleEnd(bubble) : this.scrollToEnd(sendFlight && SEND_FLIGHT_SCROLL);
        if(isPaddingNeeded) {
          promise.then(unsetPadding);
        }

        sendFlight?.launch(sentBubble());
      });
    }

    return promise;
  }

  public getLastBubble() {
    const group = this.bubbleGroups.lastGroup;
    return group?.lastItem?.bubble;
  }

  public scrollToBubble(
    element: HTMLElement,
    position: ScrollLogicalPosition,
    forceDirection?: FocusDirection,
    forceDuration?: number,
    focusOn?: MessageFocus,
    transitionFunction?: (value: number) => number,
    follow = position !== 'end'
  ) {
    this.endDownwardHold();
    const bubble = findUpClassName(element, 'bubble');

    if(!element.parentElement) {
      this.log.error('element is not connected', bubble);
    }

    // Open collapsed details before measuring scroll geometry so the target includes the newly revealed text.
    if(focusOn?.textHighlight) {
      this.expandBubbleTextDetails(element, focusOn.textHighlight);
    }

    let fallbackToElementStartWhenCentering: HTMLElement | undefined;
    if(bubble && position !== 'end') {
      const item = this.bubbleGroups.getItemByBubble(bubble);
      if(item?.group && item.group.firstItem === item && whichChild(item.group.container) === (this.stickyIntersector ? STICKY_OFFSET : 1)) {
        const dateGroup = item.group.container.parentElement;
        if(dateGroup) fallbackToElementStartWhenCentering = dateGroup;
      }
    }

    // computed against bubblesViewport: scrollable.container extends into the topbar and chat-input zones (inset-block: -page-chats-padding)
    const bubblesViewportRect = this.chat.bubblesViewport.getBoundingClientRect();
    const containerRect = this.scrollable.container.getBoundingClientRect();
    // for 'end', fastSmoothScroll uses raw containerRect.bottom and is not overridable: compensate via margin
    const margin = 4 + (position === 'end' ? containerRect.bottom - bubblesViewportRect.bottom : 0);

    // a bubble that does not fit the screen is centered by its start: center the part jumped to instead, measured as the scroll starts and on the way (a widget above it starting moves it)
    const measureFocus = position === 'center' && focusOn ?
      () => this.measureFocus(element, focusOn, bubblesViewportRect.height, {
        startElement: fallbackToElementStartWhenCentering || element,
        margin
      }) :
      undefined;

    const isTogglingHelper = this.chat.container.classList.contains('is-toggling-helper');
    const isChangingHeight = isTogglingHelper || (
      this.chat.input.messageInput &&
      this.chat.input.messageInput.classList.contains('is-changing-height')
    );
    const isAddingHelper = this.chat.container.classList.contains('is-helper-active');
    const promise = this.scrollable.scrollIntoViewNew({
      element,
      position,
      margin,
      forceDirection,
      forceDuration,
      transitionFunction,
      axis: 'y',
      follow,
      getFocus: measureFocus,
      getNormalSize: isChangingHeight ? ({rect}) => {
        let height = windowSize.height;
        height -= this.container.offsetTop;
        height -= mediaSizes.isMobile || windowSize.height < 570 ? 58 : 78;
        if(isTogglingHelper && isAddingHelper) {
          height -= mediaSizes.isMobile || windowSize.height < 570 ? 40 : 36;
        }
        return height;
      } : () => bubblesViewportRect.height,
      getElementPosition: ({elementRect}) => elementRect.top - bubblesViewportRect.top,
      getShift: () => this.chat.getBottomRoomSlide().shift,
      fallbackToElementStartWhenCentering,
      startCallback: (dimensions) => {
        this.onScroll(true, dimensions);

        if(this.updateGradient) {
          const {gradientRenderer} = this.chat;
          gradientRenderer?.toNextPosition(dimensions.getProgress);
          if(advanceOutgoingMessageGradient(this.container, dimensions.duration)) {
            this.sendFlights?.followGradient();
          }
          this.updateGradient = undefined;
        }
      }
    });

    if(forceDirection === FocusDirection.Static) {
      this.scrollable.lastScrollPosition = this.scrollable.scrollPosition;
    }

    return promise;
  }

  public scrollToEnd(scroll?: ScrollTiming) {
    return this.scrollToBubbleEnd((this.hasAgentAnswerRoom() && this.agentAnswerRoom) || this.chatInner, scroll);
  }

  public async scrollToBubbleEnd(bubble: HTMLElement, scroll?: ScrollTiming) {
    if(bubble) {
      this.scrollingToBubble = bubble;
      const middleware = this.getMiddleware();
      await this.scrollToBubble(bubble, 'end', undefined, scroll?.duration, undefined, scroll?.transition);
      if(!middleware()) return;
      this.scrollingToBubble = undefined;
    }
  }

  public async scrollToBubbleIfLast(bubble: HTMLElement) {
    if(this.getLastBubble() === bubble) {
      return this.scrollToEnd();
    }
  }

  // Wait for the opening zoom as well as the scroll because the zoom scales the boxes used to place text highlights.
  private waitForJumpToSettle(scroll: Promise<any>) {
    return Promise.all([scroll, this.ladderAppearance]);
  }

  public highlightBubble(element: HTMLElement, textHighlight?: TextHighlightMatch) {
    const datasetKey = 'highlightTimeout';
    if(element.dataset[datasetKey]) {
      clearTimeout(+element.dataset[datasetKey]);
      element.classList.remove('is-highlighted');
      void element.offsetWidth;
    }

    element.classList.add('is-highlighted');
    element.dataset[datasetKey] = '' + setTimeout(() => {
      element.classList.remove('is-highlighted');
      delete element.dataset[datasetKey];
    }, BUBBLE_HIGHLIGHT_DURATION);

    this.highlightBubbleText(element, textHighlight);
  }

  public toggleActiveBubble(element: HTMLElement, active: boolean) {
    const datasetKey = 'activeTimeout';
    if(element.dataset[datasetKey]) {
      clearTimeout(+element.dataset[datasetKey]);
      delete element.dataset[datasetKey];
    }

    if(active) {
      element.classList.remove('is-active-backwards');
      element.classList.toggle('is-active', !element.classList.contains('is-selected'));
      return;
    }

    if(!element.classList.contains('is-active')) {
      return;
    }

    if(element.classList.contains('is-selected') || !liteMode.isAvailable('animations')) {
      element.classList.remove('is-active', 'is-active-backwards');
      return;
    }

    element.classList.add('is-active-backwards');
    element.dataset[datasetKey] = '' + setTimeout(() => {
      delete element.dataset[datasetKey];
      element.classList.remove('is-active', 'is-active-backwards');
    }, BUBBLE_ACTIVE_DURATION);
  }

  private highlightBubbleText(element: HTMLElement, match?: TextHighlightMatch) {
    this.bubbleTextHighlights.get(element)?.();
    this.bubbleTextHighlights.delete(element);
    if(!match) {
      return;
    }

    const prepared = this.expandBubbleTextDetails(element, match);
    if(!prepared) {
      return;
    }

    // `.message` is positioned and paints below the `.bubble-content` background: full line boxes, the whole text selected then narrowing onto the match
    const highlight = highlightText({
      ...prepared,
      lineBoxes: true,
      animateIn: true
    });
    if(!highlight.found) {
      highlight.dispose();
      return;
    }

    const timeout = setTimeout(() => {
      this.bubbleTextHighlights.delete(element);
      highlight.fadeOut();
    }, BUBBLE_TEXT_HIGHLIGHT_DURATION);

    this.bubbleTextHighlights.set(element, () => {
      clearTimeout(timeout);
      highlight.dispose();
    });
  }

  private expandBubbleTextDetails(element: HTMLElement, match: TextHighlightMatch) {
    const prepared = this.getBubbleTextMatch(element, match);
    if(prepared) {
      expandTextMatchDetails(prepared.container, prepared.match, prepared.skip);
    }
    return prepared;
  }

  private getBubbleTextMatch(element: HTMLElement, match: TextHighlightMatch) {
    if(element.classList.contains('album-item')) {
      element = findUpClassName(element, 'bubble');
    }

    const container = element.classList.contains('bubble') ? element.querySelector<HTMLElement>('.message') : element;
    if(!container) return;

    const skip = match.type === 'quote' ? BUBBLE_QUOTE_SKIP : BUBBLE_TEXT_HIGHLIGHT_SKIP;
    if(match.type === 'quote' && match.offset !== undefined) {
      match = {...match, offset: getRichQuoteTextOffset(container, match.offset, skip)};
    }
    return {container, match, skip};
  }

  private measureFocus(
    element: HTMLElement,
    focusOn: MessageFocus,
    viewportHeight: number,
    plainScroll: {startElement: HTMLElement, margin: number}
  ) {
    // Keep this height threshold in sync with fastSmoothScroll's cutoff for centering the whole target.
    if(element.scrollHeight < viewportHeight) {
      return;
    }

    let rect: DOMRect | null | undefined;
    if(focusOn.element) {
      rect = focusOn.element.getBoundingClientRect();
    } else if(focusOn.textHighlight) {
      const prepared = this.getBubbleTextMatch(element, focusOn.textHighlight);
      rect = prepared && findTextRect(prepared.container, prepared.match, prepared.skip);
    }

    if(!rect) {
      return;
    }

    const {startElement, margin} = plainScroll;
    if(rect.bottom - startElement.getBoundingClientRect().top + margin <= viewportHeight) {
      return;
    }

    return {offset: rect.top - element.getBoundingClientRect().top, height: rect.height};
  }

  private getJumpTargets(element: HTMLElement, fullMid: FullMid, wholeAlbum?: boolean): HTMLElement[] {
    const bubble = findUpClassName(element, 'bubble');
    const items = bubble ? this.getBubbleGroupedItems(bubble) : [];
    if(items.length < 2) {
      return [element];
    }

    if(wholeAlbum) {
      return bubble.classList.contains('is-multiple-documents') ? items : [bubble];
    }

    const {peerId, mid} = splitFullMid(fullMid);
    const item = items.find((item) => +item.dataset.mid! === mid && item.dataset.peerId === '' + peerId);
    return [item || element];
  }

  private getMessageFocus(
    bubble: HTMLElement,
    fullMid: FullMid,
    highlight?: TextHighlightMatch,
    pollOption?: string | Uint8Array,
    targets?: HTMLElement[]
  ): MessageFocus | undefined {
    const index = this.getBubblePollAnswerIndex(bubble, fullMid, pollOption);
    let element = (index === -1 ? undefined : bubble.querySelector<HTMLElement>(`[data-poll-option-idx="${index}"]`)) || undefined;
    if(!element && !highlight && targets?.length === 1 && targets[0].classList.contains('album-item')) {
      element = targets[0];
    }

    return highlight || element ? {textHighlight: highlight, element} : undefined;
  }

  private getJumpQuoteRest(bubble: HTMLElement, highlight?: TextHighlightMatch) {
    if(highlight?.type !== 'quote') return;
    const page = findRichQuotePage(bubble);
    const rest = page && getRichQuoteRest(page);
    return rest?.holds(highlight.source ?? highlight.text, highlight.offset) ? rest : undefined;
  }

  private scrollToJumpTarget(options: {
    bubble: HTMLElement,
    fullMid: FullMid,
    wholeAlbum?: boolean,
    highlight?: TextHighlightMatch,
    pollOption?: string | Uint8Array,
    forceDirection?: FocusDirection,
    middleware: () => boolean
  }) {
    const {bubble, fullMid, highlight, pollOption, middleware} = options;
    const targets = this.getJumpTargets(bubble, fullMid, options.wholeAlbum);
    const rest = this.getJumpQuoteRest(bubble, highlight);
    const scrollTo = (focusOn: MessageFocus | undefined, forceDirection?: FocusDirection, follow?: boolean) => {
      return this.scrollToBubble(bubble, 'center', forceDirection, undefined, focusOn, undefined, follow);
    };

    // not to a quote that is not there (the part's text nearest where it would be is something else), nor kept to the message once there: the rest opening would move what it keeps to
    const focusOn = this.getMessageFocus(bubble, fullMid, rest ? undefined : highlight, pollOption, targets);
    const scroll = scrollTo(focusOn, options.forceDirection, rest ? false : undefined);
    const settled = this.waitForJumpToSettle(scroll);
    let landed: Promise<boolean | undefined>;
    if(!rest) {
      landed = settled.then(() => true);
    } else {
      // the jump is the person's no longer once they moved the list from where it took them, pressed anything in it, or left the chat: the rest still opens, nothing takes them back. Read as the first scroll arrives, the chat's opening animation not over: what that moves is not the list
      const {container, scrollable} = this;
      const {appImManager} = this.chat;
      const getPlace = () => ({top: bubble.getBoundingClientRect().top, position: scrollable.scrollPosition});
      let arrivedAt: ReturnType<typeof getPlace>, pressed = false;
      const onPress = (e: Event) => {
        // a pointer's click ends what its mousedown began, counted then (a touch device jumps on mousedown); a key's or a screen reader's has no mousedown
        if((e.type === 'click' || e.type === 'auxclick') && (e as MouseEvent).detail) return;
        pressed = true;
      };
      USER_PRESS_EVENTS.forEach((event) => container.addEventListener(event, onPress, {capture: true}));
      void scroll.then(() => arrivedAt = getPlace());
      // A reader's scroll moves both measurements. Layout growth can move either the bubble or the scroll position on its own.
      const isMoved = () => {
        const place = getPlace();
        return Math.abs(place.top - arrivedAt.top) > 1 && Math.abs(place.position - arrivedAt.position) > 1;
      };
      const goesOn = () => !pressed && middleware() && appImManager.chat === this.chat && appImManager.isChatColumnShown() &&
        bubble.isConnected && !isMoved();
      landed = Promise.all([rest.open(settled), settled]).then(([shown]) => {
        USER_PRESS_EVENTS.forEach((event) => container.removeEventListener(event, onPress, {capture: true}));
        if(!goesOn()) return;
        if(!shown) return false;
        return this.waitForJumpToSettle(scrollTo(this.getMessageFocus(bubble, fullMid, highlight, pollOption, targets))).then(() => true);
      });
    }

    landed.then((withText) => {
      if(withText === undefined || !middleware()) return;
      targets.forEach((target) => this.highlightBubble(target, withText ? highlight : undefined));
      this.highlightBubblePollAnswer(bubble, fullMid, pollOption);
    });

    return scroll;
  }

  private createDateBubble(timestamp: number, date: Date = new Date(timestamp * 1000)) {
    return createDateBubble(
      timestamp,
      date,
      this.chat.type === ChatType.Scheduled,
      this.chat.type === ChatType.Welcome ? i18n('WelcomeMessages.PreviewAbout') : undefined
    );
  }

  private updateDateLabels = () => {
    for(const i in this.dateMessages) {
      const {div, container, firstTimestamp} = this.dateMessages[i];
      for(const bubble of [div, container.querySelector(':scope > .is-date.is-fake')]) {
        const label = this.createDateBubble(firstTimestamp / 1000).querySelector('.service-msg')!;
        bubble?.querySelector('.service-msg')?.replaceChildren(...label.childNodes);
      }
    }
  };

  public getDateForDateContainer(timestamp: number) {
    if(this.chat.type === ChatType.Welcome) {
      return {date: new Date(1000), dateTimestamp: 1000};
    }

    const date = new Date(timestamp * 1000);
    if(timestamp !== SEND_WHEN_ONLINE_TIMESTAMP) {
      date.setHours(0, 0, 0);
    }
    return {date, dateTimestamp: date.getTime()};
  }

  public getDateContainerByTimestamp(timestamp: number) {
    const {date, dateTimestamp} = this.getDateForDateContainer(timestamp);
    let ret = this.dateMessages[dateTimestamp];
    if(ret) {
      return ret;
    }

    const bubble = this.createDateBubble(timestamp, date);
    const fakeBubble = this.createDateBubble(timestamp, date);
    fakeBubble.classList.add('is-fake');

    const container = document.createElement('section');
    container.className = 'bubbles-date-group';
    container.append(bubble, fakeBubble);

    ret = this.dateMessages[dateTimestamp] = {
      div: bubble,
      container,
      firstTimestamp: date.getTime(),
      groupsLength: 0
    };

    const haveTimestamps = getObjectKeysAndSort(this.dateMessages, 'asc');
    const length = haveTimestamps.length;
    let i = 0, insertBefore: HTMLElement | null | undefined; // there can be 'first bubble' (e.g. bot description) so can't insert by index
    for(; i < haveTimestamps.length; ++i) {
      const t = haveTimestamps[i];
      insertBefore = this.dateMessages[t].container;
      if(dateTimestamp < t) {
        break;
      }
    }

    if(i === length && insertBefore) {
      insertBefore = insertBefore.nextElementSibling as HTMLElement;
    }

    if(!insertBefore) {
      this.chatInner.append(container);
    } else {
      this.chatInner.insertBefore(container, insertBefore);
    }

    this.stickyIntersector?.observeStickyHeaderChanges(container);

    if(this.chatInner.parentElement) {
      this.container.classList.add('has-groups');
    }

    return ret;
  }

  private destroyScrollable() {
    this.scrollable.destroy();
  }

  public destroy() {
    this.readMetricsTracker?.finalizeAll();
    this.feedActions.end();
    this.releaseChatInnerMiddleware();
    this.sendFlights.abortAll();
    dropReactionFlights(this.scrollable.container);
    this.gradientUnion.destroy();
    this.finishActiveLadder?.();
    this.loadingSkeleton?.destroy();

    this.destroyScrollable();

    this.listenerSetter.removeAll();
    this.appWindowUnsubs.forEach((unsub) => unsub());
    this.disposeDirectionEffect();
    this.disposeDayChange();
    this.saveReflowScrollDebounced?.clearTimeout();
    this.sliceViewportDebounced?.clearTimeout();

    this.lazyLoadQueue.clear();
    this.observer && this.observer.disconnect();
    this.stickyIntersector && this.stickyIntersector.disconnect();

    delete (this as {lazyLoadQueue?: LazyLoadQueue}).lazyLoadQueue;
    this.observer && delete (this as {observer?: SuperIntersectionObserver}).observer;
    this.stickyIntersector && delete this.stickyIntersector;
  }

  private placeBubbleTimesAnew = () => {
    for(const fullMid in this.bubbles) {
      const timeSpan = this.bubbles[fullMid].timeSpan;
      const text = timeSpan && bubbleTimeTexts.get(timeSpan);
      if(timeSpan && text !== undefined) placeBubbleTime(timeSpan, text);
    }
  };

  private get viewportRootMargin() {
    const top = this.chat.chatPaddingTop[0]();
    const bottom = this.chat.chatPaddingBottom[0]();
    return `-${top}px 0px -${bottom}px 0px`;
  }

  public updateStickyIntersectorRootMargin = () => {
    this.stickyIntersector?.setRootMargin(this.viewportRootMargin);
    this.observer?.setRootMargin(this.viewportRootMargin);
    this.separatorIntersectorRoot?.setTopOffset(this.chat.chatPaddingTop[0]());
    this.loadingSkeleton?.updateLayout();
  };

  public updateGoDownVisibility() {
    const visible = (!this.scrolledDown || !this.scrollable.loadedAll.bottom) &&
                    !this.container.classList.contains('search-results-active');
    this.chat.container.classList.toggle('is-go-down-visible', visible);
  }

  /** Preserve the link policy across a rebuild so blocked links never flash on the first paint. */
  private cleanupKeepingPeer(samePeer: boolean, bubblesToo?: boolean) {
    const {peerSettings, testPeerNonContactState} = retainMessageLinkPolicyOnCleanup(
      samePeer,
      this.peerSettings,
      this.testPeerNonContactState
    );
    this.cleanup(bubblesToo);
    if(samePeer) {
      this.peerSettings = peerSettings;
      this.testPeerNonContactState = testPeerNonContactState;
    }
  }

  public cleanup(bubblesToo = false) {
    this.log('cleanup');

    this.agentAnswerRoom?.remove();
    this.agentQuestionBubble = undefined;
    this.watchAgentAnswerRoomContent(false);

    this.readMetricsTracker?.finalizeAll();
    this.readMetricsBubbles.clear();
    this.feedActions.end();

    this.bubbles = {}; // clean it before so sponsored message won't be deleted faster on peer changing
    this.setLoaded('top', false, false);
    this.setLoaded('bottom', false, false);

    cancelAnimationByKey(this.scrollable.container);

    interruptHeavyAnimation();

    this.guestChatHintShown = false;
    this.skippedMids.clear();
    this.dateMessages = {};
    this.bubbleGroups?.cleanup();
    this.bubbleGroups = new BubbleGroups(this.chat);
    this.unreadOut.clear();
    this.needUpdate = [];
    this.lazyLoadQueue.clear();
    this.renderNewPromises.clear();
    this.changedMids.clear();

    this.finishActiveLadder?.();
    this.loadingSkeleton?.hideTopPagination(!bubblesToo);

    if(bubblesToo) {
      this.loadingSkeleton?.hide(false);
      this.scrollable.replaceChildren(this.paddingTop, this.paddingBottom);
      this.chatInner.replaceChildren();
      this.cleanupPlaceholders();
    }

    this.firstUnreadBubble = null;
    this.firstUnreadFullMid = undefined;
    this.unreadDelimiterFullMid = undefined;
    this.attachedUnreadBubble = false;
    this.firstAwayFullMid = undefined;
    this.reflowAnchor = undefined;

    this.batchProcessor.clear();

    this.getHistoryTopPromise = this.getHistoryBottomPromise = undefined;
    this.firstScreenRestPromise = undefined;
    this.fetchNewPromise = undefined;
    this.updateGradient = undefined;
    this.ephemeralHistoryPromise = undefined;
    this.ephemeralHistoryLoaded = false;
    this.openingEphemeralHistory = undefined;
    this.ephemeralHistoryGeneration = 0;
    this.pendingEphemeralHistory = 0;

    this.getSponsoredMessagePromise = undefined;
    this.sponsoredMessagesLoaded = false;
    this.sponsoredMessagesMids = [];
    this.sponsoredMessages = [];
    this.sponsoredMessagesAvailable = [];
    this.sponsoredAfterMids.clear();

    if(this.stickyIntersector) {
      this.stickyIntersector.disconnect();
    }

    if(this.observer) {
      this.observer.disconnect();

      this.unreaded.clear();
      this.unreadedContent.clear();
      this.unreadedSeen.clear();
      this.unreadedContentSeen.clear();
      this.unreadedChat = undefined;
      this.readPromise = undefined;
      this.readContentPromise = undefined;

      this.viewsMids.clear();
      this.scheduleViewCounters.clear();
    }

    this.middlewareHelper.clean();
    this.releaseChatInnerMiddleware();
    this.sendFlights.abortAll();
    dropReactionFlights(this.scrollable.container);
    this.solidMessageBodies.clear();
    this.pendingStreamedMessageUpdates.clear();
    this.pendingRerenders.clear();
    this.hiddenLinksPendingBubbles.forEach((bubble) => {
      setBubbleHiddenLinksPending(bubble, false);
      setBubbleHiddenLinksFallback(bubble, true);
    });
    this.hiddenLinksPendingBubbles.clear();
    this.streamedMessageFinals.forEach(({timeout}) => window.clearTimeout(timeout));
    this.streamedMessageFinals.clear();
    this.pendingSolidMessageBodyLayouts.clear();
    if(this.solidMessageBodyLayoutFrame) {
      this.solidMessageBodyLayoutFrame.win.cancelAnimationFrame(this.solidMessageBodyLayoutFrame.id);
      this.solidMessageBodyLayoutFrame = undefined;
    }
    this.solidMessageBodyFollow = undefined;
    this.bubbleTransitionPromise = this.bubbleTransition = undefined;
    this.batchingModifying = this.batchingTransitions = this.batchingDownward = this.growingDownward = undefined;
    this.batchingModified?.resolve();
    this.batchingModified = undefined;

    this.onAnimateLadder = undefined;
    this.resolveLadderAnimation = undefined;
    this.ladderMountedIn = undefined;
    this.ladderAppearance?.resolve();
    this.ladderAppearance = undefined;
    this.attachPlaceholderOnRender = undefined;
    this.emptyPlaceholderBubble = undefined;
    this.previousStickyDate = undefined;
    this.peerSettings = undefined;
    this.testPeerNonContactState = undefined;
    ++this.testPeerNonContactRequest;

    this.scrollingToBubble = undefined;

    this.topPaddingHolds = 0;

    this.renderingMessages.clear();
    this.bubblesToReplace.clear();

    this.finishScrolling.clearTimeout();
    this.floatingSeparatorsContainer.classList.remove('is-scrolling');
    this.resumeAnimations.clearTimeout();
    this.releaseAnimations?.();
    this.releaseAnimations = undefined;

    this.container.classList.remove('has-sticky-dates');
    this.scrollable.cancelMeasure();
  }

  private cleanupPlaceholders(bubble = this.emptyPlaceholderBubble) {
    if(bubble) {
      this.destroyBubble(bubble);
    }
  }

  // START (never a /start sent on the user's behalf) is for an empty chat; a link's start parameter goes at once when the chat has messages. A link to the already open chat starts it even when empty, as every official client does, but not a blocked bot (tdesktop): START unblocks it on a tap
  private settleBotStart(middleware: () => boolean, startAtOnce?: boolean) {
    if(!this.chat.isBot) {
      return;
    }

    const startParam = this.chat.input.startParam;
    const isFromLink = startParam !== undefined && startParam !== BOT_START_PARAM;
    Promise.all([
      this.chat.isStartButtonNeeded(),
      isFromLink ? this.managers.appProfileManager.isUserBlocked(this.chat.peerId.toUserId()).then(
        (blocked): {blocked: boolean, error?: ApiError} => ({blocked}),
        (error: ApiError) => ({blocked: true, error})
      ) : undefined
    ]).then(([isNeeded, block]) => {
      if(!middleware() || this.chat.input.startParam !== startParam) {
        return;
      }

      if(!isFromLink) {
        this.chat.input.setStartParam(isNeeded ? BOT_START_PARAM : undefined);
      } else if(block?.error && !isNeeded) {
        this.chat.input.setStartParam(undefined);
        toastError(block.error, 'start bot error');
      } else if(!block?.blocked && (!isNeeded || (startAtOnce && !this.chat.isUserBlocked))) {
        this.chat.input.startBot();
      } else {
        this.chat.input.center(true);
      }
    });
  }

  private getReadMaxIdAndDialog(peerId: PeerId) {
    const {threadId, monoforumThreadId} = this.chat;
    return Promise.all([
      this.managers.appMessagesManager.getReadMaxIdIfUnread(peerId, threadId || monoforumThreadId),
      monoforumThreadId ?
        this.managers.monoforumDialogsStorage.getDialogByParent(peerId, monoforumThreadId) :
        this.chat.getDialogOrTopic()
    ]);
  }

  public async setPeer(options: ChatSetPeerOptions & {
    samePeer: boolean,
    sameSearch: boolean,
    forceIsFirstLoad?: boolean,
    savedPosition?: ChatSavedPosition
  }): Promise<{cached?: boolean, promise: Chat['setPeerPromise']} | null> {
    const {samePeer, sameSearch, peerId, stack, monoforumThreadId, forceIsFirstLoad, pollOption, highlight, wholeAlbum} = options;
    let {lastMsgId, lastMsgPeerId, startParam} = options;
    const tempId = ++this.setPeerTempId;

    let lastMsgFullMid: FullMid, topMessageFullMid: FullMid;

    if(!peerId) {
      this.cleanup(true);
      return null;
    }

    const perf = performance.now();
    const log = this.log.bindPrefix('setPeer');
    log.warn('start');

    const middleware = () => {
      return this.setPeerTempId === tempId;
    };

    const m = middlewarePromise(middleware, PEER_CHANGED_ERROR);

    let readMaxIdAndDialogPromise: ReturnType<ChatBubbles['getReadMaxIdAndDialog']> | undefined;
    // the sender's settings the worker already has go into the first render: put up later, they would take an unknown sender's links away a frame after
    let cachedPeerSettings: PeerSettings | undefined;
    if(!samePeer) {
      const changePeerPromise = this.chat.onChangePeer(options, m);
      // onChangePeer sets the type synchronously, but a thread may have to wait for its topic before asking for the cursor.
      if(!lastMsgId && !options.savedReaction && !this.chat.threadId && !monoforumThreadId) {
        readMaxIdAndDialogPromise = this.getReadMaxIdAndDialog(peerId);
        readMaxIdAndDialogPromise.catch(noop);
      }

      const peerSettingsPromise = peerId.isUser() ? this.managers.acknowledged.appProfileManager.getPeerSettings(peerId).then(
        (acked) => acked.cached ? acked.result : undefined,
        (): PeerSettings | undefined => undefined
      ) : undefined;

      await m(changePeerPromise);
      cachedPeerSettings = peerSettingsPromise ? await m(peerSettingsPromise) : undefined;
    }

    const chatType = this.chat.type;

    if(chatType === ChatType.Scheduled || chatType === ChatType.Welcome || this.chat.isRestricted) {
      lastMsgFullMid = EMPTY_FULL_MID;
    } else if(lastMsgId) {
      lastMsgFullMid = makeFullMid(lastMsgPeerId ?? peerId, lastMsgId);
    } else {
      lastMsgFullMid = EMPTY_FULL_MID;
    }

    const historyStorage = this.chat.getHistoryStorage();
    if(chatType === ChatType.Pinned) {
      topMessageFullMid = makeFullMid(peerId, await m(this.managers.appMessagesManager.getPinnedMessagesMaxId(peerId, this.chat.threadId || this.chat.monoforumThreadId)));
    } else if(historyStorage?.searchHistory) {
      topMessageFullMid = (historyStorage.searchHistory.first[0] as FullMid) ?? EMPTY_FULL_MID;
    } else if(chatType !== ChatType.Static && this.chat.type !== ChatType.Logs && !this.keepsNoList) {
      topMessageFullMid = historyStorage?.maxId ? makeFullMid(peerId, historyStorage.maxId) : EMPTY_FULL_MID;
    } else {
      topMessageFullMid = EMPTY_FULL_MID;
    }
    const isTarget = lastMsgFullMid !== EMPTY_FULL_MID;


    if(stack?.message) {
      this.chat.appImManager.clickIfSponsoredMessage(stack.message);
    }

    let followingUnread = false;
    let readMaxId = 0, savedPosition: ReturnType<AppImManager['getChatSavedPosition']>, overrideAdditionMsgId: number | undefined;
    if(!isTarget) {
      savedPosition = samePeer ? options.savedPosition : this.chat.appImManager.getChatSavedPosition(this.chat);

      // `savedPosition` may carry only a pinned hint (no `mids`/`top`) when the user left the chat scrolled to the bottom: no scroll restore
      if(savedPosition?.mids) {
      } else if(this.chat.type === ChatType.Search) {
        lastMsgFullMid = topMessageFullMid;
      } else if(topMessageFullMid !== EMPTY_FULL_MID) {
        let dialog: Awaited<ReturnType<ChatBubbles['getReadMaxIdAndDialog']>>[1];
        if(!options.savedReaction) {
          [readMaxId, dialog] = await m(readMaxIdAndDialogPromise || this.getReadMaxIdAndDialog(peerId));
        }

        if(
          readMaxId &&
          (!samePeer || (sameSearch && !this.shouldJumpToEndInsteadOfUnread(readMaxId))) &&
          (!dialog || (!isSavedDialog(dialog) && dialog.unread_count !== 1))
        ) {
          const foundSlice = historyStorage?.history?.findSliceOffset(readMaxId);
          if(foundSlice && foundSlice.slice.isEnd(SliceEnd.Bottom)) {
            overrideAdditionMsgId = foundSlice.slice[foundSlice.offset - 25] || foundSlice.slice[0] || readMaxId;
          }

          followingUnread = !isTarget;
          lastMsgFullMid = makeFullMid(peerId, readMaxId);
        } else {
          lastMsgFullMid = topMessageFullMid;
        }
      }
    }

    const isGoingToBottomEnd = lastMsgFullMid === topMessageFullMid || (lastMsgFullMid === EMPTY_FULL_MID && !followingUnread);
    const isJump = lastMsgFullMid !== topMessageFullMid;

    if(isGoingToBottomEnd && lastMsgFullMid !== EMPTY_FULL_MID) {
      const message = this.chat.getMessage(lastMsgFullMid);
      if(!message) {
        this.log('fix going to bottom end without existing message', lastMsgFullMid);
        lastMsgFullMid = EMPTY_FULL_MID;
      }
    }

    const startsBotFromLink = samePeer && sameSearch && !!startParam;
    if(startParam === undefined && this.chat.isBot && await m(this.chat.isStartButtonNeeded())) {
      startParam = BOT_START_PARAM;
    }

    if(samePeer && sameSearch) {
      if(stack && lastMsgFullMid !== EMPTY_FULL_MID && stack.peerId === peerId) {
        this.followStack.push(makeFullMid(stack.peerId, stack.mid));
      }

      // Pass the start parameter here because reusing the open chat skips rebuilding its input, even if the chat is empty.
      if(startParam !== undefined) {
        this.chat.input.setStartParam(startParam);
      }

      const mounted = await m(this.getMountedBubble(lastMsgFullMid));
      let bubble = mounted?.bubble;
      if(!bubble && this.skippedMids.has(lastMsgFullMid)) {
        bubble = this.findNextMountedBubbleByMsgId(lastMsgFullMid, false) || this.findNextMountedBubbleByMsgId(lastMsgFullMid, true);
      }

      // * `lastMsgFullMid` is the read cursor here, but we have to land on the delimiter after it
      if(followingUnread) {
        bubble = this.getFirstUnreadBubble(readMaxId) || bubble;
      }

      // only a list on screen is scrolled to: the target of a jump this one took over from may be rendered into its own list, which nothing mounts now
      if(bubble && !bubble.isConnected) {
        bubble = undefined;
      }

      if(bubble) {
        if(followingUnread) {
          this.scrollToFirstUnread(bubble);
          this.chat.dispatchEvent('setPeer', lastMsgId, false);
        } else if(isTarget) {
          this.scrollToJumpTarget({bubble, fullMid: lastMsgFullMid, wholeAlbum, highlight, pollOption, middleware});
          this.chat.dispatchEvent('setPeer', lastMsgId, false);
        } else if(topMessageFullMid !== EMPTY_FULL_MID && !isJump) {
          this.scrollToEnd();
          this.chat.dispatchEvent('setPeer', lastMsgId, true);
        }

        if(startParam !== undefined) {
          this.settleBotStart(middleware, startsBotFromLink);
        }

        const mediaTimestamp = options.mediaTimestamp;
        if(mediaTimestamp !== undefined) {
          getHeavyAnimationPromise().then(() => {
            this.playMediaWithTimestampAndMid({
              lastMsgFullMid,
              middleware,
              mediaTimestamp
            });
          });
        }

        return null;
      }
    } else {
      if(this.peerId) {
        this.lazyLoadQueue.queueId = ++queueId;
        this.managers.apiFileManager.setQueueId(this.chat.bubbles.lazyLoadQueue.queueId);
      }

      this.followStack.length = 0;

      this.passEntities = {
        messageEntityBotCommand: this.chat.isAnyGroup || this.chat.isBot
      };
    }

    if(DEBUG) {
      log('setPeer peerId:', peerId, historyStorage, lastMsgFullMid, topMessageFullMid);
    }

    // add last message, bc in getHistory will load < max_id
    const additionalMid = isJump || [ChatType.Search, ChatType.Scheduled, ChatType.Welcome].includes(chatType) || this.chat.isRestricted ? undefined : overrideAdditionMsgId ?? splitFullMid(topMessageFullMid).mid;
    const additionalFullMid = additionalMid ? makeFullMid(peerId, additionalMid) : undefined;

    let maxBubbleFullMid = EMPTY_FULL_MID;
    if(samePeer) {
      const el = this.getBubbleByPoint('bottom'); // ! this may not work if being called when chat is hidden
      if(el) {
        const elFullMid = getBubbleFullMid(el);
        if(elFullMid) {
          maxBubbleFullMid = elFullMid;
        } else {
          const rendered = this.getRenderedHistory('desc', true);
          maxBubbleFullMid = rendered[0] || EMPTY_FULL_MID;
        }
      }

      if(forceIsFirstLoad) this.isFirstLoad = true;
    } else {
      this.isFirstLoad = true;
      this.destroyResizeObserver();
    }

    const oldChatInner = this.chatInner;
    const oldPlaceholderBubble = this.emptyPlaceholderBubble;
    this.cleanupKeepingPeer(samePeer);
    if(!samePeer) {
      this.peerSettings = cachedPeerSettings;
    }
    this.refreshTestPeerNonContactState();
    const chatInner = this.chatInner = this.createChatInner();
    this.gradientUnion.setInner(chatInner);
    if(samePeer) {
      chatInner.className = oldChatInner.className;
      chatInner.classList.remove('disable-hover', 'is-scrolling');
    } else {
      chatInner.classList.add('bubbles-inner');
    }

    if(!samePeer && !savedPosition?.mids && isGoingToBottomEnd &&
      (chatType === ChatType.Chat || chatType === ChatType.Discussion)) {
      // only reads the worker's cache: asked along with the history, not in the middle of rendering its first screen
      this.openingEphemeralHistory = this.requestEphemeralHistory();
    }

    this.lazyLoadQueue.lock();

    const canScroll = samePeer && sameSearch;
    const haveToScrollToBubble = canScroll || (topMessageFullMid !== EMPTY_FULL_MID && isJump) || isTarget;
    const fromUp = maxBubbleFullMid !== EMPTY_FULL_MID && (lastMsgFullMid === EMPTY_FULL_MID || await (async() => {
      const historyStorage = this.chat.getHistoryStorage();
      const slicedArray = historyStorage?.searchHistory || historyStorage?.history;
      if(slicedArray && slicedArray === historyStorage?.searchHistory) {
        const lastIndex = slicedArray.first.indexOf(lastMsgFullMid);
        const maxIndex = slicedArray.first.indexOf(maxBubbleFullMid);
        return lastIndex < maxIndex;
      } else {
        return splitFullMid(maxBubbleFullMid).mid < splitFullMid(lastMsgFullMid).mid;
      }
    })());
    const scrollFromDown = !fromUp && canScroll;
    const scrollFromUp = !scrollFromDown && fromUp && canScroll;
    this.willScrollOnLoad = scrollFromDown || scrollFromUp;

    this.setPeerOptions = {
      lastMsgFullMid,
      topMessageFullMid,
      savedPosition
    };

    if(this.chat.isBroadcast && this.chat.type === ChatType.Chat) {
      this.loadSponsoredMessages();
    }

    if(!samePeer) {
      this.ranks = undefined;
      this.ranksChatId = undefined;
      this.ranksFromMessages = false;
      this.pendingRankChanges = undefined;
      this.processRanks = undefined;
      this.rankRenderers = new Map();
      this.canShowRanks = false;

      let chatId = this.peerId.toChatId();
      let canShowRanks = this.chat.type !== ChatType.Welcome && this.peerId.isAnyChat() && canHaveMemberTags(apiManagerProxy.getChat(chatId));
      if(this.chat.type === ChatType.Saved && this.chat.threadId !== undefined && !this.chat.threadId.isUser()) {
        const chat = apiManagerProxy.getChat(chatId = this.chat.threadId.toChatId());
        canShowRanks = chat?._ === 'channel';
      }

      if(canShowRanks) {
        this.canShowRanks = true;
        this.ranksChatId = chatId;
        const processRanks = this.processRanks = new Set();
        const isBasicGroup = apiManagerProxy.getChat(chatId)?._ === 'chat';

        const promise = this.managers.acknowledged.appProfileManager.getParticipants({
          id: chatId,
          filter: {_: isBasicGroup ? 'channelParticipantsRecent' : 'channelParticipantsAdmins'},
          limit: 100
        });
        this.ranksFromMessages = !isBasicGroup;
        const pendingRankChanges: Array<() => void> = this.pendingRankChanges = [];

        const installRanks = (ranks: Map<PeerId, BubbleNameRank>) => {
          if(this.processRanks !== processRanks) {
            return;
          }

          this.ranks = ranks;
          this.pendingRankChanges = undefined;
          pendingRankChanges.forEach((callback) => callback());

          getHeavyAnimationPromise().then(() => {
            if(this.processRanks !== processRanks) {
              return;
            }

            processRanks.forEach((callback) => callback());
            this.processRanks = undefined;
          });
        };

        const ackedResult = await m(promise);
        const setRanksPromise = ackedResult.result.then((channelParticipants) => {
          const ranks: Map<PeerId, BubbleNameRank> = new Map();
          (channelParticipants.participants as (ChatParticipant | ChannelParticipant)[]).forEach((participant) => {
            const rank = isBasicGroup ? (participant as ChatParticipant).rank : getParticipantRank(participant);
            if(rank) {
              ranks.set(getParticipantPeerId(participant), {rank, role: getMemberTagRole(participant)});
            }
          });

          installRanks(ranks);
        }, (err) => {
          if((err as ApiError).type !== 'CHAT_ADMIN_REQUIRED') {
            this.log.error('ranks error', err);
          }

          installRanks(new Map());
        });

        if(ackedResult.cached) {
          await m(setRanksPromise);
        }
      }
    }

    let openingReadMaxId: ChatBubbles['openingReadMaxId'];
    if(peerId.isAnyChat()) {
      const promise = this.managers.appMessagesManager.getInboxReadMaxId(peerId, this.chat.threadId);
      promise.catch(noop);
      this.openingReadMaxId = openingReadMaxId = {key: getReadMaxIdKey(peerId, this.chat.threadId), promise};
    }

    const dropOpeningReadMaxId = () => {
      if(this.openingReadMaxId === openingReadMaxId) {
        this.openingReadMaxId = undefined;
      }
    };

    const finishPeerChangeOptions: Parameters<Chat['finishPeerChange']>[0] = {
      peerId,
      isTarget,
      isJump,
      lastMsgId,
      startParam,
      middleware,
      text: options.text,
      entities: options.entities
    };

    let applyPeerChangePromise: ReturnType<Chat['prepareFinishPeerChange']> | undefined;
    let applyInputLayout: (() => void) | undefined;
    const prepareCachedPeerChange = samePeer ? undefined : () => {
      if(!middleware() || applyPeerChangePromise) return;
      finishPeerChangeOptions.deferInputLayout = (layout) => applyInputLayout = layout;
      applyPeerChangePromise = this.chat.prepareFinishPeerChange(finishPeerChangeOptions);
      applyPeerChangePromise.catch(noop);
    };

    const firstScreen = this.getFirstScreen({chatType, peerId, savedPosition, followingUnread, readMaxId, isTarget, isJump, lastMsgFullMid});
    let result: NonNullable<Awaited<ReturnType<ChatBubbles['getHistory']>>>;
    if(!savedPosition?.mids) {
      result = (await m(this.getHistory1(
        !isJump && !additionalFullMid && lastMsgFullMid === topMessageFullMid ? EMPTY_FULL_MID : lastMsgFullMid,
        true,
        isJump,
        additionalFullMid,
        undefined,
        firstScreen,
        prepareCachedPeerChange
      )))!;
    } else {
      if(prepareCachedPeerChange) {
        prepareCachedPeerChange();
        await m(Promise.resolve());
      }

      const {promise, restPromise} = this.renderFirstScreen({history: savedPosition.mids}, firstScreen, (historyResult, sight) => {
        return m(getHeavyAnimationPromise()).then(() => this.performHistoryResult(historyResult, true, true, sight));
      });

      result = {
        promise,
        cached: true,
        waitPromise: restPromise || Promise.resolve()
      };
    }

    this.setPeerCached = result.cached;

    log.warn('got history');// warning

    const {promise, cached} = result;
    if(cached) prepareCachedPeerChange?.();

    if(!cached && (!samePeer || !this.scrollable.container?.querySelector('.bubbles-inner'))) {
      if(!samePeer) {
        (await m(this.chat.prepareFinishPeerChange(finishPeerChangeOptions, true)))?.();
        // flip the staging-slot wallpaper in the same sync block as clearing the old bubbles, or the bg swap can paint a frame ahead of them
        this.chat.revealPreparedBackground();
      }
      this.scrollable.replaceChildren(this.paddingTop, this.paddingBottom);
      this.showOverlaySkeleton(() => this.chat.chatPaddingBottom[0]() + SKELETON_OVERLAY_PADDING);
    }

    animationIntersector.lockGroup(this.chat.animationGroup);
    const setPeerPromise = m(promise).then(async() => {
      dropOpeningReadMaxId();
      log.warn('promise fulfilled');

      const mountedByLastMsgId = haveToScrollToBubble ? await m(lastMsgFullMid !== EMPTY_FULL_MID ? this.getMountedBubble(lastMsgFullMid) : {bubble: this.getLastBubble()}) : undefined;
      if(cached && !samePeer) {
        log.warn('finishing peer change');
        const applyPeerChange = await m(applyPeerChangePromise || this.chat.prepareFinishPeerChange(finishPeerChangeOptions));
        // the outgoing list is replaced below in this same task: what the parts measure while they are put up must not lay it out
        oldChatInner.remove();
        applyPeerChange?.();
        log.warn('finished peer change');
      }

      this.loadingSkeleton?.hide();
      this.startHeldLadder();
      this.setPeerCached = undefined;

      const scrollable = this.scrollable;
      scrollable.lastScrollDirection = 0;
      scrollable.lastScrollPosition = 0;
      this.chat.revealPreparedBackground();
      scrollable.replaceChildren(this.paddingTop, chatInner, this.paddingBottom);
      applyInputLayout?.();
      applyInputLayout = undefined;

      if(oldPlaceholderBubble) {
        this.cleanupPlaceholders(oldPlaceholderBubble);
      }

      this.attachPlaceholderOnRender?.();

      if(!isTarget && this.chat.isPinnedMessagesNeeded()) {
        const pinnedMessage = this.chat.topbar.pinnedMessage;
        const lastMid = isGoingToBottomEnd && !savedPosition?.mids ? this.getLastBubble()?.dataset.mid : undefined;
        if(lastMid !== undefined) pinnedMessage?.testMid(+lastMid, 0);
        else pinnedMessage?.setCorrectIndex(0);
      }

      this.container.classList.toggle('has-groups', !!Object.keys(this.dateMessages).length);

      log.warn('mounted chat', this.chatInner === chatInner, this.chatInner.parentElement, performance.now() - perf);

      animationIntersector.unlockGroup(this.chat.animationGroup);
      animationIntersector.checkAnimations(false, this.chat.animationGroup);

      this.lazyLoadQueue.unlock();

      // a flow the next one has taken over (`setPeerTempId`) ends in PEER_CHANGED_ERROR: check `middleware()` instead of leaving a rejection nobody handles
      const afterSetPromise = Promise.all([
        setPeerPromise,
        getHeavyAnimationPromise()
      ]).catch((err) => {
        if(middleware()) throw err;
      });

      if(savedPosition?.mids) {
        const anchor = savedPosition.anchor && this.getBubble(savedPosition.anchor.fullMid);
        if(anchor?.isConnected && savedPosition.anchor) {
          this.pinBubble(anchor, savedPosition.anchor.top);
        } else if(savedPosition.top !== undefined) {
          scrollable.setScrollPositionSilently(savedPosition.top);
        }
      } else if(haveToScrollToBubble) {
        let unsetPadding: (() => void) | undefined;
        if(scrollFromDown) {
          scrollable.setScrollPositionSilently(99999);
        } else if(scrollFromUp) {
          const set = this.setTopPadding();
          if(set.isPaddingNeeded) {
            unsetPadding = set.unsetPadding;
          }

          scrollable.setScrollPositionSilently(0);
        }

        let bubble: HTMLElement | undefined = (followingUnread && this.firstUnreadBubble) || mountedByLastMsgId?.bubble;
        const foundTarget = !!bubble?.parentElement;
        if(!foundTarget) {
          bubble = this.findNextMountedBubbleByMsgId(lastMsgFullMid, false) || this.findNextMountedBubbleByMsgId(lastMsgFullMid, true);
        }

        let promise: Promise<void> | undefined;
        // ! sometimes there can be no bubble
        if(bubble) {
          const lastBubble = this.getLastBubble();
          const position: ScrollLogicalPosition = followingUnread ? 'start' : (!isJump && !isTarget && lastBubble === bubble ? 'end' : 'center');
          const willHighlight = !followingUnread && isTarget && foundTarget;
          const forceDirection = !samePeer ? FocusDirection.Static : undefined;

          if(position === 'end' && lastBubble === bubble && samePeer) {
            promise = this.scrollToEnd();
          } else if(willHighlight) {
            promise = this.scrollToJumpTarget({
              bubble,
              fullMid: lastMsgFullMid,
              wholeAlbum,
              highlight,
              pollOption,
              forceDirection,
              middleware
            });
          } else {
            promise = this.scrollToBubble(bubble, position, forceDirection);
          }
        }

        if(isTarget && !foundTarget) {
          afterSetPromise.then(() => {
            if(!middleware()) return;
            toastNew({langPackKey: 'MessageNotFound'});
          });
        }

        if(unsetPadding) {
          const _unsetPadding = unsetPadding;
          (promise || Promise.resolve()).then(() => {
            _unsetPadding();
          });
        }
      } else {
        scrollable.setScrollPositionSilently(99999);

        let unread = this.firstUnreadBubble;
        // With one unread message the dialog can supply it before the page reaching the read cursor arrives.
        if(!samePeer && !unread && readMaxId && chatType === ChatType.Chat && !this.chat.isMonoforum) {
          const flags = this.chat.getMessage(topMessageFullMid)?.pFlags;
          if(flags?.unread && !flags.out) unread = this.getBubble(topMessageFullMid);
        }
        if(!samePeer && unread?.parentElement && unread.getBoundingClientRect().top < this.chat.bubblesViewport.getBoundingClientRect().top) {
          this.attachUnreadBubble(unread, this.firstUnreadFullMid || topMessageFullMid, true);
          void this.scrollToBubble(unread, 'start', FocusDirection.Static);
        }
      }

      scrollable.updateThumb(scrollable.lastScrollPosition);

      this.onRenderScrollSet();

      if(result.hasPendingHistory && !scrollable.loadedAll.top && !this.chat.isRestricted) {
        this.showAboveMessagesSkeleton(result.waitPromise);
      }

      this.onScroll();
      // * the place is set silently, and the listener that keeps it for a re-pin hears nothing
      this.saveReflowScrollDebounced();
      void this.loadEphemeralHistory();

      afterSetPromise.then(() => pause(1000)).then(() => fastRaf(() => middleware() && this.rememberLayout())).catch(noop);

      afterSetPromise.then(() => {
        if(!middleware()) {
          return;
        }

        // a refresh is needed once the scroll to where the chat opens is over: it is no scroll of the user's, and its direction must not keep a side from loading (a jump down from far up leaves the list short of the screen)
        getHeavyAnimationPromise().then(() => {
          if(!middleware()) {
            return;
          }

          scrollable.lastScrollPosition = scrollable.scrollPosition;
          scrollable.onScroll();
        });

        const mediaTimestamp = options.mediaTimestamp;
        if(mediaTimestamp !== undefined) {
          const p = cached && !samePeer && liteMode.isAvailable('animations') && this.chat.appImManager.chats.length > 1 ?
            pause(400) :
            Promise.resolve();
          p.then(() => {
            return this.playMediaWithTimestampAndMid({
              lastMsgFullMid,
              middleware,
              mediaTimestamp
            });
          });
        }

        this.settleBotStart(middleware, startsBotFromLink);
      });

      this.chat.dispatchEvent('setPeer', lastMsgId, !isJump);

      Promise.all([
        this.setFetchReactionsInterval(afterSetPromise),
        this.setFetchHistoryInterval({
          afterSetPromise,
          samePeer,
          savedPosition
        })
      ]).then(() => {
        if(!middleware()) return;
        this.requestMissingPeerSettings(peerId);
        log('scrolledAllDown:', scrollable.loadedAll.bottom);
        if(scrollable.loadedAll.bottom && topMessageFullMid !== EMPTY_FULL_MID && !this.unreaded.size && !this.chat.isCovered) {
          this.onScrolledAllDown();
        }
      });

      if(chatType === ChatType.Chat && !this.chat.isPreview && !this.chat.isForumTopic && !this.chat.isCovered) {
        const dialog = await m(
          monoforumThreadId ?
            this.managers.monoforumDialogsStorage.getDialogByParent(peerId, monoforumThreadId) :
            this.managers.appMessagesManager.getDialogOnly(peerId)
        );

        if(dialog?.pFlags.unread_mark) {
          this.managers.appMessagesManager.markDialogUnread({peerId, monoforumThreadId: this.chat.monoforumThreadId, read: true, markOnly: true});
        }
      }
    }).catch((err) => {
      dropOpeningReadMaxId();
      log.error('setPeer promise error:', err);
      if(middleware()) {
        this.loadingSkeleton?.hide();
      }

      throw err;
    });

    return {cached, promise: setPeerPromise};
  }

  public updateLoadingSkeletonLayout() {
    this.loadingSkeleton?.updateLayout();
  }

  public getLoadingSkeletonOptions(bubblelessOverride?: boolean): ChatSkeletonOptions {
    const {isBroadcast, isLikeGroup, isBubbleless, type, peerId, threadId} = this.chat;
    const bubbleless = bubblelessOverride ?? !!isBubbleless;
    const isSavedThread = type === ChatType.Saved && !!threadId;
    let variant: ChatSkeletonVariant;
    if(isBroadcast) {
      variant = 'channel';
    } else if(isSavedThread) {
      variant = threadId === peerId ? 'outgoing' : 'group';
    } else if(peerId === rootScope.myId) {
      variant = 'dm';
    } else if(isLikeGroup) {
      variant = 'group';
    } else {
      variant = 'dm';
    }

    const hasAvatar = isLikeGroup || isVerificationBot(peerId) || this.hasBubblelessPeerAvatars(bubbleless);
    return {
      variant,
      hasAvatar: variant === 'outgoing' || isSavedThread ? false : hasAvatar,
      bubbleless
    };
  }

  private showOverlaySkeleton(getBottomPadding: () => number) {
    this.loadingSkeleton?.show(
      this.container,
      this.scrollable.container,
      {
        ...this.getLoadingSkeletonOptions(),
        getTopPadding: () => this.chat.chatPaddingTop[0]() + SKELETON_OVERLAY_PADDING,
        getBottomPadding
      },
      this.scrollable.container
    );
  }

  private showAboveMessagesSkeleton(waitPromise: Promise<any>) {
    const mountedChatInner = this.chatInner;
    let settled = false;
    // Tie teardown to the mounted history list rather than `setPeerTempId` so a fast-path
    // re-select or in-view jump on the same chat does not orphan the partial skeleton.
    const onDone = () => {
      settled = true;
      if(this.chatInner === mountedChatInner) {
        this.loadingSkeleton?.hide();
      }
    };
    waitPromise.then(onDone, onDone);

    const measureBottomPadding = () => measureAboveAnchorBottomPadding(
      this.container,
      mountedChatInner.querySelector<HTMLElement>('.bubbles-date-group'),
      this.chat.chatPaddingTop[0](),
      this.chat.chatPaddingBottom[0]()
    );

    let initialBottom = -1;
    sequentialDom.measure(() => {
      if(settled || this.chatInner !== mountedChatInner || this.scrollable.loadedAll.top) {
        return;
      }

      initialBottom = measureBottomPadding();
    });
    sequentialDom.mutate(() => {
      if(initialBottom < 0 || settled || this.chatInner !== mountedChatInner || this.scrollable.loadedAll.top) {
        return;
      }

      let cachedInitial: number | undefined = initialBottom;
      this.showOverlaySkeleton(() => {
        if(cachedInitial !== undefined) {
          const value = cachedInitial;
          cachedInitial = undefined;
          return value;
        }

        const next = measureBottomPadding();
        return next < 0 ? this.container.clientHeight : next;
      });
    });
  }

  public playMediaWithTimestampAndMid({
    middleware,
    lastMsgFullMid,
    mediaTimestamp
  }: {
    middleware: () => boolean,
    lastMsgFullMid: FullMid,
    mediaTimestamp: number
  }) {
    this.getMountedBubble(lastMsgFullMid).then((mounted) => {
      if(!middleware() || !mounted) {
        return;
      }

      this.playMediaWithTimestamp(this.getJumpTargets(mounted.bubble, lastMsgFullMid)[0], mediaTimestamp);
    });
  }

  /** Scheduled messages have ids of their own: in the history the same one is another message's */
  private isReplyToOwnList(replyTo?: MessageReplyHeader) {
    return replyTo?._ === 'messageReplyHeader' && this.chat.type === ChatType.Scheduled && !!replyTo.pFlags.reply_to_scheduled;
  }

  private async goToOwnListReply(fullMid: FullMid, timestamp?: number) {
    const middleware = this.getMiddleware();
    const mounted = await this.getMountedBubble(fullMid);
    if(!mounted || !middleware()) return;

    const [target] = this.getJumpTargets(mounted.bubble, fullMid);
    this.scrollToBubble(mounted.bubble, 'center');
    this.highlightBubble(target);
    if(timestamp !== undefined) this.playMediaWithTimestamp(target, timestamp);
  }

  public playMediaWithTimestamp(element: HTMLElement, timestamp: number) {
    const bubble = findUpClassName(element, 'bubble');
    const groupedItem = findUpClassName(element, 'grouped-item');
    const groupedItemMid = groupedItem ? +(groupedItem.dataset.mid ?? 0) : +(bubble.dataset.textMid ?? 0);
    let attachment = bubble.querySelector<HTMLElement>('.attachment');
    if(attachment) {
      if(groupedItemMid) {
        attachment = attachment.querySelector<HTMLElement>(`[data-mid="${groupedItemMid}"]`);
      }

      const media = attachment?.querySelector<HTMLElement>('img, video, canvas');
      if(media) {
        this.checkTargetForMediaViewer(media, undefined, timestamp);
      }
      return;
    }

    const audio = (groupedItem || bubble).querySelector<AudioElement>('.audio');
    if(audio) {
      audio.playWithTimestamp(timestamp);
      return;
    }

    const replyToPeerId = bubble.dataset.replyToPeerId?.toPeerId();
    const replyToMid = +(bubble.dataset.replyToMid ?? 0);
    if(replyToPeerId && replyToMid) {
      const replyTo = (this.chat.getMessage(getBubbleFullMid(bubble)!) as Message.message)?.reply_to;
      if(this.isReplyToOwnList(replyTo)) {
        this.goToOwnListReply(makeFullMid(replyToPeerId, replyToMid), timestamp).catch(noop);
        return;
      }

      const isSamePeer = replyToPeerId === this.peerId;
      if(isSamePeer && isConversationChatType(this.chat.type)) {
        this.chat.setMessageId({lastMsgId: replyToMid, mediaTimestamp: timestamp});
      } else {
        this.chat.appImManager.setInnerPeer({
          stack: this.chat.appImManager.getStackFromElement(bubble),
          peerId: replyToPeerId,
          threadId: isSamePeer ? this.chat.threadId : undefined,
          monoforumThreadId: isSamePeer ? this.chat.monoforumThreadId : undefined,
          lastMsgId: replyToMid,
          mediaTimestamp: timestamp
        });
      }
    }
  }

  private async setFetchReactionsInterval(afterSetPromise: Promise<any>) {
    const middleware = this.getMiddleware();
    const needReactionsInterval = this.chat.isChannel && !this.keepsNoList;
    if(needReactionsInterval) {
      const fetchReactions = () => {
        if(!middleware()) return;

        const rendered = this.isPollingPaused() ? [] : this.getRenderedHistory(undefined, true);
        const map: Map<PeerId, Set<number>> = new Map();
        for(const fullMid of rendered) {
          let message = this.chat.getMessage(fullMid);
          if(!message) continue

          if(message._ === 'message') {
            message = apiManagerProxy.getGroupsFirstMessage(message);
          }

          if(!message) continue;
          const {peerId, mid} = message;
          if(peerId === undefined || mid === undefined) continue;

          let mids = map.get(peerId);
          if(!mids) {
            map.set(peerId, mids = new Set());
          }

          mids.add(mid);
        }

        const promises = [...map.entries()].map(([peerId, mids]) => {
          return this.managers.appReactionsManager.getMessagesReactions(peerId, [...mids]);
        });

        Promise.all(promises).catch(noop).then(() => {
          setTimeout(fetchReactions, 10e3);
        });
      };

      Promise.all([afterSetPromise, getHeavyAnimationPromise(), pause(500)]).then(() => {
        fetchReactions();
      });
    }
  }

  private async setFetchHistoryInterval({
    afterSetPromise,
    savedPosition,
    samePeer
  }: {
    afterSetPromise: Promise<any>,
    savedPosition?: ChatSavedPosition,
    samePeer: boolean
  }) {
    const peerId = this.peerId;
    if(peerId.isUser() || this.keepsNoList) {
      return;
    }

    const middleware = this.getMiddleware();
    const needFetchInterval = await this.managers.appMessagesManager.isFetchIntervalNeeded(peerId);
    const needFetchNew = !!savedPosition?.mids || needFetchInterval;
    if(!needFetchNew) {
      return;
    }

    await afterSetPromise;
    if(!middleware()) {
      return;
    }

    const chatId = peerId.toChatId();
    middleware.onClean(() => {
      this.managers.apiUpdatesManager.unsubscribeFromChannelUpdates(chatId, tabId);
    });

    this.managers.apiUpdatesManager.subscribeToChannelUpdates(chatId, tabId);
  }

  private isHistoryRead() {
    return !this.chat.isPreview && (this.chat.type === ChatType.Chat || this.chat.type === ChatType.Discussion);
  }

  public onScrolledAllDown() {
    if(this.isHistoryRead()) {
      const {peerId, threadId, monoforumThreadId} = this.chat;
      const historyMaxId = this.chat.getHistoryMaxId();

      this.managers.appMessagesManager.readHistory({
        peerId,
        maxId: historyMaxId,
        threadId,
        monoforumThreadId,
        force: true
      });
    }
  }

  public async finishPeerChange() {
    const {canWrite, hasMessages} = await namedPromises({
      canWrite: this.chat.canSend(),
      hasMessages: this.chat.hasMessages()
    });

    const middleware = this.getMiddleware();

    const {isBroadcast, isLikeGroup, peerId, isTemporaryThread, noInput} = this.chat;

    return () => {
      this.chatInner.classList.toggle('has-rights', canWrite);
      this.layoutMembership = {peerId: this.peerId, action: getChatMembershipAction(this.chat.peer)};
      this.container.classList.toggle('is-chat-input-hidden', !canWrite && !this.chat.appConfig.freeze_since_date);

      const tmpThreadCls = 'is-temporary-thread';
      if(!isTemporaryThread && this.container.classList.contains(tmpThreadCls)) {
        setTimeout(() => {
          if(!middleware()) return;
          this.container.classList.remove(tmpThreadCls);
        }, 200);
      }
      if(isTemporaryThread) {
        this.container.classList.add(tmpThreadCls);
      }

      [this.chatInner, this.remover].forEach((element) => {
        element.classList.toggle('is-chat', isLikeGroup);
        element.classList.toggle('no-messages', !hasMessages);
        element.classList.toggle('is-broadcast', isBroadcast);
      });
      this.updateMessageAvatarsClass(peerId);

      this.createResizeObserver();
      // read in the next frame: a read right before the new bubbles are mounted laid out the list on its way out
      fastRaf(() => {
        if(!middleware()) return;
        this.reflowAnchorWidth = this.chatInner.offsetWidth;
        this.reflowWasWidth = this.reflowAnchorWidth || this.reflowWasWidth;
      });
    };
  }

  public updateHasMessages() {
    const hasMessages = this.hasRenderedEphemeralMessages() || this.chat.hasMessages();
    [this.chatInner, this.remover].forEach((element) => {
      element.classList.toggle('no-messages', !hasMessages);
    });
  }

  private async processBatch(...args: Parameters<ChatBubbles['batchProcessor']['process']>) {
    const [loadQueue, m, log] = args;

    type BatchItem = NonNullable<typeof loadQueue[number]>;
    const filterQueue = (queue: typeof loadQueue): BatchItem[] => {
      return queue.filter((details): details is BatchItem => {
        if(!details) {
          return false;
        }

        // the message can be deleted during rendering, or sent: `history_update` gives its item the server id once this batch is done; dropping it left its bubble out of every group
        const {message} = details;
        const mid = getMid(message);
        const sentMid = mid !== undefined ? this.changedMids.get(mid) : undefined;
        if(sentMid === undefined || !isMessage(message)) {
          return this.getBubble(this.makeFullMid(message)) === details.bubble;
        }

        if(this.getBubble(makeFullMid(message.peerId!, sentMid)) !== details.bubble) {
          return false;
        }

        // Scheduled sends have no history_update to rekey the grouping item, so use the confirmed message for grouping.
        if(this.chat.type === ChatType.Scheduled) {
          details.message = this.chat.getMessageByPeer(message.peerId!, sentMid) as MyMessage || message;
        }

        return true;
      });
    };

    let filteredQueue = filterQueue(loadQueue);

    log('messages rendered');

    const {firstGroup, lastGroup} = this.bubbleGroups;
    const firstMid = firstGroup?.firstMid;
    const lastMid = lastGroup?.lastMid;

    const {groups, avatarPromises} = this.groupBubbles(filteredQueue.filter((details) => details.updatePosition));

    const {firstGroup: newFirstGroup, lastGroup: newLastGroup} = this.bubbleGroups;
    const newFirstMid = newFirstGroup?.firstMid;
    let newLastMid: number | undefined = newLastGroup?.lastMid;

    const sponsoredItem = filteredQueue.find(({message}) => message?._ === 'message' && message.pFlags.sponsored);
    if(sponsoredItem) {
      newLastMid = getMid(sponsoredItem.message);
    }

    const changedTop = firstMid !== newFirstMid;
    const changedBottom = !!lastGroup && lastMid !== newLastMid;

    const firstItem = filteredQueue[0];
    const firstReverse = firstItem?.reverse;
    const isOneSide = filteredQueue.every(({reverse}) => reverse === firstReverse);
    const reverse = isOneSide ? firstReverse : changedTop && !changedBottom;

    log('changed ends', changedTop, changedBottom);

    const promises = filteredQueue.reduce((acc, details) => {
      const perf = performance.now();

      const promises = details.promises.slice();
      const timePromises = promises.map(async(promise) => (await promise, performance.now() - perf));
      Promise.all(timePromises).then((times) => {
        log.groupCollapsed('media message time', performance.now() - perf, details, times);
        times.forEach((time, idx) => {
          log('media message time', time, idx, promises[idx]);
        });
        log.groupEnd();
      });

      acc.push(...details.promises);
      return acc;
    }, [] as Promise<any>[]);

    promises.push(...avatarPromises);

    promises.push(getHeavyAnimationPromise());
    if(this.bubbleTransitionPromise) promises.push(this.bubbleTransitionPromise);

    log('media promises to call', promises, filteredQueue, this.isHeavyAnimationInProgress);
    // bound the wait: a promise that never settles slips through `.catch(noop)` and parks the batch, leaving the chat unopenable with no error
    await m(withTimeout(Promise.all([...promises, this.setUnreadDelimiter()]).catch(noop), MEDIA_PROMISES_TIMEOUT));
    // a list built off screen (an opening) is mounted by setPeer without waiting for a frame
    if(this.chatInner.parentElement) await m(fastRafPromise());
    log('media promises end');

    filteredQueue = filterQueue(filteredQueue);

    const {restoreScroll, scrollSaver} = this.prepareToSaveScroll(
      reverse,
      firstMid === newFirstMid,
      lastMid === newLastMid
    );

    if(filteredQueue.some((details) => details.canAnimateLadder)) {
      this.messagesQueueOnRenderAdditional?.();
    }

    const renderedBubbles = new Set(filteredQueue.map(({bubble}) => bubble));
    const replacementTransition = this.captureReplacementTransition(renderedBubbles);
    // Keep the replaced sources alive through the transition because an old sticker frame may still be coming from its worker.
    const replacedSources: HTMLElement[] = [];
    this.commitBubbleReplacements(renderedBubbles, scrollSaver, groups, replacementTransition && replacedSources);

    if(this.chat.selection.isSelecting) {
      filteredQueue.forEach(({bubble}) => {
        this.chat.selection.toggleElementCheckbox(bubble, true);
      });
    }

    filteredQueue.forEach(({message, bubble, updatePosition}) => {
      if(isMessage(message) && message.pFlags.local && updatePosition) {
        this.chatInner[(message as Message.message).pFlags.sponsored ? 'append' : 'prepend'](bubble);
        return;
      }
    });

    this.bubbleGroups.mountUnmountGroups(groups);
    if(this.onLadderGroupsMounted) {
      const cb = this.onLadderGroupsMounted;
      this.onLadderGroupsMounted = undefined;
      cb();
    }
    if(this.chat.selection.isSelecting) {
      this.chat.selection.refreshSelectionGroup();
    }

    this.updatePlaceholderPosition?.();

    if(reverse && changedTop && this.loadingSkeleton?.hasTopPagination) {
      this.loadingSkeleton.hideTopPagination(false);
    }

    restoreScroll?.();
    if(this.loadingSkeleton?.isVisible) {
      if(reverse && changedTop && this.chatInner.isConnected) {
        // Start the crossfade once the visible partial-history batch mounts instead of recalculating
        // bottomPadding against the prepended messages (which would snap `surface.hidden = true`).
        this.loadingSkeleton.hide();
      } else {
        this.loadingSkeleton.updateLayout();
      }
    }
    this.showBubbleTransition(replacementTransition);
    if(replacedSources.length) {
      (this.bubbleTransitionPromise || Promise.resolve()).then(() => {
        replacedSources.forEach((bubble) => bubble.middlewareHelper?.destroy());
      });
    }

    m(pause(!this.chat.setPeerPromise ? 0 : 1000))
    .then(() => m(getHeavyAnimationPromise()))
    .then(() => {
      this.lazyLoadQueue.setAllSeen();
    }).catch(noop);
  }

  public renderMessagesQueue(options: ReturnType<ChatBubbles['safeRenderMessage']>) {
    return this.batchProcessor.addToQueue(options);
  }

  private captureReplacementTransition(renderedBubbles: ReadonlySet<HTMLElement>) {
    if(this.bubbleTransitionPromise) {
      return;
    }

    const replaced = new Map<HTMLElement, HTMLElement>();
    for(const [bubble, transaction] of this.bubblesToReplace) {
      if(
        renderedBubbles.has(bubble) &&
        this.getBubble(transaction.fullMid) === bubble &&
        transaction.source.isConnected
      ) {
        replaced.set(transaction.source, bubble);
      }
    }

    if(!replaced.size || replaced.size !== renderedBubbles.size) {
      return;
    }

    const transition = captureBubbleTransition({
      bubbles: replaced.keys(),
      container: this.scrollable.container,
      busy: (bubble) => !!this.sendFlights?.whenLanded(bubble),
      replacing: true
    });
    replaced.forEach((bubble, source) => transition?.replace(source, bubble));
    return transition;
  }

  private commitBubbleReplacements(
    renderedBubbles: ReadonlySet<HTMLElement>,
    scrollSaver: ScrollSaver | undefined,
    groups: ReturnType<ChatBubbles['groupBubbles']>['groups'],
    keptSources?: HTMLElement[]
  ) {
    for(const [bubble, transaction] of this.bubblesToReplace) {
      if(!renderedBubbles.has(bubble)) {
        continue;
      }

      if(this.getBubble(transaction.fullMid) !== bubble) {
        // another synchronous owner (deletion/rekey) won: the stale transaction must not eject the visible source
        this.bubblesToReplace.delete(bubble);
        this.bubbleGroups.changeBubbleByBubble(bubble, transaction.source);
        this.hiddenLinksPendingBubbles.delete(bubble);
        this.ejectWatchedBubble(bubble);
        continue;
      }

      if(scrollSaver) {
        scrollSaver.replaceSaved(transaction.source, bubble);
      }

      if(this.agentQuestionBubble === transaction.source) {
        this.agentQuestionBubble = bubble;
      }

      this.hiddenLinksPendingBubbles.delete(transaction.source);
      if(keptSources) {
        this.unobserveBubble(transaction.source);
        transaction.source.remove();
        keptSources.push(transaction.source);
      } else {
        this.ejectWatchedBubble(transaction.source);
      }

      const regroupMessage = transaction.regroupMessage;
      if(regroupMessage) {
        // `false` defers every affected group mount to the single `mountUnmountGroups` call below
        const regrouped = this.repositionMessageBubble(bubble, regroupMessage, false);
        for(const group of regrouped) {
          if(!groups.includes(group)) groups.push(group);
        }
      }

      const item = this.bubbleGroups.getItemByBubble(bubble);
      if(!item) {
        this.log.error('NO ITEM BY BUBBLE', bubble);
      } else {
        item.mounted = false;
        if(item.group && !groups.includes(item.group)) {
          groups.push(item.group);
        }
      }

      this.bubblesToReplace.delete(bubble);
    }
  }

  private findPendingBubbleReplacement(bubble: HTMLElement) {
    const direct = this.bubblesToReplace.get(bubble);
    if(direct) return {candidate: bubble, transaction: direct};

    for(const [candidate, transaction] of this.bubblesToReplace) {
      if(transaction.source === bubble) return {candidate, transaction};
    }
  }

  private adoptBubbleReplacementSource(transaction: BubbleReplacementTransaction) {
    const message = transaction.regroupMessage;
    if(!message) return;

    const bubble = transaction.source;
    const previousFullMid = getBubbleFullMid(bubble);
    const previousMid = +bubble.dataset.mid!;
    if(previousFullMid && previousFullMid !== transaction.fullMid && this.bubbles[previousFullMid] === bubble) {
      delete this.bubbles[previousFullMid];
    }

    this.bubbles[transaction.fullMid] = bubble;
    this.skippedMids.delete(transaction.fullMid);
    bubble.dataset.mid = '' + message.mid;
    bubble.dataset.timestamp = '' + message.date;
    this.repositionMessageBubblePreservingScroll(bubble, message);
    this.updateSolidMessageBodyIdentity(bubble, message, previousMid, true);
  }

  private cancelPendingBubbleReplacement(bubble: HTMLElement) {
    const replacement = this.findPendingBubbleReplacement(bubble);
    if(!replacement) return {bubble, cancelled: false};
    const {candidate, transaction} = replacement;

    // a server-id rekey owns the visible message: cancel the replacement transaction first, so a late staging resolve/reject owns no mapping
    this.bubblesToReplace.delete(candidate);
    if(this.bubbles[transaction.fullMid] === candidate) {
      if(transaction.rollbackFullMidBubble) {
        this.bubbles[transaction.fullMid] = transaction.rollbackFullMidBubble;
      } else {
        delete this.bubbles[transaction.fullMid];
      }
    }
    this.skippedMids.delete(transaction.fullMid);
    this.bubbleGroups.changeBubbleByBubble(candidate, transaction.source);
    this.hiddenLinksPendingBubbles.delete(candidate);
    this.hiddenLinksPendingBubbles.delete(transaction.source);
    setBubbleHiddenLinksPending(transaction.source, false);
    setBubbleHiddenLinksFallback(transaction.source, false);
    delete transaction.source.dataset.hiddenLinks;
    this.ejectWatchedBubble(candidate);
    return {bubble: transaction.source, cancelled: true};
  }

  public groupBubbles(items: Array<{
    bubble: HTMLElement,
    message: Message.message | Message.messageService | AdminLog,
    reverse: boolean
  }>) {
    let modifiedGroups: typeof groups | undefined;

    if(this.chat.type === ChatType.Scheduled) {
      modifiedGroups = new Set();
      items.forEach(({bubble, message}) => {
        const item = this.bubbleGroups.getItemByBubble(bubble);
        const group = item?.group;
        if(group && item.message.date !== message.date) {
          this.bubbleGroups.removeItem(item);
          modifiedGroups!.add(group);
        }
      });
    }

    // Group history first so ephemeral messages can take their position from the surrounding history.
    const [ephemeralItems, historyItems] = partition(items, ({message}) => isEphemeralMessage(message));
    for(const {bubble, message, reverse} of historyItems.concat(ephemeralItems)) {
      this.bubbleGroups.prepareForGrouping(bubble, message, reverse);
    }

    const groups = this.bubbleGroups.groupUngrouped();

    const avatarPromises = Array.from(groups).map((group) => {
      const firstItem = group.firstItem;
      if(!firstItem) {
        return;
      }

      const shouldHaveAvatar = this.isAvatarNeeded(firstItem.message);
      if(shouldHaveAvatar) {
        if(group.avatar) {
          return;
        }

        return group.createAvatar(firstItem.message);
      }
    }).filter((promise): promise is Promise<void> => !!promise);

    if(modifiedGroups) {
      for(const group of modifiedGroups) {
        groups.add(group);
      }
    }

    return {
      groups: [...groups],
      avatarPromises
    };
  }

  public getMiddleware(additionalCallback?: () => boolean) {
    return this.middlewareHelper.get(additionalCallback);
  }

  private wrapMediaSpoiler({
    media,
    promise,
    middleware,
    attachmentDiv,
    sensitive,
    inLink
  }: {
    media: Photo.photo | MyDocument,
    promise: Promise<any>,
    middleware: Middleware,
    attachmentDiv: HTMLElement,
    sensitive?: boolean,
    inLink?: boolean
  }) {
    return attachMediaSpoiler(attachmentDiv, middleware, promise.catch(noop).then((result) => ({
      media,
      width: parseInt(attachmentDiv.style.width),
      height: parseInt(attachmentDiv.style.height),
      sensitive,
      inLink,
      video: result?.video instanceof HTMLVideoElement ? result.video : undefined,
      animationGroup: this.chat.animationGroup
    })));
  }

  public wrapSticker(
    context: BubbleContext,
    options: {
      doc: MyDocument | Promise<MyDocument>,
      size?: MediaSize,
      container: HTMLElement,
      loop?: boolean,
      play?: boolean,
      boxSize?: MediaSize,
      manual?: boolean,
      initFrame?: number,
      eager?: boolean,
      noFadeIn?: boolean,
      width?: number,
      height?: number,
      sensitive?: boolean
    }
  ) {
    const {
      size,
      loop = true,
      play = true,
      manual,
      initFrame,
      eager,
      container,
      noFadeIn,
      doc,
      width,
      height,
      sensitive
    } = options;
    let {boxSize} = options;
    context.bubble.classList.add('sticker');
    context.canHaveTail = false;
    context.isStandaloneMedia = true;

    const isAnimated = !!size || (doc as MyDocument).animated;
    if(isAnimated) {
      context.bubble.classList.add('sticker-animated');
    }

    const sizes = mediaSizes.active;
    const isEmoji = context.bubble.classList.contains('emoji-big');
    boxSize ||= isEmoji ? sizes.emojiSticker : (isAnimated ? sizes.animatedSticker : sizes.staticSticker);
    setAttachmentSize({
      photo: size ? undefined : doc as MyDocument,
      size,
      element: container,
      boxWidth: boxSize.width,
      boxHeight: boxSize.height,
      noMinSize: true
    });
    context.bubbleContainer.style.minWidth = container.style.width;
    context.bubbleContainer.style.minHeight = container.style.height;
    if(sensitive) {
      this.coverSensitiveSticker(container, context.middleware);
    }

    const noPremium = (context.messageMedia as MessageMedia.messageMediaDocument)?.pFlags?.nopremium;
    return callbackify(doc, (doc) => {
      if(!context.middleware()) {
        return;
      }

      const ret = wrapSticker({
        doc,
        div: container,
        middleware: context.middleware,
        lazyLoadQueue: manual || eager ? undefined : this.lazyLoadQueue,
        group: manual ? 'none' : this.chat.animationGroup,
        play,
        liteModeKey: manual ? false : 'stickers_chat',
        loop: isEmoji ? false : loop,
        emoji: isEmoji ? context.messageMessage : undefined,
        withThumb: true,
        loadPromises: context.loadPromises,
        isOut: context.isOut,
        noPremium,
        scrollable: this.scrollable,
        showPremiumInfo: () => {
          const a = anchorCallback(() => {
            hideToast();
            if(doc.stickerSetInput) showStickersPopup(doc.stickerSetInput, undefined, this.chat.input);
          });

          toastNew({
            langPackKey: 'Sticker.Premium.Click.Info',
            langPackArguments: [a]
          });
        },
        initFrame,
        needFadeIn: noFadeIn ? false : undefined,
        width,
        height
      });

      const effectThumb = getStickerEffectThumb(doc);
      if((effectThumb || isEmoji) && !sensitive && (context.isInUnread || context.isOutgoing)) {
        this.observer.observe(context.bubble, this.stickerEffectObserverCallback);
      }

      return ret;
    });
  }

  private coverSensitiveSticker(container: HTMLElement, middleware: Middleware) {
    container.classList.add('is-sensitive-sticker', 'is-blurred');
    let release: (() => void) | undefined = animationIntersector.holdUnder(container);
    const letGo = () => {
      release?.();
      release = undefined;
    };
    middleware.onClean(letGo);
    container.append(wrapSensitiveStickerSpoiler({
      middleware,
      onReveal: () => {
        container.classList.remove('is-blurred');
        letGo();
      }
    }));
  }

  public getBubble(peerId: PeerId | string, mid?: number) {
    let fullMid: string;
    if(mid) {
      fullMid = makeFullMid(peerId as PeerId, mid);
    } else {
      fullMid = peerId as string;
    }

    return this.bubbles[fullMid];
  }

  public async renderWebPagePreview({
    message,
    media,
    middleware
  }: {
    message: Message.message,
    media: MessageMedia.messageMediaWebPage,
    middleware: Middleware
  }) {
    const middlewareHelper = getMiddleware();
    const previewMiddleware = middlewareHelper.get();
    middleware.onDestroy(() => middlewareHelper.destroy());

    const url = media.webpage._ === 'webPage' ? media.webpage.url : '';
    const urlEntity: MessageEntity.messageEntityUrl = {
      _: 'messageEntityUrl',
      offset: 0,
      length: url.length
    };
    const previewMessage: Message.message = {
      ...message,
      pFlags: {
        out: message.pFlags.out,
        is_outgoing: message.pFlags.is_outgoing
      },
      message: url,
      entities: [urlEntity],
      media,
      grouped_id: undefined,
      reply_markup: undefined,
      reply_to: undefined,
      replies: undefined,
      reactions: undefined,
      fwd_from: undefined,
      fwdFromId: undefined,
      via_bot_id: undefined,
      viaBotId: undefined,
      post_author: undefined,
      factcheck: undefined,
      suggested_post: undefined,
      rich_message: undefined,
      sponsoredMessage: undefined,
      totalEntities: [urlEntity]
    };

    const {bubble} = await this.renderPreviewBubble(previewMessage, middlewareHelper);
    if(!middleware() || !previewMiddleware()) return;

    const box = bubble.querySelector<HTMLAnchorElement>('.webpage');
    box?.remove();
    return box;
  }

  public async renderPreviewBubble(message: Message.message, middlewareHelper: MiddlewareHelper, translated?: boolean) {
    const bubble = document.createElement('div');
    bubble.middlewareHelper = middlewareHelper;
    bubble.dataset.mid = '' + message.mid;
    bubble.dataset.peerId = '' + message.peerId;
    bubble.dataset.timestamp = '' + message.date;
    const result = await this.renderMessage({message, bubble, middleware: middlewareHelper.get(), previewOnly: true, translated});
    return {bubble, result};
  }

  // a web page's box is a link the browser follows on any click nobody cancelled, and the delegated listener misses some (Enter on the focused link, a press let go beside it, on touch the click after a press something else took): a box that asks before it opens asks before those too
  private onMaskedWebPageClick = (event: MouseEvent) => {
    if(event.defaultPrevented) return;

    const webPageContainer = findUpClassName(event.target, 'webpage') as HTMLAnchorElement;
    if(webPageContainer?.dataset.callback === 'showMaskedAlert') {
      this.dispatchWebPageClick(webPageContainer, event);
    }
  };

  public dispatchWebPageClick(webPageContainer: HTMLAnchorElement, event: MouseEvent) {
    const target = event.target instanceof Element ? event.target : undefined;
    const mediaSpoiler = target?.closest<HTMLElement>('.' + MEDIA_SPOILER_CLASS);
    if(mediaSpoiler) {
      onMediaSpoilerClick({mediaSpoiler, event});
      cancelWebPageLink(event);
      return false;
    }

    if(target?.closest('.webpage-name-tip')) return false;
    if(target?.closest('.webpage-preview-resizer') && !isAdPicture(webPageContainer.closest('.bubble'))) {
      event.preventDefault();
      cancelWebPageLink(event);
      return false;
    }

    const targetAnchor = target?.closest('a') || webPageContainer;

    const callback = webPageContainer.dataset.callback as Parameters<typeof addAnchorListener>[0]['name'];
    if(callback) {
      (window as any)[callback](targetAnchor, event);
      cancelWebPageLink(event);
    }

    const footerButton = target?.closest<HTMLElement>('.webpage-footer-button');
    const webPageCallback = (footerButton && this.webPageClickCallbacks.get(footerButton)) ||
      this.webPageClickCallbacks.get(webPageContainer);
    webPageCallback?.(event);
    return true;
  }

  private async safeRenderMessage({
    message,
    reverse,
    bubble,
    updatePosition = true,
    processResult,
    canAnimateLadder,
    sight
  }: {
    message: Message.message | Message.messageService | AdminLog,
    reverse?: boolean,
    bubble?: HTMLElement,
    updatePosition?: boolean,
    processResult?: (result: ReturnType<ChatBubbles['renderMessage']>, bubble: HTMLElement) => typeof result,
    canAnimateLadder?: boolean,
    sight?: RenderSight
  }) {
    const fullMid = this.makeFullMid(message);
    if(!message) {
      return;
    }

    if(this.renderingMessages.has(fullMid)) {
      if(bubble) {
        this.pendingRerenders.set(fullMid, {message, reverse, updatePosition, processResult, canAnimateLadder});
      }

      return;
    }

    if(this.getBubble(fullMid) && !bubble) {
      return;
    }

    const chatInnerMiddlewareHelper = this.chatInnerMiddlewareHelper;
    if(!chatInnerMiddlewareHelper) return;
    const chatInner = this.chatInner;
    const middlewareHelper = chatInnerMiddlewareHelper.get().create();
    const middleware = middlewareHelper.get();
    const realMiddleware = this.getMiddleware();
    const replacedBubble = bubble;
    const previousFullMidBubble = this.bubbles[fullMid];
    const previousFullMidSkipped = this.skippedMids.has(fullMid);
    const bubbleGroups = this.bubbleGroups;
    let newBubble: HTMLElement | undefined;
    let replacementTransaction: BubbleReplacementTransaction | undefined;
    let discarded = false;
    const discardUncommittedBubble = () => {
      if(discarded || !newBubble) return;
      discarded = true;

      const ownsFullMid = this.bubbles[fullMid] === newBubble;
      const ownedReplacement = replacementTransaction &&
        this.bubblesToReplace.get(newBubble) === replacementTransaction ?
        replacementTransaction :
        undefined;

      if(ownsFullMid) {
        const rollbackBubble = ownedReplacement ?
          (ownedReplacement.regroupMessage ?
            ownedReplacement.source :
            ownedReplacement.rollbackFullMidBubble) :
          previousFullMidBubble;
        if(rollbackBubble) this.bubbles[fullMid] = rollbackBubble;
        else delete this.bubbles[fullMid];

        if(replacedBubble) {
          if(ownedReplacement && ownedReplacement.regroupMessage) {
            this.skippedMids.delete(fullMid);
          } else {
            const wasSkipped = ownedReplacement ?
              ownedReplacement.previousFullMidSkipped :
              previousFullMidSkipped;
            if(wasSkipped) this.skippedMids.add(fullMid);
            else this.skippedMids.delete(fullMid);
          }
        }
      }

      if(ownedReplacement) {
        this.bubblesToReplace.delete(newBubble);
        bubbleGroups.changeBubbleByBubble(newBubble, ownedReplacement.source);
        if(ownsFullMid && ownedReplacement.regroupMessage) {
          this.adoptBubbleReplacementSource(ownedReplacement);
        }
      }

      this.hiddenLinksPendingBubbles.delete(newBubble);

      // once the peer middleware is stale, an already-visible bubble in its captured root survives until that root detaches; every other undefined result is uncommitted
      const keepVisibleUntilGenerationDetach = !realMiddleware() &&
        newBubble.isConnected &&
        chatInner.contains(newBubble);
      if(!keepVisibleUntilGenerationDetach) {
        this.unobserveBubble(newBubble);
        newBubble.remove();
        middlewareHelper.destroy();
      }
    };

    if(this.chat.isBotforum && this.chat.threadId && message?._ === 'messageService' && message?.action?._ === 'messageActionTopicEdit' && this.placeholderTopicIconContainer) {
      const threadId = this.chat.threadId;
      const container = this.placeholderTopicIconContainer;
      const middleware = findUpClassName(container, 'bubble')?.middlewareHelper?.get();
      (async() => {
        const topic = await this.managers.dialogsStorage.getForumTopic(this.peerId, threadId);
        if(!realMiddleware() || !topic || !middleware?.()) return;
        container.replaceChildren(
          await wrapTopicIcon({topic, middleware, customEmojiSize: TOPIC_ICON_SIZE})
        );
      })();
    }

    let result: (NonNullable<Awaited<ReturnType<ChatBubbles['renderMessage']>>> & {
      updatePosition: typeof updatePosition,
      canAnimateLadder?: boolean
    }) | undefined;
    try {
      this.renderingMessages.add(fullMid);

      newBubble = document.createElement('div');
      if(isMessage(message)) {
        if(Modes.a11y) newBubble.tabIndex = 0;
        newBubble.setAttribute('role', 'article');
      }
      newBubble.middlewareHelper = middlewareHelper;
      // one whose content is put into it by whoever asked for it is built again with the chat
      if(import.meta.hot && !processResult) {
        const hostBubble = newBubble;
        hotHost(import.meta.hot, hostBubble, {
          whole: true,
          // a sent message takes its server id in the bubble it has
          rerender: () => void this.safeRenderMessage({message: isMessage(message) && this.chat.getMessage(getBubbleFullMid(hostBubble)!) || message, reverse, bubble: hostBubble})
        });
      }
      newBubble.dataset.mid = '' + (isMessage(message) ? message.mid : message.id);
      newBubble.dataset.peerId = '' + (isMessage(message) ? message.peerId : this.chat.peerId);
      newBubble.dataset.timestamp = '' + message.date;
      realMiddleware.onClean(destroyDetachedBubble.bind(null, new WeakRef(newBubble), middlewareHelper));

      if(bubble) {
        const previousTransaction = this.bubblesToReplace.get(bubble);
        let source = bubble;
        let rollbackFullMidBubble: HTMLElement | undefined = previousFullMidBubble;
        let rollbackFullMidSkipped = previousFullMidSkipped;
        if(previousTransaction) {
          source = previousTransaction.source;
          this.bubblesToReplace.delete(bubble);

          if(previousTransaction.fullMid === fullMid) {
            rollbackFullMidBubble = previousTransaction.rollbackFullMidBubble;
            rollbackFullMidSkipped = previousTransaction.previousFullMidSkipped;
          } else if(this.bubbles[previousTransaction.fullMid] === bubble) {
            if(previousTransaction.rollbackFullMidBubble) {
              this.bubbles[previousTransaction.fullMid] = previousTransaction.rollbackFullMidBubble;
            } else {
              delete this.bubbles[previousTransaction.fullMid];
            }
            if(previousTransaction.previousFullMidSkipped) {
              this.skippedMids.add(previousTransaction.fullMid);
            } else {
              this.skippedMids.delete(previousTransaction.fullMid);
            }
          }

          this.hiddenLinksPendingBubbles.delete(bubble);
        }

        this.skippedMids.delete(fullMid);
        replacementTransaction = {
          source,
          fullMid,
          rollbackFullMidBubble,
          previousFullMidSkipped: rollbackFullMidSkipped,
          regroupMessage: previousTransaction?.regroupMessage && message._ === 'message' ?
            message :
            previousTransaction?.regroupMessage
        };
        this.bubblesToReplace.set(newBubble, replacementTransaction);
        this.bubbleGroups.changeBubbleByBubble(bubble, newBubble);
        if(previousTransaction) this.ejectWatchedBubble(bubble);
      }

      const renderedBubble = bubble = this.bubbles[fullMid] = newBubble;
      let originalPromise: ReturnType<ChatBubbles['renderMessage']>;

      if(isMessage(message)) {
        originalPromise = this.renderMessage({message, reverse, bubble, middleware, sight});
      } else {
        originalPromise = this.renderLog({log: message, bubble, reverse, middleware})
        .then((ret) => {
          if(ret) ret.message = message;
          return ret;
        });
      }

      if(processResult) {
        originalPromise = processResult(originalPromise, bubble);
      }

      const promise = originalPromise.then((r) => {
        if(!r || !realMiddleware()) return;
        if(sight?.isOnScreen?.((message as MyMessage).mid!)) {
          this.lazyLoadQueue.loadNow(({div, isPicture}) => !!isPicture && renderedBubble.contains(div));
        }

        makeMediaPreviewsAccessible(renderedBubble);
        if(isAdPicture(renderedBubble)) {
          renderedBubble.querySelector('.webpage-preview .media-photo')?.setAttribute('aria-label', (message as Message.message).sponsoredMessage!.button_text);
        }

        return {...r, updatePosition, canAnimateLadder} as NonNullable<typeof result>;
      });

      this.renderMessagesQueue(promise.then((result) => {
        if(!result) discardUncommittedBubble();
        return result;
      }, (): undefined => {
        discardUncommittedBubble();
        return undefined;
      }));

      result = await promise;
      if(!realMiddleware()) {
        discardUncommittedBubble();
        return;
      }

      if(!result) {
        discardUncommittedBubble();
        if(!replacedBubble) this.skippedMids.add(fullMid);
      }
    } catch(err) {
      discardUncommittedBubble();
      this.log.error('renderMessage error:', err);
    }

    if(!realMiddleware()) {
      return;
    }

    this.renderingMessages.delete(fullMid);
    this.reconcilePendingStreamedMessageUpdate(fullMid);
    this.renderPendingRerender(fullMid);
    return result;
  }

  private renderPendingRerender(fullMid: FullMid) {
    const options = this.pendingRerenders?.get(fullMid);
    if(!options) return;
    this.pendingRerenders.delete(fullMid);

    const bubble = this.getBubble(fullMid);
    if(!bubble) {
      return;
    }

    const {message} = options;
    void this.safeRenderMessage({
      ...options,
      message: isMessage(message) ? this.getMessageAsItIsNow(message as MyMessage) : message,
      bubble
    });
  }

  private rerenderWhenLoaded(bubble: HTMLElement, message: MyMessage) {
    if(this.getBubble(makeFullMid(message)) !== bubble) {
      return;
    }

    void this.safeRenderMessage({message: this.getMessageAsItIsNow(message), reverse: true, bubble});
  }

  /** The server's message, if the one being drawn was sent meanwhile: `message_sent` came before there was anything to change */
  private getSentWhileDrawn(message: MyMessage) {
    const sentMid = message.pFlags.is_outgoing ? this.changedMids.get(message.mid!) : undefined;
    return sentMid === undefined ? undefined : this.getMessageAsItIsNow(message, sentMid);
  }

  private getMessageAsItIsNow(message: MyMessage, mid = message.mid) {
    if(message.pFlags.local || mid === undefined) {
      return message;
    }

    const current = this.chat.getMessageByPeer(message.peerId!, mid) as MyMessage;
    return current?.peerId === message.peerId && current.mid === mid ? current : message;
  }

  private setBubbleSendingStatus(bubble: HTMLElement, status?: SendingStatusIconState, first?: boolean) {
    !first && bubble.classList.remove('is-sending', 'is-error', 'is-sent', 'is-read');
    status && bubble.classList.add('is-' + status);
    bubble.querySelectorAll('.time, .time-inner').forEach((element) => {
      // the status is not necessarily the first child (the replies counter can be prepended): look up the previous status itself
      const previous = element.querySelector<HTMLElement>(':scope > .time-sending-status');
      if(!status) {
        previous?.remove();
        return;
      }

      if(previous && setSendingStatusIconState(previous, status, !first && element.classList.contains('time-inner'))) {
        return;
      }

      const newIcon = SendingStatusIcon(status, 'time-sending-status');
      if(previous) {
        previous.replaceWith(newIcon);
      } else {
        element.prepend(newIcon);
      }
    });
  }

  private setBubblePinned(bubble: HTMLElement, pinned: boolean) {
    bubble.querySelectorAll('.time, .time-inner').forEach((element) => {
      const icon = element.querySelector(':scope > .time-pinned');
      if(!pinned || icon) {
        if(!pinned) icon?.remove();
        return;
      }

      const pin = Icon('pinnedchat_filled', 'time-icon', 'time-pinned', 'time-part');
      const replies = element.querySelector(':scope > .time-replies');
      if(replies) replies.after(pin);
      else element.prepend(pin);
    });
  }

  private setBubbleRepliesCount(bubble: HTMLElement, count: number) {
    if(this.chat.threadId) return;
    bubble.querySelectorAll('.time, .time-inner').forEach((element) => {
      let previous = element.querySelector(':scope > .time-replies');
      if(!count) {
        previous?.remove();
        return;
      }

      if(!previous) {
        previous = document.createElement('span');
        previous.classList.add('time-replies');
        previous.append(document.createTextNode(''), Icon('reply_filled', 'time-replies-icon', 'time-icon'));
      }

      previous.firstChild!.textContent = numberThousandSplitter(count);

      if(!previous.parentElement) {
        element.prepend(previous);
      }
    });
  }

  private setUnreadObserver(type: 'history' | 'content', bubble: HTMLElement, mid?: number, element: HTMLElement = bubble) {
    if(!this.isHistoryRead()) return;
    mid ??= (bubble as any).maxBubbleMid;
    if(mid === undefined) return;
    this.unreadedChat = getChatTarget(this.chat);
    this.observer.observe(element, type === 'history' ? this.unreadedObserverCallback : this.unreadedContentObserverCallback);
    (type === 'history' ? this.unreaded : this.unreadedContent).set(element, mid);
  }

  // a service message without reactions has a mention all the same; an ephemeral message is never read on the server (`readMessages` drops it)
  private observeUnreadContent(bubble: HTMLElement, message: Message.message | Message.messageService) {
    if(!this.observer || isEphemeralMessage(message)) return;
    if(this.getMidsReadOnSight(message).length) {
      this.setUnreadObserver('content', bubble, message.mid);
    }
  }

  // * an album is one bubble, watched by its main message; the mention may be in the caption of another
  private getMidsReadOnSight(message: Message.message | Message.messageService) {
    const groupedId = (message as Message.message).grouped_id;
    const messages = groupedId ? apiManagerProxy.getMessagesByGroupedId(groupedId) : [message];
    return messages
    .filter((message) => isMentionReadOnSight(message) || getUnreadReactions(message) || hasUnreadPollVotes(message))
    .map((message) => message.mid!);
  }

  // a vote that came to a poll already here
  private watchUnreadPollVotes(bubble: HTMLElement) {
    if(!this.observer || this.unreadedContent.has(bubble)) return;
    this.setUnreadObserver('content', bubble);
    this.observer.reobserve(bubble);
  }

  // re-registering forces a fresh intersection entry: a target already on screen makes the programmatic scroll a no-op and no callback would fire; it reads only if intersecting
  public reobserveUnreadContent(peerId: PeerId, mid: number) {
    if(!this.observer) return;
    const bubble = this.getBubble(peerId, mid);
    if(!bubble || !this.unreadedContent.has(bubble)) return;
    this.observer.reobserve(bubble);
  }

  public flushBubbleModifications() {
    const callbacks = this.batchingModifying;
    // release the batch handle first: while it is set no flush is scheduled, and a callback that throws would leave every later body update queued forever
    this.batchingModifying = undefined;
    const transitions = this.batchingTransitions;
    this.batchingTransitions = undefined;
    const modified = this.batchingModified;
    this.batchingModified = undefined;
    const downward = this.batchingDownward;
    this.batchingDownward = undefined;
    if(!callbacks?.length) {
      modified?.resolve();
      return;
    }

    const viewport = downward ? (this.chat.bubblesViewport ?? this.scrollable.container) : undefined;
    const growing = downward && viewport ? downward.find(({bubble}) => bubble.isConnected && getVisibleRect(bubble, viewport)) : undefined;
    const scrollSaver = this.createScrollSaver(false);
    if(growing) scrollSaver.saveElement(growing.bubble, 'top');
    else scrollSaver.save();
    const transition = transitions && captureBubbleTransition({
      bubbles: transitions.keys(),
      container: this.scrollable.container,
      busy: (bubble) => !!this.sendFlights?.whenLanded(bubble),
      textOf: (bubble) => transitions.get(bubble) === 'edit',
      downward: (bubble) => !!downward?.some((item) => item.bubble === bubble)
    });
    if(growing) {
      this.growingDownward = growing.bubble;
      ++this.downwardGrowths;
      this.chat.cancelPreservePaddingScroll();
      if(this.topPaddingHolds) this.chatInner.style.paddingTop = '';
    }

    const hold = growing && liteMode.isAvailable('motion') ? this.holdDownwardGrowth(growing) : undefined;
    batch(() => callbacks.forEach((callback) => {
      try {
        callback();
      } catch(err) {
        this.log.error('modifyBubble callback error:', err);
      }
    }));
    scrollSaver.restore();
    // Rich text mounts its leaves in its own microtask, so restore the scroll again after they land if the user is still in the same place.
    const textMayChange = !!downward || Array.from(transitions?.values() ?? []).includes('edit');
    const restoredAt = textMayChange ? this.scrollable.scrollPosition : undefined;
    queueMicrotask(() => {
      if(textMayChange && this.scrollable.scrollPosition === restoredAt) scrollSaver.restore();
      hold?.settle();
      if(growing) this.updateScrolledDown();

      this.showBubbleTransition(transition);
      (this.bubbleTransitionPromise || Promise.resolve()).then(() => {
        hold?.release();
        if(growing && this.growingDownward === growing.bubble) this.growingDownward = undefined;
        if(growing && this.chatInner.contains(growing.bubble)) {
          this.updateScrolledDown();
          this.scrollable.onSizeChange();
        }

        modified?.resolve();
      });
    });
  }

  private holdDownwardGrowth({bubble, element}: {bubble: HTMLElement, element: HTMLElement}) {
    const container = this.scrollable.container;
    const room = container.getBoundingClientRect().bottom - bubble.getBoundingClientRect().bottom;
    const growth = Math.max(0, room) + this.getRoomAboveHistory() + DOWNWARD_GROWTH_OVERSHOOT;
    element.style.maxHeight = `${element.offsetHeight + growth}px`;
    element.style.overflowY = 'clip';
    let at: number | undefined;
    const end = () => this.endDownwardHold();
    const onScroll = () => {
      if(at !== undefined && this.scrollable.scrollPosition !== at) end();
    };
    USER_SCROLL_EVENTS.forEach((event) => container.addEventListener(event, end, {passive: true}));
    container.addEventListener('scroll', onScroll, {passive: true});
    const hold: DownwardHold = this.downwardHold = {
      element,
      settle: () => at = this.scrollable.scrollPosition,
      release: () => {
        if(this.downwardHold === hold) this.downwardHold = undefined;
        USER_SCROLL_EVENTS.forEach((event) => container.removeEventListener(event, end));
        container.removeEventListener('scroll', onScroll);
        element.style.maxHeight = element.style.overflowY = '';
      }
    };
    return hold;
  }

  private endDownwardHold() {
    const hold = this.downwardHold;
    if(!hold) return;
    hold.release();
    this.bubbleTransition?.finish();
  }

  private getRoomAboveHistory() {
    const inner = this.chatInner;
    const first = Array.from(inner.children).find((child) => {
      const style = getComputedStyle(child);
      return style.position !== 'absolute' && style.display !== 'none';
    });
    if(!first) return 0;
    const top = inner.getBoundingClientRect().top + parseFloat(getComputedStyle(inner).paddingTop);
    return Math.max(0, first.getBoundingClientRect().top - top);
  }

  public changeBubble(element: HTMLElement, callback: () => void, options?: ChangeBubbleOptions) {
    let bubble: HTMLElement | undefined = findUpClassName(element, 'bubble');
    if(bubble && !this.chatInner.contains(bubble)) bubble = undefined;
    if(bubble && options?.downward) (this.batchingDownward ??= []).push({bubble, element});
    return this.modifyBubble(callback, bubble, 'meta');
  }

  private showBubbleTransition(transition?: BubbleTransition) {
    const promise = transition?.play();
    if(promise && transition) {
      this.bubbleTransition = transition;
      this.bubbleTransitionPromise = promise;
      promise.then(() => {
        // Resample the spoiler mask after the transition, when the bubble's own background color is available again.
        transition.bubbles.forEach(updateMessageSpoilerOverlays);
        if(this.bubbleTransitionPromise !== promise) return;
        this.bubbleTransitionPromise = this.bubbleTransition = undefined;
      });
    }
  }

  private modifyBubble = (callback: () => void, transition?: HTMLElement, change: BubbleChange = 'edit'): Promise<void> => {
    const setBatch = !this.batchingModifying;
    (this.batchingModifying ??= []).push(callback);
    if(transition) {
      const transitions = this.batchingTransitions ??= new Map();
      if(transitions.get(transition) !== 'edit') transitions.set(transition, change);
    }

    const modified = this.batchingModified ??= deferredPromise<void>();
    if(setBatch) {
      const batch = this.batchingModifying;
      const flush = () => this.batchingModifying === batch && this.flushBubbleModifications();
      pause(0)
      .then(() => getHeavyAnimationPromise())
      .then(() => this.bubbleTransitionPromise)
      .then(flush, flush);
    }

    return modified;
  };

  public getTranslatedText(bubble: HTMLElement, mid: number) {
    const display = this.getSolidMessageBody(bubble, mid)?.controller.getTextDisplay();
    return display?.summary ? undefined : display?.value;
  }

  private getSolidMessageBody(bubble: HTMLElement, mid?: number) {
    const entries = this.solidMessageBodies.get(bubble);
    if(!entries) return;
    if(mid !== undefined) return entries.get(mid);
    if(entries.size === 1) return entries.values().next().value as SolidMessageBodyEntry;
  }

  private registerSolidMessageBody(bubble: HTMLElement, entry: SolidMessageBodyEntry) {
    let entries = this.solidMessageBodies.get(bubble);
    if(!entries) this.solidMessageBodies.set(bubble, entries = new Map());
    entries.set(entry.message.mid!, entry);
  }

  private unregisterSolidMessageBody(bubble: HTMLElement, entry: SolidMessageBodyEntry) {
    const entries = this.solidMessageBodies.get(bubble);
    if(!entries || entries.get(entry.message.mid!) !== entry) return;
    entries.delete(entry.message.mid!);
    if(!entries.size) this.solidMessageBodies.delete(bubble);
  }

  private rekeySolidMessageBody(bubble: HTMLElement, entry: SolidMessageBodyEntry, previousMid: number) {
    const entries = this.solidMessageBodies.get(bubble);
    if(!entries || entries.get(previousMid) !== entry) return false;
    entries.delete(previousMid);
    entries.set(entry.message.mid!, entry);
    return true;
  }

  private isSolidMessageBodyRegistered(bubble: HTMLElement, entry: SolidMessageBodyEntry) {
    return this.solidMessageBodies.get(bubble)?.get(entry.message.mid!) === entry;
  }

  private editInPlace(bubble: HTMLElement, message: Message.message | Message.messageService) {
    if(isMessageRestricted(message as Message.message)) return false;
    // the bot's buttons are drawn with the whole bubble only, whatever part of it takes the edit
    const context = this.contexts.get(bubble);
    if(context && !deepEqual(context.inlineButtonRows, getInlineButtonRows(message))) return false;
    const updateLocalOnEdit = this.updateLocalOnEdit.get(bubble);
    if(updateLocalOnEdit?.(message as Message.message) === false) return false;
    const updatedBody = message._ === 'message' && this.updateSolidMessageBody(bubble, message);
    return !!updateLocalOnEdit || updatedBody || !!bubble.querySelector('.geo-container');
  }

  private updateSolidMessageBody(bubble: HTMLElement, message: Message.message) {
    const entry = this.getSolidMessageBody(bubble, message.mid);
    if(!entry) return false;

    const streaming = !!message.pFlags.currentlyTyping;
    const nextStructure = getSolidMessageBodyStructure(message);
    if(!streaming && !deepEqual(entry.structure, nextStructure)) {
      return false;
    }

    // * put off to another time: its place in the list, and maybe its day, are others
    if(this.chat.type === ChatType.Scheduled && entry.message.date !== message.date) {
      return false;
    }

    if(
      this.chat.isOurMessage(message) &&
      translatesOwnMessage(this.chat.type, entry.message) !== translatesOwnMessage(this.chat.type, message)
    ) {
      return false;
    }

    const revision = ++entry.revision;
    entry.message = message;
    entry.structure = nextStructure;
    this.modifyBubble(() => {
      if(!this.isSolidMessageBodyRegistered(bubble, entry) || entry.revision !== revision) return;
      bubble.querySelectorAll<RepliesElement>('replies-element').forEach((element) => {
        if(!deepEqual(element.message?.replies, message.replies)) {
          element.message = message;
          element.render();
        }
      });

      entry.controller.update(makeSolidMessageBodySnapshot(
        message,
        revision,
        streaming ? 'streaming' : 'final'
      ));
      this.updateSolidMessageBodyContext(bubble, entry, message, false);
      entry.reconcileShell?.(message);
      if(!streaming && entry.ownsTime) this.updateSolidMessageBodyTime(bubble, message);
    }, streaming ? undefined : bubble);
    return true;
  }

  private updateSolidMessageBodyIdentity(
    bubble: HTMLElement,
    message: Message.message,
    previousMid?: number,
    preserveStructure = false
  ) {
    // In an album only the caption owner's ID can match the body. A captionless item must leave that body alone.
    const entry = this.getSolidMessageBody(bubble, previousMid) ||
      this.getSolidMessageBody(bubble, message.mid) ||
      (message.grouped_id ? undefined : this.getSolidMessageBody(bubble));
    if(!entry) return;

    previousMid = entry.message.mid!;
    const revision = ++entry.revision;
    entry.message = message;
    if(!preserveStructure) entry.structure = getSolidMessageBodyStructure(message);
    if(!this.rekeySolidMessageBody(bubble, entry, previousMid)) return;
    this.modifyBubble(() => {
      if(!this.isSolidMessageBodyRegistered(bubble, entry) || entry.revision !== revision) return;
      entry.controller.update(makeSolidMessageBodySnapshot(message, revision, 'final'));
      this.updateSolidMessageBodyContext(bubble, entry, message, true);
      entry.reconcileShell?.(message);
    });
  }

  private retryCancelledBubbleReplacement(
    bubble: HTMLElement,
    message: Message.message,
    fullMid: FullMid
  ) {
    const middleware = this.getMiddleware();
    const retry = () => {
      if(!middleware() || this.getBubble(fullMid) !== bubble) return;
      const currentMessage = this.chat.getMessageByPeer(message.peerId!, message.mid!) as Message.message || message;
      const entry = this.getSolidMessageBody(bubble, message.mid);
      if(!entry || deepEqual(entry.structure, getSolidMessageBodyStructure(currentMessage))) return;
      void this.safeRenderMessage({message: currentMessage, bubble, reverse: true});
    };
    const pendingRender = this.messagesQueuePromise;
    if(pendingRender) pendingRender.then(retry).catch(noop);
    else queueMicrotask(retry);
  }

  private updateSolidMessageBodyContext(
    bubble: HTMLElement,
    entry: SolidMessageBodyEntry,
    message: Message.message,
    identityChanged: boolean
  ) {
    if(!entry.ownsTime) return;

    const context = this.contexts.get(bubble);
    if(context) {
      context.messageMessage = message.message || '';
      context.messageMedia = message.media;
      context.isOut = this.chat.isOutMessage(message);
    }

    const item = this.bubbleGroups.getItemByBubble(bubble);
    if(item) {
      if(identityChanged || item.mid !== message.mid) {
        this.updateGroupedMessage(bubble, message, {preserveScroll: false});
      } else {
        item.message = message;
      }
    }
  }

  private updateGroupedMessage(
    bubble: HTMLElement,
    message: MyMessage,
    {preserveScroll = true, regroup = false}: {preserveScroll?: boolean, regroup?: boolean} = {}
  ) {
    const scroll: {preserve: boolean, saver?: ScrollSaver} = {preserve: preserveScroll};
    const regrouped = this.applyGroupedMessage(bubble, message, regroup, scroll);
    scroll.saver?.restore();
    return regrouped;
  }

  private applyGroupedMessage(
    bubble: HTMLElement,
    message: MyMessage,
    regroup: boolean,
    scroll: {preserve: boolean, saver?: ScrollSaver}
  ) {
    const before = this.bubbleGroups.getItemByBubble(bubble)?.timelineKey;
    // Move pending later sends first so this bubble can take its server position without passing them.
    if(before?.pending && !message.pending) {
      for(const item of this.bubbleGroups.raiseLaterSends(before, message.mid!)) {
        this.applyGroupedMessage(item.bubble, item.message as MyMessage, false, scroll);
      }
    }

    if(!regroup && this.bubbleGroups.changeBubbleMessage(bubble, message)) {
      return false;
    }

    const transaction = this.bubblesToReplace.get(bubble);
    if(transaction && message._ === 'message') {
      transaction.regroupMessage = message;
      return false;
    }

    if(scroll.preserve && !scroll.saver) {
      scroll.saver = this.createScrollSaver(false);
      scroll.saver.save();
    }

    this.repositionMessageBubble(bubble, message);
    return true;
  }

  private repositionMessageBubble(bubble: HTMLElement, message: MyMessage, mount = true) {
    const item = this.bubbleGroups.getItemByBubble(bubble);
    if(!item) return [];

    const {reverse, timelineKey: before} = item;
    const deferredGroups = mount ? undefined :
      new Set<Parameters<BubbleGroups['mountUnmountGroups']>[0][number]>();
    this.bubbleGroups.removeAndUnmountBubble(bubble, deferredGroups);
    const {groups} = this.groupBubbles([{bubble, message, reverse}]);
    if(deferredGroups) {
      for(const group of deferredGroups) {
        if(!groups.includes(group)) groups.push(group);
      }
    }
    if(mount) this.bubbleGroups.mountUnmountGroups(groups);

    const after = this.bubbleGroups.getItemByBubble(bubble)?.timelineKey;
    if(after && after.position !== before.position) {
      for(const follower of this.bubbleGroups.takeEphemeralFollowers(before.position, after.position, message.date)) {
        for(const group of this.repositionMessageBubble(follower.bubble, follower.message as MyMessage, mount)) {
          if(!groups.includes(group)) groups.push(group);
        }
      }
    }

    return groups;
  }

  private repositionMessageBubblePreservingScroll(bubble: HTMLElement, message: MyMessage) {
    const scrollSaver = this.createScrollSaver(false);
    scrollSaver.save();
    this.repositionMessageBubble(bubble, message);
    scrollSaver.restore();
  }

  private makeBubblelessHeaderTime(
    bubble: HTMLElement,
    message: Message.message | Message.messageService,
    isOut: boolean,
    loadPromises?: Promise<any>[]
  ) {
    // The network disclosure belongs to each widget, even when adjacent messages share an author header.
    const widgetNetwork = MessageRender.makeWidgetNetworkMarker(this.chat.type, message);
    const markerOnly = this.chat.type === ChatType.News;
    if(markerOnly && !widgetNetwork) {
      return;
    }

    const nameTime = document.createElement('span');
    nameTime.classList.add('bubble-name-time');
    if(!markerOnly) {
      nameTime.append(MessageRender.makeTimeOf(MessageRender.getTimeParts({chatType: this.chat.type, message, isOut})));
      const views = (message as Message.message).views;
      if(views) {
        nameTime.append(Icon('channelviews_filled', 'bubble-name-views-icon'), MessageRender.makePostViews(views));
      }
    }

    if(widgetNetwork) {
      widgetNetwork.title = widgetNetwork.getAttribute('aria-label') || '';
      nameTime.append(widgetNetwork);
    }

    const effect = !markerOnly && (message as Message.message).effect;
    if(effect) {
      nameTime.append(MessageRender.makeTimeEffect(effect, bubble.middlewareHelper!.get(), loadPromises));
    }

    bubble.classList.toggle('has-header-marker', !!(widgetNetwork || effect));

    return nameTime;
  }

  private updateSolidMessageBodyTime(bubble: HTMLElement, message: Message.message) {
    const previous = bubble.timeSpan;
    if(!previous?.isConnected) return;

    const status = (['error', 'sending', 'sent', 'read'] as const)
    .find((status) => bubble.classList.contains('is-' + status));
    const hadReplies = !!previous.querySelector('.time-replies');
    const floating = previous.classList.contains('is-floating');
    const next = MessageRender.setTime({
      chat: this.chat,
      chatType: this.chat.type,
      message,
      reactionsMessage: message,
      isOut: this.chat.isOutMessage(message),
      middleware: bubble.middlewareHelper!.get(),
      loadPromises: []
    });

    for(const attribute of Array.from(previous.attributes)) {
      previous.removeAttribute(attribute.name);
    }
    for(const attribute of Array.from(next.attributes)) {
      previous.setAttribute(attribute.name, attribute.value);
    }
    previous.replaceChildren(...Array.from(next.childNodes));
    previous.classList.toggle('is-floating', floating);
    const headerTime = bubble.querySelector('.bubble-name-time');
    if(headerTime) {
      const nextHeaderTime = this.makeBubblelessHeaderTime(bubble, message, this.chat.isOutMessage(message));
      if(nextHeaderTime) headerTime.replaceWith(nextHeaderTime);
      else headerTime.remove();
    }
    placeBubbleTime(previous, richBubbleTimeTexts.get(previous) ?? (message.message || ''));
    if(status) this.setBubbleSendingStatus(bubble, status);
    if(hadReplies || (message.replies && this.chat.isAnyGroup && !bubble.querySelector('replies-element'))) {
      this.setBubbleRepliesCount(bubble, message.replies?.replies || 0);
    }
  }

  private onSolidMessageBodyLayout = (entry: SolidMessageBodyEntry) => {
    this.pendingSolidMessageBodyLayouts.add(entry);
    // Follow growth before paint so the pushed messages animate from their old positions without flashing at their new ones.
    if(this.laidOutSolidMessageBodies.has(entry) && !this.solidMessageBodyFollow) {
      const follow = this.solidMessageBodyFollow = {};
      queueMicrotask(() => {
        if(this.solidMessageBodyFollow !== follow) return;
        this.solidMessageBodyFollow = undefined;
        this.followSolidMessageBodies();
      });
    }

    if(this.solidMessageBodyLayoutFrame) return;

    const container = this.scrollable?.container;
    const win = container?.ownerDocument.defaultView;
    if(!container || !win) return;

    const id = win.requestAnimationFrame(() => {
      this.solidMessageBodyLayoutFrame = undefined;
      const entries = Array.from(this.pendingSolidMessageBodyLayouts);
      this.pendingSolidMessageBodyLayouts.clear();
      entries.forEach((entry) => {
        if(!this.isSolidMessageBodyRegistered(entry.bubble, entry)) return;
        const {message, phase} = entry.controller.getSnapshot();
        if(hasMessageTextSpoilers(message)) entry.ensureSpoilers?.();
        entry.updateSpoilers?.();
        if(!this.laidOutSolidMessageBodies.has(entry) && phase === 'streaming') {
          noteGrowth(container, entry.bubble);
        }

        this.laidOutSolidMessageBodies.set(entry, phase !== 'final');
      });
    });
    this.solidMessageBodyLayoutFrame = {win, id};
  };

  /** A body's first layout is its bubble arriving, and whoever rendered it owns the scroll: a jump from here would leave renderNewMessage's animation nothing to do. Nor does following cut into a smooth scroll already on its way or about to start. */
  private followSolidMessageBodies() {
    const container = this.scrollable?.container;
    if(!container) return;

    // Decide whether to scroll before layout. The resize observer sees growth too late to tell whether the
    // spacer absorbed it.
    if(this.updateAgentAnswerRoom()) {
      return;
    }

    let grown: HTMLElement | undefined;
    for(const entry of this.pendingSolidMessageBodyLayouts) {
      // The first final layout can add the last line of a stream. ScrollSaver owns ordinary edits.
      const wasStreaming = this.laidOutSolidMessageBodies.get(entry);
      if(
        wasStreaming !== undefined &&
        this.isSolidMessageBodyRegistered(entry.bubble, entry) &&
        (wasStreaming || entry.controller.getSnapshot().phase !== 'final') &&
        (!grown || grown.compareDocumentPosition(entry.bubble) & Node.DOCUMENT_POSITION_FOLLOWING)
      ) {
        grown = entry.bubble;
      }
    }

    if(
      !grown ||
      this.growingDownward ||
      getAnimationInstance(container) ||
      this.renderNewPromises.size ||
      this.scrollingToBubble
    ) return;
    followGrowth(
      container,
      grown,
      this.scrolledDown &&
        Date.now() >= this.streamFollowInvalidatedUntil &&
        container.scrollTop + container.clientHeight > container.scrollHeight - 120
    );
  }

  private async renderLog({log, reverse = false, bubble, middleware}: RenderLogArgs) {
    const promises: Promise<any>[] = [];

    const entry = await this.resolveAdminLog({
      log,
      middleware,
      promises
    });

    if(!entry) return;

    this.logsByBubble.set(bubble, log);

    if(entry.type === 'service') {
      bubble.className = 'bubble service';

      const s = document.createElement('div');
      s.classList.add('service-msg');

      const contentWrapper = document.createElement('div');
      contentWrapper.classList.add('bubble-content-wrapper');

      const bubbleContainer = document.createElement('div');
      bubbleContainer.classList.add('bubble-content');
      bubbleContainer.append(s);

      contentWrapper.append(bubbleContainer);
      bubble.append(contentWrapper);

      renderComponent({element: s, Component: () => entry.Content(), middleware, HotReloadGuard: SolidJSHotReloadGuardProvider});
    } else if(entry.type === 'default') {
      const serviceContent = document.createElement('div');

      renderComponent({element: serviceContent, Component: entry.ServiceContent, middleware, HotReloadGuard: SolidJSHotReloadGuardProvider});

      const {message, originalMessage} = await namedPromises({
        message: this.managers.appMessagesManager.saveLogsMessage(this.peerId, entry.message),
        originalMessage: entry.originalMessage ? this.managers.appMessagesManager.saveLogsMessage(this.peerId, entry.originalMessage) : undefined
      });

      const mid = message.mid!;
      const existing = this.logsBubbleByMid.get(mid);

      if(existing && existing.priorityDate < log.date || !existing) {
        this.logsBubbleByMid.set(mid, {element: bubble, priorityDate: Date.now()});
        middleware.onDestroy(() => {
          if(this.logsBubbleByMid.get(mid)?.element === bubble) {
            this.logsBubbleByMid.delete(mid);
          }
        });
      }

      return this.renderMessage({
        message,
        originalMessage,
        colorOriginalMessagePeerId: entry.colorPeerId,
        fakeServiceContent: serviceContent,
        reverse,
        bubble,
        additionalPromises: promises,
        logId: log.id,
        middleware
      });
    } else if(entry.type === 'regular') {
      const isOut = log.user_id.toPeerId() === rootScope.myId;
      bubble.classList.add('bubble', isOut ? 'is-out' : 'is-in', ...entry.bubbleClass.split(' '));

      renderComponent({element: bubble, Component: entry.Content, middleware, HotReloadGuard: SolidJSHotReloadGuardProvider});
    }

    return {
      bubble,
      message: log as MyMessage | AdminLog,
      reverse,
      promises
    };
  }

  private async renderMessage({
    message,
    originalMessage,
    colorOriginalMessagePeerId,
    fakeServiceContent,
    additionalPromises = [],
    reverse = false,
    logId,
    bubble,
    middleware,
    previewOnly = false,
    translated = false,
    sight
  }: RenderMessageArgs) {
    const loadPromises: Promise<any>[] = [...additionalPromises];

    const isMessage = message._ === 'message';
    if(message._ === 'message' && message.media?._ === 'messageMediaWidget') {
      this.updateLocalOnEdit.set(bubble, createPendingWidgetEditHandler(message));
      middleware.onClean(() => {
        this.updateLocalOnEdit.delete(bubble);
      });
    }
    const isEphemeral = isEphemeralMessage(message);
    // what it shows is not really its content: it must not be forwarded, quoted, linked to or selected
    const isAnchoredEphemeral = isAnchoredEphemeralMessage(message);
    const messageLinkPolicyState = this.messageLinkPolicyState || this.createCurrentMessageLinkPolicyState();
    const hideLinks = this.createMessageLinkPolicyAccessor(message, messageLinkPolicyState);
    const hasReactions = !isEphemeral && (
      message._ === 'message' ||
      (message._ === 'messageService' && message.pFlags.reactions_are_possible)
    );
    const groupedId = isMessage && message.grouped_id;
    let groupedMids: number[] | undefined, reactionsMessage: Message.message | Message.messageService | undefined;
    const groupedMessages = groupedId ? apiManagerProxy.getMessagesByGroupedId(groupedId) : undefined;

    const groupedMustBeRenderedFull = showsWholeAlbums(this.chat.type);

    if(groupedId && groupedMessages && groupedMustBeRenderedFull) {
      groupedMids = groupedMessages.map((message) => message.mid!);
      const mainMessage = getMainGroupedMessage(groupedMessages);
      if(message.mid !== mainMessage.mid) {
        return;
      }
    }

    const maxBubbleMid = groupedMids ? Math.max(...groupedMids) : message.mid!;
    (bubble as any).maxBubbleMid = maxBubbleMid;
    (bubble as BubbleElementAddons).groupedLength = groupedMids?.length;

    if(hasReactions) {
      reactionsMessage = groupedId && groupedMessages ? getMainGroupedMessage(groupedMessages) : message;
    }

    // * can't use 'message.pFlags.out' here because this check will be used to define side of message (left-right)
    const our = this.chat.isOurMessage(message);

    const messageDiv = document.createElement('div');
    messageDiv.classList.add('message', 'spoilers-container');

    const contentWrapper = document.createElement('div');
    contentWrapper.classList.add('bubble-content-wrapper');

    const bubbleContainer = document.createElement('div');
    bubbleContainer.classList.add('bubble-content');

    bubble.classList.add('bubble');
    if(isEphemeral) {
      bubble.classList.add('is-ephemeral');
    }
    if(isAnchoredEphemeral) {
      bubble.classList.add('is-ephemeral-anchored', 'avoid-selection');
    }
    contentWrapper.append(bubbleContainer);
    bubble.append(contentWrapper);

    const context: BubbleContext = {
      bubble,
      bubbleContainer,
      bubbles: this,
      middleware,
      loadPromises,
      inlineButtonRows: getInlineButtonRows(message)
    } as any;

    const chatPeerId = this.chat.type === ChatType.News ? message.peerId! : this.peerId;

    this.contexts.set(bubble, context);
    middleware.onDestroy(() => {
      if(this.contexts.get(bubble) === context) {
        this.contexts.delete(bubble);
      }
    });

    let tmpPromise: Promise<any> | undefined;

    tmpPromise = addPaidServiceMessage({
      isAnyGroup: this.chat.isAnyGroup,
      bubble,
      message,
      our,
      peerId: chatPeerId,
      groupedMessages
    });
    if(tmpPromise) await tmpPromise;

    tmpPromise = addSuggestedPostServiceMessage({
      bubble,
      message,
      peerId: chatPeerId,
      canManageDirectMessages: this.chat.canManageDirectMessages,
      loadPromises
    });
    if(tmpPromise) await tmpPromise;

    context.isInUnread = !isEphemeral && !previewOnly && !our &&
      !message.pFlags.out &&
      !!message.pFlags.unread;

    // without its dialog a message has no `unread` flag: only one above the inbox cursor is unread, never one of our own
    if(
      !isEphemeral &&
      !previewOnly &&
      !message.pFlags.out &&
      !context.isInUnread &&
      this.chat.peerId.isAnyChat()
    ) {
      const {peerId, threadId} = this.chat;
      const opening = this.openingReadMaxId;
      const readMaxId = await (opening?.key === getReadMaxIdKey(peerId, threadId) ? opening.promise : this.getRenderReadMaxId(peerId, threadId));
      if(readMaxId === undefined || isUnreadByReadCursor(readMaxId, maxBubbleMid)) {
        context.isInUnread = true;
      }
    }

    const ret = {
      bubble,
      promises: loadPromises,
      message: message as MyMessage | AdminLog,
      reverse
    };

    const wrapOptions: WrapSomethingOptions = {
      lazyLoadQueue: this.lazyLoadQueue,
      middleware,
      customEmojiSize: this.chat.appImManager.customEmojiSize,
      animationGroup: this.chat.animationGroup
    };

    const isStoryMention = isMessage && isStoryMentionMessage(message);
    const isSelfDestructingMedia = isMessage && isSelfDestructingMediaMessage(message);
    let returnService = false;

    if(
      this.chat.isBotforum &&
      (message as Message.messageService).action?._ === 'messageActionTopicCreate' &&
      this.chat.threadId
    ) {
      return;
    }

    if(isNeverDrawn(message)) {
      return;
    }

    if(isDrawnAsService(message)) {
      const action = (message as Message.messageService).action;

      // resetting the class name drops `is-ephemeral`, which the selection reads to keep both groups apart
      bubble.className = 'bubble service';
      if(isEphemeral) {
        bubble.classList.add('is-ephemeral');
      }
      if(isAnchoredEphemeral) {
        bubble.classList.add('is-ephemeral-anchored', 'avoid-selection');
      }

      bubbleContainer.replaceChildren();

      const s = document.createElement('div');
      s.classList.add('service-msg');
      let hideServiceText = false;
      if(action) {
        const isGiftCode = action._ === 'messageActionGiftCode';
        let promise: Promise<any> | undefined;
        if(action._ === 'messageActionGiftStars' || action._ === 'messageActionPrizeStars') {
          const content = bubbleContainer.cloneNode(false) as HTMLElement;
          content.classList.add('has-service-before');

          s.append(await wrapMessageActionTextNew({message, middleware}));

          const isSent = message.fromId === rootScope.myId;
          const isPrize = action._ === 'messageActionPrizeStars';

          let subtitle: HTMLElement;
          if(isPrize) {
            subtitle = i18n(
              'Action.StarGiveawayPrize',
              [+action.stars, await wrapPeerTitle({peerId: getPeerId(action.boost_peer)})]
            );
          } else {
            subtitle = i18n(isSent ? 'ActionGiftStarsSubtitle' : 'ActionGiftStarsSubtitleYou', [await wrapPeerTitle({peerId: message.peerId!})]);
          }

          this.wrapSomeSolid(() => PremiumGiftBubble({
            lottieOptions: {
              middleware
            },
            assetName: 'Gift3',
            title: i18n(isPrize ? 'BoostingCongratulations' : 'ActionGiftStarsTitle', [action.stars]),
            subtitle,
            buttonText: i18n('ActionGiftPremiumView'),
            buttonCallback: async() => {
              createPaymentPopup({
                message: message as Message.message,
                noPaymentForm: true,
                transaction: {
                  _: 'starsTransaction',
                  date: message.date,
                  id: action.transaction_id || '',
                  peer: {
                    _: 'starsTransactionPeer',
                    peer: isPrize ? action.boost_peer : {
                      _: 'peerUser',
                      user_id: (isSent ? message.peerId : message.fromId)!
                    }
                  },
                  pFlags: {
                    gift: isPrize ? undefined : true
                  },
                  amount: formatStarsAmount(isSent && !isPrize ? '-' + action.stars : action.stars),
                  giveaway_post_id: isPrize ? action.giveaway_msg_id : undefined
                }
              });
            }
          }), content, middleware);

          bubbleContainer.after(content);
        } else if(isGiftCode && !shouldDisplayGiftCodeAsGift(action)) {
          const isUnclaimed = action.pFlags.unclaimed;
          const isGiveaway = action.pFlags.via_giveaway;
          const title = i18n(isUnclaimed ? 'BoostingUnclaimedPrize' : 'BoostingCongratulations');
          const subtitle = document.createElement('span');
          subtitle.append(
            i18n(
              isUnclaimed ? 'BoostingYouHaveUnclaimedPrize' : (isGiveaway ? 'BoostingReceivedPrizeFrom' : (action.boost_peer ? 'BoostingReceivedGiftFrom' : 'BoostingReceivedGiftNoName')),
              action.boost_peer ? [await wrapPeerTitle({peerId: getPeerId(action.boost_peer)})] : undefined
            ),
            document.createElement('br'),
            document.createElement('br'),
            i18n(
              isUnclaimed ? 'BoostingUnclaimedPrizeDuration' : (isGiveaway ? 'BoostingReceivedPrizeDuration' : 'BoostingReceivedGiftDuration'),
              [formatDaysDuration(action.days, true)]
            )
          );

          const assetName = getGiftAssetName(action.days);

          this.wrapSomeSolid(() => PremiumGiftBubble({
            lottieOptions: {middleware},
            assetName,
            title,
            subtitle,
            buttonText: i18n('BoostingReceivedGiftOpenBtn'),
            buttonCallback: () => {
              showGiftLinkPopup(action.slug);
            }
          }), bubbleContainer, middleware);
        } else if(action._ === 'messageActionDiscussionStarted') {
          this.wrapSomeSolid(() => {
            const divider = new I18n.IntlElement();
            createEffect(() => divider.compareAndUpdate({
              key: this.chat.historyStorage?.count === 0 ? 'NoComments' : langPack[action._]
            }));
            return divider.element;
          }, s, middleware);
        } else if(action._ === 'messageActionChannelMigrateFrom') {
          const peerTitle = new PeerTitle();
          promise = peerTitle.update({peerId: action.chat_id.toPeerId(true), wrapOptions});
          s.append(i18n('ChatMigration.From', [peerTitle.element]));
        } else if(action._ === 'messageActionChatMigrateTo') {
          const peerTitle = new PeerTitle();
          promise = peerTitle.update({peerId: action.channel_id.toPeerId(true), wrapOptions});
          s.append(i18n('ChatMigration.To', [peerTitle.element]));
        } else if(action._ === 'messageActionPaidMessagesPrice') {
          const result = getPriceChangedActionMessageLangParams(action, this.chat.isBroadcast, () => {
            const peerTitle = new PeerTitle();
            promise = peerTitle.update({peerId: message.peerId!.toPeerId(true), wrapOptions});
            return peerTitle.element;
          });
          s.append(i18n(
            result.langPackKey,
            result.args
          ));
        } else if(action._ === 'messageActionPaidMessagesRefunded') {
          const peerTitle = new PeerTitle();
          const savedPeerId = this.chat.canManageDirectMessages && message.saved_peer_id ? getPeerId(message.saved_peer_id) : undefined;
          promise = peerTitle.update({peerId: savedPeerId || this.peerId, onlyFirstName: true, wrapOptions});

          s.append(i18n(
            our ? 'PaidMessages.StarsRefundedByYou' : 'PaidMessages.StarsRefundedToYou',
            [+action.stars, peerTitle.element]
          ));
        } else if(action._ === 'messageActionSuggestedPostApproval' || action._ === 'messageActionSuggestedPostRefund' || action._ === 'messageActionSuggestedPostSuccess') {
          const {default: SuggestedPostActionContent} = await import('./bubbleParts/suggestedPostActionContent');
          const content = new SuggestedPostActionContent;

          let peerTitle;
          if(action._ === 'messageActionSuggestedPostApproval' && checkIfNotMePosted({peerId: this.peerId, canManageDirectMessages: this.chat.canManageDirectMessages, message})) {
            peerTitle = new PeerTitle();
            promise = peerTitle.update({peerId: this.peerId, onlyFirstName: this.chat.canManageDirectMessages, limitSymbols: 20, wrapOptions});
          }

          content.feedProps({
            action,
            message,
            canManageDirectMessages: this.chat.canManageDirectMessages,
            fromPeerTitle: peerTitle?.element
          });

          s.append(content);
        } else if(action._ === 'messageActionSuggestBirthday') {
          const title = await wrapMessageActionTextNew({message, middleware});
          const container = wrapSolidComponent(() => SuggestBirthdayBubble({
            birthday: action.birthday,
            outgoing: !!message.pFlags.out,
            title
          }), middleware);
          s.append(container);
        } else if(action._ === 'messageActionStarGiftPurchaseOffer') {
          const [title, gift] = await Promise.all([
            wrapMessageActionTextNew({message, middleware}),
            this.managers.appGiftsManager.wrapGift(action.gift)
          ]);

          const container = wrapSolidComponent(() => StarGiftOfferBubble({
            gift: gift,
            title,
            outgoing: !!message.pFlags.out,
            action,
            modifyBubble: this.modifyBubble
          }), middleware);
          s.append(container);

          if(!message.pFlags.out && showStarGiftOfferButtons(action)) {
            bubble.classList.add('with-reply-markup');
            const buttons = wrapSolidComponent(() => StarGiftOfferReplyMarkup({
              gift,
              message: message as Message.messageService,
              chat: this.chat
            }), middleware);
            contentWrapper.append(buttons);
          }
        } else if(action._ === 'messageActionNoForwardsRequest' && !action.pFlags.expired) {
          const peerTitle = message.pFlags.out ? undefined : await wrapPeerTitle({peerId: message.fromId!});
          this.wrapSomeSolid(() => NoForwardsRequestContent({
            peerTitle
          }), s, middleware);
          s.style.maxWidth = '20rem';
          bubble.classList.add('has-service-description');

          const expirePeriod = this.chat.appConfig?.no_forwards_request_expire_period;
          const isExpired = expirePeriod !== undefined && tsNow(true) >= message.date + expirePeriod;
          if(!message.pFlags.out && !isExpired) {
            bubble.classList.add('with-reply-markup');
            const buttons = wrapSolidComponent(() => NoForwardsRequestReplyMarkup({
              message: message as Message.messageService,
              chat: this.chat
            }), middleware);
            contentWrapper.append(buttons);
          }
        } else if(
          action._ === 'messageActionChangeCommunity' &&
          action.community_id !== undefined &&
          action.community_id !== 0 &&
          action.community_id !== '0'
        ) {
          const communityId = action.community_id.toChatId();
          const community = await this.managers.appChatsManager.getChat(communityId);
          const text = await wrapMessageActionTextNew({
            message,
            ...wrapOptions,
            noLinks: !!community?.title
          });
          this.wrapSomeSolid(() => CommunityChangedServiceBubble({
            communityId,
            initialCommunity: community?._ === 'community' ||
              community?._ === 'communityForbidden' ? community : undefined,
            initialText: text,
            message: message as Message.messageService,
            onViewClick: () => {
              hotReloadGuard.appDialogsManager.toggleForumTabByPeerId(
                communityId.toPeerId(true),
                true,
                false
              );
            },
            serviceContainer: s,
            wrapOptions
          }), s, middleware);
        } else if(action._ === 'messageActionSetChatTheme' && action.theme._ === 'chatThemeUniqueGift') {
          const slug = (action.theme.gift as StarGift.starGiftUnique).slug;
          const [gift, text] = await Promise.all([
            this.managers.appGiftsManager.wrapGift(action.theme.gift),
            wrapMessageActionTextNew({message, ...wrapOptions})
          ]);
          hideServiceText = true;
          this.wrapSomeSolid(() => ChatThemeGiftBubble({
            gift,
            text,
            stickerOptions: {
              middleware,
              play: true,
              loop: false,
              group: this.chat.animationGroup,
              liteModeKey: 'stickers_chat'
            },
            onView: () => {
              hotReloadGuard.internalLinkProcessor.processUniqueStarGiftLink({_: INTERNAL_LINK_TYPE.UNIQUE_STAR_GIFT, slug});
            }
          }), bubbleContainer, middleware);
        } else if(action._ === 'messageActionSetChatWallPaper' && !action.pFlags.same) {
          const text = await wrapMessageActionTextNew({message, ...wrapOptions});
          const wallPaper = action.wallpaper;
          const peerId = this.peerId;
          hideServiceText = true;
          this.wrapSomeSolid(() => ChatWallPaperBubble({
            peerId,
            wallPaper,
            forBoth: !!action.pFlags.for_both,
            isOut: isOwnMessage(message, rootScope.myId),
            text,
            actions: peerId.isUser() ? {
              onOwnClick: () => {
                if(this.chat.canChooseTheme()) this.chat.toggleThemeChooser();
              },
              onView: () => {
                import('@components/popups/chatWallPaperPreview').then(({default: showChatWallPaperPreviewPopup}) => {
                  if(middleware()) showChatWallPaperPreviewPopup({peerId, wallPaper, fromMessageId: message.mid, managers: this.managers});
                });
              },
              onRemove: () => {
                import('@components/popups/chatWallPaper').then(({resetChatWallPaper}) => {
                  if(middleware()) resetChatWallPaper(peerId, this.managers, {revert: true});
                });
              }
            } : undefined
          }), bubbleContainer, middleware);
        } else if(
          PHOTO_BUBBLE_ACTIONS[action._] &&
          (action as MessageAction.messageActionChatEditPhoto).photo?._ === 'photo'
        ) {
          const cfg = PHOTO_BUBBLE_ACTIONS[action._];
          const photo = (action as MessageAction.messageActionChatEditPhoto).photo as Photo.photo;
          const isOutgoing = !!message.pFlags.out;

          const openViewer = () => {
            const mediaEl = s.querySelector<HTMLElement>(
              '.bubble-service-media-avatar-container img, .bubble-service-media-avatar-container canvas, .bubble-service-media-avatar-container video'
            );
            new hotReloadGuard.AppMediaViewer()
            .setSearchContext({peerId: message.peerId!, inputFilter: {_: cfg.filter}, useSearch: cfg.useSearch})
            .openMedia({message: message as Message.messageService, target: mediaEl || undefined});
          };

          const acceptSuggestion = () => {
            // * the chat's own managers end with it: the photo is saved after a switch of accounts too
            const managers = bindManagersToSession(rootScope.managers);
            import('@components/avatarEdit').then(({editAndSetOwnAvatar}) => editAndSetOwnAvatar({
              managers,
              photo,
              onUploaded: () => toastNew({langPackKey: 'UserInfo.SuggestedPhotoApplied'})
            }));
          };

          const onMediaClick = (cfg.suggest && !isOutgoing) ? acceptSuggestion : openViewer;
          const button: Parameters<typeof wrapServiceMediaBubble>[0]['button'] = cfg.suggest ? {
            text: isOutgoing ? 'UserInfo.SuggestedPhotoView' : 'UserInfo.SetPhotoTitle',
            onClick: onMediaClick
          } : undefined;

          const caption = await wrapMessageActionTextNew({message, ...wrapOptions});

          const {loadPromise} = wrapServiceMediaBubble({
            container: s,
            middleware,
            lazyLoadQueue: this.lazyLoadQueue,
            listenerSetter: this.listenerSetter,
            photo,
            caption,
            onMediaClick,
            button
          });
          loadPromises.push(loadPromise);
        } else {
          promise = wrapMessageActionTextNew({
            message,
            ...wrapOptions
          }).then((el) => s.append(el));

          if(action._ === 'messageActionSetChatTheme' && this.chat.canChooseTheme()) {
            s.classList.add('is-clickable');
            const detach = attachClickEvent(s, (e) => {
              if(findUpTag(e.target, 'A') || findUpClassName(e.target, 'peer-title')) {
                return;
              }

              this.chat.toggleThemeChooser();
            });
            middleware.onClean(detach);
          }
        }

        if(action._ === 'messageActionGiftPremium' || (isGiftCode && shouldDisplayGiftCodeAsGift(action))) {
          const content = bubbleContainer.cloneNode(false) as HTMLElement;
          content.classList.add('has-service-before');

          const assetName = getGiftAssetName(action.days);

          const title = i18n('ActionGiftPremiumTitle2', [formatDaysDuration(action.days, false)]);
          const subtitle =
            action.message ?
              wrapRichText(action.message.text, {entities: action.message.entities}) :
              i18n('ActionGiftPremiumSubtitle2');

          this.wrapSomeSolid(() => PremiumGiftBubble({
            lottieOptions: {middleware},
            assetName,
            title,
            subtitle,
            buttonText: i18n(isGiftCode && message.fromId === message.peerId ? 'GiftPremiumUseGiftBtn' : 'ActionGiftPremiumView'),
            buttonCallback: () => {
              if(isGiftCode) {
                const link: InternalLink.InternalLinkGiftCode = {
                  _: INTERNAL_LINK_TYPE.GIFT_CODE,
                  slug: action.slug,
                  stack: this.chat.appImManager.getStackFromElement(bubble)
                };

                hotReloadGuard.internalLinkProcessor.processGiftCodeLink(link);
                return;
              }

              hotReloadGuard.showPremiumPopup({
                gift: action,
                peerId: this.peerId,
                isOut: !!message.pFlags.out
              });
            }
          }), content, middleware);

          bubbleContainer.after(content);
        } else if(action._ === 'messageActionGiftTon') {
          const content = bubbleContainer.cloneNode(false) as HTMLElement;
          content.classList.add('has-service-before');

          const stickers = await this.managers.appStickersManager.getLocalStickerSet('inputStickerSetTonGifts');
          let idx: number;
          const amountNum = nanotonToJsNumber(action.crypto_amount);
          if(amountNum > 50) idx = 2;
          else if(amountNum > 10) idx = 1;
          else idx = 0;

          this.wrapSomeSolid(() => PremiumGiftBubble({
            lottieOptions: {middleware},
            sticker: stickers?.documents[idx] as MyDocument,
            title: formatNanoton(action.crypto_amount, 9) + ' ' + GRAM_CURRENCY_SYMBOL,
            subtitle: i18n('TonGiftSubtitle'),
            buttonText: i18n('ActionGiftPremiumView'),
            buttonCallback: () => {
              const isSent = message.fromId === rootScope.myId;
              createPaymentPopup({
                message: message as Message.message,
                noPaymentForm: true,
                transaction: {
                  _: 'starsTransaction',
                  pFlags: {gift: true},
                  id: action.transaction_id || '',
                  date: message.date,
                  peer: {_: 'starsTransactionPeer', peer: {_: 'peerUser', user_id: (isSent ? message.peerId : message.fromId)!}},
                  amount: {_: 'starsTonAmount', amount: (isSent ? '-' : '') + action.crypto_amount}
                }
              });
            }
          }), content, middleware);

          bubbleContainer.after(content);
        } else if(action._ === 'messageActionGramTransfer') {
          const content = bubbleContainer.cloneNode(false) as HTMLElement;
          content.classList.add('has-service-before');

          this.wrapSomeSolid(() => WalletChatCard({
            message: message as Message.messageService,
            animationGroup: this.chat.animationGroup,
            middleware
          }), content, middleware);

          bubbleContainer.after(content);
        } else if(action._ === 'messageActionWalletTonConnectRequest') {
          if(isWalletReleased() && message.peerId === SERVICE_PEER_ID && !message.pFlags.out && !action.pFlags.accepted && !action.pFlags.declined) {
            bubbleContainer.classList.add('is-clickable');
            ensureButtonSemantics(s);
            attachClickEvent(s, () => {
              import('@components/wallet/tonConnect').then(({openTonConnectRequestMessage}) => {
                openTonConnectRequestMessage(String(action.session_id), (message as Message.messageService).id, action.expires);
              });
            }, {listenerSetter: this.listenerSetter});
          }
        } else if(action._ === 'messageActionChannelJoined') {
          bubble.classList.add('is-similar-channels');

          const c = document.createElement('div');
          c.classList.add('bubble-similar-channels');

          let visible = false;
          const toggle = (force = !visible, noAnimation?: boolean) => {
            if(force === visible) {
              return;
            }

            visible = force;

            if(!liteMode.isAvailable('animations')) {
              noAnimation = true;
            }

            // * one reading the end of the chat is kept there, or the channels open out of sight
            const followsEnd = force && this.scrollable.isScrolledToEnd;
            let scrollSaver: ScrollSaver | undefined;
            if(bubble.isConnected) {
              scrollSaver = followsEnd ? new ScrollSaver(this.scrollable, '', true) : this.createScrollSaver(true);
              scrollSaver.save();
            }

            if(force && !c.parentElement) {
              bubbleContainer.after(c);
            }

            const {duration, easing} = getTransition('standard');
            const options: KeyframeAnimationOptions = {duration: noAnimation ? 0 : duration, fill: 'forwards', easing};
            const keyframes: Keyframe[] = [{height: '0'}, {height: '9.125rem'}];
            if(!force) keyframes.reverse();
            const animation = c.animate(keyframes, options);
            if(scrollSaver) this.animateSomethingWithScroll(animation.finished, scrollSaver, followsEnd ? c : undefined);
            if(!force) animation.finished.then(() => {
              if(visible === force) {
                c.remove();
              }
            });

            updateHidden(!force);
          };

          const deferred = deferredPromise<void>();

          const updateHidden = async(hidden: boolean) => {
            const array = this.chat.appState.hiddenSimilarChannels.slice();
            if(hidden) array.push(peerId);
            else indexOfAndSplice(array, peerId);
            await this.chat.setAppState('hiddenSimilarChannels', array);
          };

          const peerId = this.chat.peerId;
          let cached: boolean;
          this.wrapSomeSolid(
            () => SimilarChannels({
              chatId: peerId.toChatId(),
              onClose: () => {
                toggle(false);
              },
              onAcked: (_cached) => {
                cached = _cached;
                if(!cached) {
                  deferred.resolve();
                }
              },
              onReady: async() => {
                bubbleContainer.classList.add('is-clickable');
                await getHeavyAnimationPromise();

                if(!this.chat.appState.hiddenSimilarChannels.includes(peerId)) {
                  toggle(true, cached);
                }

                if(cached) {
                  deferred.resolve();
                }

                attachClickEvent(bubbleContainer, () => {
                  toggle();
                });
              },
              onEmpty: () => {
                if(deferred.isFulfilled) {
                  toggle(false);
                }

                deferred.resolve();
              }
            }),
            c,
            middleware
          );

          loadPromises.push(deferred);
        } else if(action._ === 'messageActionStarGift' || action._ === 'messageActionStarGiftUnique') {
          const container = document.createElement('div');
          container.classList.add('bubble-star-gift-container');
          bubbleContainer.after(container);

          const gift = await this.managers.appGiftsManager.wrapGiftFromMessage(message as Message.messageService)
          this.wrapSomeSolid(() => StarGiftBubble({
            gift,
            fromId: gift.saved?.from_id ? getPeerId(gift.saved.from_id) : NULL_PEER_ID,
            asUpgrade: gift.isIncoming &&
              !(action._ === 'messageActionStarGift' && action.pFlags.upgraded) &&
              (gift.isUpgradedBySender || action.pFlags.prepaid_upgrade),
            asPrepaidUpgrade: action._ === 'messageActionStarGift' && action.pFlags.prepaid_upgrade,
            ownerId: gift.isIncoming ? undefined : gift.ownerId,
            wrapStickerOptions: {
              middleware,
              lazyLoadQueue: this.lazyLoadQueue,
              group: this.chat.animationGroup,
              scrollable: this.scrollable,
              liteModeKey: 'stickers_chat',
              play: true,
              loop: false
            },
            onViewClick: async() => {
              if(action._ === 'messageActionStarGift' && action.upgrade_msg_id) {
                const upgradeMsg = await this.managers.appMessagesManager.getMessageById(action.upgrade_msg_id);
                if(!upgradeMsg) {
                  toastNew({langPackKey: 'MessageNotFound'});
                  return;
                }

                const upgradedGift = await this.managers.appGiftsManager.wrapGiftFromMessage(upgradeMsg as Message.messageService);
                showStarGiftInfoPopup({gift: upgradedGift});
              } else {
                showStarGiftInfoPopup({gift})
              }
            }
          }), container, middleware)
        } else if(
          serviceMessageActionsWithReply.includes(action._) ||
          (action._ === 'messageActionSetChatWallPaper' && action.pFlags.same && (message as Message.messageService).reply_to)
        ) {
          bubble.classList.add('is-reply')
        }

        if(promise) loadPromises.push(promise);
      } else if(isStoryMention) {
        const messageMedia = message.media as MessageMedia.messageMediaStory;
        const storyPeerId = getPeerId(messageMedia.peer);
        const storyId = messageMedia.id;
        const isMyStory = storyPeerId === rootScope.myId;

        const result = await modifyAckedPromise(this.managers.acknowledged.appStoriesManager.getStoryById(storyPeerId, storyId));
        if(!result.cached) {
          s.append(i18n('Loading'));
          (result.result as Promise<any>).then(() => this.rerenderWhenLoaded(bubble, message), noop);
        } else if(!result.result) {
          let elem: HTMLElement;
          if(isMyStory) elem = i18n('ExpiredStoryMentionYou', [await wrapPeerTitle({peerId: message.peerId})]);
          else elem = i18n('ExpiredStoryMention');
          const icon = Icon('bomb_filled', 'expired-story-icon');
          s.append(icon, elem);
        } else {
          s.classList.add('bubble-story-mention-wrapper');

          const avatarContainer = document.createElement('div');
          avatarContainer.classList.add('bubble-story-mention-avatar-container');
          avatarContainer.setAttribute('aria-hidden', 'true');

          const avatar = avatarNew({
            middleware,
            size: 100,
            peerId: storyPeerId,
            lazyLoadQueue: this.lazyLoadQueue,
            withStories: true,
            storyId,
            storyColors: {
              read: 'rgba(255, 255, 255, .3)'
            }
          });
          avatar.node.dataset.storyId = '' + storyId;
          loadPromises.push(avatar.readyThumbPromise);

          const deferred = deferredPromise<void>();
          loadPromises.push(deferred);
          callbackify(result.result, (storyItem) => {
            if(!middleware() || !storyItem || storyItem.pFlags.noforwards) {
              deferred.resolve();
              return;
            }

            createRoot((dispose) => {
              middleware.onClean(() => {
                deferred.resolve();
                dispose();
              });

              const {container, ready} = wrapStoryMedia({
                peerId: storyPeerId,
                storyItem: storyItem,
                forPreview: true,
                noInfo: true,
                lazyLoadQueue: this.lazyLoadQueue,
                withPreloader: true,
                noAspecter: true
              });

              createEffect(() => {
                if(ready()) {
                  deferred.resolve();
                  (container as HTMLElement).classList.add('bubble-story-mention-preview');
                  attachClickEvent(avatarContainer, (e) => {
                    cancelEvent(e);
                    hotReloadGuard.createStoriesViewerWithPeer({peerId: storyPeerId, id: storyId, target: () => container as HTMLElement});
                  }, {listenerSetter: this.listenerSetter});
                  avatarContainer.append(container as HTMLElement);
                }
              });
            });
          });

          avatarContainer.append(avatar.node);

          const text = i18n(
            isMyStory ? 'StoryMentionYou' : 'StoryMention',
            [await wrapPeerTitle({peerId: isMyStory ? message.peerId : storyPeerId})]
          );
          text.classList.add('bubble-story-mention-text');

          const button = Button('bubble-service-button bubble-story-mention-button', {noRipple: true, text: 'StoryMentionView'});
          attachClickEvent(button, () => {
            simulateClickEvent(avatar.node);
          }, {listenerSetter: this.listenerSetter});

          s.append(avatarContainer, text, button);
        }
      } else if(isSelfDestructingMedia) {
        const promise = wrapMessageForReply({
          message,
          ...wrapOptions
        }).then((el) => s.append(el));

        if(promise) loadPromises.push(promise);
      }
      if(!hideServiceText) bubbleContainer.append(s);

      if((message as Message.messageService).pFlags.is_single) {
        bubble.classList.add('is-group-last');
      }

      returnService = true;
    }

    if(fakeServiceContent) {
      bubble.classList.add('has-fake-service', 'is-forced-rounded');

      const fakeServiceMessage = document.createElement('div');
      fakeServiceMessage.classList.add('service-msg');

      fakeServiceMessage.append(fakeServiceContent);

      bubble.prepend(fakeServiceMessage);
    }


    const setUnreadObserver = !previewOnly && context.isInUnread && this.observer ? this.setUnreadObserver.bind(this, 'history', bubble, maxBubbleMid) : undefined;

    const isBroadcast = this.chat.isBroadcast;
    if(returnService) {
      setUnreadObserver?.();
      if(!previewOnly && hasReactions && reactionsMessage && this.chat.type !== ChatType.Logs) {
        this.appendReactionsElementToBubble(bubble, message, reactionsMessage, undefined, loadPromises);
      }
      if(!previewOnly) {
        this.observeUnreadContent(bubble, message);
      }
      return ret;
    }

    if(!isBroadcast) {
      setUnreadObserver?.();
    }

    if(!previewOnly) {
      this.observeUnreadContent(bubble, message);
    }

    const isSponsored = (message as Message.message).pFlags.sponsored;
    const sponsoredMessage = (message as Message.message).sponsoredMessage;
    // * withheld here: the reason stands for all the message holds, the first part's of an album for the whole album
    const restrictionReason = isMessage ? getMessageRestrictionReason(message) : undefined;
    const shownAlbum = groupedMustBeRenderedFull && groupedMessages ? getShownAlbum(groupedMessages) : undefined;
    const factCheck = isMessage && !restrictionReason && message.factcheck;
    const richMessage = isMessage && !restrictionReason ? message.rich_message : undefined;
    const richMessagePage = richMessage && richMessageToPage(richMessage);
    if(richMessagePage && hideLinks()) bubble.dataset.hiddenLinks = '1';

    context.messageMedia = isMessage && !restrictionReason ? message.media : undefined;
    let needToSetHTML = true;
    let totalEntities: MessageEntity[] | undefined, messageWithMessage: Message.message | undefined, groupedTextMessage: Message.message | undefined;
    if(restrictionReason) {
      context.messageMessage = restrictionReason.text;
      totalEntities = [{_: 'messageEntityItalic', offset: 0, length: restrictionReason.text.length}];
    } else if(isMessage) {
      if(shownAlbum) {
        const t = groupedTextMessage = getGroupedText(shownAlbum);
        context.messageMessage = t?.message || '';
        totalEntities = t?.totalEntities || [];
        messageWithMessage = groupedTextMessage;
      } else {
        context.messageMessage = message.message;
        totalEntities = message.totalEntities;
        messageWithMessage = message;
      }

      const document = (context.messageMedia as MessageMedia.messageMediaDocument)?.document as MyDocument;
      if(document) {
        if(document?.type === 'sticker') {
          context.messageMessage = totalEntities = undefined;
        } else if(!document.type || !['video', 'gif'].includes(document.type)) {
          needToSetHTML = false;
        }
      }

      if(context.messageMedia?._ === 'messageMediaPoll') {
        context.messageMessage = totalEntities = undefined;
      }
    } else {
      if(message.action._ === 'messageActionPhoneCall' || message.action._ === 'messageActionConferenceCall') {
        context.messageMedia = {
          _: 'messageMediaCall',
          action: message.action
        };
      }
    }

    const previousMessage = isMessage &&
      !restrictionReason &&
      originalMessage?._ === 'message' &&
      (originalMessage.message || !originalMessage.rich_message) &&
      (message.message !== originalMessage.message || !deepEqual(message.entities, originalMessage.entities)) ?
      originalMessage :
      undefined;

    let bigEmojis = 0, customEmojiSize: MediaSize | undefined;
    if(totalEntities && context.messageMessage && !context.messageMedia && !factCheck && !previousMessage && !(message as Message.message).pFlags.currentlyTyping) {
      const emojiCount = countEmojiOnly(context.messageMessage, totalEntities);
      if(emojiCount) {
        bigEmojis = Math.min(BIG_EMOJI_SIZES_LENGTH, emojiCount);

        customEmojiSize = mediaSizes.active.customEmoji;

        const size = BIG_EMOJI_SIZES[bigEmojis];
        if(size) {
          customEmojiSize = makeMediaSize(size, size);
          bubble.style.setProperty('--emoji-size', size + 'px');
        }
      }
    }

    customEmojiSize ??= this.chat.appImManager.customEmojiSize;

    let maxMediaTimestamp = getMediaDurationFromMessage(groupedTextMessage || message as Message.message);
    if(groupedTextMessage && needToSetHTML) {
      bubble.dataset.textMid = '' + groupedTextMessage.mid;
    }

    let replyTo = message.reply_to;
    if(replyTo?._ === 'messageReplyHeader') {
      const replyToPeerId = replyTo.reply_to_peer_id ? getPeerId(replyTo.reply_to_peer_id) : chatPeerId;
      bubble.dataset.replyToPeerId = '' + replyToPeerId;
      bubble.dataset.replyToMid = '' + message.reply_to_mid;

      if(maxMediaTimestamp === undefined) {
        const originalMessage = message.reply_to_mid !== undefined ? apiManagerProxy.getMessageByPeerOrScheduled(replyToPeerId, message.reply_to_mid, replyTo.pFlags.reply_to_scheduled) : undefined;
        if(originalMessage) {
          maxMediaTimestamp = getMediaDurationFromMessage(originalMessage as Message.message);
        } else {
          maxMediaTimestamp = Infinity;
        }
      }
    } else if(replyTo) {
      bubble.dataset.replyToPeerId = '' + getPeerId(replyTo.peer);
      bubble.dataset.replyToStoryId = '' + replyTo.story_id;
    }

    const getRichTextOptions = (entities?: MessageEntity[]): Parameters<typeof wrapRichText>[1] => ({
      entities,
      passEntities: this.passEntities,
      loadPromises,
      // Load large emoji eagerly for send flights because the history queue is locked until the scroll finishes.
      lazyLoadQueue: bigEmojis && this.sendFlights.getFlight(message) ? false : this.lazyLoadQueue,
      customEmojiSize,
      middleware,
      animationGroup: this.chat.animationGroup,
      maxMediaTimestamp,
      textColor: 'primary-text-color',
      passMaskedLinks: !!(message as Message.message).sponsoredMessage,
      get noNavigation() {
        return hideLinks();
      },
      get disabledEntities() {
        return hideLinks() ? HIDDEN_LINK_ENTITY_TYPES : undefined;
      },
      onEntitiesDisabled: () => {
        bubble.dataset.hiddenLinks = '1';
      }
    });

    // News passes truncated or translated copies. Detecting their language as the original's can trigger an
    // endless translation loop.
    const canTranslate = !bigEmojis &&
      !restrictionReason &&
      this.chat.type !== ChatType.Search &&
      this.chat.type !== ChatType.News &&
      (our ?
        !!(isMessage && (translatesOwnMessage(this.chat.type, message) || message.summary_from_language)) :
        !isMessage || translatesOthersMessage(this.chat.type, message));
    context.canTranslate = canTranslate;
    const ownsCurrentBubble = () => isBubbleUiCurrent(
      middleware,
      bubble,
      (fullMid) => this.getBubble(fullMid)
    );
    const [summarizing, setSummarizing] = createSignal(false);
    const createSummaryHeader = (summaryMessage: Message.message) => {
      const title = i18n('Summary.Title');
      title.classList.add('text-bold');
      const subtitle = i18n(IS_TOUCH_SUPPORTED ? 'Summary.Subtitle' : 'Summary.Subtitle.Click');
      const {container} = wrapReply({
        title,
        subtitle,
        message: summaryMessage,
        textColor: 'secondary-text-color'
      });
      container.classList.add('reply-summary');

      onCleanup(attachClickEvent(container, (e) => {
        cancelEvent(e);
        if(!ownsCurrentBubble()) return;
        setSummarizing(false);
      }));

      container.prepend(Sparkles({
        count: 30,
        mode: 'progress'
      }));
      return container;
    };
    const onTranslationError = (error: ApiError) => {
      if(!ownsCurrentBubble()) return;

      if(error.type === 'SUMMARY_FLOOD_PREMIUM') {
        const {hide} = showChatToast({
          icon: 'premium_speed_filled',
          title: i18n('Summary.Limited'),
          textElement: i18n('Summary.Limited.Text', [
            anchorCallback(() => {
              hide();
              hotReloadGuard.showPremiumPopup();
            })
          ]),
          duration: 10000
        });
      }

      setSummarizing(false);
    };
    const commitTranslation = (set: () => void) => {
      if(!ownsCurrentBubble()) return;

      // one's own message flies in with the text it was written in: a translation that came first waits for the landing, or the bubble would change under the flight
      const landed = this.sendFlights.whenLanded(bubble);
      if(landed) {
        landed.then(() => commitTranslation(set));
        return;
      }

      this.modifyBubble(() => {
        if(!ownsCurrentBubble()) return;
        set();
        if(summarizing()) queueMicrotask(() => {
          if(!ownsCurrentBubble()) return;
          this.scrollToBubble(bubble, 'start');
        });
      }, bubble);
    };
    const translatableParams: Parameters<typeof TranslatableMessage>[0] | undefined = canTranslate ? {
      peerId: message.peerId!,
      middleware,
      observeElement: bubble,
      observer: this.observer,
      onTranslation: commitTranslation,
      richTextOptions: getRichTextOptions(),
      summarizing,
      onFragment: (fragment) => {
        if(!ownsCurrentBubble() || !summarizing()) {
          return fragment;
        }
        fragment.prepend(createSummaryHeader(message as Message.message));
        return fragment;
      },
      onError: onTranslationError
    } : undefined;

    let richText: HTMLElement | DocumentFragment | undefined;
    const getLegacyRichText = () => richText ??= context.messageMessage ? (
      !canTranslate ?
        wrapRichText(context.messageMessage, getRichTextOptions(totalEntities)) :
        TranslatableMessage({
          message: messageWithMessage,
          ...translatableParams!
        })
    ) : undefined;

    let isMessageEmpty = !context.messageMessage && !isSponsored && !factCheck;
    context.mediaRequiresMessageDiv = false;

    context.canHaveTail = true;
    let canHavePlainMediaTail = false;
    context.isStandaloneMedia = false;
    if(bigEmojis) {
      if(this.chat.appSettings.emoji.big) {
        const sticker = bigEmojis === 1 &&
          !totalEntities?.find((entity) => entity._ === 'messageEntityCustomEmoji') &&
          context.messageMessage ?
          await this.managers.appStickersManager.getAnimatedEmojiSticker(context.messageMessage) :
          undefined;
        if(bigEmojis === 1 && !context.messageMedia && sticker) {
          context.messageMedia = {
            _: 'messageMediaDocument',
            document: sticker,
            pFlags: {}
          };
        } else {
          context.attachmentDiv = document.createElement('div');
          context.attachmentDiv.classList.add('attachment', 'spoilers-container');

          setInnerHTML(context.attachmentDiv, getLegacyRichText() || '');

          bubbleContainer.append(context.attachmentDiv);
        }

        isMessageEmpty = true;
        bubble.classList.add('emoji-big');
        context.isStandaloneMedia = true;
        context.canHaveTail = false;
        needToSetHTML = false;
      }

      bubble.classList.add('can-have-big-emoji');
    }

    let richLayout: RichMessageBubbleLayout | undefined, syncRichTime: (() => void) | undefined, syncRichHeader: (() => void) | undefined;
    const scrollToRichElement = (element: HTMLElement) => {
      if(this.keepsNoList) this.chat.scrollHostTo?.(element);
      else if(ownsCurrentBubble()) this.scrollToBubble(element, 'start');
    };
    let hasShellFooter = false;
    const onRichBubbleLayout = (layout: RichMessageBubbleLayout) => {
      richLayout = layout;
      if(!middleware()) return;
      bubble.classList.toggle('is-rich-full-width', !!layout.fullWidth);
      syncRichTime?.();
      syncRichHeader?.();
    };

    const mountSolidMessageBody = (
      element: HTMLElement,
      currentMessage: Message.message,
      getPolicy: () => Parameters<typeof wrapRichText>[1],
      ownsTime: boolean
    ) => {
      // sent while its bubble was being built: `message_sent` found no body to hand the id to, and a body under a temporary id is never translated
      currentMessage = (this.getSentWhileDrawn(currentMessage) ?? currentMessage) as Message.message;
      const holder: {entry?: SolidMessageBodyEntry} = {};
      const controller = createSolidMessageBody(
        element,
        makeSolidMessageBodySnapshot(currentMessage, 1),
        {
          middleware,
          chat: this.chat,
          richTextOptions: getPolicy(),
          reducedMotion: useReducedMotion(),
          isTranslation: translated,
          translation: canTranslate ? {
            enabled: true,
            summarizing,
            createSummaryHeader,
            onCommit: commitTranslation,
            onError: onTranslationError
          } : undefined,
          scrollToElement: scrollToRichElement,
          onRichBubbleLayout: ownsTime ? onRichBubbleLayout : undefined,
          onLayout: () => {
            if(holder.entry) this.onSolidMessageBodyLayout(holder.entry);
          }
        }
      );
      const entry = holder.entry = {
        bubble,
        controller,
        message: currentMessage,
        revision: 1,
        structure: getSolidMessageBodyStructure(currentMessage),
        ownsTime,
        refreshPolicy: () => controller.setPolicy(getPolicy())
      };
      this.registerSolidMessageBody(bubble, entry);
      middleware.onDestroy(() => this.unregisterSolidMessageBody(bubble, entry));
      return entry;
    };

    let solidMessageBodyEntry: SolidMessageBodyEntry | undefined;
    let refreshDirectRichMessagePolicy: (() => void) | undefined;
    const canUseSolidMessageBody = needToSetHTML &&
      !!messageWithMessage &&
      context.messageMessage !== undefined &&
      (!!context.messageMessage || !!richMessagePage || !!messageWithMessage.pFlags.currentlyTyping) &&
      context.messageMedia?._ !== 'messageMediaPoll' &&
      context.messageMedia?._ !== 'messageMediaToDo';
    if(canUseSolidMessageBody && messageWithMessage) {
      setDirection(messageDiv);
      const element = document.createElement('div');
      solidMessageBodyEntry = mountSolidMessageBody(
        element,
        messageWithMessage,
        () => getRichTextOptions(solidMessageBodyEntry?.controller.getSnapshot().text.entities || totalEntities),
        messageWithMessage.mid === message.mid
      );
      messageDiv.append(element);
      if(messageWithMessage.pFlags.currentlyTyping) isMessageEmpty = false;
    } else if(needToSetHTML) {
      setInnerHTML(messageDiv, getLegacyRichText() || '');
    }

    if(previousMessage) {
      const previousRestrictionReason = getMessageRestrictionReason(previousMessage);
      const container = wrapReply({
        setColorPeerId: colorOriginalMessagePeerId,
        title: i18n('AdminRecentActions.PreviousMessage'),
        quote: previousRestrictionReason || {
          text: previousMessage.message || I18n.format('AdminRecentActions.EmptyText', true),
          entities: previousMessage.entities
        },
        middleware
      }).container;

      container.classList.add('margin-0');
      messageDiv.appendChild(container);
      isMessageEmpty = false;
      context.mediaRequiresMessageDiv = true;
    }

    if(richMessagePage) {
      if(!solidMessageBodyEntry) {
        const container = document.createElement('div');
        const [richTextOptions, setRichTextOptions] = createSignal(getRichTextOptions(), {equals: false});
        refreshDirectRichMessagePolicy = () => setRichTextOptions(getRichTextOptions());
        renderComponent({
          element: container,
          Component: RichMessageBubble,
          props: {
            message: message as Message.message,
            chat: this.chat,
            richMessage,
            page: richMessagePage,
            richTextOptions,
            checklistsDisabled: translated,
            onBubbleLayout: onRichBubbleLayout,
            scrollToElement: scrollToRichElement
          },
          middleware,
          HotReloadGuard: SolidJSHotReloadGuardProvider
        });
        messageDiv.append(container);
      }
      isMessageEmpty = false;
      context.mediaRequiresMessageDiv = true;
    }

    const isOut = context.isOut = this.chat.isOutMessage(message);
    const isBubblelessIncoming = this.chat.isBubbleless && !isOut && !isSponsored && !message.pFlags.local;
    const hasBubblelessHeader = isBubblelessIncoming && this.chat.type !== ChatType.News;

    // no message-info block: a call bubble prints the time itself (tdesktop's `customInfoLayout`), a welcome template's own date means nothing, and a message this client cannot show is a plate and nothing else, as on Android
    const isUnsupported = isMessage && !restrictionReason && isUnsupportedMessage(message);
    const noMessageInfo = isSponsored ||
      context.messageMedia?._ === 'messageMediaCall' ||
      this.chat.type === ChatType.Welcome ||
      isUnsupported;

    let timeSpan: HTMLElement | undefined, _clearfix: HTMLElement | undefined;
    if(!noMessageInfo) {
      const _timeSpan = timeSpan = bubble.timeSpan = MessageRender.setTime({
        chat: this.chat,
        chatType: this.chat.type,
        groupedMessagesCount: groupedMessages?.length,
        message,
        reactionsMessage,
        isOut,
        middleware,
        loadPromises
      });

      let _clearfix: HTMLElement | undefined;
      const richTimeSlot = () => hasShellFooter ? undefined : richLayout?.timeSlot;
      const appendTime = () => {
        (richTimeSlot() || messageDiv).append(_timeSpan, _clearfix ??= clearfix());
      };
      appendBubbleTime(bubble, messageDiv, appendTime);

      let richTimeOverMedia = false;
      const appendRichTimeOverMedia = () => bubbleContainer.append(_timeSpan);
      const syncRichTimeOverMedia = () => {
        const overMedia = !hasShellFooter && !!richLayout?.timeOverMedia;
        if(overMedia === richTimeOverMedia) return;
        richTimeOverMedia = overMedia;
        _timeSpan.classList.toggle('is-floating', overMedia);
        bubble.classList.toggle('has-floating-time', overMedia);
        bubble.classList.toggle('has-plain-media-tail', overMedia);
        messageDiv.classList.toggle('is-rich-bubble-end', overMedia);
        if(!overMedia && bubble.timeAppenders) findAndSplice(bubble.timeAppenders, ({callback}) => callback === appendRichTimeOverMedia);
        const reactionsElement = bubble.querySelector<HTMLElement>('reactions-element');
        if(reactionsElement) placeBubbleReactions(bubble, reactionsElement);
        if(overMedia) appendBubbleTime(bubble, bubbleContainer, appendRichTimeOverMedia);
        else bubble.timeAppenders?.[0]?.callback();
      };

      syncRichTime = () => {
        syncRichTimeOverMedia();
        const text = richTimeSlot() ? richLayout?.timeText : undefined;
        if(text === undefined) richBubbleTimeTexts.delete(_timeSpan);
        else richBubbleTimeTexts.set(_timeSpan, text);
        if(richLayout && bubble.timeAppenders?.[0]?.element === messageDiv) appendTime();
        placeBubbleTime(_timeSpan, text ?? (context.messageMessage || ''));
      };
      richBubbleTimeReleases.set(_timeSpan, () => {
        hasShellFooter = true;
        syncRichTime?.();
      });
      syncRichTime();

      if(isBroadcast) {
        setUnreadObserver?.(_timeSpan);
      }
    } else if(isSponsored) {
      bubble.classList.add('is-sponsored');
    } else if(isBroadcast) {
      setUnreadObserver?.();
    }

    if(noMessageInfo && !isSponsored) {
      messageDiv.classList.add('is-rich-bubble-end');
    }

    bubbleContainer.prepend(messageDiv);

    let hasBesideButton = false;
    if(isMessage && message.views) {
      bubble.classList.add('channel-post');

      // a failed post drawn anew has no status class to hide the button by: a channel's posts are not `our`
      if(!message.fwd_from?.saved_from_msg_id && this.chat.type !== ChatType.Pinned && this.chat.type !== ChatType.Scheduled && !isBubblelessIncoming && !message.error) {
        const forward = document.createElement('div');
        forward.classList.add('bubble-beside-button', 'with-hover', 'forward');
        forward.setAttribute('role', 'button');
        forward.setAttribute('aria-label', I18n.format('Forward', true));
        if(Modes.a11y) forward.tabIndex = 0;
        forward.append(Icon('forward_filled'));
        bubbleContainer.append(forward);
        bubble.classList.add('with-beside-button');
        hasBesideButton = true;
      }

      if(!previewOnly && !message.pFlags.is_outgoing && this.observer) {
        this.observer.observe(bubble, this.viewsObserverCallback);

        if(this.chat.type === ChatType.Chat && !this.chat.isPreview) {
          this.observer.observe(bubble, this.readMetricsObserverCallback);
        }
      }
    }

    let summaryContainer: HTMLElement | undefined;
    let disposeSummaryButton: (() => void) | undefined;
    const reconcileSummaryButton = (summaryMessage: Message.message) => {
      if(!summaryMessage.summary_from_language) {
        if(!summaryContainer) return;
        disposeSummaryButton?.();
        disposeSummaryButton = undefined;
        summaryContainer.remove();
        summaryContainer = undefined;
        setSummarizing(false);
        if(!hasBesideButton) bubble.classList.remove('with-beside-button');
        return;
      }

      if(summaryContainer) return;

      const container = summaryContainer = document.createElement('div');
      container.classList.add('summarize-container');
      const btn = document.createElement('div');
      btn.classList.add('bubble-beside-button', 'summarize');
      btn.setAttribute('role', 'button');
      btn.setAttribute('aria-label', I18n.format('Summary.Title', true));
      if(Modes.a11y) btn.tabIndex = 0;
      if(hasBesideButton) btn.classList.add('bubble-beside-button--not-last');
      else container.classList.add('is-last-button');
      const size = 38;
      const sparkles = Sparkles({
        mode: 'button',
        containerSize: {width: size, height: size},
        sparkles: [
          {x: 22 / size * 100, y: 6 / size * 100, scale: 1.5, delay: 0, translateX: 0, translateY: 0, minOpacity: 0.2},
          {x: 9.5 / size * 100, y: 19 / size * 100, scale: 1.25, delay: 1500, translateX: 0, translateY: 0, minOpacity: 0.2}
        ],
        isDiv: true,
        fixedScale: true,
        duration: 3000
      });
      let node: ChildNode = document.createTextNode('');
      btn.append(sparkles, node);
      disposeSummaryButton = createRoot((dispose) => {
        createEffect(() => {
          const newNode = Icon(summarizing() ? 'expand' : 'collapse');
          node.replaceWith(newNode);
          node = newNode;
        });
        const detach = attachClickEvent(btn, () => {
          if(!ownsCurrentBubble()) return;
          setSummarizing((v) => !v);
        });
        onCleanup(detach);
        return dispose;
      });
      container.append(btn);
      bubbleContainer.append(container);
      bubble.classList.add('with-beside-button');
    };
    middleware.onDestroy(() => disposeSummaryButton?.());
    if(isMessage && !restrictionReason) reconcileSummaryButton(message);

    const replyMarkup = isMessage && !restrictionReason ? message.reply_markup : undefined;
    if(replyMarkup?._ === 'replyInlineMarkup' && hideLinks()) {
      bubble.dataset.hiddenLinks = '1';
    } else if(replyMarkup?._ === 'replyInlineMarkup') {
      const containerDiv = createInlineReplyMarkup({
        rows: replyMarkup.rows,
        chat: this.chat,
        message: message as Message.message,
        wrapOptions
      });

      if(containerDiv.childElementCount) {
        bubble.classList.add('with-reply-markup');
        contentWrapper.append(containerDiv);
      }
    }

    if(!isOut && isMessage) {
      tmpPromise = addSuggestedPostReplyMarkup({message, bubble, contentWrapper, chat: this.chat});
      if(tmpPromise) await tmpPromise;
    }

    if(isMessage) {
      addContinueLastTopicReplyMarkup({message, bubble, contentWrapper, chat: this.chat});
    }

    context.isOutgoing = !previewOnly && !!message.pFlags.is_outgoing;
    const sensitive = (this.chat.type === ChatType.News ? isPeerSensitive(chatPeerId) : this.chat.isSensitive) || isMessageSensitive(message);

    if(context.isOutgoing && !message.error && !this.getSentWhileDrawn(message)) {
      bubble.classList.add('is-outgoing');
      if((message as Message.message).reactions) {
        bubble.dataset.ignoreReactions = '1';
      }
    }

    const canHaveCommentReplies = isMessage && (
      message.peerId === REPLIES_PEER_ID ||
      !!message.replies ||
      !!message.grouped_id
    );
    const messageWithReplies = canHaveCommentReplies && await this.managers.appMessagesManager.getMessageWithCommentReplies(message);
    const withReplies = !!messageWithReplies && (message.mid ?? 0) > 0;

    if(withReplies) {
      bubble.classList.add('with-replies');
    }

    const fwdFrom = isMessage ? message.fwd_from : undefined;
    const fwdFromId = isMessage ? message.fwdFromId : undefined;
    const _isForwardOfForward = this.chat.isForwardOfForward(message);

    let nameContainer: HTMLElement = bubbleContainer;

    const hasPostAuthor = isMessage && message.post_author && !this.chat.isLikeGroup;
    const canHideNameIfMedia = !isEphemeral &&
      !isBubblelessIncoming &&
      !message.viaBotId &&
      (message.fromId === rootScope.myId || !message.pFlags.out) &&
      (!hasPostAuthor || !fwdFrom) &&
      !_isForwardOfForward;

    const invertMedia = isMessage && message.pFlags.invert_media;
    if(invertMedia) {
      bubble.classList.add('invert-media');
    }

    let factCheckBox: HTMLElement | undefined;
    if(factCheck) {
      createRoot((dispose) => {
        middleware.onDestroy(dispose);

        const getCountry = () => I18n.countriesList.find((country) => country.iso2 === factCheck.country);
        const getCountryName = () => {
          const country = getCountry();
          return country?.name || country?.default_name || '';
        };

        const [textWithEntities, setTextWithEntities] = createSignal<TextWithEntities>();

        const onFactCheck = (factCheck: FactCheck) => {
          setTextWithEntities(factCheck.text);
        };

        if(!factCheck.text) {
          this.managers.appMessagesManager.getFactCheck(message.peerId!, message.mid!)
          .then((factCheck) => {
            this.modifyBubble(() => {
              onFactCheck(factCheck);
            });
          });
        } else {
          onFactCheck(factCheck);
        }

        WebPageBox({
          footer: {
            content: i18n('FactCheckFooter', [getCountryName()]),
            text: true
          },
          name: {
            content: i18n('FactCheck'),
            tip: {
              content: i18n('FactCheckWhat'),
              onClick: (e) => {
                showTooltip({
                  element: e.target as HTMLElement,
                  container: this.container,
                  vertical: 'top',
                  textElement: i18n('FactCheckToast', [getCountryName()])
                });
              }
            }
          },
          get text() {
            const current = textWithEntities();
            if(!current) {
              return i18n('Loading');
            }

            const {text, entities} = wrapTextWithEntities(current);
            return wrapRichText(text, {entities});
          },
          ref: (box) => {
            factCheckBox = box;
            if(timeSpan) {
              insertBeforeBubbleTime(timeSpan, box);
            } else {
              messageDiv.append(box);
            }
          },
          minContent: true
        });
      });
      const box = document.createElement('div');
      box.classList.add('bubble-fact-check', 'quote-like', 'quote-like-hoverable');
    }

    const canPossiblyHavePlainMediaTail = isMessageEmpty || !!invertMedia;

    let storyFromPeerId: PeerId | undefined, noAttachmentDivNeeded = false, processedWebPage = false,
      isRound = false, searchContext: MediaSearchContext | undefined;
    const globalMediaDeferred = deferredPromise<HTMLMediaElement>();
    if(context.messageMedia) {
      context.attachmentDiv = document.createElement('div');
      context.attachmentDiv.classList.add('attachment');


      switch(context.messageMedia._) {
        case 'messageMediaPhotoExternal':
        case 'messageMediaPhoto': {
          const photo = context.messageMedia.photo;

          canHavePlainMediaTail = canPossiblyHavePlainMediaTail;

          if(canHideNameIfMedia) {
            bubble.classList.add('hide-name');
          }

          bubble.classList.add('photo');

          if(shownAlbum && shownAlbum.length !== 1) {
            bubble.classList.add('is-album', 'is-grouped');
            wrapAlbum({
              messages: shownAlbum,
              attachmentDiv: context.attachmentDiv,
              middleware,
              isOut: our,
              lazyLoadQueue: this.lazyLoadQueue,
              chat: this.chat,
              loadPromises,
              autoDownload: this.chat.autoDownload,
              sensitive
            });

            break;
          }

          const withTail = !IS_ANDROID && context.canHaveTail && !withReplies && USE_MEDIA_TAILS;
          if(withTail) bubble.classList.add('with-media-tail');
          const p = wrapPhoto({
            photo: photo as Photo.photo,
            message,
            container: context.attachmentDiv,
            withTail,
            isOut,
            lazyLoadQueue: this.lazyLoadQueue,
            middleware,
            loadPromises,
            autoDownloadSize: this.chat.autoDownload.photo
          });

          if((context.messageMedia as MessageMedia.messageMediaPhoto).pFlags?.spoiler || sensitive) {
            loadPromises.push(this.wrapMediaSpoiler({
              media: photo as Photo.photo,
              promise: p,
              middleware,
              attachmentDiv: context.attachmentDiv,
              sensitive
            }));
          }

          break;
        }

        case 'messageMediaWebPage': {
          noAttachmentDivNeeded = true;
          context.attachmentDiv = undefined;

          if(hideLinks()) {
            bubble.dataset.hiddenLinks = '1';
            break;
          }

          const webPage: WebPage = context.messageMedia.webpage;
          if(webPage._ !== 'webPage') {
            break;
          }

          processedWebPage = true;
          const storyAttribute = webPage.attributes?.find((attribute) => attribute._ === 'webPageAttributeStory') as WebPageAttribute.webPageAttributeStory;
          const storyPeerId = storyAttribute && getPeerId(storyAttribute.peer);
          const storyId = storyAttribute?.id;

          if(storyAttribute) {
            const replyContainer = await this.getStoryReplyIfExpired(storyPeerId, storyId, true);
            if(replyContainer === null) {
              break;
            }
          }

          let wrapped = wrapUrl(webPage.url);
          // A News preview can be in a separate fragment from its link.
          const whole = this.keepsNoList ? apiManagerProxy.getMessageByPeer(message.peerId!, message.mid!) as Message.message : undefined;
          const linkEntities = whole ? whole.totalEntities ?? whole.entities : totalEntities;
          const linkText = whole ? whole.message ?? '' : (context.messageMessage ?? '');
          const urlEntities = linkEntities ? linkEntities.map((entity) => {
            try {
              let entityUrl = (entity as MessageEntity.messageEntityTextUrl).url;
              if(!entityUrl && entity._ === 'messageEntityUrl') {
                entityUrl = linkText.slice(entity.offset, entity.offset + entity.length);
              }

              if(!entityUrl) {
                return;
              }

              const w = wrapUrl(entityUrl);
              const u = new URL(w.url);
              u.hash = '';
              return u.toString() === wrapped.url ? w : undefined;
            } catch(err) {}
          }).filter((item): item is NonNullable<typeof item> => !!item) : [];
          if(urlEntities.length === 1) {
            wrapped = urlEntities[0];
          }

          const starGiftAttribute = webPage.attributes?.find((attr) => attr._ === 'webPageAttributeUniqueStarGift')
          const starGiftCollectionAttribute = webPage.attributes?.find((attr) => attr._ === 'webPageAttributeStarGiftCollection')
          const stickerSetAttribute = webPage.attributes?.find((attr) => attr._ === 'webPageAttributeStickerSet') as WebPageAttribute.webPageAttributeStickerSet

          const props: Parameters<typeof WebPageBox>[0] = {};
          const boxRefs: ((box: HTMLAnchorElement) => void)[] = [];

          const hasSafeUrl = (wrapped.onclick && !UNSAFE_ANCHOR_LINK_TYPES.has(wrapped.onclick)) || isSponsored;
          if(webPage.cached_page && !WEB_PAGE_TYPES_WITHOUT_INSTANT_VIEW.has(webPage.type)) {
            const span = document.createElement('span');
            span.append(
              Icon('boost_filled', 'inline-icon', 'inline-icon-left'),
              i18n('WebPage.InstantView')
            );
            props.footer = {
              content: span
            };

            boxRefs.push((box) => {
              box.dataset.instantView = '';
              this.webPageClickCallbacks.set(box, (e) => {
                if(e.metaKey || e.ctrlKey) {
                  return;
                }

                cancelClickOrNextIfNotClick(e);
                hotReloadGuard.openInstantViewInAppBrowser({
                  webPageId: webPage.id,
                  cachedPage: webPage.cached_page,
                  anchor: new URL(wrapped.url).hash,
                  HotReloadGuardProvider: SolidJSHotReloadGuardProvider
                });
              });
            });
          } else if(hasSafeUrl) {
            boxRefs.push((box) => {
              box.setAttribute('safe', '1');
            });

            if(isSponsored && sponsoredMessage) {
              messageDiv.classList.add('margin-bigger');
              const wrapped = wrapUrl(sponsoredMessage.url);

              props.footer = {
                content: wrapEmojiText(sponsoredMessage.button_text),
                link: !wrapped.onclick,
                ref: (viewButton) => this.observer.observe(viewButton, this.viewsObserverCallback)
              };

              boxRefs.push((box) => {
                this.webPageClickCallbacks.set(box, (e) => {
                  this.chat.appImManager.onSponsoredBoxClick(
                    message as Message.message,
                    !!sponsoredMessage.media && !!findUpClassName(e.target as HTMLElement, 'webpage-preview')
                  );
                });
              });
            } else {
              const langPackKey = stickerSetAttribute?.pFlags.emojis ? 'OpenEmojiSet' : ((webPage.type && webPageTypes[webPage.type]) || 'OpenMessage');

              props.footer = {
                content: i18n(langPackKey)
              };

              boxRefs.push((box) => {
                box.dataset.callback = wrapped.onclick;
              });
            }
          } else {
            const isUnsafe = isWebPageUrlMasked(context.messageMedia, wrapped.url);
            boxRefs.push((box) => {
              setBlankToAnchor(box);

              if(isUnsafe) {
                box.dataset.callback = 'showMaskedAlert';
              }
            });
          }

          if(wrapped?.url && !isSponsored) {
            boxRefs.push((box) => {
              box.href = wrapped.url;
            });
          }

          bubble.classList.add('has-webpage', 'single-media');

          const sponsoredMedia = sponsoredMessage?.media;

          let preview: HTMLDivElement | undefined;
          const doc = webPage.document as MyDocument;
          const hasLargeMedia = !!webPage.pFlags.has_large_media;
          const hasSmallMedia = isWebPageMediaSmall(webPage, context.messageMedia.pFlags);
          const sponsoredPhoto = sponsoredMessage && getSponsoredPhoto(sponsoredMessage);
          const photo = (sponsoredPhoto || webPage.photo) as Photo.photo;
          const willHaveSponsoredPhoto = !!sponsoredPhoto;
          const willHaveMedia = !!(photo || doc || storyAttribute || willHaveSponsoredPhoto || starGiftAttribute || starGiftCollectionAttribute || (stickerSetAttribute && stickerSetAttribute.stickers.length));
          if(willHaveMedia) {
            preview = document.createElement('div');
            props.media = {
              content: preview,
              position: 'top'
            };
          }

          const lazyLoadQueue = sponsoredMedia ? undefined : this.lazyLoadQueue;
          let coversMedia = false;

          if(doc && preview && props.media) {
            if(doc.type === 'gif' || doc.type === 'video' || doc.type === 'round') {
              const mediaSize = doc.type === 'round' ? mediaSizes.active.round : mediaSizes.active.webpage;
              if(doc.type === 'round') {
                bubble.classList.add('round');
                preview.classList.add('is-round');
              } else {
                bubble.classList.add('video');
              }

              const p = wrapVideo({
                doc,
                container: preview,
                message: message as Message.message,
                boxWidth: mediaSize.width,
                boxHeight: mediaSize.height,
                lazyLoadQueue,
                middleware,
                isOut,
                group: this.chat.animationGroup,
                loadPromises,
                autoDownload: this.chat.autoDownload,
                noInfo: (message.mid ?? 0) < 0 && !sponsoredMedia,
                noAutoplayAttribute: sensitive
              });

              if(sensitive) {
                loadPromises.push(this.wrapMediaSpoiler({
                  media: doc,
                  promise: p,
                  middleware,
                  attachmentDiv: preview,
                  sensitive,
                  inLink: true
                }));
                coversMedia = true;
              }
            } else {
              const docDiv = await wrapDocument({
                message: message as Message.message,
                middleware: bubble.middlewareHelper!.get(),
                autoDownloadSize: this.chat.autoDownload.file,
                lazyLoadQueue,
                loadPromises,
                sizeType: 'documentName',
                playOnClick: true,
                searchContext: {
                  useSearch: false,
                  peerId: chatPeerId,
                  inputFilter: {
                    _: 'inputMessagesFilterEmpty'
                  }
                },
                fontSize: this.chat.appSettings.messagesTextSize,
                canTranscribeVoice: true
              });
              preview.append(docDiv);
              props.media.hasDocument = true;
            }
          }

          if(webPage.site_name || sponsoredMessage) {
            let smth: HTMLElement | DocumentFragment;
            if(sponsoredMessage) {
              smth = i18n(sponsoredMessage.pFlags.recommended ? 'SponsoredMessageRecommended' : 'SponsoredMessage');
              smth.classList.add('text-capitalize');
            } else if(webPage.type && webPageTypesSiteNames[webPage.type]) {
              smth = i18n(webPageTypesSiteNames[webPage.type]!);
            } else {
              smth = wrapEmojiText(webPage.site_name || '');
            }

            if(!sponsoredMessage) {
              const html = wrapWholeUrl(webPage.url);
              const a = htmlToDocumentFragment(html).firstElementChild as any;
              a.replaceChildren(smth);
              smth = a;
            }

            props.name = {
              content: smth,
              tip: sponsoredMessage && sponsoredMessage.pFlags.can_report && {
                content: i18n('SponsoredMessageAdWhatIsThis'),
                onClick: (e) => {
                  cancelEvent(e);
                  showAboutAdPopup();
                }
              }
            };
          }

          const title = wrapWebPageTitle(webPage);
          if(title.textContent || sponsoredMessage) {
            props.title = sponsoredMessage ? wrapEmojiText(sponsoredMessage.title) : title;
          }

          const description = wrapWebPageDescription(webPage, getRichTextOptions(webPage.entities), isSponsored);
          if(description.textContent) {
            props.text = description;
          }

          let isSquare = false;
          if((willHaveSponsoredPhoto || (photo && !doc && !starGiftAttribute)) && preview && props.media) {
            bubble.classList.add('photo');

            const squareBoxSize = 48;
            const size: PhotoSize.photoSize = (!sponsoredMessage || sponsoredMedia) && photo.sizes[photo.sizes.length - 1] as any;
            if((!size || (size.w === size.h && !hasLargeMedia) || hasSmallMedia) && (props.name || props.title || props.text)) {
              bubble.classList.add('is-square-photo');
              props.media.photoSize = 'square';
              isSquare = true;
              preview.style.width = preview.style.height = `${squareBoxSize}px`;
            } else if(size.h > size.w && !hasLargeMedia) {
              bubble.classList.add('is-vertical-photo');
              props.media.photoSize = 'vertical';
            }

            const p = wrapPhoto({
              photo,
              message,
              container: preview,
              boxWidth: isSquare ? 0 : mediaSizes.active.webpage.width,
              boxHeight: isSquare ? 0 : mediaSizes.active.webpage.height,
              isOut,
              lazyLoadQueue,
              middleware,
              loadPromises,
              withoutPreloader: isSquare,
              autoDownloadSize: this.chat.autoDownload.photo
            });

            if(sensitive) {
              loadPromises.push(this.wrapMediaSpoiler({
                media: photo,
                promise: p,
                middleware,
                attachmentDiv: preview,
                sensitive,
                inLink: true
              }));
              coversMedia = true;
            }
          }

          if(storyAttribute && preview) {
            bubble.classList.add('photo', 'story');
            const size = mediaSizes.active.webpage;

            setAttachmentSize({
              photo: {
                _: 'photo',
                id: 0,
                sizes: [{
                  _: 'photoSize',
                  w: 180,
                  h: 320,
                  type: 'q',
                  size: 0
                }],
                pFlags: {},
                access_hash: 0,
                file_reference: [],
                date: 0,
                dc_id: 0
              },
              element: preview,
              boxWidth: size.width,
              boxHeight: size.height,
              message: message as Message.message
            });

            this.wrapStory({
              message: message as Message.message,
              bubble,
              storyPeerId,
              storyId,
              container: preview,
              middleware,
              loadPromises,
              boxWidth: size.width,
              boxHeight: size.height
            });
          }

          if(starGiftAttribute && preview) {
            bubble.classList.add('gift');
            const gift = await this.managers.appGiftsManager.wrapGiftFromWebPage(starGiftAttribute);
            preview.style.width = '240px';
            preview.style.height = '240px';
            this.wrapSomeSolid(() => UniqueStarGiftWebPageBox({
              gift,
              wrapStickerOptions: {
                play: true,
                loop: false,
                managers: this.managers,
                middleware,
                lazyLoadQueue,
                group: this.chat.animationGroup
              }
            }), preview, middleware)
            props.text = undefined
          } else if(starGiftCollectionAttribute && preview && props.media) {
            await wrapSticker({
              doc: starGiftCollectionAttribute.icons[0] as MyDocument,
              div: preview,
              middleware,
              lazyLoadQueue,
              play: true,
              loop: false,
              group: this.chat.animationGroup
            });
            preview.style.width = '48px';
            preview.style.height = '48px';
            props.media.photoSize = 'square';
            isSquare = true;
          } else if(stickerSetAttribute?.stickers.length && preview && props.media) {
            const stickers = stickerSetAttribute.stickers as MyDocument[];
            const {side, cellSize, boxSize} = computeStickerSetPreviewGrid(stickers.length, STICKER_SET_PREVIEW_BOX_SIZE);
            preview.style.width = preview.style.height = `${boxSize}px`;
            preview.classList.add('webpage-stickerset-grid');
            preview.style.setProperty('--sticker-grid-side', '' + side);
            props.media.photoSize = 'square';
            isSquare = true;

            const isEmoji = !!stickerSetAttribute.pFlags.emojis;
            const textColor = isEmoji && stickerSetAttribute.pFlags.text_color ? EMOJI_TEXT_COLOR : undefined;
            for(let i = 0; i < side * side && i < stickers.length; ++i) {
              const cell = document.createElement('div');
              cell.classList.add('webpage-stickerset-cell');
              preview.append(cell);
              wrapSticker({
                doc: stickers[i],
                div: cell,
                middleware,
                lazyLoadQueue,
                group: this.chat.animationGroup,
                width: cellSize,
                height: cellSize,
                play: true,
                loop: true,
                loadPromises,
                isCustomEmoji: isEmoji,
                textColor
              });
            }
          }

          if(preview && props.media) {
            props.media.position = invertMedia || isSquare ? 'top' : 'bottom';
          }

          createRoot((dispose) => {
            middleware.onDestroy(dispose);
            WebPageBox({
              ...props,
              ref: (box) => {
                boxRefs.forEach((ref) => ref(box));
                if(factCheckBox && !invertMedia) {
                  factCheckBox.before(box);
                } else if(timeSpan) {
                  if(invertMedia) {
                    richBubbleTimeReleases.get(timeSpan)?.();
                    timeSpan.parentElement?.prepend(box);
                    box.parentElement?.classList.add('mt-bigger');
                  } else insertBeforeBubbleTime(timeSpan, box);
                } else {
                  messageDiv.append(box);
                }

                if(coversMedia) {
                  attachLinkSpoilerRevealButton(box, middleware);
                }

                // out messages render with the out palette; sponsored ones carry their own color override that is not on the cached peer: skip them
                if(!isOut && !isSponsored) {
                  const colorPeerId = (message as Message.message).fwdFromId || message.fromId;
                  if(colorPeerId) {
                    wrapPeerColorPattern({
                      peerId: colorPeerId,
                      container: box,
                      middleware
                    });
                  }
                }
              },
              clickable: true
            });
          });

          break;
        }

        case 'messageMediaGame': {
          noAttachmentDivNeeded = true;
          context.attachmentDiv = undefined;

          const game = (context.messageMedia as MessageMedia.messageMediaGame).game as Game.game;
          if(!game || game._ !== 'game') {
            break;
          }

          processedWebPage = true;
          context.mediaRequiresMessageDiv = true;
          bubble.classList.add('has-webpage', 'game');

          const photo = game.photo?._ === 'photo' ? game.photo as Photo.photo : undefined;
          const doc = game.document as MyDocument;
          const props: Parameters<typeof WebPageBox>[0] = {};

          let preview: HTMLDivElement | undefined;
          if(photo || doc) {
            preview = document.createElement('div');
            props.media = {
              content: preview,
              position: 'top'
            };
          }

          if(doc && preview && props.media) {
            if(doc.type === 'gif' || doc.type === 'video') {
              bubble.classList.add('video');
              wrapVideo({
                doc,
                container: preview,
                message: message as Message.message,
                boxWidth: mediaSizes.active.webpage.width,
                boxHeight: mediaSizes.active.webpage.height,
                lazyLoadQueue: this.lazyLoadQueue,
                middleware,
                isOut,
                group: this.chat.animationGroup,
                loadPromises,
                autoDownload: this.chat.autoDownload,
                noInfo: true
              });
            } else {
              const docDiv = await wrapDocument({
                message: message as Message.message,
                middleware: bubble.middlewareHelper!.get(),
                autoDownloadSize: this.chat.autoDownload.file,
                lazyLoadQueue: this.lazyLoadQueue,
                loadPromises,
                sizeType: 'documentName',
                playOnClick: true,
                searchContext: {
                  useSearch: false,
                  peerId: chatPeerId,
                  inputFilter: {_: 'inputMessagesFilterEmpty'}
                },
                fontSize: this.chat.appSettings.messagesTextSize
              });
              preview.append(docDiv);
              props.media.hasDocument = true;
            }
          } else if(photo && preview) {
            bubble.classList.add('photo');
            wrapPhoto({
              photo,
              message,
              container: preview,
              boxWidth: mediaSizes.active.webpage.width,
              boxHeight: mediaSizes.active.webpage.height,
              isOut,
              lazyLoadQueue: this.lazyLoadQueue,
              middleware,
              loadPromises,
              autoDownloadSize: this.chat.autoDownload.photo
            });
          }

          props.name = {
            content: i18n('AttachGame')
          };

          if(game.title) {
            props.title = wrapRichText(game.title, {noLinks: true, noLinebreaks: true});
          }

          if(game.description) {
            props.text = wrapRichText(game.description, {noLinks: true});
          }

          const canPlay = !hideLinks();
          if(canPlay) {
            props.footer = {
              content: i18n('Bot.Game.Play')
            };
          } else {
            bubble.dataset.hiddenLinks = '1';
          }

          createRoot((dispose) => {
            middleware.onDestroy(dispose);
            WebPageBox({
              ...props,
              ref: (box) => {
                if(canPlay) this.webPageClickCallbacks.set(box, (e) => {
                  cancelEvent(e);
                  if(refuseScheduledAction(message as Message.message)) return;

                  // after an inline send confirms, the bubble's data-mid is patched in place but the closure's `message` has the temp mid: re-read it from the DOM
                  const currentMid = +(bubble.dataset.mid ?? 0);
                  const captured = message as Message.message;
                  const target = (currentMid && currentMid !== captured.mid ?
                    this.chat.getMessageByPeer(captured.peerId!, currentMid) as Message.message :
                    undefined) || captured;
                  this.chat.appImManager.playGame(target);
                });

                if(timeSpan) {
                  insertBeforeBubbleTime(timeSpan, box);
                } else {
                  messageDiv.append(box);
                }
              },
              clickable: canPlay
            });
          });

          break;
        }

        case 'messageMediaDocument': {
          const doc = context.messageMedia.document as MyDocument;

          if(doc.sticker) {
            const flight = this.sendFlights.getFlight(message);
            this.wrapSticker(context, {
              doc,
              container: context.attachmentDiv,
              initFrame: flight?.startFrame,
              eager: !!flight,
              sensitive
            });
          } else if(doc.type === 'video' || doc.type === 'gif' || doc.type === 'round') {
            isRound = doc.type === 'round';
            if(isRound) {
              context.isStandaloneMedia = true;
            }

            if(isRound) {
            } else {
              canHavePlainMediaTail = canPossiblyHavePlainMediaTail;
            }

            if(canHideNameIfMedia) {
              bubble.classList.add('hide-name');
            }

            bubble.classList.add(isRound ? 'round' : 'video');
            if(shownAlbum && shownAlbum.length !== 1) {
              bubble.classList.add('is-album', 'is-grouped');

              wrapAlbum({
                messages: shownAlbum,
                attachmentDiv: context.attachmentDiv,
                middleware,
                isOut: our,
                lazyLoadQueue: this.lazyLoadQueue,
                chat: this.chat,
                loadPromises,
                autoDownload: this.chat.autoDownload,
                sensitive
              });
            } else {
              const withTail = !IS_ANDROID && !IS_APPLE && !isRound && context.canHaveTail && !withReplies && USE_MEDIA_TAILS;
              if(withTail) bubble.classList.add('with-media-tail');

              const p = wrapVideo({
                doc,
                container: context.attachmentDiv,
                message: message as Message.message,
                boxWidth: mediaSizes.active.regular.width,
                boxHeight: mediaSizes.active.regular.height,
                withTail,
                isOut,
                lazyLoadQueue: this.sendFlights.getFlight(message) ? undefined : this.lazyLoadQueue,
                middleware,
                group: this.chat.animationGroup,
                loadPromises,
                autoDownload: this.chat.autoDownload,
                searchContext: isRound ? searchContext = {
                  peerId: chatPeerId,
                  inputFilter: {_: 'inputMessagesFilterRoundVoice'},
                  threadId: this.chat.threadId,
                  monoforumThreadId: this.chat.monoforumThreadId,
                  useSearch: isHistoryMessage(this.chat.type, message as Message.message) && !this.chat.isOtherChatsSearch,
                  isScheduled: (message as Message.message).pFlags.is_scheduled
                } : undefined,
                noInfo: message.mid !== undefined && message.mid <= 0,
                noAutoplayAttribute: !!context.messageMedia.pFlags.spoiler || sensitive,
                inlinePlayer: isSponsored ? undefined : this.chat.inlineVideoPlayer,
                onGlobalMedia: (media) => {
                  globalMediaDeferred.resolve(media);
                }
              });

              if(context.messageMedia.pFlags.spoiler || sensitive) {
                loadPromises.push(this.wrapMediaSpoiler({
                  media: doc,
                  promise: p,
                  middleware,
                  attachmentDiv: context.attachmentDiv,
                  sensitive
                }));
              }
            }
          } else {
            const newNameContainer = await wrapGroupedDocuments({
              albumMustBeRenderedFull: groupedMustBeRenderedFull,
              middleware,
              message,
              bubble,
              messageDiv,
              chat: this.chat,
              loadPromises,
              autoDownloadSize: this.chat.autoDownload.file,
              lazyLoadQueue: this.lazyLoadQueue,
              searchContext: doc.type === 'voice' || doc.type === 'audio' ? {
                peerId: chatPeerId,
                inputFilter: {_: doc.type === 'voice' ? 'inputMessagesFilterRoundVoice' : 'inputMessagesFilterMusic'},
                threadId: this.chat.threadId,
                monoforumThreadId: this.chat.monoforumThreadId,
                useSearch: isHistoryMessage(this.chat.type, message as Message.message) && !this.chat.isOtherChatsSearch,
                isScheduled: (message as Message.message).pFlags.is_scheduled
              } : undefined,
              sizeType: 'documentName',
              fontSize: this.chat.appSettings.messagesTextSize,
              richTextFragment: richText,
              richTextOptions: getRichTextOptions(),
              canTranscribeVoice: true,
              translatableParams: translatableParams!,
              createMessageText: (element, documentMessage) => {
                const holder: {entry?: SolidMessageBodyEntry} = {};
                holder.entry = mountSolidMessageBody(
                  element,
                  documentMessage,
                  () => ({
                    ...getRichTextOptions(holder.entry?.controller.getSnapshot().text.entities || documentMessage.totalEntities),
                    maxMediaTimestamp: getMediaDurationFromMessage(documentMessage)
                  }),
                  documentMessage.mid === message.mid
                );
              },
              factCheckBox,
              isOut
            });

            const bubbleBackground = document.createElement('div');
            bubbleBackground.classList.add('bubble-content-background');
            bubbleContainer.prepend(bubbleBackground);

            if(newNameContainer) {
              nameContainer = newNameContainer;
            }

            const lastContainer = messageDiv.lastElementChild?.querySelector('.document-message') || messageDiv.lastElementChild?.querySelector('.document, .audio');
            if(lastContainer && timeSpan) {
              const _timeSpan = timeSpan;
              appendBubbleTime(
                bubble,
                lastContainer as HTMLElement,
                () => lastContainer.append(_timeSpan, _clearfix ??= clearfix())
              );
            }

            context.mediaRequiresMessageDiv = true;
            const addClassName = (!(['photo', 'pdf'] as MyDocument['type'][]).includes(doc.type) ? doc.type || 'document' : 'document') + '-message';
            bubble.classList.add(addClassName);

            if(addClassName !== 'document-message') {
              bubble.classList.add('min-content');
            }

            if(!bubble.classList.contains('is-multiple-documents')) {
              bubble.classList.add('is-single-document');
            }

            noAttachmentDivNeeded = true;
          }

          break;
        }

        case 'messageMediaCall': {
          const {element} = wrapCallBubble({
            action: context.messageMedia.action!,
            isOut,
            mid: message.mid!,
            date: message.date,
            fromId: message.fromId,
            middleware,
            loadPromises
          });

          noAttachmentDivNeeded = true;

          context.mediaRequiresMessageDiv = true;
          bubble.classList.add('call-message');
          messageDiv.append(element);

          break;
        }

        case 'messageMediaContact': {
          noAttachmentDivNeeded = true;
          context.mediaRequiresMessageDiv = true;
          bubble.classList.add('has-webpage', 'contact-message');
          this.renderSharedContact({
            contact: context.messageMedia,
            isOut,
            messageDiv,
            timeSpan,
            middleware
          });

          break;
        }

        case 'messageMediaPoll': {
          if(message._ === 'message') {
            context.mediaRequiresMessageDiv = true;
            context.messageMessage = totalEntities = undefined;

            const {PollMessageContent} = await loadPollMessageContent();

            const container = document.createElement('div');
            container.classList.add('poll-message-content');

            const propsMutable = createMutable<PollMessageContentProps>({
              element: container,
              isOutgoing: isOut,
              isRegularSurface: isHistoryMessage(this.chat.type, message),
              message,
              peerId: chatPeerId,
              poll: context.messageMedia.poll,
              results: context.messageMedia.results,
              media: context.messageMedia,
              autoDownload: this.chat.autoDownload,
              lazyLoadQueue: this.lazyLoadQueue,
              animationGroup: this.chat.animationGroup,
              canSend: (rights) => this.chat.canSend(rights),
              loadPromises,
              controls: context.pollMessageContentControls = {},
              uploadingFileNames: message.pFlags.is_outgoing ? await this.managers.appPollsManager.getUploadingFileNamesForPoll(context.messageMedia.poll.id) : undefined,
              selection: this.chat.selection,
              onUnreadVotes: previewOnly ? undefined : () => this.watchUnreadPollVotes(bubble)
            });

            renderComponent({
              element: container,
              Component: PollMessageContent,
              props: propsMutable,
              middleware,
              HotReloadGuard: SolidJSHotReloadGuardProvider
            });

            const updatePoll = (msg: Message.message) => {
              batch(() => {
                if(msg.media?._ !== 'messageMediaPoll') return;

                Object.assign(propsMutable, {
                  isRegularSurface: isHistoryMessage(this.chat.type, msg),
                  message: msg,
                  poll: msg.media.poll,
                  results: msg.media.results,
                  media: msg.media
                });
              });
            };

            this.updateLocalOnEdit.set(bubble, updatePoll);
            const sentPoll = this.getSentWhileDrawn(message);
            if(sentPoll) updatePoll(sentPoll as Message.message);

            middleware.onDestroy(() => {
              this.updateLocalOnEdit.delete(bubble);
            });

            messageDiv.prepend(container);
            bubble.classList.add('poll-message');

            break;
          }
        }
        case 'messageMediaToDo': {
          context.mediaRequiresMessageDiv = true;
          bubble.classList.add('checklist-message');

          const content = document.createElement('div');
          content.classList.add('checklist-content');

          const messageSignal = createSignal(message);
          this.updateLocalOnEdit.set(bubble, (msg) => {
            messageSignal[1](msg);
          });
          middleware.onClean(() => {
            this.updateLocalOnEdit.delete(bubble);
          });

          this.wrapSomeSolid(() => ChecklistBubble({
            get message() { return messageSignal[0]() as any },
            chat: this.chat,
            out: our,
            richTextOptions: getRichTextOptions()
          }), content, middleware);
          messageDiv.prepend(content);

          break;
        }

        case 'messageMediaPaidMedia':
        case 'messageMediaInvoice': {
          type I = MessageMedia.messageMediaInvoice;
          type P = MessageMedia.messageMediaPaidMedia;
          type M = Photo.photo | Document.document | WebDocument;
          const pFlags = (context.messageMedia as I).pFlags || {};
          const isTest = !!pFlags.test;
          const isInvoice = context.messageMedia._ === 'messageMediaInvoice';
          const extendedMedia = (Array.isArray(context.messageMedia.extended_media) ? context.messageMedia.extended_media : [context.messageMedia.extended_media]).filter(Boolean);
          const isAlreadyPaid = extendedMedia[0]?._ === 'messageExtendedMedia';
          const isNotPaid = extendedMedia[0]?._ === 'messageExtendedMediaPreview';

          if(!isInvoice) {
            bubble.classList.add('single-media');
            if(canHideNameIfMedia) {
              bubble.classList.add('hide-name');
            }

            canHavePlainMediaTail = canPossiblyHavePlainMediaTail;
          }

          let innerMedia: M | M[] | undefined, videoTimes: HTMLElement[] | undefined;
          if(isInvoice) {
            innerMedia = (context.messageMedia as I).photo;
          } else if(isAlreadyPaid) {
            innerMedia = extendedMedia.map((media) => {
              return getMediaFromMessage(media as any as Message.message) as M;
            });
          }

          const wrappedPrice = isInvoice ?
            paymentsWrapCurrencyAmount((context.messageMedia as I).total_amount, (context.messageMedia as I).currency) :
            paymentsWrapCurrencyAmount((context.messageMedia as P).stars_amount, STARS_CURRENCY);
          let priceEl: HTMLElement | undefined;
          if(!extendedMedia.length || (!isInvoice && isAlreadyPaid)) {
            priceEl = document.createElement(innerMedia ? 'span' : 'div');
            const f = document.createDocumentFragment();
            const l = i18n((context.messageMedia as I).receipt_msg_id ? 'PaymentReceipt' : (isTest ? 'PaymentTestInvoice' : 'PaymentInvoice'));
            l.classList.add('text-uppercase');
            const joiner = ' ' + NBSP;
            const p = document.createElement('span');
            p.classList.add('text-bold');
            p.append(wrappedPrice);
            f.append(p);
            if(isInvoice) {
              p.append(joiner);
              f.append(l);
            } else {
              priceEl.classList.add('other-side');
            }
            if(isTest && (context.messageMedia as I).receipt_msg_id) {
              const a = document.createElement('span');
              a.classList.add('text-uppercase', 'pre-wrap');
              a.append(joiner + '(Test)');
              f.append(a);
            }
            setInnerHTML(priceEl, f);
          } else if(isNotPaid) {
            context.attachmentDiv.classList.add('is-buy');
            priceEl = document.createElement('span');
            priceEl.classList.add('extended-media-buy');
            if(isInvoice) {
              priceEl.append(
                Icon('premium_lock', 'extended-media-buy-icon'),
                i18n('Checkout.PayPrice', [wrappedPrice])
              );
            } else {
              priceEl.append(i18n('PaidMedia.Unlock', [wrappedPrice]));
            }

            videoTimes = extendedMedia.map((extendedMedia) => {
              const videoDuration = (extendedMedia as MessageExtendedMedia.messageExtendedMediaPreview).video_duration;
              if(videoDuration === undefined) {
                return;
              }

              const videoTime = document.createElement('span');
              videoTime.classList.add('video-time');
              videoTime.textContent = toHHMMSS(videoDuration, false);
              return videoTime;
            }) as HTMLElement[];

            if(videoTimes.length === 1 && videoTimes[0]) {
              context.attachmentDiv.append(videoTimes[0]);
            }
          }

          if(isNotPaid) {
            type P = MessageExtendedMedia.messageExtendedMediaPreview;
            innerMedia = extendedMedia.map((extendedMedia) => {
              return generatePhotoForExtendedMediaPreview(extendedMedia as P);
            });
          }

          if(Array.isArray(innerMedia) && innerMedia.length === 1) {
            innerMedia = innerMedia[0];
          }

          if(innerMedia) {
            const mediaSize = extendedMedia.length ? mediaSizes.active.extendedInvoice : mediaSizes.active.invoice;
            const paidSensitive = !isInvoice && isAlreadyPaid && sensitive;
            let innerMediaPromise: Promise<any> | undefined;
            if(Array.isArray(innerMedia)) {
              bubble.classList.add('is-album', 'photo');
              wrapAlbum({
                media: innerMedia as (Photo.photo | Document.document)[],
                attachmentDiv: context.attachmentDiv,
                middleware,
                isOut: our,
                lazyLoadQueue: this.lazyLoadQueue,
                chat: this.chat,
                loadPromises,
                autoDownload: this.chat.autoDownload,
                spoilered: !isAlreadyPaid,
                sensitive: paidSensitive,
                videoTimes,
                uploadingFileName: (message as Message.message).uploadingFileName
              });
            } else if(innerMedia._ === 'document') {
              innerMediaPromise = wrapVideo({
                doc: innerMedia,
                container: context.attachmentDiv,
                withTail: false,
                isOut,
                lazyLoadQueue: this.lazyLoadQueue,
                middleware,
                loadPromises,
                boxWidth: mediaSize.width,
                boxHeight: mediaSize.height,
                group: this.chat.animationGroup,
                message: message as Message.message,
                inlinePlayer: isAlreadyPaid ? this.chat.inlineVideoPlayer : undefined,
                noAutoplayAttribute: paidSensitive,
                uploadingFileName: (message as Message.message).uploadingFileName?.[0]
              });
              bubble.classList.add('video');
            } else {
              innerMediaPromise = wrapPhoto({
                photo: innerMedia,
                container: context.attachmentDiv,
                withTail: false,
                isOut,
                lazyLoadQueue: this.lazyLoadQueue,
                middleware,
                loadPromises,
                boxWidth: mediaSize.width,
                boxHeight: mediaSize.height,
                message: isAlreadyPaid ? message : undefined
              });
              bubble.classList.add('photo');
            }

            if(innerMediaPromise && paidSensitive) {
              loadPromises.push(this.wrapMediaSpoiler({
                media: innerMedia as Photo.photo | MyDocument,
                promise: innerMediaPromise,
                middleware,
                attachmentDiv: context.attachmentDiv,
                sensitive
              }));
            }

            if(priceEl) {
              if(!extendedMedia.length || (!isInvoice && isAlreadyPaid)) {
                priceEl.classList.add('video-time');
              }

              context.attachmentDiv.append(priceEl);
            }
          } else {
            noAttachmentDivNeeded = true;
            context.mediaRequiresMessageDiv = true;
          }

          if(isNotPaid) {
            const mid = message.mid!;
            this.extendedMediaMessages.add(mid);
            middleware.onClean(() => {
              this.extendedMediaMessages.delete(mid);
            });
            this.setExtendedMediaMessagesPollInterval();

            if(extendedMedia.length === 1) {
              const {width, height} = context.attachmentDiv.style;
              const {canvas, readyResult} = DotRenderer.create({
                width: parseInt(width),
                height: parseInt(height),
                middleware,
                animationGroup: this.chat.animationGroup
              });
              loadPromises?.push(readyResult as Promise<any>);
              context.attachmentDiv.append(canvas);
            }
          }

          let titleDiv: HTMLElement | undefined;
          if(isInvoice) {
            titleDiv = document.createElement('div');
            titleDiv.classList.add('bubble-primary-color');
            setInnerHTML(titleDiv, wrapEmojiText((context.messageMedia as I).title));
          }

          let richText: HTMLElement | DocumentFragment | undefined;
          if(isInvoice) {
            richText = isAlreadyPaid ? undefined : wrapEmojiText((context.messageMedia as I).description);
          }

          messageDiv.prepend(...[titleDiv, !innerMedia ? priceEl : undefined, richText].filter((el): el is HTMLElement | DocumentFragment => !!el));
          if(innerMedia && !isInvoice && priceEl) context.attachmentDiv.append(priceEl);

          if(!isInvoice) {}
          else if(!richText) context.canHaveTail = false;
          else context.mediaRequiresMessageDiv = true;
          bubble.classList.add('is-invoice');

          break;
        }

        case 'messageMediaGeoLive':
        case 'messageMediaVenue':
        case 'messageMediaGeo': {
          bubble.classList.add('photo');

          const geoMessage = message as Message.message;

          const result = wrapGeo({
            attachmentDiv: context.attachmentDiv,
            loadPromises,
            messageMedia: context.messageMedia,
            middleware,
            wrapOptions,
            peerId: geoMessage.fromId,
            date: geoMessage.date,
            editDate: geoMessage.edit_date,
            onLiveExpire: (footer) => {
              bubble.classList.add('is-message-empty');
              timeSpan?.classList.remove('hide');
              timeSpan ? footer.replaceWith(timeSpan) : footer.remove();
              this.updateLocalOnEdit.delete(bubble);
            }
          });

          if(result.footer) {
            bubble.classList.remove('is-message-empty');
            messageDiv.append(result.footer);
          }

          if(result.isLive && !result.isLiveExpired) {
            timeSpan?.classList.add('hide');
          }

          if(result.address && timeSpan) {
            result.address.append(timeSpan);
          }

          if(result.update) {
            const updateGeo = result.update;
            this.updateLocalOnEdit.set(bubble, (newMessage) => {
              updateGeo({
                messageMedia: newMessage.media as MessageMedia.messageMediaGeoLive,
                date: newMessage.date,
                editDate: newMessage.edit_date
              });
            });
            middleware.onClean(() => {
              this.updateLocalOnEdit.delete(bubble);
            });
          }

          context.canHaveTail = result.canHaveTail ?? context.canHaveTail;
          context.mediaRequiresMessageDiv = result.mediaRequiresMessageDiv ?? context.mediaRequiresMessageDiv;
          break;
        }

        case 'messageMediaStory': {
          const storyId = context.messageMedia.id;
          const storyPeerId = getPeerId(context.messageMedia.peer);

          const replyContainer = await this.getStoryReplyIfExpired(storyPeerId, storyId, false, true);
          if(replyContainer) {
            bubble.classList.add('is-expired-story');
            context.mediaRequiresMessageDiv = true;
            messageDiv.append(replyContainer);
            messageDiv.classList.add('expired-story-message', 'is-empty');
            break;
          }

          bubble.classList.add('photo', 'story');
          if(withReplies) {
            setAttachmentSize({
              size: makeMediaSize(EXPAND_TEXT_WIDTH, mediaSizes.active.regular.height),
              boxWidth: mediaSizes.active.regular.width,
              boxHeight: mediaSizes.active.regular.height,
              message,
              element: context.attachmentDiv
            });
          } else {
            this.setStoryContainerDimensions(context.attachmentDiv);
          }

          if(isMessageEmpty) {
            context.canHaveTail = false;
          }

          storyFromPeerId = storyPeerId;
          this.wrapStory({
            message: message as Message.message,
            bubble,
            storyPeerId,
            storyId,
            container: context.attachmentDiv,
            middleware,
            loadPromises
          });

          break;
        }

        case 'messageMediaGiveawayResults':
        case 'messageMediaGiveaway': {
          const giveaway = context.messageMedia;

          if(giveaway._ === 'messageMediaGiveawayResults') {
            replyTo = undefined;
          }

          context.mediaRequiresMessageDiv = true;
          bubble.classList.add('is-giveaway');
          noAttachmentDivNeeded = true;
          const button = this.makeViewButton({text: 'BoostingHowItWork'});
          const container = document.createElement('div');
          messageDiv.before(container, button);
          attachClickEvent(button, () => {
            onGiveawayClick(message as Message.message);
          });
          this.wrapSomeSolid(
            () => Giveaway({
              giveaway,
              loadPromises
            }),
            container,
            middleware
          );
          break;
        }

        case 'messageMediaDice': {
          wrapDice(context);
          const outcome = context.messageMedia.game_outcome;
          if(outcome) {
            bubble.classList.add('has-fake-service', 'is-forced-rounded');

            const fakeServiceMessage = document.createElement('div');
            fakeServiceMessage.classList.add('service-msg');

            const won = +outcome.ton_amount > 0;
            const s = document.createElement('span');
            s.append(
              Icon('gram_filled', 'inline-icon', 'text-text-bottom'),
              formatNanoton(won ? outcome.ton_amount : outcome.stake_ton_amount, NANOTON_DECIMALS)
            );

            let content: HTMLElement;
            let fromPeerId: PeerId | undefined, fromName: string | undefined;
            const fwdFrom = (message as Message.message).fwd_from;
            if(fwdFrom) {
              if(fwdFrom.post_author) fromName = fwdFrom.post_author;
              else if(fwdFrom.from_id) fromPeerId = getPeerId(fwdFrom.from_id);
              else if(fwdFrom.from_name) fromName = fwdFrom.from_name;
            } else if((message as Message.message).post_author) {
              fromName = (message as Message.message).post_author;
              fromPeerId = message.fromId;
            } else {
              fromPeerId = message.fromId;
            }

            if(fromPeerId === rootScope.myId) {
              content = i18n(won ? 'Dice.WonYou' : 'Dice.LostYou', [s]);
            } else {
              content = i18n(
                won ? 'Dice.Won' : 'Dice.Lost',
                [
                  await wrapPeerTitle({
                    peerId: fromPeerId,
                    fromName
                  }),
                  s
                ]
              );
            }

            fakeServiceMessage.append(content);

            bubble.append(fakeServiceMessage);
          }
          break;
        }

        case 'messageMediaWidget': {
          const media = context.messageMedia;
          const loaded = await whenWidgetRenderingEnabled() && await Promise.all([
            getWidgetSource(media),
            import('@components/widgetSandbox/widgetBlock'),
            import('@lib/widgetSandbox/storage'),
            import('@lib/widgetSandbox/messageWidget')
          ]).catch((err) => {
            this.log.error('widget source', err, message);
          });

          if(!middleware()) {
            break;
          }

          if(loaded) {
            const [html, {default: WidgetBlock}, {createMessageWidgetStorage}, messageWidget] = loaded;
            const widgetMessage = message as Message.message;
            bubble.classList.add('widget-message');
            context.attachmentDiv.classList.add('no-background');
            context.attachmentDiv.setAttribute('role', 'none');
            if(media.width) context.attachmentDiv.style.width = Math.max(media.width, WIDGET_MIN_WIDTH) + 'px';
            else bubble.classList.add('is-full-width');

            const [source, setSource] = createSignal(html);
            const [data, setData] = createSignal(messageWidget.getWidgetData(media), {equals: deepEqual});
            this.updateLocalOnEdit.set(bubble, createWidgetEditHandler(widgetMessage, {
              data: (edited) => setData(messageWidget.getWidgetData(edited)),
              source: (edited) => getWidgetSource(edited).then(setSource, noop),
              dated: (edited) => {
                if(this.getSolidMessageBody(bubble, edited.mid)?.ownsTime) return;
                this.modifyBubble(() => this.updateSolidMessageBodyTime(bubble, edited), bubble, 'meta');
              }
            }));

            const historyEntry = isHistoryMessage(this.chat.type, widgetMessage);
            const chatManagers = this.chat.managers;
            const isProtected = () => isContentProtected(widgetMessage, {canForward: this.canForward(widgetMessage), chatNoForwards: this.chat.type === ChatType.News ? !!(apiManagerProxy.getPeer(chatPeerId) as MTChat.channel)?.pFlags?.noforwards : this.chat.noForwards});
            const watchSight = sight?.watch;
            this.wrapSomeSolid(() => WidgetBlock({
              get html() {
                return source();
              },
              width: media.width,
              height: media.height,
              chat: this.chat,
              widgetKey: this.getMessageWidgetKey(widgetMessage),
              storage: historyEntry ? createMessageWidgetStorage(this.chat.managers, message.peerId!, message.mid!) : undefined,
              get data() {
                return data();
              },
              context: messageWidget.getWidgetContext(widgetMessage, media, historyEntry),
              onRequest: historyEntry ? messageWidget.createWidgetRequestHandler((data) => {
                return chatManagers.appWidgetsManager.getBotWidgetQueryAnswer(message.peerId!, message.mid!, data);
              }) : undefined,
              onCopyText: messageWidget.copyWidgetText,
              get isProtected() {
                return isProtected();
              },
              publicData: media.widget_id && historyEntry ? {
                widgetId: '' + media.widget_id,
                peerId: message.peerId!,
                mid: message.mid!,
                managers: this.chat.managers
              } : undefined,
              // the engine copy and the storage come before the bubble enters the chat: the widget draws as it enters
              loadPromises: context.loadPromises,
              lazy: sight?.isOutOfSight(message.mid!),
              whenOutOfSight: watchSight && ((onOutOfSight) => watchSight(message.mid!, onOutOfSight)),
              layout: () => this.getLayoutKey(this.getScrollableSize().width),
              // Read the time when the widget starts, by which point the bubble has placed it. The widget uses it for the content safe area.
              timeOver: () => bubble.classList.contains('has-floating-time') ? bubble.timeSpan : undefined
            }), context.attachmentDiv, middleware);

            if(this.chat.type === ChatType.News) {
              const header = this.makeBubblelessHeaderTime(bubble, widgetMessage, false);
              if(header) bubbleContainer.prepend(header);
            }
            break;
          }

          context.attachmentDiv = undefined;
          context.mediaRequiresMessageDiv = true;
          noAttachmentDivNeeded = true;
          const unsupported = document.createElement('div');
          unsupported.append(i18n(UNSUPPORTED_LANG_PACK_KEY));
          messageDiv.prepend(unsupported);
          break;
        }

        default:
          if(richMessagePage) {
            context.attachmentDiv = undefined;
            context.mediaRequiresMessageDiv = true;
            noAttachmentDivNeeded = true;
            this.log.warn('unrecognized media type with rich_message:', context.messageMedia._, message);
            break;
          }

          context.attachmentDiv = undefined;
          noAttachmentDivNeeded = true;

          if(isUnsupported) {
            bubble.classList.add('is-unsupported');
            context.isStandaloneMedia = true;
            context.canHaveTail = false;
            messageDiv.before(wrapUnsupportedMessagePlate());
            break;
          }

          context.mediaRequiresMessageDiv = true;
          messageDiv.replaceChildren(i18n(UNSUPPORTED_LANG_PACK_KEY));
          bubble.timeAppenders?.[0]?.callback();
          this.log.warn('unrecognized media type:', context.messageMedia._, message);
          break;
      }

      if(noAttachmentDivNeeded || !context.attachmentDiv) {
        context.attachmentDiv = undefined;
      } else {
        if(invertMedia) messageDiv.after(context.attachmentDiv);
        else messageDiv.before(context.attachmentDiv);

        const width = context.attachmentDiv.style.width;
        if(width && !isBubblelessIncoming) {
          bubbleContainer.style.maxWidth = `min(100%, ${width})`;
        }
      }

      if(canHavePlainMediaTail && !withReplies) {
        bubble.classList.add('has-plain-media-tail');
      }
    }

    const isFloatingTime = timeSpan && ((isMessageEmpty && !context.mediaRequiresMessageDiv) || (invertMedia && !processedWebPage));
    if(isMessageEmpty && !context.mediaRequiresMessageDiv) {
      messageDiv.remove();
      bubble.classList.add('is-message-empty');
    } else {
      if(context.attachmentDiv) {
        context.attachmentDiv.classList.add(invertMedia ? 'no-brt' : 'no-brb');
        messageDiv.classList.add(invertMedia ? 'mb-shorter' : 'mt-shorter');
      }
    }

    if(isFloatingTime && timeSpan) {
      const _timeSpan = timeSpan;
      _timeSpan.classList.add('is-floating');
      bubble.classList.add('has-floating-time');
      appendBubbleTime(bubble, bubbleContainer, () => bubbleContainer.append(_timeSpan));
    }

    if(context.isStandaloneMedia) {
      bubble.classList.add('just-media');
    }

    if(sponsoredMessage) {
      const canReport = sponsoredMessage.pFlags.can_report;
      const buttons = document.createElement('div');
      buttons.classList.add('bubble-beside-button', 'bubble-beside-button-top');
      let hideButton: HTMLElement;
      if(canReport) {
        buttons.classList.add('bubble-sponsored-buttons');
        hideButton = ButtonIcon('close bubble-sponsored-buttons-button', {noRipple: true, ariaLabel: 'HideAd'});
        const hr = document.createElement('div');
        hr.classList.add('bubble-sponsored-buttons-delimiter');
        const menu = ButtonIcon('more bubble-sponsored-buttons-button', {noRipple: true, ariaLabel: 'MultiAccount.More'});
        buttons.append(hideButton, hr, menu);

        attachClickEvent(menu, (e) => {
          this.chat.contextMenu.onContextMenu(e as MouseEvent);
        });
      } else {
        hideButton = buttons;
        hideButton.setAttribute('role', 'button');
        hideButton.setAttribute('aria-label', I18n.format('HideAd', true));
        if(Modes.a11y) hideButton.tabIndex = 0;
        hideButton.append(Icon('close'));
        buttons.classList.add('bubble-sponsored-hide');
      }
      bubbleContainer.prepend(buttons);
      bubble.classList.add('with-beside-button');
      attachClickEvent(hideButton, () => {
        hotReloadGuard.showPremiumPopup({feature: 'no_ads'});
      });
    }

    let savedFrom = '';

    if(context.isStandaloneMedia || !isOut || (message as Message.message).fwdFromId) {
      const colorPeerId = (message as Message.message).fwdFromId || message.fromId;
      if(colorPeerId !== undefined) {
        setPeerColorToElement({
          peerId: colorPeerId,
          element: bubble,
          messageHighlighting: context.isStandaloneMedia && !isBubblelessIncoming,
          colorAsOut: isOut,
          color: sponsoredMessage?.color
        });
      }
    }

    const showNameForVerificationCodes = isMessageForVerificationBot(message) && !message.pFlags.local;

    const iPostedAsSomeoneElse = message.fromId !== rootScope.myId && !this.chat.isMonoforum;

    const guestChatViaFromId = getGuestChatViaFromId(message);

    const needName = ((iPostedAsSomeoneElse || !isOut) && this.chat.isLikeGroup) ||
      message.viaBotId ||
      storyFromPeerId ||
      guestChatViaFromId ||
      (showNameForVerificationCodes && !replyTo) ||
      hasBubblelessHeader;

    let nameDiv: HTMLElement | undefined;
    if(isUnsupported) {
      bubble.classList.add('hide-name');
      savedFrom = (message as Message.message).savedFrom || savedFrom;
    } else if(needName || fwdFrom || replyTo) {
      let title: HTMLElement;
      let titleVia: HTMLElement | undefined;
      const noColor = false;
      const peerIdForColor = message.fromId;


      const isForwardFromChannel = message.from_id?._ === 'peerChannel' && message.fromId === fwdFromId;
      const fwdFromName = fwdFrom ? getFwdFromName(fwdFrom) : undefined;
      const hasTwoTitles = _isForwardOfForward && !isOut && fwdFrom?.from_name && fwdFrom?.saved_from_name;

      let mustHaveName = shouldKeepSenderNameAcrossGroup(isEphemeral, isOut) ||
        !!message.viaBotId ||
        storyFromPeerId;
      const isHidden = !!(fwdFrom && (!fwdFrom.from_id || fwdFromName));
      if(message.viaBotId) {
        titleVia = wrapLeftToRight('@' + (await this.managers.appPeersManager.getPeerUsername(message.viaBotId)));
        titleVia.classList.add('peer-title');
        titleVia.setAttribute(TEXT_LINK_ATTRIBUTE, '');
        if(!this.chat.isPreview && this.chat.type !== ChatType.Scheduled && !this.chat.noInput) {
          ensureButtonSemantics(titleVia);
        }
      }

      let isForward = !!(storyFromPeerId || fwdFromId || fwdFrom) && !showNameForVerificationCodes;
      if(isForward && this.chat.type === ChatType.Saved && fwdFromId === rootScope.myId) {
        isForward = false;
      }

      if(isHidden && !fwdFromId) {
        title = document.createElement('span');
        title.classList.add('peer-title');
        title.setAttribute(TEXT_LINK_ATTRIBUTE, '');
        setInnerHTML(title, wrapEmojiText((fwdFrom?.from_name || fwdFromName)!));
        bubble.classList.add('hidden-profile');
      } else {
        const titlePeerId = (storyFromPeerId || fwdFromId || message.fromId)!;
        title = this.createTitle(titlePeerId, wrapOptions, isForward, loadPromises).element;
      }

      let replyContainer: HTMLElement | undefined, textReplyHolder: HTMLElement | undefined;
      const replyHeader = replyTo?._ === 'messageReplyHeader' ? replyTo : undefined;
      const threadId = replyHeader && this.chat.isAllMessagesForum && this.chat.type !== ChatType.Logs ?
        getMessageThreadId(message, {isForum: true}) :
        this.chat.threadId;
      if(
        isMessage &&
        (
          replyTo?._ === 'messageReplyStoryHeader' || replyHeader?.reply_from ||
          (message.reply_to_mid && (
            replyHeader?.pFlags.quote ||
            message.reply_to_mid !== threadId && message.reply_to_mid !== replyHeader?.reply_to_top_id
          ))
        ) &&
        (!this.chat.isBotforum || this.chat.type === ChatType.Logs || replyHeader?.reply_to_top_id)
      ) {
        replyContainer = await MessageRender.setReply({
          chat: this.chat,
          bubble,
          bubbleContainer,
          logId,
          message,
          appendCallback: (container) => {
            nameContainer.prepend(container);
            if(!isMessageEmpty && (!context.attachmentDiv || invertMedia)) {
              textReplyHolder = nameContainer;
              container.classList.toggle('mb-shorter', !richLayout?.mediaFirst);
            }

            if(context.attachmentDiv) {
              context.attachmentDiv.classList.add('no-brt');
            }
          },
          middleware,
          lazyLoadQueue: this.lazyLoadQueue,
          needUpdate: this.needUpdate,
          isStandaloneMedia: context.isStandaloneMedia,
          isOut,
          loadPromises
        });
      }

      if(isForward) {
        const isSaved = this.peerId === rootScope.myId;
        const isRegularSaved = isSaved && (!this.chat.threadId || !isForwardOfForward(message));
        if(!isRegularSaved && !isForwardFromChannel) {
          bubble.classList.add('forwarded');
        }

        if((message as Message.message).savedFrom) {
          savedFrom = (message as Message.message).savedFrom!;
          const channelPost = fwdFrom?.from_id?._ === 'peerChannel' && fwdFrom.channel_post;
          title.dataset.savedFrom = isSaved && !storyFromPeerId && fwdFromId && channelPost ?
            makeFullMid(fwdFromId, channelPost) :
            savedFrom;
        }

        nameDiv = document.createElement('div');
        const titlePeerId = storyFromPeerId || fwdFromId;
        title.dataset.peerId = '' + (titlePeerId || NULL_PEER_ID);

        if(
          (isRegularSaved || this.peerId === REPLIES_PEER_ID || isForwardFromChannel) &&
          !context.isStandaloneMedia &&
          !hasTwoTitles &&
          !_isForwardOfForward &&
          !storyFromPeerId
        ) {
          nameDiv.classList.add('colored-name');
          nameDiv.append(title);
        } else {
          mustHaveName ||= true;
          bubble.classList.remove('hide-name');
          const firstArgs: FormatterArguments = [title];

          if(titlePeerId) {
            const avatar = avatarNew({
              middleware,
              size: 20,
              lazyLoadQueue: this.lazyLoadQueue,
              peerId: titlePeerId,
              isDialog: false
            });

            avatar.node.classList.add('bubble-name-forwarded-avatar');
            firstArgs.unshift(avatar.node);
          } else {
            title.classList.add('text-normal');
          }

          if(context.isStandaloneMedia || true) {
            const br = document.createElement('br');
            br.classList.add('hide-ol');
            firstArgs.unshift(br);
          }

          let nameKey: LangPackKey;
          const nameArgs: FormatterArguments = [firstArgs];
          if(fwdFrom?.post_author) {
            nameKey = storyFromPeerId ? 'ForwardedStoryFromAuthor1' : 'ForwardedFromAuthor';
            const s = document.createElement('span');
            s.append(wrapEmojiText(fwdFrom.post_author));
            nameArgs.push(s);
          } else {
            nameKey = storyFromPeerId ? 'ForwardedStoryFrom1' : 'ForwardedFrom';
          }

          const span = i18n(nameKey, nameArgs);
          span.classList.add('bubble-name-forwarded');
          nameDiv.append(span);

          if(hasTwoTitles && fwdFrom) {
            let title: HTMLElement;
            if(fwdFromName) {
              title = document.createElement('span');
              title.classList.add('peer-title');
              title.style.color = 'var(--message-primary-color)';
              title.dataset.peerId = '' + NULL_PEER_ID;
              title.setAttribute(TEXT_LINK_ATTRIBUTE, '');
              title.append(wrapEmojiText(fwdFromName));
            } else {
              const peerId = getPeerId(fwdFrom.saved_from_id!);
              const {element, textColorProperty} = this.createTitle(peerId, wrapOptions, false, loadPromises);
              element.style.color = `rgb(var(--${textColorProperty}))`;
              title = element;
            }

            const line = document.createElement('div');
            line.classList.add('name-first-line');
            line.append(title);
            nameDiv.prepend(line);
          }
        }
      } else if(!message.viaBotId || (!isOut && this.chat.isLikeGroup && !context.isStandaloneMedia)) {
        if(shouldRenderSenderNameWithEphemeralBadge(
          !!needName,
          context.isStandaloneMedia && !isBubblelessIncoming,
          isEphemeral
        )) {
          nameDiv = document.createElement('div');
          nameDiv.append(title);

          if(!noColor && peerIdForColor !== undefined) {
            const peer = apiManagerProxy.getPeer(peerIdForColor);
            const pFlags = (peer as User.user)?.pFlags;
            if(pFlags && (pFlags.scam || pFlags.fake)) {
              nameDiv.append(generateFakeIcon(pFlags.scam));
            }

            if(!our) {
              nameDiv.classList.add('colored-name');
            }

            nameDiv.dataset.peerId = '' + peerIdForColor;
          }

          if(message.viaBotId) {
            nameDiv.classList.add('name-with-via');
            for(const child of nameDiv.children) child.classList.add('name-first-line');
          }
        } else {
          bubble.classList.add('hide-name');
        }
      }

      if(message.viaBotId && titleVia) {
        if(!nameDiv) {
          nameDiv = document.createElement('div');
        } else {
          nameDiv.append(' ');
        }

        const span = document.createElement('span');
        span.append(i18n('ViaBot'), ' ', titleVia);
        span.classList.add('is-via');

        nameDiv.append(span);
      }

      // plain first name, no premium/status icons: `.peer-title.with-icons` is display:flex and would drop the visitor onto its own line
      if(guestChatViaFromId) {
        if(!nameDiv) {
          nameDiv = document.createElement('div');
        } else {
          nameDiv.append(' ');
        }

        const visitorTitle = createPeerTitleElement({peerId: guestChatViaFromId, onlyFirstName: true, link: true, wrapOptions}, loadPromises);
        const span = document.createElement('span');
        span.classList.add('is-guest-chat-for');
        span.append(i18n('GuestChatFor'), ' ', visitorTitle);

        nameDiv.append(span);
        bubble.classList.remove('hide-name');
      }

      if(nameDiv && !bubble.classList.contains('hide-name')) {
        nameDiv.classList.add('name');
        // Keep the row in UI direction. `PeerTitle` handles the name's direction without moving the time to the
        // other side.
        if(!hasBubblelessHeader) {
          setDirection(nameDiv);
        }

        if(hasBubblelessHeader) {
          const headerTime = this.makeBubblelessHeaderTime(bubble, message, isOut, loadPromises);
          if(headerTime) nameDiv.append(headerTime);

          const fromId = message.fromId;
          const isBotAuthor = !(message as Message.message).fwd_from &&
            fromId?.isUser() &&
            !!apiManagerProxy.getUser(fromId.toUserId())?.pFlags?.bot;
          nameDiv.classList.toggle('is-bot-author', isBotAuthor);
        }

        const updateMessageDiv = (insertedElement: HTMLElement) => {
          if(messageDiv && insertedElement.nextElementSibling === messageDiv) {
            insertedElement.classList.add('next-is-message');
          }
        };

        if(context.isStandaloneMedia && isBubblelessIncoming) {
          bubbleContainer.before(nameDiv);
          replyContainer?.classList.add('floating-part');
        } else {
          if(context.isStandaloneMedia) {
            const newNameContainer = document.createElement('div');
            newNameContainer.classList.add('name-with-reply', 'floating-part');
            nameContainer.prepend(newNameContainer);
            updateMessageDiv(newNameContainer);
            nameContainer = newNameContainer;
          } else {
            nameDiv.classList.add('floating-part');
          }

          nameContainer.prepend(nameDiv);
          if(!context.isStandaloneMedia) {
            updateMessageDiv(nameDiv);
          }

          if(context.isStandaloneMedia && replyContainer) {
            nameDiv.after(replyContainer);
          }
        }
      } else if(context.isStandaloneMedia && replyContainer) {
        replyContainer.classList.add('floating-part');
      }

      const textNameDiv = nameDiv?.classList.contains('next-is-message') ? nameDiv : undefined;
      if(textNameDiv || textReplyHolder) {
        syncRichHeader = () => {
          const mediaFirst = !!richLayout?.mediaFirst;
          textNameDiv?.classList.toggle('next-is-message', !mediaFirst);
          textReplyHolder?.querySelector<HTMLElement>(':scope > .reply')?.classList.toggle('mb-shorter', !mediaFirst);
        };
        if(richLayout) syncRichHeader();
      }

      const firstElement = nameDiv?.firstElementChild as HTMLElement || title;
      if(
        this.canShowRanks &&
        title &&
        !isHidden &&
        !fwdFromId
      ) {
        // * an anonymous admin writes as the group, with their title for a signature
        const postAuthor = message.fromId === message.peerId && (message as Message.message).post_author;
        if(postAuthor) {
          this.wrapTitleAndRank(firstElement, message as Message.message, {rank: postAuthor});
        } else {
          const processRank = () => {
            this.wrapTitleAndRank(firstElement, message as Message.message, this.getMessageRank(message as Message.message));
          };

          const {fromId} = message, rankRenderers = this.rankRenderers;
          if(fromId !== undefined && rankRenderers) {
            let renderers = rankRenderers.get(fromId);
            if(!renderers) rankRenderers.set(fromId, renderers = new Set());
            renderers.add(processRank);
            middleware.onDestroy(() => {
              renderers.delete(processRank);
              if(!renderers.size && rankRenderers.get(fromId) === renderers) {
                rankRenderers.delete(fromId);
              }
            });
          }

          if(this.ranks) {
            processRank();
          } else {
            const processRanks = this.processRanks;
            if(processRanks) {
              processRanks.add(processRank);

              middleware.onDestroy(() => {
                processRanks.delete(processRank);
              });
            }
          }
        }
      } else if(this.chat.isMegagroup && message.fromId !== undefined && !message.fromId.isUser() && (message as Message.message).views) {
        this.wrapTitleAndRank(firstElement, message as Message.message, {rank: 0});
      }

      if(mustHaveName) {
        bubble.classList.add('must-have-name');
      }
    } else {
      bubble.classList.add('hide-name');
    }

    if(this.chat.type === ChatType.Pinned) {
      savedFrom = makeFullMid(message);
    }

    const isThreadStarter = messageWithReplies && messageWithReplies.mid === this.chat.threadId;
    if(isThreadStarter) {
      bubble.classList.add('is-thread-starter', 'is-group-last');
    }

    if(savedFrom && (this.chat.type === ChatType.Pinned || fwdFrom?.saved_from_msg_id) && this.peerId !== REPLIES_PEER_ID) {
      const goto = document.createElement('div');
      goto.classList.add('bubble-beside-button', 'with-hover', 'goto-original');
      goto.setAttribute('role', 'button');
      goto.setAttribute('aria-label', I18n.format('Message.Context.Goto', true));
      if(Modes.a11y) goto.tabIndex = 0;
      goto.append(Icon('arrow_next'));
      bubbleContainer.append(goto);
      bubble.dataset.savedFrom = savedFrom;
      bubble.classList.add('with-beside-button');
    }

    const isWelcomeFirst = this.chat.type === ChatType.Welcome && message.mid === this.welcomeFirstMid;
    if(isEphemeral || isWelcomeFirst) {
      bubble.classList.toggle('is-welcome-first', isWelcomeFirst);
      const badge = this.createEphemeralBadge(message as Message.message, wrapOptions, loadPromises);
      placeEphemeralBadge(
        bubbleContainer,
        nameDiv!,
        badge,
        context.isStandaloneMedia
      );
      bubble.classList.toggle('has-top-badge', badge.parentElement === bubbleContainer);
    }

    bubble.classList.add(isOut ? 'is-out' : 'is-in');

    if(guestChatViaFromId) {
      bubble.classList.add('is-guest-chat');

      if(this.observer && !this.guestChatHintShown && (this.chat.appSettings.seenTooltips.guestBotPrivacy || 0) < 2) {
        this.observer.observe(bubble, this.guestChatHintObserverCallback);
      }
    }

    if(withReplies) {
      const isFooter = MessageRender.renderReplies({
        bubble,
        bubbleContainer,
        message: messageWithReplies,
        messageDiv,
        loadPromises,
        lazyLoadQueue: this.lazyLoadQueue,
        middleware
      });

      if(isFooter) {
        context.canHaveTail = true;
      } else {
        bubble.classList.add('with-beside-replies');
      }
    } else if(isMessage && message.replies && this.chat.isAnyGroup) {
      const replies = message.replies;
      this.setBubbleRepliesCount(bubble, replies.replies);
    }

    if(!previewOnly && hasReactions && reactionsMessage && this.chat.type !== ChatType.Logs) {
      this.appendReactionsElementToBubble(bubble, message, reactionsMessage, undefined, loadPromises);
    }

    if(context.canHaveTail && !isRound) {
      bubble.classList.add('can-have-tail');
    }
    // after what it covers that is drawn at its level, and before the tail, which takes the gradient where it follows it (`.bubble-gradient`)
    if(isOut) {
      bubbleContainer.classList.add('has-gradient');
      bubbleContainer.append(generateGradient());
    }
    if(context.canHaveTail || isRound) {
      bubbleContainer.append(generateTail());
    }

    if(!previewOnly && our && (this.peerId !== rootScope.myId || isOut)) {
      const sentMessage = context.isOutgoing ? this.getSentWhileDrawn(message) : undefined;
      const {mid, pFlags} = sentMessage ?? message;
      const isSending = context.isOutgoing && !sentMessage;
      const readOutboxMaxId = this.chat.type === ChatType.Discussion && this.chat.isUnjoinedDiscussion ?
        this.chat.historyStorage?.readOutboxMaxId : undefined;
      const unread = readOutboxMaxId !== undefined && getMessageThreadId(message) === this.chat.threadId ?
        isUnreadByReadCursor(readOutboxMaxId, mid!) :
        pFlags.unread;
      if(!isEphemeral && (unread || isSending)) this.unreadOut.add(mid!);
      let status: Parameters<ChatBubbles['setBubbleSendingStatus']>[1];
      if(message.error) status = 'error';
      else if(isSending) status = 'sending';
      else if(isEphemeral) status = 'sent';
      else status = unread || (pFlags as Message.message['pFlags']).is_scheduled ? 'sent' : 'read';

      if(isOut || (status !== 'sent' && status !== 'read')) {
        this.setBubbleSendingStatus(bubble, status, !sentMessage);
      }
    }

    if(isMessage) {
      createRoot((dispose) => {
        middleware.onDestroy(dispose);

        createEffect(() => {
          bubble.classList.toggle('no-forwards', !this.canForward(message));
        });
      });
    }

    if(!isEphemeral && !previewOnly && isMessage && message.effect && (context.isInUnread || context.isOutgoing)) {
      this.observer.observe(bubble, this.messageEffectObserverCallback);
    }


    if(isRound && searchContext) {
      wrapRoundVideoBubble({
        bubble,
        message: message as Message.message,
        globalMediaDeferred,
        searchContext
      });
    }

    if(!previewOnly && this.sponsoredAfterMids.size > 0) {
      const sponsoredMessageAfterMid = groupedMids ? groupedMids.find(it => this.sponsoredAfterMids.has(it)) : message.mid;
      const sponsoredMessage = sponsoredMessageAfterMid !== undefined ? this.sponsoredAfterMids.get(sponsoredMessageAfterMid) : undefined;
      if(sponsoredMessage) {
        const sponsoredBubblePromise = this.safeRenderMessage({
          message: sponsoredMessage,
          reverse: false,
          updatePosition: false,
          processResult: async(res) => {
            const resolved = await res;
            if(!resolved) return res;
            const bubble = resolved.bubble;
            (bubble as any).message = sponsoredMessage;
            ret.bubble.appendChild(bubble);
            return res;
          }
        });
        ret.promises.push(sponsoredBubblePromise);
      }
    }

    const summaryOwner = isMessage && (
      this.getSolidMessageBody(bubble, message.mid) ||
      (solidMessageBodyEntry?.ownsTime ? solidMessageBodyEntry : undefined)
    );
    if(summaryOwner) {
      summaryOwner.reconcileShell = reconcileSummaryButton;
      reconcileSummaryButton(summaryOwner.message);
    }

    this.addMessageSpoilerOverlay({
      mid: message.mid!,
      messageDiv,
      middleware,
      loadPromises,
      canTranslate
    });

    this.registerRetainedMessageLinkPolicy(
      messageLinkPolicyState,
      bubble,
      middleware,
      hideLinks,
      solidMessageBodyEntry?.refreshPolicy || refreshDirectRichMessagePolicy
    );

    return ret;
  }

  private addMessageSpoilerOverlay(args: AddMessageSpoilerOverlayArgs) {
    const {messageDiv} = args;
    const bubble = messageDiv.closest<HTMLElement>('.bubble');
    const solidMessageBodyEntries = Array.from((bubble && this.solidMessageBodies.get(bubble)?.values()) || [])
    .filter((entry) => messageDiv.contains(entry.controller.element));
    solidMessageBodyEntries.forEach((entry) => {
      entry.ensureSpoilers = () => {
        void this.addMessageSpoilerOverlay(args).then(() => entry.updateSpoilers?.());
      };
    });

    if(messageDiv.querySelector('.message-spoiler-overlay')) return Promise.resolve();

    const existing = this.spoilerOverlayPromises.get(messageDiv);
    if(existing) return existing;

    const promise = this.mountMessageSpoilerOverlay(args);
    this.spoilerOverlayPromises.set(messageDiv, promise);
    return forgetSettledRequest(this.spoilerOverlayPromises, messageDiv, promise);
  }

  private async mountMessageSpoilerOverlay({mid, messageDiv, middleware, loadPromises, canTranslate}: AddMessageSpoilerOverlayArgs) {
    if(IS_FIREFOX) return; // Firefox has very poor performance when drawing on canvas
    if(canTranslate && loadPromises) await Promise.allSettled(loadPromises);

    if(!middleware() || !messageDiv.querySelector('.spoiler-text')) return;

    const spoilerOverlay = createMessageSpoilerOverlay({
      mid: mid,
      messageElement: messageDiv,
      animationGroup: this.chat.animationGroup
    }, SolidJSHotReloadGuardProvider);

    messageDiv.append(spoilerOverlay.element);
    const bubble = messageDiv.closest<HTMLElement>('.bubble');
    const solidMessageBodyEntries = Array.from((bubble && this.solidMessageBodies.get(bubble)?.values()) || [])
    .filter((entry) => messageDiv.contains(entry.controller.element));
    solidMessageBodyEntries.forEach((entry) => entry.updateSpoilers = spoilerOverlay.controls.update);
    middleware.onDestroy(() => {
      spoilerOverlay.dispose();
      solidMessageBodyEntries.forEach((entry) => {
        if(entry.updateSpoilers === spoilerOverlay.controls.update) entry.updateSpoilers = undefined;
      });
    });

    if(loadPromises) await Promise.allSettled(loadPromises);
    if(!middleware()) return;
    spoilerOverlay.controls.update();
  }

  public canForward(message: Message.message | Message.messageService) {
    return canForwardMessage(message, this.chat.fullPeer() as UserFull);
  }

  private appendReactionsElementToBubble(
    bubble: HTMLElement,
    message: Message.message | Message.messageService,
    reactionsMessage: Message.message | Message.messageService,
    changedResults?: ReactionCount[],
    loadPromises?: Promise<any>[],
    waitPromise?: Promise<void>
  ) {
    if(this.peerId.isUser() && USER_REACTIONS_INLINE) {
      return;
    }

    if(!reactionsMessage?.reactions || !reactionsMessage.reactions.results.length) {
      return;
    }

    const reactionsElement = ReactionsElement.create();
    reactionsElement.init({
      context: reactionsMessage,
      type: ReactionLayoutType.Block,
      middleware: bubble.middlewareHelper!.get(),
      animationGroup: this.chat.animationGroup,
      lazyLoadQueue: this.lazyLoadQueue
    });
    reactionsElement.render(changedResults, waitPromise);
    placeBubbleReactions(bubble, reactionsElement);
  }

  private setStoryContainerDimensions(container: HTMLElement) {
    const ratio = 9 / 16;
    const height = 256;
    const width = height * ratio;
    container.style.width = `${width}px`;
    container.style.height = `${height}px`;
  }

  private async getStoryReplyIfExpired(storyPeerId: PeerId, storyId: number, isWebPage: boolean, noBorder?: boolean) {
    const result = await this.managers.acknowledged.appStoriesManager.getStoryById(storyPeerId, storyId);
    if(result.cached && !(await result.result)) {
      if(isWebPage) {
        return null;
      }

      const peerTitle = await wrapPeerTitle({peerId: storyPeerId, link: true});
      const {container, fillPromise} = wrapReply({
        title: (isWebPage ? peerTitle : undefined)!,
        subtitle: isWebPage ? undefined : i18n('ExpiredStorySubtitle', [peerTitle]),
        isStoryExpired: true,
        isChatSensitive: this.chat.isSensitive,
        noBorder
      });

      return container;
    }
  }

  private renderSharedContact({
    contact,
    isOut,
    messageDiv,
    timeSpan,
    middleware
  }: {
    contact: MessageMedia.messageMediaContact,
    isOut: boolean,
    messageDiv: HTMLElement,
    timeSpan?: HTMLElement,
    middleware: Middleware
  }) {
    const {user_id: userId, phone_number: phone} = contact;
    const peer = userId ? apiManagerProxy.getUser(userId) : undefined;
    const user = peer?._ === 'user' ? peer : undefined;
    const fullName = [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim();
    const colorPeerId = (userId || getFakeUserIdForJustName(fullName)).toPeerId();
    const vcardItems = parseVcard(contact.vcard);
    const formatContactPhone = makeContactPhoneFormatter([user?.phone, userId ? phone : undefined].filter((p): p is string => !!p), this.myCountryCode);
    const ownPhone = user?.phone || phone;
    const phoneText = ownPhone ? formatContactPhone(ownPhone) : undefined;

    const organization = vcardItems.find((item) => item.type === 'organization')?.value;
    const displayName = fullName || organization;
    const vcardPhones = vcardItems.filter((item) => isVcardPhoneType(item.type)).map((item) => formatContactPhone(item.value));
    const infoLines = [
      ...(vcardPhones.length ? vcardPhones : phoneText ? [phoneText] : []),
      ...vcardItems.filter((item) => item.type === 'email').map((item) => item.value),
      ...(organization && organization !== displayName ? [organization] : [])
    ].slice(0, 5);

    const openChat = (e: MouseEvent) => {
      this.chat.appImManager.setInnerPeer({
        stack: this.chat.appImManager.getStackFromElement(e.target as HTMLElement),
        peerId: userId.toPeerId()
      });
    };
    const showDetails = () => showContactDetailsPopup(vcardItems, formatContactPhone);
    const addContact = () => showCreateContactPopup({
      firstName: contact.first_name,
      lastName: contact.last_name,
      phone,
      // * not `user`: whether they are a contact can have changed since the bubble was drawn
      user: apiManagerProxy.getUser(userId)
    });
    const copyPhone = () => phoneText && copyPhoneNumber(phoneText);

    const mainCallback = vcardItems.length ? showDetails : user ? openChat : phone ? copyPhone : undefined;
    const mainLabel = I18n.format(
      vcardItems.length ? 'AccDescr.ContactDetails' : user ? 'AccDescr.OpenContact' : 'AccDescr.CopyContactPhone',
      true,
      [displayName || phoneText || '']
    );

    const footerButton = (
      langKey: LangPackKey,
      callback: (e: MouseEvent) => void,
      visible?: () => boolean
    ): WebPageFooterButton => ({
      content: i18n(langKey),
      ref: (element) => this.webPageClickCallbacks.set(element, callback),
      visible
    });

    let footer: Parameters<typeof WebPageBox>[0]['footer'];
    if(user) {
      const buttons = [footerButton('SharedContactMessage', openChat)];
      if(!user.pFlags.self) {
        const [isContact, setIsContact] = createSignal(!!user.pFlags.contact);
        const onContactsUpdate = (updatedUserId: UserId) => {
          if(updatedUserId !== userId) return;
          this.managers.appUsersManager.isContact(userId).then(setIsContact);
        };
        rootScope.addEventListener('contacts_update', onContactsUpdate);
        middleware.onDestroy(() => rootScope.removeEventListener('contacts_update', onContactsUpdate));

        buttons.push(footerButton('SharedContactAdd', addContact, () => !isContact()));
      }

      footer = {buttons};
    } else if(vcardItems.length) {
      footer = {content: i18n('ViewContact')};
    }

    const avatar = avatarNew({
      middleware,
      size: 42,
      lazyLoadQueue: this.lazyLoadQueue,
      peerId: user ? colorPeerId : undefined,
      peerTitle: user ? undefined : displayName || I18n.format('AttachContact', true),
      peerTitleColorId: colorPeerId
    });

    createRoot((dispose) => {
      middleware.onDestroy(dispose);
      WebPageBox({
        name: {content: displayName ? wrapEmojiText(displayName) : i18n('AttachContact')},
        text: infoLines.join('\n'),
        thumb: avatar.node,
        footer,
        clickable: !!mainCallback,
        class: 'is-contact',
        ref: (box) => {
          if(timeSpan) insertBeforeBubbleTime(timeSpan, box);
          else messageDiv.append(box);
          messageDiv.classList.add('mt-bigger');

          if(mainCallback) {
            this.webPageClickCallbacks.set(box, mainCallback);
            const main = box.querySelector<HTMLElement>('.webpage-with-thumb');
            if(main) {
              main.setAttribute('role', 'button');
              main.setAttribute('aria-label', mainLabel);
              if(Modes.a11y) main.tabIndex = 0;
            }
          }

          setPeerColorToElement({
            peerId: colorPeerId,
            element: box,
            colorAsOut: isOut,
            color: user ? undefined : {_: 'peerColor', color: getPeerColorIndexById(colorPeerId)}
          });

          if(user) {
            wrapPeerColorPattern({
              peerId: colorPeerId,
              container: box,
              middleware
            });
          }
        }
      });
    });
  }

  private wrapSomeSolid(func: () => JSX.Element, container: HTMLElement, middleware: Middleware) {
    const dispose = render(func, container);
    middleware.onClean(dispose);
  }

  private wrapStory({
    message,
    bubble,
    storyPeerId: peerId,
    storyId,
    container,
    middleware,
    loadPromises,
    boxWidth,
    boxHeight
  }: {
    message: Message.message,
    bubble: HTMLElement,
    storyPeerId: PeerId,
    storyId: number,
    container: HTMLElement,
    middleware: Middleware,
    loadPromises: Promise<any>[],
    boxWidth?: number,
    boxHeight?: number
  }) {
    container.dataset.storyPeerId = '' + peerId;
    container.dataset.storyId = '' + storyId;
    this.wrapSomeSolid(() => {
      return StoryPreview({
        message,
        peerId,
        storyId,
        boxWidth,
        boxHeight,
        lazyLoadQueue: this.lazyLoadQueue,
        autoDownload: this.chat.autoDownload,
        loadPromises,
        canAutoplay: false,
        onExpiredStory: async() => {
          await getHeavyAnimationPromise();
          this.rerenderWhenLoaded(bubble, message);
        },
        withPreloader: true
      });
    }, container, middleware);
  }

  private onRankChange(chatId: ChatId, callback: () => void) {
    if(chatId !== this.ranksChatId) {
      return;
    }

    if(this.ranks) {
      callback();
    } else {
      this.pendingRankChanges?.push(callback);
    }
  }

  private setAuthorRank(peerId: PeerId, rank?: BubbleNameRank) {
    if(rank) {
      this.ranks?.set(peerId, rank);
    } else {
      this.ranks?.delete(peerId);
    }

    this.rankRenderers?.get(peerId)?.forEach((callback) => callback());
  }

  public getAvatarAuthorRank(avatar: HTMLElement) {
    if(!this.canShowRanks) {
      return;
    }

    const bubble = findUpClassName(avatar, 'bubbles-group')?.querySelector<HTMLElement>('.bubble[data-mid]');
    const fullMid = getBubbleFullMid(bubble);
    const message = fullMid ? this.chat.getMessage(fullMid) as Message.message | undefined : undefined;
    return message && message.fromId === avatar.dataset.peerId?.toPeerId() ? this.getMessageRank(message) : undefined;
  }

  private getMessageRank(message: Message.message): BubbleNameRank | undefined {
    const known = message.fromId !== undefined ? this.ranks?.get(message.fromId) : undefined;
    if(known) {
      return known.rank === '' ? undefined : known;
    }

    if(this.ranksFromMessages && message.from_rank) {
      return {rank: message.from_rank, role: 'member'};
    }
  }

  private wrapTitleAndRank(
    title: HTMLElement,
    message: Message.message,
    rank?: BubbleNameRank
  ) {
    const wrappedRank = rank && createBubbleNameRank(rank);
    if(title.classList.contains('bubble-name-first')) {
      const container = title.parentElement;
      const previous = container?.querySelector(':scope > .bubble-name-rank');
      if(previous) {
        if(wrappedRank) previous.replaceWith(wrappedRank);
        else previous.remove();
      } else if(wrappedRank) {
        title.after(wrappedRank);
      }

      return;
    }

    const boosts = message.from_boosts_applied;
    if(!wrappedRank && !boosts) {
      return;
    }

    const container = document.createElement('div');
    container.classList.add('title-flex');
    if(title.classList.contains('name-first-line')) container.classList.add('name-first-line');
    title.replaceWith(container);
    let boostsElement: HTMLElement | undefined;
    if(boosts) {
      boostsElement = document.createElement('span');
      boostsElement.classList.add('bubble-name-boosts');
      boostsElement.append(Icon('boosts_filled', 'inline-icon', 'bubble-name-boosts-icon'), '' + boosts);
    }
    title.classList.add('bubble-name-first');
    container.append(...[title, wrappedRank, boostsElement].filter((el): el is HTMLElement => !!el));
  }


  private createTitle(peerId: PeerId, wrapOptions: WrapSomethingOptions, isForward: boolean, loadPromises: Promise<any>[]) {
    const colorIndex = getPeerColorIndexByPeer(apiManagerProxy.getPeer(peerId));
    let textColorProperty: string | undefined;
    if(colorIndex !== -1) {
      textColorProperty = `peer-${colorIndex}-color-rgb`;
    }

    const element = createPeerTitleElement({
      peerId,
      withPremiumIcon: !isForward,
      link: true,
      wrapOptions: {
        ...wrapOptions,
        textColor: textColorProperty
      }
    }, loadPromises);

    return {
      element,
      textColorProperty
    };
  }

  private createEphemeralBadge(
    message: MyEphemeralMessage | Message.message,
    wrapOptions: WrapSomethingOptions,
    loadPromises: Promise<any>[]
  ) {
    const container = document.createElement('div');
    container.classList.add('ephemeral-badge-container', 'bubble-name-chip-container');

    const badge = document.createElement('div');
    badge.classList.add('ephemeral-badge');
    badge.setAttribute('role', 'note');
    badge.title = I18n.format('Ephemeral.About', true);
    badge.append(Icon('eyecross', 'ephemeral-badge-icon'));

    if(message.pFlags.out && !message.pFlags.welcome_template && message.ephemeral_receiver_id) {
      const receiverPeerId = message.ephemeral_receiver_id.toPeerId(false);
      const receiver = apiManagerProxy.getPeer(receiverPeerId);
      const receiverTitle = createPeerTitleElement({
        peerId: receiverPeerId,
        username: !!getPeerActiveUsernames(receiver)[0],
        dialog: false,
        wrapOptions
      }, loadPromises);
      receiverTitle.classList.add('ephemeral-badge-peer');
      badge.append(i18n('Ephemeral.VisibleTo', [receiverTitle]));
    } else {
      badge.append(i18n('Ephemeral.VisibleYou'));
    }

    container.append(badge);
    return container;
  }

  private prepareToSaveScroll(reverse?: boolean, sliceTop?: boolean, sliceBottom?: boolean) {
    const isMounted = !!this.chatInner.parentElement;
    if(!isMounted) {
      return {};
    }

    const log = this.log.bindPrefix('prepareToSaveScroll');
    log('save');
    const scrollSaver = this.createScrollSaver(reverse);
    scrollSaver.save();

    // An older page in the same topic removes the separator above the text. Only the bottom keeps its distance from the line being read.
    const anchor = reverse && !sliceTop ? scrollSaver.getAnchor()?.element : undefined;
    if(anchor?.classList.contains('has-chat-thread-separator')) {
      scrollSaver.saveElement(anchor, 'bottom');
    }

    if((sliceTop || sliceBottom) && this.getRenderedLength() && !this.chat.setPeerPromise) {
      const viewportSlice = this.getViewportSlice(true);
      if(!sliceTop) viewportSlice.invisibleTop.length = 0;
      if(!sliceBottom) viewportSlice.invisibleBottom.length = 0;
      this.deleteViewportSlice(viewportSlice, true);
    }

    return {
      restoreScroll: () => {
        log('restore');
        scrollSaver.restore(reverse);
        this.onRenderScrollSet(scrollSaver.getSaved());
      },
      scrollSaver
    };
  }

  public async performHistoryResult(
    historyResult: LocalHistoryResult | {history: (Message.message | Message.messageService | number)[]},
    reverse: boolean,
    isHistoryPage = false,
    sight?: RenderSight,
    /** With `reverse`: nearest first, letting the main thread go every few milliseconds. */
    inSlices?: boolean
  ) {
    // the chat can change at every wait below: what is left of this render would go into the list of the next one
    const middleware = this.getMiddleware();
    const log = false || true ? this.log.bindPrefix('perform-' + (Math.random() * 1000 | 0)) : undefined;
    log?.('start', this.chatInner.parentElement, historyResult);

    let history: (Message.message | Message.messageService | AdminLog | number)[] = (historyResult as LocalHistoryResult).messages || historyResult.history;
    // only ads there were when this history came are put between its posts: ones that arrive while it awaits belong to the bottom
    const hadSponsoredMessages = !!this.sponsoredMessagesAvailable?.length;
    history = history.slice();

    if(this.needReflowScroll) {
      reflowScrollableElement(this.scrollable.container);
      this.needReflowScroll = false;
    }

    const cb = (message: Message.message | Message.messageService | AdminLog | undefined) => {
      // rendered as it is by now: the events of one batch are handled before any render starts, so an edit or a confirmed send found no bubble to go to (`message_sent`)
      if(message && isMessage(message)) {
        const {mid} = message as MyMessage;
        if(mid !== undefined) {
          message = this.getMessageAsItIsNow(message as MyMessage, this.changedMids.get(mid) ?? mid);
        }
      }

      if(!message) {
        return;
      } else if(isMessage(message) && message.pFlags.local) {
        return this.processLocalMessageRender(message);
      } else {
        return this.safeRenderMessage({
          message,
          reverse,
          // a message that comes by itself while the opening page is on its way must not use up the zoom of that page
          canAnimateLadder: isHistoryPage,
          sight
        });
      }
    };

    let isEnd: HistoryResult['isEnd'] | undefined;
    if(!this.scrollable.loadedAll['bottom'] || !this.scrollable.loadedAll['top']) {
      isEnd = (historyResult as HistoryResult).isEnd;
      if(!isEnd) {
        const historyStorage = this.chat.getHistoryStorage();
        const firstSlice = historyStorage?.history?.first;
        const lastSlice = historyStorage?.history?.last;
        isEnd = {top: false, bottom: false, both: false};
        if(firstSlice?.isEnd(SliceEnd.Bottom) && (!firstSlice.length || history.includes(firstSlice[0]))) {
          isEnd.bottom = true;
        }

        if(lastSlice?.isEnd(SliceEnd.Top) && (!lastSlice.length || history.includes(lastSlice[lastSlice.length - 1]))) {
          isEnd.top = true;
        }
      }

      if(!isEnd.bottom && this.setPeerOptions) {
        const {lastMsgFullMid, topMessageFullMid, savedPosition} = this.setPeerOptions;
        this.setPeerOptions = undefined;
        if((lastMsgFullMid === EMPTY_FULL_MID && !savedPosition?.mids) || (topMessageFullMid !== EMPTY_FULL_MID && this.getBubble(topMessageFullMid)) || (lastMsgFullMid !== EMPTY_FULL_MID && lastMsgFullMid === topMessageFullMid)) {
          isEnd.bottom = true;
        }
      }
    }

    const ephemeralMessages = await mergeEphemeralHistoryForRender(
      history,
      isHistoryPage &&
        !this.ephemeralHistoryLoaded &&
        (this.chat.type === ChatType.Chat || this.chat.type === ChatType.Discussion) &&
        (this.scrollable.loadedAll.bottom || !!isEnd?.bottom),
      () => this.getEphemeralHistoryMessages()
    );
    if(!middleware()) return;
    if(ephemeralMessages.length) {
      ++this.pendingEphemeralHistory;
    }

    const messages = (history.map((mid) => {
      return typeof(mid) === 'number' ? this.chat.getMessage(mid) : mid;
    }));

    const setLoadedPromises: Promise<any>[] = [];
    if(isEnd?.top) {
      setLoadedPromises.push(this.setLoaded('top', true));
    }
    if(isEnd?.bottom) {
      setLoadedPromises.push(this.setLoaded('bottom', true));
    }

    if(setLoadedPromises.length) {
      await Promise.all(setLoadedPromises);
    }

    if(this.sponsoredMessageEvery && hadSponsoredMessages && this.sponsoredMessagesAvailable.length) {
      const [readMaxId, chatMaxId] = await Promise.all([
        this.managers.appMessagesManager.getReadMaxIdIfUnread(this.chat.peerId, this.chat.threadId),
        this.chat.getHistoryMaxId()
      ]);
      let prevGroupedId: Long | undefined;

      for(const mid_ of history) {
        if(typeof mid_ === 'object' && mid_?._ === 'channelAdminLogEvent') continue;
        const mid = typeof(mid_) === 'number' ? mid_ : mid_.mid;
        if(mid === undefined || mid <= readMaxId) continue;

        const msg = typeof mid_ === 'number' ? this.chat.getMessage(mid) : mid_;
        if(!msg) continue;
        const groupedId = msg._ === 'message' ? msg.grouped_id : undefined;
        if(groupedId && prevGroupedId === groupedId) continue;

        prevGroupedId = groupedId;
        let add = 1;
        if(!groupedId && (
          msg._ === 'messageService' ||
          (msg._ === 'message' && !msg.media && msg.message.length < 100)
        )) {
          add = 0.2;
        }

        this.messagesSinceLastSponsored += add;

        const addOffset = (reverse ? 1 : 0); // because we display *after* and reverse is before
        if(this.messagesSinceLastSponsored >= (this.sponsoredMessageEvery + addOffset)) {
          this.messagesSinceLastSponsored = 0;
          this.log('will render sponsored message after mid', mid);
          const nextSponsored = this.sponsoredMessagesAvailable.shift();
          if(nextSponsored) this.sponsoredAfterMids.set(mid, nextSponsored);
          if(!this.sponsoredMessagesAvailable.length) break;
        }
      }
    }

    if(!middleware()) return;

    let promises: (Promise<any> | undefined)[] = [];
    if(this.chat.type === ChatType.Search && false) {
      const length = history.length;
      if(reverse) for(let i = 0; i < length; ++i) promises.push(cb(messages[i]));
      else for(let i = length - 1; i >= 0; --i) promises.push(cb(messages[i]));
    } else if(inSlices) {
      const isThere = (message: typeof messages[number]) => {
        if(!message || !isMessage(message)) return false;
        const {peerId, mid} = message as MyMessage;
        return mid !== undefined && !!this.chat.getMessageByPeer(peerId!, this.changedMids.get(mid) ?? mid);
      };
      const were = messages.map(isThere);
      let sliceEnd = performance.now() + PAGE_RENDER_SLICE;
      for(const [index, message] of messages.entries()) {
        if(were[index] && !isThere(message)) continue; // deleted in one of the pauses below, with no bubble to remove
        const promise = cb(message);
        promise?.catch(noop); // it can fail before `Promise.all` below takes it
        promises.push(promise);
        if(performance.now() < sliceEnd) continue;
        this.messagesQueuePromise?.catch(noop); // the same, when the chat is left in the pause
        await pause(0);
        if(!middleware()) return;
        sliceEnd = performance.now() + PAGE_RENDER_SLICE;
      }
    } else {
      promises = messages.map(cb).filter((p): p is Promise<any> => !!p);
    }

    try {
      promises.length && await Promise.all(promises);
      await this.messagesQueuePromise;
    } finally {
      if(ephemeralMessages.length) {
        this.pendingEphemeralHistory = Math.max(0, this.pendingEphemeralHistory - 1);
      }
    }

    if(!middleware()) return;

    if(ephemeralMessages.length) {
      this.updateHasMessages();
    }

    const placeholderPromise = this.checkIfEmptyPlaceholderNeeded();
    placeholderPromise && await placeholderPromise;
    this.messagesQueuePromise && await this.messagesQueuePromise;

    if(isHistoryPage && this.scrollable.loadedAll.top && this.messagesQueueOnRenderAdditional) {
      this.messagesQueueOnRenderAdditional();
      this.messagesQueueOnRenderAdditional?.();
    }

    // * the chat counts as loaded to its end before the page is in: the end of what was there passed for the chat's, and what goes in below is no scroll
    if(isHistoryPage && this.scrolledDown && !this.chat.setPeerPromise) {
      this.updateScrolledDown();
    }

    log?.('performHistoryResult end');
  }

  private onRenderScrollSet(state?: {scrollHeight: number, clientHeight: number}) {
    const className = 'has-sticky-dates';
    if(!this.container.classList.contains(className)) {
      const isLoading = !!this.loadingSkeleton?.isVisible;

      if(isLoading ||
        (
          state ??= {
            scrollHeight: this.scrollable.scrollSize,
            clientHeight: this.scrollable.clientSize
          },
          state.scrollHeight !== state.clientHeight
        )
      ) {
        const middleware = this.getMiddleware();
        const callback = () => {
          if(!middleware()) return;
          this.container.classList.add(className);
        };

        if(this.willScrollOnLoad) {
          callback();
        } else {
          setTimeout(callback, 600);
        }

        return;
      }
    }

    this.willScrollOnLoad = undefined;
  }

  public onDatePick = (timestamp: number) => {
    const {peerId, managers} = this;
    const {requestHistoryOptionsPart} = this.chat;
    const request = async(options: RequestHistoryOptions) => {
      const history = await managers.appMessagesManager.requestHistory({
        ...options,
        offsetId: 0,
        limit: 2,
        addOffset: -1,
        // * the day is this device's; the server counts from the message at or before the date, the one after is wanted
        offsetDate: timestamp + getServerTimeOffset() - 1
      });
      return history?.messages?.[0] as MyMessage | undefined;
    };

    const find = async() => {
      // * the messages of the group this supergroup was made of are in the same list (desktop's resolveJumpToHistoryTime)
      const legacyPeerId = this.chat.type === ChatType.Chat && !this.chat.threadId ?
        (await managers.appMessagesManager.getMigration(peerId))?.prev :
        undefined;
      const legacyMessage = legacyPeerId ?
        await request({...requestHistoryOptionsPart, peerId: legacyPeerId}).catch((): undefined => undefined) :
        undefined;
      return legacyMessage && legacyMessage.date >= timestamp ? legacyMessage : request(requestHistoryOptionsPart);
    };

    find().then((message) => {
      if(!message) {
        this.log.error('no history!');
        return;
      } else if(this.peerId !== peerId) {
        return;
      }

      this.chat.setMessageId({lastMsgId: message.mid, lastMsgPeerId: message.peerId});
    });
  };

  public requestHistory(offsetId: number | FullMid, limit: number, backLimit: number): Promise<AckedResult<LocalHistoryResult>> | undefined {
    let offsetPeerId: PeerId | undefined;
    if(typeof(offsetId) === 'string') {
      const {peerId, mid} = splitFullMid(offsetId);
      offsetPeerId = peerId;
      offsetId = mid;
    }

    if(this.chat.type === ChatType.Logs) {
      return Promise.resolve({
        cached: false,
        result: (async() => {
          const {peerId} = this.chat;

          const {items: logs, isStart, isEnd} = await this.managers.appChatsManager.getAdminLogs({
            channelId: peerId.toChatId(),
            search: this.inChatQuery,
            admins: this.committedLogsFilters?.admins,
            flags: this.committedLogsFilters?.flags,
            offsetId,
            limit,
            backLimit
          });

          return {
            history: logs.map(log => +log.id),
            count: logs.length,
            messages: logs,
            isEnd: {
              both: isStart && isEnd,
              bottom: isStart,
              top: isEnd
            }
          };
        })()
      });
    } else if(this.chat.type === ChatType.Static || this.chat.type === ChatType.News) {
      return Promise.resolve({
        cached: true,
        result: Promise.resolve({
          history: this.chat.staticMessages?.map((message) => message.mid!) || [],
          count: this.chat.staticMessages?.length || 0,
          messages: this.chat.staticMessages || [],
          isEnd: {
            both: true,
            bottom: true,
            top: true
          }
        })
      });
    } else if([ChatType.Chat, ChatType.Discussion, ChatType.Saved, ChatType.Search].includes(this.chat.type)) {
      return this.managers.acknowledged.appMessagesManager.getHistory({
        ...this.chat.requestHistoryOptionsPart,
        offsetPeerId,
        offsetId,
        limit,
        backLimit,
        // A history fetch can finish a cut album on the next page. Search results need the album filled with the search response.
        leaveOutEdgeAlbums: this.chat.type !== ChatType.Search
      });
    } else if(this.chat.type === ChatType.Pinned) {
      return this.managers.acknowledged.appMessagesManager.getHistory({
        peerId: this.peerId,
        inputFilter: {_: 'inputMessagesFilterPinned'},
        threadId: this.chat.threadId,
        monoforumThreadId: this.chat.monoforumThreadId,
        offsetPeerId,
        offsetId,
        limit,
        backLimit
      });
    } else if(this.chat.type === ChatType.Welcome) {
      return this.managers.acknowledged.appMessagesManager.getWelcomeMessages(this.peerId).then((ackedResult) => {
        return {
          cached: ackedResult.cached,
          result: Promise.resolve(ackedResult.result).then((mids) => {
            this.welcomeFirstMid = mids[0];
            return {
              history: mids.slice().reverse(),
              count: mids.length,
              isEnd: {
                both: true,
                bottom: true,
                top: true
              }
            };
          })
        };
      });
    } else if(this.chat.type === ChatType.Scheduled) {
      return this.managers.acknowledged.appMessagesManager.getScheduledMessagesOfThread(this.peerId, this.chat.threadId).then((ackedResult) => {
        return {
          cached: ackedResult.cached,
          result: Promise.resolve(ackedResult.result).then((mids) => {
            const list = mids || [];
            return {
              history: list.slice().reverse(),
              count: list.length,
              isEnd: {
                both: true,
                bottom: true,
                top: true
              }
            };
          })
        };
      });
    }
  }

  private startHeldLadder() {
    // Mark the peer change as mounted so later renders can play immediately and release any jump highlights waiting for them.
    this.ladderMountedIn = this.chat.setPeerPromise || undefined;
    if(this.resolveLadderAnimation) {
      this.resolveLadderAnimation();
      this.resolveLadderAnimation = undefined;
    }
  }

  private getLadderDateContents(excludeGroup?: Element | null, visibleBounds?: {top: number, bottom: number}) {
    const selector = visibleBounds ?
      (this.container?.classList.contains('has-sticky-dates') ?
        ':scope > .bubble.is-date:not(.is-fake) > .bubble-content' :
        ':scope > .bubble.is-date.is-fake > .bubble-content') :
      ':scope > .bubble.is-date > .bubble-content';
    const contents: HTMLElement[] = [];
    for(const group of Array.from(this.chatInner.children)) {
      if(excludeGroup && group === excludeGroup) {
        break;
      }
      const dateContents = group.querySelectorAll<HTMLElement>(selector);
      for(const content of dateContents) {
        if(visibleBounds) {
          const rect = content.getBoundingClientRect();
          if(rect.bottom <= visibleBounds.top || rect.top >= visibleBounds.bottom) {
            continue;
          }
        }
        contents.push(content);
      }
    }
    return contents.reverse();
  }

  public playLadderAppearance(anchorFullMid?: FullMid, isAdditionalRender = false) {
    if(!liteMode.isAvailable('motion')) {
      return;
    }

    const additionalFullMids = isAdditionalRender && anchorFullMid ? [anchorFullMid] : [];
    return this.animateAsLadder(
      anchorFullMid,
      additionalFullMids,
      isAdditionalRender,
      0,
      EMPTY_FULL_MID,
      true
    );
  }

  private async animateAsLadder(
    additionalFullMid: FullMid | undefined,
    additionalFullMids: FullMid[] | undefined,
    isAdditionalRender: boolean,
    backLimit: number,
    maxId: FullMid,
    primeMounted = false
  ) {
    const log = this.log.bindPrefix('ladder');
    const {setPeerPromise} = this.chat;
    if(setPeerPromise && setPeerPromise !== this.ladderMountedIn && !this.resolveLadderAnimation) {
      log.warn('will be delayed');
      // @ts-ignore
      this.resolveLadderAnimation = this.animateAsLadder.bind(this, additionalFullMid, additionalFullMids, isAdditionalRender, backLimit, maxId);
      return;
    }

    this.finishActiveLadder?.();

    const appearance = this.ladderAppearance;
    let fullMids = this.getRenderedHistory('desc');

    if(!fullMids.length) {
      log.warn('no bubbles');
      appearance?.resolve();
      return;
    }

    let visibleBounds: {top: number, bottom: number} | undefined;
    if(primeMounted) {
      const view = this.scrollable?.container?.getBoundingClientRect();
      if(view && view.height > 0) {
        visibleBounds = {top: view.top, bottom: view.bottom};
        const visibleMids = fullMids.filter((fullMid) => {
          const rect = this.getBubble(fullMid)?.getBoundingClientRect();
          return !!rect && rect.bottom > view.top && rect.top < view.bottom;
        });
        if(visibleMids.length) {
          fullMids = visibleMids;
        }
      }
    }

    const excluded = isAdditionalRender && additionalFullMids?.length ? new Set(additionalFullMids) : undefined;
    let targetMid: FullMid;
    if(backLimit) {
      targetMid = maxId || fullMids[0];
    } else if(additionalFullMid) {
      targetMid = additionalFullMid;
    } else {
      targetMid = fullMids[0];
    }

    // Prefer an exact rendered match (migrated groups can mix peer IDs in timeline order),
    // falling back to a numeric partition for non-primary album jumps or local placeholders.
    let splitIdx = fullMids.indexOf(targetMid);
    if(splitIdx === -1) {
      const targetParts = splitFullMid(targetMid);
      splitIdx = fullMids.findIndex((mid) => {
        const parts = splitFullMid(mid);
        return parts.peerId === targetParts.peerId ? parts.mid <= targetParts.mid : targetMid >= mid;
      });
    }
    const hasTargetBubble = !isAdditionalRender && !!this.getBubble(targetMid);
    let topIds: FullMid[];
    let middleIds: FullMid[];
    let bottomIds: FullMid[];
    if(splitIdx === -1) {
      topIds = [];
      middleIds = hasTargetBubble ? [targetMid] : [];
      bottomIds = isAdditionalRender ? [] : fullMids.slice().reverse();
    } else if(fullMids[splitIdx] === targetMid) {
      topIds = fullMids.slice(splitIdx + 1);
      middleIds = isAdditionalRender ? [] : [targetMid];
      bottomIds = isAdditionalRender ? [] : fullMids.slice(0, splitIdx).reverse();
    } else if(hasTargetBubble) {
      topIds = fullMids.slice(splitIdx);
      middleIds = [targetMid];
      bottomIds = fullMids.slice(0, splitIdx).reverse();
    } else {
      topIds = fullMids.slice(splitIdx + (isAdditionalRender ? 0 : 1));
      middleIds = isAdditionalRender ? [] : [fullMids[splitIdx]];
      bottomIds = isAdditionalRender ? [] : fullMids.slice(0, splitIdx).reverse();
    }

    if(excluded) {
      topIds = topIds.filter((mid) => !excluded.has(mid));
    }

    if(DEBUG) {
      log('targeting mid:', targetMid, maxId, additionalFullMid, topIds, bottomIds);
    }

    if(!topIds.length && !middleIds.length && !bottomIds.length) {
      appearance?.resolve();
      return;
    }

    const delay = isAdditionalRender ? 10 : 40;
    const offsetIndex = isAdditionalRender ? 0 : 1;
    const excludeDateGroup = isAdditionalRender && additionalFullMid ?
      this.getBubble(additionalFullMid)?.closest('.bubbles-date-group') :
      undefined;

    const scheduled: Array<{element: HTMLElement, delayMs: number}> = [];
    const seen = new Set<HTMLElement>();
    const groupDisposers: VoidFunction[] = [];
    const addDateContents = (applyImmediately: boolean) => {
      this.getLadderDateContents(excludeDateGroup, visibleBounds).forEach((content, idx) => {
        if(seen.has(content)) return;
        seen.add(content);
        const delayMs = Math.min((idx + offsetIndex) * delay, 160);
        if(applyImmediately) {
          content.classList.add('zoom-fade', 'can-zoom-fade');
          content.style.setProperty('transition-delay', delayMs + 'ms', 'important');
          setBubbles.push(content);
        } else {
          scheduled.push({element: content, delayMs});
        }
      });
    };

    const collectGroup = (groupMids: string[], groupOffset = 0) => {
      const animationPromise = deferredPromise<void>();
      let lastMsDelay = 0;
      let lastWrapper: HTMLElement | undefined;
      groupMids.forEach((fullMid, idx) => {
        const bubble = this.getBubble(fullMid);
        if(!bubble || this.skippedMids.has(fullMid)) {
          log.warn('no bubble by mid:', fullMid);
          return;
        }

        lastMsDelay = ((idx + groupOffset) || 0.1) * delay;

        const contentWrapper = bubble.lastElementChild as HTMLElement;
        if(!contentWrapper) {
          log.warn('bubble not ready yet', fullMid, this.batchProcessor);
          return;
        }

        lastWrapper = contentWrapper;
        const elementsToAnimate: HTMLElement[] = [contentWrapper];
        const item = this.bubbleGroups.getItemByBubble(bubble);
        if(item?.group?.avatar && item.group.lastItem === item) {
          elementsToAnimate.push(item.group.avatar.node);
        }

        elementsToAnimate.forEach((element) => {
          if(seen.has(element)) return;
          seen.add(element);
          scheduled.push({element, delayMs: lastMsDelay});
        });
      });

      if(lastWrapper) {
        const wrapper = lastWrapper;
        const disposeListener = () => {
          wrapper.removeEventListener('transitionend', onTransitionEnd);
          animationPromise.resolve();
        };
        const onTransitionEnd = (e: TransitionEvent) => {
          if(e.target !== wrapper) {
            return;
          }

          disposeListener();
        };
        wrapper.addEventListener('transitionend', onTransitionEnd);
        groupDisposers.push(disposeListener);
      } else {
        animationPromise.resolve();
      }

      return {lastMsDelay, animationPromise};
    };

    const setBubbles: HTMLElement[] = [];
    addDateContents(false);
    const topRes = collectGroup(topIds, offsetIndex);
    const middleRes = collectGroup(middleIds);
    const bottomRes = collectGroup(bottomIds, offsetIndex);
    const promises = [topRes.animationPromise, middleRes.animationPromise, bottomRes.animationPromise];
    const delays: number[] = [topRes.lastMsDelay, middleRes.lastMsDelay, bottomRes.lastMsDelay];

    scheduled.forEach(({element}) => setBubbles.push(element));

    this.chatInner.classList.add('zoom-fading');
    const applyZoomFade = () => {
      scheduled.forEach(({element}) => {
        element.classList.add('zoom-fade', 'can-zoom-fade');
      });
    };
    if(primeMounted) {
      // Already-mounted bubbles are at opacity 1; commit `zoom-fade` without transitioning so
      // removing it on the next frame zooms in from 0.8/0 instead of reversing from 1.
      applyWithoutTransition(setBubbles, applyZoomFade, 'important');
    } else {
      applyZoomFade();
    }
    // Set stagger delays after `applyWithoutTransition`, which clears the `transition` shorthand.
    scheduled.forEach(({element, delayMs}) => {
      element.style.setProperty('transition-delay', delayMs + 'ms', 'important');
    });

    let hold: VoidFunction | undefined;
    const onScroll = throttleWith((measure: VoidFunction) => {
      sequentialDom.measure(measure);
      sequentialDom.mutate(() => hold?.());
    }, () => hold = measureOutgoingMessageGradientHold(setBubbles));
    const {container: scrollContainer} = this.scrollable;
    let active = true;

    const finish = () => {
      if(!active) return;
      active = false;
      if(this.finishActiveLadder === finish) {
        this.finishActiveLadder = undefined;
        this.onLadderGroupsMounted = undefined;
      }

      scrollContainer.removeEventListener('scroll', onScroll);
      groupDisposers.forEach((dispose) => dispose());
      setBubbles.forEach((element) => {
        element.style.transitionDelay = '';
        element.classList.remove('zoom-fade', 'can-zoom-fade');
      });

      this.chatInner.classList.remove('zoom-fading');
      appearance?.resolve();
    };
    this.finishActiveLadder = finish;

    if(!primeMounted && isAdditionalRender) {
      // `processBatch` mounts newly created date groups synchronously right after invoking this hook,
      // before `restoreScroll()` flushes layout.
      this.onLadderGroupsMounted = () => {
        if(this.finishActiveLadder === finish) {
          addDateContents(true);
        }
      };
    }

    if(this.onAnimateLadder) {
      await this.onAnimateLadder();
    }

    fastRaf(() => {
      if(!active) return;
      holdOutgoingMessageGradient(setBubbles);
      if(setBubbles.length) scrollContainer.addEventListener('scroll', onScroll, {passive: true});
      this.setStickyDateManually();

      setBubbles.forEach((element) => {
        element.classList.remove('zoom-fade');
      });
    });

    const promise = Promise.all(promises);
    const TRANSITION_TIME = 300;
    const timeout = Math.max(...delays) + TRANSITION_TIME;
    dispatchHeavyAnimationEvent(promise, timeout).then(() => {
      fastRaf(finish);
    });

    return promise;
  }

  private async renderEmptyPlaceholder(
    type: EmptyPlaceholderType,
    bubble: HTMLElement,
    message: any,
    elements: (Node | string)[]
  ) {
    const BASE_CLASS = 'empty-bubble-placeholder';
    bubble.classList.add(BASE_CLASS, BASE_CLASS + '-' + type);

    const middleware = bubble.middlewareHelper!.get();

    let title: HTMLElement | undefined, topic: ForumTopic.forumTopic | undefined;
    if(type === 'group') title = i18n('GroupEmptyTitle1');
    else if(type === 'saved') title = i18n('ChatYourSelfTitle');
    else if(type === 'noMessages' || type === 'greeting') title = i18n('NoMessages');
    else if(type === 'noScheduledMessages') title = i18n('NoScheduledMessages');
    else if(type === 'welcomeMessages') title = i18n('WelcomeMessages.EmptyTitle');
    else if(type === 'restricted') {
      title = document.createElement('span');
      const reason = getRestrictionReason(await this.managers.appPeersManager.getPeerRestrictions(this.peerId))

      if(reason) {
        if(!reason.text && reason.reason === 'sensitive') {
          title.replaceChildren(i18n('SensitiveChannel'));
        } else {
          title.innerText = reason.text;
        }
      } else {
        title.replaceChildren(i18n(this.peerId.isUser() ? 'RestrictedUser' : 'RestrictedChat'));
      }
    }

    if(title) {
      title.classList.add('center', BASE_CLASS + '-title');
      elements.push(title);
    }

    let listElements: HTMLElement[] | undefined;
    if(type === 'welcomeMessages') {
      elements.push(i18n('WelcomeMessages.EmptyAbout'));
    } else if(type === 'group') {
      elements.push(i18n('GroupEmptyTitle2'));
      listElements = [
        i18n('GroupDescription1'),
        i18n('GroupDescription2'),
        i18n('GroupDescription3'),
        i18n('GroupDescription4')
      ];
    } else if(type === 'saved') {
      listElements = [
        i18n('ChatYourSelfDescription1'),
        i18n('ChatYourSelfDescription2'),
        i18n('ChatYourSelfDescription3'),
        i18n('ChatYourSelfDescription4')
      ];
    } else if(type === 'greeting') {
      let {subtitle} = wrapBusinessIntroLines();

      const stickerDiv = document.createElement('div');
      stickerDiv.classList.add(BASE_CLASS + '-sticker');

      const promises = Promise.all([
        this.managers.appStickersManager.getGreetingSticker().catch((): undefined => undefined),
        Promise.resolve(this.managers.appProfileManager.getProfile(message.peerId.toUserId())).catch((): undefined => undefined)
      ]);
      await promises.then(async([doc, userFull]) => {
        if(!middleware()) return;

        const intro = userFull?.business_intro;
        if(intro) {
          const lines = wrapBusinessIntroLines(intro);
          if(title) elements[elements.indexOf(title)] = lines.title;
          subtitle = lines.subtitle;

          if(intro.sticker) {
            doc = intro.sticker as MyDocument;
          }

          const bubbleContainer = bubble.querySelector('.bubble-content');
          const serviceMsg = bubbleContainer?.querySelector('.service-msg');
          if(bubbleContainer && serviceMsg) {
            const content = bubbleContainer.cloneNode(false) as HTMLElement;
            const service = serviceMsg.cloneNode(false) as HTMLElement;

            service.append(i18n(
              intro.title || intro.description ? 'ChatEmpty.BusinessIntro.How' : 'ChatEmpty.BusinessIntro.Sticker.How',
              [
                await wrapPeerTitle({peerId: message.peerId, onlyFirstName: true}),
                anchorCallback(() => {
                  hotReloadGuard.showPremiumPopup();
                })
              ]
            ));

            content.classList.add('has-service-before');
            content.append(service);
            bubbleContainer.after(content);
            bubble.classList.add('wider');
          }
        }

        if(doc) {
          // * "Autoplay in chat" is about the stickers of messages: this one is the interface's own, so turning the interface
          // * animations off stills it as well
          createRoot((dispose) => {
            bubble.middlewareHelper!.onDestroy(dispose);
            createEffect(() => {
              if(!liteMode.isAvailable('motion')) onCleanup(animationIntersector.holdUnder(stickerDiv));
            });
          });

          // * a video would start by itself before the hold has it
          const play = liteMode.isAvailable('motion');
          const loadPromises: Promise<any>[] = [];
          await wrapSticker({
            doc,
            div: stickerDiv,
            middleware,
            lazyLoadQueue: this.lazyLoadQueue,
            group: this.chat.animationGroup,
            play,
            loop: play,
            withThumb: true,
            loadPromises,
            liteModeKey: 'stickers_chat'
          });

          attachClickEvent(stickerDiv, (e) => {
            cancelEvent(e);
            this.chat.input.emoticonsDropdown.onMediaClick({target: e.target}, undefined, undefined, true);
          });

          return Promise.all(loadPromises);
        }
      });


      elements.push(subtitle, stickerDiv);
    } else if(type === 'premiumRequired') {
      const stickerDiv = document.createElement('div');
      stickerDiv.classList.add(BASE_CLASS + '-sticker');
      stickerDiv.append(Icon('premium_restrict_filled'));

      const subtitle = i18n('Chat.PremiumRequired', [await wrapPeerTitle({peerId: this.peerId, onlyFirstName: true})]);
      subtitle.classList.add('center', BASE_CLASS + '-subtitle');

      const button = Button('bubble-service-button', {noRipple: true, text: 'Chat.PremiumRequiredButton'});
      attachClickEvent(button, () => {
        hotReloadGuard.showPremiumPopup();
      });

      elements.push(stickerDiv, subtitle, button);
    } else if(type === 'paidMessages') {
      const stickerDiv = document.createElement('div');
      stickerDiv.classList.add(BASE_CLASS + '-sticker');
      stickerDiv.append(Icon('premium_restrict_filled'));

      const starsAmount = await this.managers.appPeersManager.getStarsAmount(this.peerId);

      const starsElement = document.createElement('span');
      starsElement.classList.add(BASE_CLASS + '-stars');
      starsElement.append(
        Icon('star', BASE_CLASS + '-star-icon'),
        numberThousandSplitterForStars(starsAmount || 0)
      );

      const subtitle = i18n('PaidMessages.NewChatDescription', [
        await wrapPeerTitle({peerId: this.peerId, onlyFirstName: true}),
        starsElement
      ]);
      subtitle.classList.add('center', BASE_CLASS + '-subtitle');

      const button = Button('bubble-service-button overflow-hidden', {noRipple: true, text: 'BuyStars'});
      button.append(Sparkles({isDiv: true, mode: 'button'}));
      attachClickEvent(button, () => {
        hotReloadGuard.showStarsPopup({spendPurposePeerId: this.peerId});
      });

      elements.push(stickerDiv, subtitle, button);
    } else if(type === 'directChannelMessages') {
      const stickerDiv = document.createElement('div');
      stickerDiv.classList.add(BASE_CLASS + '-sticker');
      stickerDiv.append(Icon('round_chats_filled'));

      const starsAmount = await this.managers.appPeersManager.getStarsAmount(this.peerId);

      let starsElement: HTMLElement | undefined;

      if(starsAmount) {
        starsElement = document.createElement('span');
        starsElement.classList.add(BASE_CLASS + '-stars');
        starsElement.append(
          Icon('star', BASE_CLASS + '-star-icon'),
          numberThousandSplitterForStars(starsAmount)
        );
      }

      const subtitle = i18n(
        starsAmount ? 'ChannelDirectMessages.WelcomePaid' : 'ChannelDirectMessages.Welcome',
        starsElement ? [await wrapPeerTitle({peerId: this.peerId}), starsElement] : [await wrapPeerTitle({peerId: this.peerId})]
      );
      subtitle.classList.add('center', BASE_CLASS + '-subtitle');

      let button: HTMLElement | undefined;
      if(starsAmount) {
        button = Button('bubble-service-button overflow-hidden', {noRipple: true, text: 'BuyStars'});
        button.append(Sparkles({isDiv: true, mode: 'button'}));
        attachClickEvent(button, () => {
          hotReloadGuard.showStarsPopup({spendPurposePeerId: this.peerId});
        });
      }

      elements.push(...[stickerDiv, subtitle, button].filter((el): el is HTMLElement => !!el));
    } else if(type === 'topic' && this.chat.threadId !== undefined && (topic = await this.managers.dialogsStorage.getForumTopic(this.peerId, this.chat.threadId))) {
      const stickerDiv = document.createElement('div');
      stickerDiv.classList.add(BASE_CLASS + '-sticker');

      stickerDiv.append(
        await wrapTopicIcon({topic, middleware, customEmojiSize: TOPIC_ICON_SIZE})
      );

      this.placeholderTopicIconContainer = stickerDiv;
      middleware.onDestroy(() => {
        // * the placeholder drawn next may have put its own here
        if(this.placeholderTopicIconContainer === stickerDiv) this.placeholderTopicIconContainer = undefined;
      });

      const title = i18n('TopicEmptyTitle');
      title.classList.add('center', BASE_CLASS + '-topic-title');

      const subtitle = i18n('TopicEmptyDescription');
      subtitle.classList.add('center', BASE_CLASS + '-topic-subtitle');

      elements.push(stickerDiv, title, subtitle);
    } else if(type === 'logs') {
      const stickerDiv = document.createElement('div');
      stickerDiv.classList.add(BASE_CLASS + '-sticker');
      stickerDiv.append(Icon('clipboard'));

      const hasFilters = this.inChatQuery || this.committedLogsFilters;

      const title = i18n(!hasFilters ? 'AdminRecentActionsPlaceholder.Title' : 'AdminRecentActionsPlaceholder.WithFilterTitle');
      title.classList.add('center', BASE_CLASS + '-title');

      const subtitle = i18n(!hasFilters ? 'AdminRecentActionsPlaceholder.Description' : 'AdminRecentActionsPlaceholder.WithFilterDescription');
      subtitle.classList.add('center', BASE_CLASS + '-logs-subtitle');

      elements.push(stickerDiv, title, subtitle);
    }

    if(listElements) {
      elements.push(
        ...listElements.map((elem) => {
          const span = document.createElement('span');
          span.classList.add(BASE_CLASS + '-list-item');
          span.append(elem);
          return span;
        })
      );

      if(type === 'group') {
        listElements.forEach((elem) => {
          const i = Icon('check', BASE_CLASS + '-list-check');
          elem.prepend(i);
        });
      } else if(type === 'saved') {
        listElements.forEach((elem) => {
          const i = document.createElement('span');
          i.classList.add(BASE_CLASS + '-list-bullet');
          i.innerText = '•';
          elem.prepend(i);
        });
      }
    }

    if(elements.length > 1) {
      bubble.classList.add('has-service-description');
    }

    elements.forEach((element: any) => element.classList.add(BASE_CLASS + '-line'));
  }

  private async processLocalMessageRender(
    message: Message.message | Message.messageService,
    animate?: boolean
  ) {
    const isSponsored = !!(message as Message.message).pFlags.sponsored;
    if(isSponsored && !this.liveSponsoredMessages.has(message as MyMessage)) {
      return;
    }

    const onClearedBefore = () => {
      this.log.warn('local message was cleared before render', message);
    };

    const p: Parameters<ChatBubbles['safeRenderMessage']>[0]['processResult'] = async(result) => {
      const resolved = await result;
      const bubble = resolved?.bubble;
      if(!bubble) {
        onClearedBefore();
        return result;
      }

      const fullMid = makeFullMid(message);

      const middleware = bubble.middlewareHelper!.get();
      const m = middlewarePromise(middleware);

      (bubble as any).message = message;

      bubble.classList.add('is-group-last', 'is-group-first');

      const updatePosition = () => {
        if(this.updatePlaceholderPosition === updatePosition) {
          this.updatePlaceholderPosition = undefined;
        }

        if(!middleware() || this.getBubble(fullMid) !== bubble) {
          onClearedBefore();
          return;
        }

        appendTo[method](appendWhat);
      };

      if(!isSponsored) {
        if(!this.shouldShowBotforumNewTopic()) bubble.classList.add('bubble-first');
        bubble.classList.remove('can-have-tail', 'is-in');
      }

      if(this.shouldShowBotforumNewTopic()) bubble.classList.add('bubble-last', 'botforum-new-topic-bubble');

      const elements: (Node | string)[] = [];
      const isBot = this.chat.isBot;
      const appendWhat = bubble;
      let renderPromise: Promise<any> | undefined,
        appendTo = this.container,
        method: 'append' | 'prepend' | 'replaceChildren' = 'append',
        elementsMethod: 'prepend' | 'replaceChildren' = 'prepend';
      if(this.chat.isRestricted) {
        renderPromise = this.renderEmptyPlaceholder('restricted', bubble, message, elements);
      } else if(isSponsored) {
        bubble.classList.add('avoid-selection');

        appendTo = this.chatInner;
        method = 'append';
        animate = false;
      } else if(this.shouldShowBotforumNewTopic()) {
        animate = false;
        appendTo = this.chatInner;
        method = 'append';
        elementsMethod = 'replaceChildren';

        elements.push(new BotforumNewTopic);
      } else if(isBot && message._ === 'message') {
        if(isMessageForVerificationBot(message)) {
          elements.push(i18n('VerificationCodesBotDescription'));
          elementsMethod = 'replaceChildren';

          bubble.classList.add('placeholder-when-no-messages');
        } else {
          const b = document.createElement('b');
          b.append(i18n('BotInfoTitle'));
          elements.push(b, '\n\n');
        }

        method = 'prepend';
        appendTo = this.chatInner;
      } else if(this.chat.isMonoforum && !this.chat.canManageDirectMessages) {
        renderPromise = this.renderEmptyPlaceholder('directChannelMessages', bubble, message, elements);
      } else if(this.chat.type === ChatType.Welcome) {
        renderPromise = this.renderEmptyPlaceholder('welcomeMessages', bubble, message, elements);
      } else if(this.chat.isAnyGroup && (this.chat.peer as MTChat.chat).pFlags.creator) {
        renderPromise = this.renderEmptyPlaceholder('group', bubble, message, elements);
      } else if(this.chat.type === ChatType.Scheduled) {
        renderPromise = this.renderEmptyPlaceholder('noScheduledMessages', bubble, message, elements);
      } else if(rootScope.myId === this.peerId) {
        renderPromise = this.renderEmptyPlaceholder('saved', bubble, message, elements);
      } else if(this.peerId.isUser() && !isBot && await m(this.chat.canSend()) && this.chat.type === ChatType.Chat) {
        const requirement = await m(this.managers.appUsersManager.getRequirementToContact(this.peerId.toUserId()));
        if(requirement?._ === 'requirementToContactPremium') {
          renderPromise = this.renderEmptyPlaceholder('premiumRequired', bubble, message, elements);
        } else if(
          requirement?._ === 'requirementToContactPaidMessages' &&
          !(await m(this.managers.appProfileManager.hasBussinesIntro(this.peerId.toUserId())) && this.chat.starsAmount !== undefined && this.chat.starsAmount <= +this.chat.stars())
        ) {
          renderPromise = this.renderEmptyPlaceholder('paidMessages', bubble, message, elements);
        } else {
          renderPromise = this.renderEmptyPlaceholder('greeting', bubble, message, elements);
        }
      } else if((this.chat.isBotforum || this.chat.isForum) && this.chat.threadId) {
        renderPromise = this.renderEmptyPlaceholder('topic', bubble, message, elements);
      } else if(this.chat.type === ChatType.Logs) {
        renderPromise = this.renderEmptyPlaceholder('logs', bubble, message, elements);
      } else {
        renderPromise = this.renderEmptyPlaceholder('noMessages', bubble, message, elements);
      }

      if(renderPromise) {
        await renderPromise;
      }

      if(elements.length) {
        const messageDiv = bubble.querySelector('.message, .service-msg');
        messageDiv?.[elementsMethod](...elements);
      }

      const isWaitingForAnimation = !!this.messagesQueueOnRenderAdditional;
      const noTransition = this.setPeerCached && !isWaitingForAnimation;
      if(noTransition) {
        const setOn = bubble.firstElementChild;
        setOn?.classList.add('no-transition');

        if(this.chat.setPeerPromise) {
          this.chat.setPeerPromise.catch(noop).finally(() => {
            setOn?.classList.remove('no-transition');
          });
        }
      }

      if(animate === undefined && !noTransition) {
        animate = liteMode.isAvailable('motion');
      }

      if(isWaitingForAnimation || animate) {
        this.updatePlaceholderPosition = updatePosition;

        this.onAnimateLadder = () => {
          this.onAnimateLadder = undefined;

          // need raf here because animation won't fire if this message is single
          if(!this.messagesQueuePromise) {
            return fastRafPromise();
          }
        };
      } else if(this.chat.setPeerPromise) {
        this.attachPlaceholderOnRender = () => {
          this.attachPlaceholderOnRender = undefined;
          updatePosition();
        };
      } else {
        this.updatePlaceholderPosition = updatePosition;
      }

      if(!isWaitingForAnimation && animate) {
        await m(getHeavyAnimationPromise());
        const additionalFullMids = this.getRenderedHistory('asc');
        indexOfAndSplice(additionalFullMids, fullMid);
        this.animateAsLadder(fullMid, additionalFullMids, false, 0, EMPTY_FULL_MID);
      }

      bubble.middlewareHelper!.onDestroy(() => {
        if(this.emptyPlaceholderBubble === bubble) {
          this.emptyPlaceholderBubble = undefined;
        }
      });

      this.emptyPlaceholderBubble = bubble;

      return result;
    };

    return this.safeRenderMessage({
      message,
      reverse: !isSponsored,
      updatePosition: false,
      processResult: p,
      canAnimateLadder: !isSponsored
    });
  }

  private makeViewButton<T extends Parameters<typeof Button>[1]>(options: T) {
    const button = Button('btn-primary btn-primary-transparent bubble-view-button', options);
    const text = button.querySelector('.i18n');
    if(text) {
      text.classList.add('bubble-view-button-text');
    }
    return button;
  }

  private generateLocalMessageId(addOffset = 0) {
    const offset = (this.chat.type === ChatType.Scheduled ? -1 : 0) + addOffset;
    const id = -Math.abs(offset);
    const mid = id;
    return {id, mid};
  }

  private async generateLocalFirstMessage<T extends boolean>(
    service?: T,
    fill?: (message: GenerateLocalMessageType<T>) => void,
    addOffset = 0
  ): Promise<GenerateLocalMessageType<T>> {
    const {id, mid} = this.generateLocalMessageId(addOffset);
    let message: Omit<Message.message | Message.messageService, 'message'> & {message?: string} = {
      _: service ? 'messageService' : 'message',
      date: 0,
      id,
      mid,
      peer_id: await this.managers.appPeersManager.getOutputPeer(this.peerId),
      pFlags: {
        local: true
      }
    };

    if(!service) {
      message.message = '';
    }

    assumeType<GenerateLocalMessageType<T>>(message);

    fill?.(message);

    const savedMessages = await this.managers.appMessagesManager.saveMessages([message], {storage: new Map() as any});
    message = savedMessages[0];
    message.mid = mid;
    return message as any;
  }

  public getViewportSlice(useExtra?: boolean) {
    return getViewportSlice({
      overflowElement: this.scrollable.container,
      selector: '.bubbles-date-group .bubble:not(.is-date)',
      extraSize: useExtra ? Math.max(700, windowSize.height) * 2 : undefined,
      extraMinLength: useExtra ? 5 : undefined
    });
  }

  public deleteViewportSlice(slice: ReturnType<ChatBubbles['getViewportSlice']>, ignoreScrollSaving?: boolean) {
    if(DO_NOT_SLICE_VIEWPORT_ON_RENDER) {
      return;
    }

    const {invisibleTop, invisibleBottom} = slice;
    // a page on its way in goes above what is there now: with that cut, a gap would be left between them
    if(this.getHistoryTopPromise || this.firstScreenRestPromise) invisibleTop.length = 0;
    const invisible = invisibleTop.concat(invisibleBottom);
    if(!invisible.length) {
      return;
    }

    const log = this.log.bindPrefix('VIEWPORT-SLICE');

    if(invisibleTop.length) {
      this.setLoaded('top', false);
      this.getHistoryTopPromise = undefined;
      log('will slice top', invisible);
    }

    if(invisibleBottom.length) {
      this.setLoaded('bottom', false);
      this.getHistoryBottomPromise = undefined;
      log('will slice bottom', invisible);
    }

    const fullMids = invisible.map(({element}) => getBubbleFullMid(element)).filter((fullMid): fullMid is FullMid => !!fullMid);
    if(fullMids.some((fullMid) => {
      const {peerId, mid} = splitFullMid(fullMid);
      return isEphemeralMessage(this.chat.getMessageByPeer(peerId, mid));
    })) {
      this.ephemeralHistoryLoaded = false;
      ++this.ephemeralHistoryGeneration;
    }

    let scrollSaver: ScrollSaver | undefined;
    if(!ignoreScrollSaving) {
      scrollSaver = this.createScrollSaver(!!invisibleTop.length);
      scrollSaver.save();
    }

    log('slicing mids', fullMids);
    this.deleteMessagesByIds(fullMids, false, true);

    if(scrollSaver) {
      scrollSaver.restore();
    } else if(invisibleTop.length) {
      this.scrollable.lastScrollPosition = this.scrollable.scrollPosition;
    }
  }

  public sliceViewport(ignoreHeavyAnimation?: boolean) {
    // Safari cannot reset the scroll.
    if(IS_SAFARI || (this.isHeavyAnimationInProgress && !ignoreHeavyAnimation) || DO_NOT_SLICE_VIEWPORT) {
      return;
    }

    // Slicing the outgoing list can clear the pending history load for the incoming list and cancel the jump.
    if(this.chat.setPeerPromise) {
      return;
    }

    const slice = this.getViewportSlice(true);
    this.deleteViewportSlice(slice);
  }

  private async setLoaded(side: SliceSides, value: boolean, checkPlaceholders = true) {
    const willChange = this.scrollable.loadedAll[side] !== value;
    if(!willChange) {
      return;
    }

    const log = this.log.bindPrefix('setLoaded');
    log('change', side, value);

    this.scrollable.loadedAll[side] = value;
    if(side === 'bottom') {
      this.updateGoDownVisibility();
    }
    this.scrollable.onScroll();

    if(value) {
      void this.loadEphemeralHistory();
    }

    if(this.scrollable.loadedAll.bottom && this.scrollable.loadedAll.top) {
      setPeerLanguageLoaded(this.peerId);
    }

    if(!checkPlaceholders) {
      return;
    }

    if(this.pendingEphemeralHistory) {
      return;
    }

    if(!this.chat.isRestricted) {
      if(side === 'bottom' && this.sponsoredMessagesAvailable.length > 0) {
        Promise.all([this.getHistoryTopPromise, this.messagesQueuePromise]).then(() => {
          const message = this.sponsoredMessagesAvailable.shift();
          message && this.renderNewMessage(message);
        })
      }

      if(side === 'bottom' && value && this.shouldShowBotforumNewTopic()) {
        return this.renderBotforumPlaceholder();
      }

      // * the scheduled messages, the pinned ones and a search have stubs of their own
      if(value && this.chat.isBot && !this.chat.threadId && this.chat.type === ChatType.Chat) {
        // * the stub of an empty chat is up to the end of `performHistoryResult`: a description at hand is drawn by then
        return side === 'top' ? this.renderBotPlaceholder() : undefined;
      }

      if(side === 'top' && value && shouldShowUnknownUserPlaceholder(this.peerSettings)) {
        return this.renderUnknownUserPlaceholder();
      }
    }

    return this.checkIfEmptyPlaceholderNeeded();
  }

  private sponsoredMessagesMids: FullMid[] = [];
  private sponsoredMessages: MyMessage[] = [];
  private sponsoredMessagesAvailable: MyMessage[] = [];
  private sponsoredMessageEvery = 0;
  private messagesSinceLastSponsored = 0;
  private sponsoredAfterMids = new Map<number, MyMessage>();
  private sponsoredMessagesLoaded = false;
  private liveSponsoredMessages = new WeakSet<MyMessage>();

  private onSponsoredMessagesToggle(enabled: boolean) {
    this.dropSponsoredMessages();
    this.sponsoredMessagesLoaded = !enabled;
  }

  private dropSponsoredMessages() {
    const fullMids = this.sponsoredMessagesMids;
    this.getSponsoredMessagePromise = undefined;
    this.sponsoredMessagesMids = [];
    this.sponsoredMessages = [];
    this.sponsoredMessagesAvailable = [];
    this.sponsoredMessageEvery = 0;
    this.sponsoredAfterMids.clear();
    // an ad whose render still waits has no bubble to delete yet, and an id twice would destroy its bubble a second time
    this.liveSponsoredMessages = new WeakSet();
    this.deleteMessagesByIds(filterUnique(fullMids));
  }

  private async preloadSponsoredMedia(sponsoredMessage: SponsoredMessage.sponsoredMessage) {
    const sponsoredMedia = sponsoredMessage.media;
    // what the bubble draws large: the advertiser's photo alone is drawn small, and with a media it stands in for the media's photo
    const media = ((sponsoredMedia as MessageMedia.messageMediaDocument)?.document ||
      (sponsoredMedia && (getSponsoredPhoto(sponsoredMessage) || (sponsoredMedia as MessageMedia.messageMediaPhoto).photo))) as MyPhoto | MyDocument | undefined;
    if(!media) return;

    const {width, height} = mediaSizes.active.webpage;
    const thumb = choosePhotoSize(media, width, height);
    // * with no cover to load a document would be downloaded itself
    if(thumb._ === 'photoSizeEmpty' || 'bytes' in thumb) return;

    try {
      await appDownloadManager.downloadMediaURL({media, thumb, onlyCache: this.chat.autoDownload.photo === 0});
    } catch{}
  }

  private async generateSponsoredMessage(
    sponsoredMessage: SponsoredMessage.sponsoredMessage,
    idx: number,
    middleware: () => boolean
  ) {
    const offset = SPONSORED_MESSAGE_ID_OFFSET + idx

    const msg = await this.generateLocalFirstMessage(false, (message) => {
      message.message = '';
      message.from_id = {_: 'peerUser', user_id: NULL_PEER_ID};
      message.pFlags.sponsored = true;
      message.pFlags.invert_media = true;
      message.sponsoredMessage = sponsoredMessage;

      const sponsoredMedia = sponsoredMessage.media;

      const localWebPage: WebPage.webPage = {
        _: 'webPage',
        id: message.mid!,
        pFlags: {
          has_large_media: !!sponsoredMedia || undefined
        },
        url: '',
        display_url: '',
        hash: 0,
        description: sponsoredMessage.message,
        entities: sponsoredMessage.entities,
        document: (sponsoredMedia as MessageMedia.messageMediaDocument)?.document,
        photo: (sponsoredMedia as MessageMedia.messageMediaPhoto)?.photo
      };

      message.media = {
        _: 'messageMediaWebPage',
        pFlags: {
          force_large_media: !!sponsoredMedia || undefined
        },
        webpage: localWebPage
      };
    }, offset)

    // Each sponsored load reuses the same IDs, so a dropped load must finish without registering them again.
    if(middleware()) {
      this.sponsoredMessagesMids.push(makeFullMid(this.peerId, msg.mid));
      this.sponsoredMessages.push(msg);
      this.liveSponsoredMessages.add(msg);
    }

    return msg;
  }
  private async loadSponsoredMessages() {
    if(this.sponsoredMessagesLoaded) return;

    const log = this.log.bindPrefix('sponsored-' + (Math.random() * 1000 | 0));

    const middleware = this.getMiddleware(() => this.getSponsoredMessagePromise === promise);

    const promise = this.getSponsoredMessagePromise = this.managers.appMessagesManager.getSponsoredMessage(this.peerId)
    .then((sponsoredMessages) => {
      if(!middleware() || sponsoredMessages._ === 'messages.sponsoredMessagesEmpty') {
        return;
      }
      log('sponsored messages:', sponsoredMessages);

      if(sponsoredMessages.posts_between) {
        this.sponsoredMessageEvery = sponsoredMessages.posts_between;
        return Promise.all(sponsoredMessages.messages.map((it, idx) => this.generateSponsoredMessage(it, idx, middleware))).then((msgs) => {
          if(!middleware()) return;
          this.messagesSinceLastSponsored = 0;
          this.sponsoredMessagesAvailable = msgs
          if(this.scrollable.loadedAll.bottom && msgs.length) {
            const first = msgs.shift();
            if(first) this.renderNewMessage(first);
          }
        });
      }

      const sponsoredMessage = sponsoredMessages.messages[0];
      if(!sponsoredMessage) {
        log('no message');
        return;
      }

      const messagePromise = this.generateSponsoredMessage(sponsoredMessage, 0, middleware);

      return Promise.all([
        messagePromise,
        this.getHistoryTopPromise,
        this.messagesQueuePromise,
        // the ad comes with its picture: on a slow network it would be counted as seen while still without it
        this.preloadSponsoredMedia(sponsoredMessage)
      ]).then(([message]) => {
        if(!middleware()) return;
        if(this.scrollable.loadedAll.bottom) {
          this.renderNewMessage(message);
        } else {
          this.sponsoredMessagesAvailable = [message]
        }
      })
    }).finally(() => {
      if(this.getSponsoredMessagePromise === promise) {
        this.getSponsoredMessagePromise = undefined;
        this.sponsoredMessagesLoaded = true;
      }
    });
  }

  private async renderBotPlaceholder() {
    const _log = this.log.bindPrefix('bot placeholder');

    const middleware = this.getMiddleware();
    const result = await this.managers.acknowledged.appProfileManager.getProfile(this.peerId.toUserId());
    _log('getting profile, cached:', result.cached);
    const processPromise = result.result.then(async(userFull) => {
      if(!middleware()) {
        return;
      }

      const botInfo = userFull.bot_info;
      if(!botInfo?.description) {
        _log.warn('no description');
        return this.checkIfEmptyPlaceholderNeeded();
      }

      const message = await this.generateLocalFirstMessage(false, (message) => {
        message.message = botInfo.description!;
        if(botInfo.description_document) message.media = {_: 'messageMediaDocument', document: botInfo.description_document, pFlags: {}};
        if(botInfo.description_photo) message.media = {_: 'messageMediaPhoto', photo: botInfo.description_photo, pFlags: {}};
      });

      // * the empty chat's stub has the local id of the description, and would keep it out
      const fullMid = makeFullMid(message);
      if(this.renderingMessages.has(fullMid)) await this.messagesQueuePromise;
      if(!middleware()) {
        return;
      }

      const stub = this.getBubble(fullMid);
      if(stub?.classList.contains('service')) this.destroyBubble(stub);

      _log('rendering');
      const renderPromise = this.processLocalMessageRender(message, !result.cached).then(() => {
        _log('done');
      });

      return {renderPromise};
    });

    if(!result.cached) {
      return;
    }

    return processPromise;
  }

  private async renderBotforumPlaceholder() {
    const middleware = this.getMiddleware();

    const message = await this.generateLocalFirstMessage(false, (message) => {
      message.message = '-';
      message.date = tsNow(true);
    });

    if(!middleware()) {
      return;
    }

    return {
      renderPromise: this.processLocalMessageRender(message, false)
    }
  }

  private async renderUnknownUserPlaceholder(profile?: UserFull) {
    const middleware = this.getMiddleware();
    const userId = this.peerId.toUserId();

    const [
      user,
      userFull
    ] = await Promise.all([
      this.managers.appUsersManager.getUser(userId),
      profile || this.managers.appProfileManager.getCachedFullUser(userId)
    ])
    if(!middleware()) return

    const isOutdated = !profile && !!userFull && !!user.bot_verification_icon && !userFull.bot_verification;
    if(!userFull || isOutdated) {
      this.managers.appProfileManager.getProfile(userId, isOutdated).then((userFull) => {
        if(middleware()) return this.renderUnknownUserPlaceholder(userFull);
      }).catch(noop);
      return;
    }

    const message = await this.generateLocalFirstMessage(true);

    return this.safeRenderMessage({
      message,
      reverse: true,
      updatePosition: false,
      processResult: async(result) => {
        const resolved = await result;
        const bubble = resolved?.bubble;
        if(!bubble || !middleware()) return result;

        bubble.classList.add('unknown-user-bubble');

        const content = bubble.querySelector<HTMLElement>('.bubble-content');
        if(!content) return result;
        content.replaceChildren();

        const cleanup = render(() => UnknownUserBubble({
          peerId: this.peerId,
          user,
          userFull,
          peerSettings: this.peerSettings
        }), content);
        bubble.middlewareHelper!.onDestroy(cleanup);

        this.chatInner.prepend(bubble);
        this.emptyPlaceholderBubble = bubble;
        return result;
      },
      canAnimateLadder: true
    });
  }

  private isHistoryNeverDrawn() {
    const history = this.chat.getHistoryStorage()?.history;
    return !!history?.length && history.slice.every((mid) => {
      const message = this.chat.getMessage(mid);
      return !!message && isNeverDrawn(message);
    });
  }

  public async checkIfEmptyPlaceholderNeeded(cleared?: boolean) {
    if(this.scrollable.loadedAll.top &&
      this.scrollable.loadedAll.bottom &&
      !this.pendingEphemeralHistory &&
      !this.hasRenderedEphemeralMessages() &&
      this.emptyPlaceholderBubble === undefined &&
      !shouldShowUnknownUserPlaceholder(this.peerSettings) &&
      (!this.chat.isBotforum || this.chat.canManageBotforumTopics) &&
      (
        cleared ||
        this.chat.isRestricted ||
        this.chat.type === ChatType.Logs ||
        (
          Object.keys(this.bubbles).length &&
          !this.getRenderedLength()
        ) ||
        ((this.chat.type === ChatType.Scheduled || this.chat.type === ChatType.Welcome) && !this.getRenderedLength()) ||
        this.chat.getHistoryStorage()?.count === 0 ||
        (!this.getRenderedLength() && this.isHistoryNeverDrawn())
      )
    ) {
      this.log('inject empty peer placeholder');

      const message = await this.generateLocalFirstMessage(true);
      return {renderPromise: this.processLocalMessageRender(message)};
    }
  }

  public getHistory1(maxId?: FullMid, reverse?: boolean, isBackLimit?: boolean, additionalFullMid?: FullMid, justLoad?: boolean, firstScreen?: FirstScreen, onCachedHistoryReady?: () => void, outOfSight?: boolean) {
    const middleware = this.getMiddleware(justLoad ? undefined : () => {
      return (reverse ? this.getHistoryTopPromise : this.getHistoryBottomPromise) === waitPromise;
    });

    const result = this.getHistory(maxId, reverse, isBackLimit, additionalFullMid, justLoad, middleware, firstScreen, onCachedHistoryReady, outOfSight);
    const waitPromise = result.then((res) => res && (res.waitPromise || res.promise));

    const release = () => {
      if(!middleware()) {
        return false;
      }

      (reverse ? this.getHistoryTopPromise = undefined : this.getHistoryBottomPromise = undefined);
      return true;
    };

    (reverse ? this.getHistoryTopPromise = waitPromise : this.getHistoryBottomPromise = waitPromise);
    waitPromise.then(() => {
      if(!release()) {
        return;
      }

      if(!justLoad) {
        if(this.chat.type === ChatType.Chat) {
          setTimeout(() => {
            if(reverse) {
              this.loadMoreHistory(true, true);
            } else {
              this.loadMoreHistory(false, true);
            }
          }, 0);
        }
      }
    }, () => {
      release();
    });

    return result;
  }

  public async getHistory(
    maxId: FullMid = EMPTY_FULL_MID,
    reverse = false,
    isBackLimit = false,
    additionalFullMid?: FullMid,
    justLoad = false,
    middleware?: () => boolean,
    firstScreen?: FirstScreen,
    onCachedHistoryReady?: () => void,
    outOfSight?: boolean
  ): Promise<{cached: boolean, promise: Promise<void>, waitPromise: Promise<any>, hasPendingHistory?: boolean} | null> {
    const peerId = this.peerId;
    const listMiddleware = this.getMiddleware();

    const isBroadcast = this.chat.isBroadcast;
    const pageCount = Math.min(40, windowSize.height / 40 | 0);
    const realLoadCount = isBroadcast ? BROADCAST_HISTORY_PAGE : (this.getRenderedHistory(undefined, true).length > 0 ? 50 : pageCount);
    let loadCount = realLoadCount;

    let backLimit = 0;
    if(isBackLimit) {
      backLimit = loadCount;

      if(!reverse) {
        loadCount = 0;
      }
    }

    let additionalFullMids: FullMid[] | undefined;
    if(additionalFullMid && !isBackLimit) {
      if(this.chat.type === ChatType.Pinned) {
        additionalFullMids = [additionalFullMid];
      } else {
        const historyStorage = this.chat.getHistoryStorage();
        const slicedArray = historyStorage?.history;
        const slice = slicedArray?.slice;
        // * a reply still being written is newer than the dialog's last message, the exclusive offset would skip it
        const newest = slice?.isEnd(SliceEnd.Bottom) && slice.includes(splitFullMid(additionalFullMid).mid) ?
          this.chat.getMessage(makeFullMid(peerId, slice[0])) :
          undefined;
        if(newest?._ === 'message' && newest.pFlags.currentlyTyping) maxId = additionalFullMid = makeFullMid(newest);

        if(slicedArray && slice && slice.isEnd(SliceEnd.Bottom) && !slice.isEnd(SliceEnd.Both)) {
          const {mid, peerId} = splitFullMid(additionalFullMid);
          const sliced = slicedArray.sliceMe(mid, 0, loadCount);
          if(sliced) {
            additionalFullMids = [additionalFullMid, ...sliced.slice.map((mid) => makeFullMid(peerId, mid))];
          } else {
            additionalFullMids = slice.slice(0, loadCount).map((mid) => makeFullMid(peerId, mid));
          }

          // The cached edge can cut through an album, so leave those items for a page that can supply the whole album.
          for(let i = additionalFullMids.length - 1; i >= 0; --i) {
            const message = this.chat.getMessage(additionalFullMids[i]);
            if((message as Message.message)?.grouped_id) additionalFullMids.splice(i, 1);
            else break;
          }

          loadCount = Math.max(0, loadCount - additionalFullMids.length);
          maxId = additionalFullMids[additionalFullMids.length - 1] || maxId;
        }
      }
    }

    let result: AckedResult<MyHistoryResult> = await this.requestHistory(maxId, loadCount, backLimit) as any;
    let resultPromise: typeof result['result'] | undefined;

    this.log('i vin brehnya', result, maxId, loadCount, backLimit);

    const isUncachedFirstLoad = this.isFirstLoad && !result.cached;
    if(isUncachedFirstLoad) {
      // the media of a chat is mostly where its photo is, and connecting there takes longer than the history does
      const dcId = getPeerPhoto(apiManagerProxy.getPeer(this.peerId))?.dc_id;
      if(dcId) this.managers.apiManager.prepareDownloads(dcId);
    }

    const isAdditionRender = !!additionalFullMids?.length;
    const isFirstMessageRender = isUncachedFirstLoad && (isAdditionRender || loadCount > 0);
    if(isAdditionRender && additionalFullMids) {
      resultPromise = result.result;

      result = {
        cached: true,
        result: Promise.resolve({history: additionalFullMids.map((fullMid) => splitFullMid(fullMid).mid)})
      };
    }

    this.isFirstLoad = false;

    const processResult = async(historyResult: Awaited<typeof result['result']>) => {
    };

    const additionalMid = additionalFullMid && splitFullMid(additionalFullMid).mid;
    const sup = (historyResult: Awaited<typeof result['result']>, sight?: RenderSight) => {
      return getHeavyAnimationPromise().then(() => {
        return processResult(historyResult);
      }).then(() => {
        if(!listMiddleware()) throw PEER_CHANGED_ERROR;

        if(!isAdditionRender && additionalMid) {
          historyResult.history.unshift(additionalMid);
        }

        // older messages only: below, the last of those mounted first would pass for the end of the history and have it all read
        return this.performHistoryResult(historyResult, reverse, true, sight ?? (outOfSight ? OUT_OF_SIGHT : undefined), outOfSight && reverse);
      });
    };

    let cut: ReturnType<ChatBubbles['cutToFirstScreen']>['cut'], restPromise: Promise<void> | undefined;
    const renderFirstScreen = (historyResult: Awaited<typeof result['result']>) => {
      const rendered = this.renderFirstScreen(historyResult, firstScreen, sup, additionalMid);
      cut = rendered.cut;
      restPromise = rendered.restPromise;
      return rendered.promise;
    };

    const processPromise = (_promise: typeof result['result'], isFirstScreen?: boolean) => {
      const promise = Promise.resolve(_promise).then((result) => {
        if(middleware && !middleware()) {
          throw PEER_CHANGED_ERROR;
        }

        if(justLoad) {
          this.scrollable.onScroll();
          return;
        }

        return isFirstScreen ? renderFirstScreen(result) : sup(result);
      }, (err) => {
        this.log.error('getHistory error:', err);
        throw err;
      });

      return promise;
    };

    let promise: Promise<void>, cached: boolean;
    if(!result.cached) {
      cached = false;
      promise = processPromise(result.result, !!firstScreen);
    } else if(justLoad) {
      this.scrollable.onScroll();
      return null;
    } else {
      cached = true;
      const historyResult = await result.result;
      if(onCachedHistoryReady) {
        if(middleware && !middleware()) throw PEER_CHANGED_ERROR;
        onCachedHistoryReady();
        // Yield so the worker bridge can send the chat layout requests before synchronous first-screen sizing.
        await Promise.resolve();
        if(middleware && !middleware()) throw PEER_CHANGED_ERROR;
      }
      promise = renderFirstScreen(historyResult);
    }

    const waitPromise = isAdditionRender && resultPromise ?
      processPromise(
        (restPromise ? restPromise.then(() => resultPromise!) : resultPromise).then((result) => cut ? keepFrom(result, cut.oldestMid) : result),
        !cut && !!firstScreen
      ).then(() => restPromise) :
      promise.then(() => restPromise);

    if(
      !cached &&
      reverse &&
      !justLoad &&
      !firstScreen &&
      (!middleware || middleware()) &&
      !this.scrollable.loadedAll.top &&
      !this.scrollable.isDraggingThumb &&
      this.loadingSkeleton &&
      !this.loadingSkeleton.isVisible &&
      this.chatInner.isConnected
    ) {
      const topToken = this.loadingSkeleton.showTopPagination(
        this.scrollable,
        this.paddingTop,
        this.getLoadingSkeletonOptions(),
        this.scrollable.container
      );
      const releaseTop = () => {
        if(this.loadingSkeleton?.hideTopPagination(true, topToken)) {
          this.updateScrolledDown();
        }
      };
      waitPromise.then(releaseTop, releaseTop);
    }

    if(isFirstMessageRender && liteMode.isAvailable('motion')) {
      let times = isAdditionRender ? 2 : 1;
      this.ladderAppearance?.resolve();
      const appearance = this.ladderAppearance = deferredPromise();
      const arm = this.messagesQueueOnRenderAdditional = () => {
        this.log('messagesQueueOnRenderAdditional');

        if(--times) return;

        this.messagesQueueOnRenderAdditional = undefined;

        const preload = () => setTimeout(() => this.loadMoreHistory(reverse, true), 0);
        // Skip the opening ladder if cached messages already fill the viewport. A date can stick to the top, so measure the oldest message.
        const oldest = isAdditionRender && this.chatInner.isConnected && this.chatInner.querySelector('.bubble:not(.is-date)');
        if(oldest && oldest.getBoundingClientRect().top < this.scrollable.container.getBoundingClientRect().top) {
          appearance.resolve();
          preload();
          return;
        }

        this.animateAsLadder(additionalFullMid, additionalFullMids, isAdditionRender, backLimit, maxId).then(preload);
      };

      waitPromise.catch(noop).then(() => {
        if(this.messagesQueueOnRenderAdditional === arm) appearance.resolve();
      });
    } else {
      if(this.messagesQueueOnRenderAdditional) this.ladderAppearance?.resolve();
      this.messagesQueueOnRenderAdditional = undefined;
    }

    if(justLoad) {
      return null;
    }

    return {cached, promise, waitPromise, hasPendingHistory: isAdditionRender};
  }

  private findFirstUnreadFullMid(readMaxId: number) {
    const rendered = this.getRenderedHistory('asc', true);
    if(!rendered.length) return;

    // Desktop's listMessagesBar waits for the read boundary even when a jump shows later unread posts first.
    const oldest = splitFullMid(rendered[0]).mid;
    if(oldest > readMaxId + 1 && !this.scrollable.loadedAll.top) {
      const found = this.chat.historyStorage?.history?.findSlice(oldest);
      if(!found) return;
      const {slice, index} = found;
      if(slice[slice.length - 1] > readMaxId + 1 && !slice.isEnd(SliceEnd.Top)) return;
      for(let i = index + 1; slice[i] > readMaxId; ++i) {
        const message = this.chat.getMessage(slice[i]);
        if(!message || !isNeverDrawn(message)) return;
      }
    }

    return rendered.find((fullMid) => {
      const {peerId, mid} = splitFullMid(fullMid);
      if(mid <= readMaxId) return false;
      const bubble = this.getBubble(fullMid);
      return bubble && !bubble.classList.contains('is-out') &&
        (!bubble.classList.contains('service') || !this.chat.getMessageByPeer(peerId, mid)?.pFlags.out);
    });
  }

  // Keep the unread delimiter anchored to its message after viewport slicing. Following the live cursor would make Go Down advance one screen each time.
  private getFirstUnreadBubble(readMaxId: number) {
    if(this.firstUnreadBubble?.parentElement) {
      return this.firstUnreadBubble;
    }

    if(this.firstUnreadFullMid) {
      return this.getBubble(this.firstUnreadFullMid);
    }

    const fullMid = this.findFirstUnreadFullMid(readMaxId);
    return fullMid ? this.getBubble(fullMid) : undefined;
  }

  private shouldJumpToEndInsteadOfUnread(readMaxId: number) {
    const bubble = this.getFirstUnreadBubble(readMaxId);
    if(bubble) {
      return bubble.getBoundingClientRect().top <= this.chat.bubblesViewport.getBoundingClientRect().bottom;
    }

    if(this.firstUnreadFullMid) {
      return this.isScrolledPast(this.firstUnreadFullMid, this.getViewportBottomPosition());
    }

    return false;
  }

  /** Where a chat nobody looks at stops, as in tdesktop and on Android: the first unread message that came meanwhile, once going to the end would take it off the screen */
  private getAwayStop(firstAwayFullMid: FullMid) {
    // * what came while the computer slept may have been read on another device, or deleted
    const readMaxId = this.chat.historyStorage?.readMaxId ?? 0;
    const isUnread = splitFullMid(firstAwayFullMid).mid > readMaxId && !!this.getBubble(firstAwayFullMid);
    const fullMid = isUnread ? firstAwayFullMid : this.findFirstUnreadFullMid(readMaxId);
    const bubble = fullMid && this.getBubble(fullMid);
    if(!bubble?.isConnected) return;
    const top = bubble.getBoundingClientRect().top - this.scrollable.getDistanceToEnd();
    return top < this.chat.bubblesViewport.getBoundingClientRect().top ? bubble : undefined;
  }

  private scrollToFirstUnread(bubble: HTMLElement) {
    this.firstUnreadFullMid = getBubbleFullMid(bubble);
    return this.scrollToBubble(bubble, 'start');
  }

  public async setUnreadDelimiter() {
    if(!(this.chat.type === ChatType.Chat || this.chat.type === ChatType.Discussion)) {
      return;
    }

    if(this.attachedUnreadBubble) {
      const bubble = this.unreadDelimiterFullMid && this.getBubble(this.unreadDelimiterFullMid);
      if(bubble && !bubble.classList.contains('is-first-unread')) {
        bubble.classList.add('is-first-unread');
      }
      return;
    }

    if(this.chat.isMonoforum && this.chat.canManageDirectMessages && !this.chat.monoforumThreadId) {
      return;
    }

    const middleware = this.getMiddleware();

    const {peerId, threadId, monoforumThreadId} = this.chat;

    const historyMaxId = this.chat.getHistoryMaxId();
    const historyStorage = this.chat.historyStorage;
    const mirroredReadMaxId = historyStorage?.readMaxId;
    const mirroredMaxId = historyStorage?.maxId;
    const useMirror = this.chat.type === ChatType.Chat && !threadId && !monoforumThreadId && !this.chat.isMonoforum &&
      historyStorage?.type === 'history' && !historyStorage.searchHistory &&
      Number.isFinite(mirroredReadMaxId) && Number.isFinite(mirroredMaxId) &&
      // * whether there are unread messages in a chat never read or above an own one is the dialog's to say
      !!getServerMessageId(mirroredReadMaxId!) &&
      !this.chat.getMessageByPeer(peerId, mirroredMaxId!)?.pFlags?.out;
    const readMaxId = useMirror ? getReadMaxIdIfUnread({
      readMaxId: mirroredReadMaxId!,
      maxId: mirroredMaxId!
    }) : await this.managers.appMessagesManager.getReadMaxIdIfUnread(peerId, threadId || monoforumThreadId);
    if(!readMaxId || !middleware()) return;

    const firstUnreadFullMid = this.findFirstUnreadFullMid(readMaxId);
    if(!firstUnreadFullMid) {
      return;
    }

    const firstUnreadMid = splitFullMid(firstUnreadFullMid).mid;
    const bubble = this.getBubble(peerId, firstUnreadMid);
    if(!bubble) {
      return;
    }

    this.attachUnreadBubble(bubble, firstUnreadFullMid, firstUnreadMid !== historyMaxId);
  }

  private attachUnreadBubble(bubble: HTMLElement, firstUnreadFullMid: FullMid, showDivider: boolean) {
    if(this.firstUnreadBubble && this.firstUnreadBubble !== bubble) {
      this.firstUnreadBubble.classList.remove('is-first-unread');
    }

    if(showDivider) {
      this.unreadDelimiterFullMid = firstUnreadFullMid;
      bubble.classList.add('is-first-unread');
    }

    this.firstUnreadBubble = bubble;
    this.firstUnreadFullMid = firstUnreadFullMid;
    this.attachedUnreadBubble = true;
  }

  public deleteEmptyDateGroups() {
    let deleted = false;
    for(const i in this.dateMessages) {
      const dateMessage = this.dateMessages[i];

      if(dateMessage.groupsLength) {
        continue;
      }

      dateMessage.container.remove();
      this.stickyIntersector?.unobserve(dateMessage.container, dateMessage.div);
      delete this.dateMessages[i];
      deleted = true;
    }

    if(!deleted) {
      return;
    }

    if(!Object.keys(this.dateMessages).length) {
      this.container.classList.remove('has-groups');
    }

    this.checkIfEmptyPlaceholderNeeded();
    this.setStickyDateManually();
  }

  public setPeerSettings(peerId: PeerId, peerSettings: PeerSettings) {
    if(this.peerId !== peerId) return;
    if(this.peerSettings && deepEqual(this.peerSettings, peerSettings)) return;

    const hadHiddenLinks = this.shouldHideCurrentPeerMessageLinks();
    this.peerSettings = peerSettings;
    this.syncCurrentMessageLinkPolicyState();
    const hasHiddenLinks = this.shouldHideCurrentPeerMessageLinks();

    if(shouldShowUnknownUserPlaceholder(peerSettings)) {
      this.cleanupPlaceholders();
      this.renderUnknownUserPlaceholder();
    } else if(this.emptyPlaceholderBubble?.classList.contains('unknown-user-bubble')) {
      const scrollSaver = this.scrollable.scrollPosition ? this.createScrollSaver(false) : undefined;
      scrollSaver?.save();
      this.cleanupPlaceholders();
      this.emptyPlaceholderBubble = undefined;
      scrollSaver?.restore();
      this.checkIfEmptyPlaceholderNeeded();
    }

    this.handleMessageLinkPolicyChange(hadHiddenLinks, hasHiddenLinks);
  }

  // An in-chat jump can cancel the opening flow before peer settings arrive, so request them again to apply the sender's link policy.
  private requestMissingPeerSettings(peerId: PeerId) {
    if(
      this.peerSettings ||
      !peerId.isUser() ||
      peerId === rootScope.myId ||
      apiManagerProxy.getUser(peerId.toUserId())?.pFlags.contact
    ) {
      return;
    }

    this.managers.appProfileManager.getPeerSettings(peerId).then((peerSettings) => {
      this.setPeerSettings(peerId, peerSettings);
    }, noop);
  }

  private shouldForceHideNonContactLinks() {
    if(!Modes.forceHideNonContactLinks) return false;

    // fail closed until the worker's canonical contact cache classifies regular users; bots and self are known locally
    return shouldForceHideNonContactLinkTest(
      this.peerId,
      rootScope.myId,
      this.chat.isBot,
      this.testPeerNonContactState
    );
  }

  private shouldHideCurrentPeerMessageLinks() {
    return shouldHidePeerMessageLinks(this.peerId, this.peerSettings) ||
      this.shouldForceHideNonContactLinks();
  }

  private refreshTestPeerNonContactState(force = false) {
    if(!Modes.forceHideNonContactLinks || !this.peerId?.isUser()) return;

    const peerId = this.peerId;
    const userId = peerId.toUserId();
    if(!force && this.testPeerNonContactState?.userId === userId) return;

    if(peerId === rootScope.myId || this.chat.isBot) {
      ++this.testPeerNonContactRequest;
      const hadHiddenLinks = this.shouldHideCurrentPeerMessageLinks();
      this.testPeerNonContactState = {userId, isNonContact: false};
      this.syncCurrentMessageLinkPolicyState();
      this.handleMessageLinkPolicyChange(
        hadHiddenLinks,
        this.shouldHideCurrentPeerMessageLinks()
      );
      return;
    }

    const request = ++this.testPeerNonContactRequest;
    this.managers.appUsersManager.isNonContactUser(userId).then((isNonContact) => {
      if(!isTestPeerNonContactRequestCurrent(
        request,
        this.testPeerNonContactRequest,
        peerId,
        this.peerId
      )) return;

      const hadHiddenLinks = this.shouldHideCurrentPeerMessageLinks();
      this.testPeerNonContactState = {userId, isNonContact};
      this.syncCurrentMessageLinkPolicyState();
      this.handleMessageLinkPolicyChange(
        hadHiddenLinks,
        this.shouldHideCurrentPeerMessageLinks()
      );
    }).catch(noop);
  }

  private handleMessageLinkPolicyChange(hadHiddenLinks: boolean, hasHiddenLinks: boolean) {
    if(!hasHiddenLinks && this.hiddenLinksPendingBubbles.size) {
      this.hiddenLinksPendingBubbles.forEach((bubble) => {
        setBubbleHiddenLinksPending(bubble, false);
        setBubbleHiddenLinksFallback(bubble, false);
      });
      this.hiddenLinksPendingBubbles.clear();
    }

    if(hadHiddenLinks === hasHiddenLinks) return;

    this.chat.topbar?.pinnedMessage?.refreshActionButton();

    const peerId = this.peerId;
    const pendingRender = this.messagesQueuePromise;
    this.refreshHiddenLinks(hasHiddenLinks);
    pendingRender?.then(() => {
      if(
        this.peerId === peerId &&
        this.shouldHideCurrentPeerMessageLinks() === hasHiddenLinks
      ) {
        this.refreshHiddenLinks(hasHiddenLinks);
      }
    }).catch(noop);
  }

  private refreshHiddenLinks(force = false) {
    const visited = new Set<HTMLElement>();
    for(const fullMid of this.getRenderedHistory('desc', true)) {
      const bubble = this.getBubble(fullMid);
      if(!bubble || visited.has(bubble)) {
        continue;
      }
      visited.add(bubble);

      const {peerId, mid} = splitFullMid(fullMid);
      const groupedMessage = this.bubbleGroups.getItemByBubble(bubble)?.message || this.chat.getMessageByPeer(peerId, mid);
      if(!groupedMessage || groupedMessage._ === 'channelAdminLogEvent') {
        continue;
      }
      const message = this.getMessageAsItIsNow(groupedMessage as MyMessage);
      const replacement = this.bubblesToReplace.get(bubble);
      const visibleBubble = replacement?.source || bubble;

      const hideLinks = shouldHideMessageLinks(
        message,
        this.peerId,
        this.peerSettings,
        this.shouldForceHideNonContactLinks()
      );

      const solidMessageBodyEntries = this.solidMessageBodies.get(visibleBubble) ||
        this.solidMessageBodies.get(bubble);
      const hasBubbleParts = (message: Message.message | Message.messageService) => {
        const mediaType = (message as Message.message).media?._;
        return mediaType === 'messageMediaWebPage' ||
          mediaType === 'messageMediaGame' ||
          (message as Message.message).reply_markup?._ === 'replyInlineMarkup';
      };
      // Use both snapshots because the visible shell can still have link controls that a pending edit removed from the message.
      const bubbleHasParts = hasBubbleParts(message) || [...(solidMessageBodyEntries?.values() ?? [])].some((entry) => hasBubbleParts(entry.message));
      if(solidMessageBodyEntries?.size && !bubbleHasParts) {
        this.hiddenLinksPendingBubbles.delete(visibleBubble);
        setBubbleHiddenLinksPending(visibleBubble, false);
        setBubbleHiddenLinksFallback(visibleBubble, false);
        if(hideLinks) bubble.dataset.hiddenLinks = '1';
        else delete bubble.dataset.hiddenLinks;
        if(visibleBubble !== bubble) {
          if(hideLinks) visibleBubble.dataset.hiddenLinks = '1';
          else delete visibleBubble.dataset.hiddenLinks;
        }
        solidMessageBodyEntries.forEach((entry) => entry.refreshPolicy());
        continue;
      }

      if(
        hideLinks &&
        bubble.dataset.hiddenLinks &&
        (!this.hiddenLinksPendingBubbles.has(visibleBubble) || replacement)
      ) {
        if(replacement) {
          visibleBubble.dataset.hiddenLinks = '1';
          setBubbleHiddenLinksPending(visibleBubble, true);
          this.hiddenLinksPendingBubbles.add(visibleBubble);
        }
        continue;
      }

      if(!bubble.dataset.hiddenLinks && (!force || !hideLinks)) {
        continue;
      }

      if(hideLinks) {
        bubble.dataset.hiddenLinks = '1';
        visibleBubble.dataset.hiddenLinks = '1';
        setBubbleHiddenLinksPending(visibleBubble, true);
        this.hiddenLinksPendingBubbles.add(visibleBubble);
      } else {
        delete bubble.dataset.hiddenLinks;
        if(visibleBubble !== bubble) delete visibleBubble.dataset.hiddenLinks;
        setBubbleHiddenLinksPending(visibleBubble, false);
        setBubbleHiddenLinksFallback(visibleBubble, false);
        this.hiddenLinksPendingBubbles.delete(visibleBubble);
      }

      const onReplacementSettled = (result?: Awaited<ReturnType<ChatBubbles['safeRenderMessage']>>) => {
        if(
          result ||
          !visibleBubble.isConnected ||
          !this.hiddenLinksPendingBubbles.has(visibleBubble)
        ) return;

        setBubbleHiddenLinksPending(visibleBubble, false);
        setBubbleHiddenLinksFallback(visibleBubble, true);
      };
      this.safeRenderMessage({
        message,
        reverse: true,
        bubble
      }).then(onReplacementSettled, () => onReplacementSettled());
    }
  }

  private shouldShowBotforumNewTopic() {
    return this.chat.isBotforum && !this.chat.threadId && this.chat.canManageBotforumTopics;
  }

  private commitFinalTypingMessage(
    message: Message.message,
    tempId: number,
    bubble: HTMLElement,
    entry: SolidMessageBodyEntry,
    structure: unknown,
    preserveStructure = false,
    finalizeImmediately = false
  ) {
    const fullTempMid = makeFullMid(message.peerId!, tempId);
    const fullMid = makeFullMid(message);
    const entries = this.solidMessageBodies.get(bubble);
    if(this.getBubble(fullTempMid) !== bubble || entries?.get(tempId) !== entry) return false;

    const currentFinalBubble = this.getBubble(fullMid);
    if(fullMid !== fullTempMid && currentFinalBubble && currentFinalBubble !== bubble) return false;

    const revision = ++entry.revision;
    entry.message = message;
    if(!preserveStructure) entry.structure = structure;
    if(!this.rekeySolidMessageBody(bubble, entry, tempId)) return false;

    if(fullTempMid !== fullMid) delete this.bubbles[fullTempMid];
    this.bubbles[fullMid] = bubble;
    bubble.dataset.mid = '' + message.mid;
    bubble.dataset.timestamp = '' + message.date;
    (bubble as any).maxBubbleMid = message.mid;
    this.repositionMessageBubblePreservingScroll(bubble, message);
    const context = this.contexts.get(bubble);
    if(context && !context.isInUnread && !message.pFlags.out && message.pFlags.unread) {
      context.isInUnread = true;
      if(this.observer && !this.unreaded.has(bubble)) {
        this.setUnreadObserver('history', bubble, message.mid);
      }
    }
    if(this.observer && !this.unreadedContent.has(bubble)) {
      this.observeUnreadContent(bubble, message);
    }

    const isCurrent = () => this.isSolidMessageBodyRegistered(bubble, entry) &&
      entry.revision === revision &&
      this.getBubble(fullMid) === bubble;
    if(finalizeImmediately && isCurrent()) {
      entry.controller.finalize(message, revision);
    }
    this.modifyBubble(() => {
      if(!isCurrent()) return;
      if(!finalizeImmediately) entry.controller.finalize(message, revision);
      this.updateSolidMessageBodyContext(bubble, entry, message, false);
      entry.reconcileShell?.(message);
      if(entry.ownsTime) this.updateSolidMessageBodyTime(bubble, message);
    });
    return true;
  }

  private finalizeTypingMessage(message: MyMessage, tempId: number) {
    if(message._ !== 'message') return false;

    const fullTempMid = makeFullMid(message.peerId!, tempId);
    const bubble = this.getBubble(fullTempMid);
    const entry = this.getSolidMessageBody(bubble, tempId);
    if(!bubble || !entry || entry.controller.getSnapshot().phase !== 'streaming') return false;

    const fullMid = makeFullMid(message);
    const structure = getSolidMessageBodyStructure(message);
    if(!deepEqual(entry.structure, structure)) {
      // a final message can introduce structural UI (reply markup, media, forward metadata): only that replaces the legacy shell
      const peerMiddleware = this.getMiddleware();
      let fallbackAttempted = false;
      let retried = false;
      const finalizeVisibleOld = () => {
        const snapshot = entry.controller.getSnapshot();
        if(!bubble.isConnected || snapshot.phase !== 'streaming' || snapshot.message.mid !== tempId) return;
        entry.controller.finalize(message, ++entry.revision);
      };
      peerMiddleware.onClean(finalizeVisibleOld);

      const onReplacementSettled = (
        result?: Awaited<ReturnType<ChatBubbles['safeRenderMessage']>>
      ) => {
        if(result) {
          if(this.getBubble(fullMid) === result.bubble) {
            // The staged replacement keeps its old grouping identity for rollback. Commit the server identity here for the same batch.
            this.updateGroupedMessage(result.bubble, message);
            const transaction = this.bubblesToReplace.get(result.bubble);
            if(transaction) transaction.regroupMessage = message;
            if(this.bubbles[fullTempMid] === bubble) delete this.bubbles[fullTempMid];
          }
          finalizeVisibleOld();
          return;
        }

        if(fallbackAttempted) return;
        fallbackAttempted = true;
        if(!peerMiddleware()) {
          finalizeVisibleOld();
          return;
        }

        const committed = this.commitFinalTypingMessage(
          message,
          tempId,
          bubble,
          entry,
          structure,
          true,
          true
        );
        if(!committed) {
          finalizeVisibleOld();
          return;
        }

        if(retried) return;
        retried = true;
        queueMicrotask(() => {
          if(
            !peerMiddleware() ||
            this.getBubble(fullMid) !== bubble ||
            this.getSolidMessageBody(bubble, message.mid) !== entry
          ) return;
          void this.safeRenderMessage({message, bubble, reverse: true});
        });
      };
      this.safeRenderMessage({message, bubble, reverse: true})
      .then(onReplacementSettled, () => onReplacementSettled());
      return true;
    }

    return this.commitFinalTypingMessage(message, tempId, bubble, entry, structure);
  }

  makeFullMid(message: MyMessage | AdminLog) {
    if(message._ === 'channelAdminLogEvent') return makeFullMid(this.chat.peerId, +message.id);
    return makeFullMid(message);
  }

  public isAvatarNeeded(message: Message.message | Message.messageService | AdminLog) {
    if(message?._ === 'channelAdminLogEvent') {
      const entry = this.resolveAdminLogUnsafe({
        log: message,
        noJsx: true
      });

      if(!entry) return false;

      if(entry.type === 'default') message = entry.message;
      else if(entry.type === 'regular') return message.user_id?.toPeerId() !== rootScope.myId;
      else return false;
    }

    if(isMessageForVerificationBot(message)) return true;
    if(isGuestChatMessage(message)) return true;
    return (this.chat.isLikeGroup || this.hasBubblelessPeerAvatars()) && !this.chat.isOutMessage(message);
  }

  private reserveAgentAnswerRoom(question: HTMLElement) {
    if(!question || !this.paddingBottom?.isConnected) {
      return;
    }

    let room = this.agentAnswerRoom;
    if(!room) {
      room = this.agentAnswerRoom = document.createElement('div');
      room.classList.add('agent-answer-room');
      room.setAttribute('aria-hidden', 'true');
    }

    if(room.nextElementSibling !== this.paddingBottom) {
      this.paddingBottom.before(room);
    }

    // Clearing the previous spacer before measuring would briefly shorten the scroll range and pull the viewport
    // back.
    this.agentQuestionBubble = question;
    this.updateAgentAnswerRoom();
  }

  /** `destroyBubble` moves a departing bubble out of the list before removing it. */
  private hasAgentQuestion() {
    const question = this.agentQuestionBubble;
    return !!question && this.chatInner.contains(question);
  }

  public hasAgentAnswerRoom() {
    const room = this.agentAnswerRoom;
    return this.hasAgentQuestion() && !!room?.isConnected && parseFloat(room.style.height) > 0;
  }

  /**
   * Called before `Chat.recomputePaddings` writes. Match its transition so the combined padding and spacer
   * height stays constant. Returns the spacer delta.
   */
  public followChatPadding(animate: boolean) {
    if(!this.hasAgentAnswerRoom()) {
      return 0;
    }

    const room = this.agentAnswerRoom!;
    const was = parseFloat(room.style.height);
    this.updateAgentAnswerRoom(animate);
    return (parseFloat(room.style.height) || 0) - was;
  }

  /** Returns true while the spacer absorbs all growth, so callers can skip scrolling. */
  private updateAgentAnswerRoom(followsPadding?: boolean) {
    const room = this.agentAnswerRoom;
    if(!room?.isConnected) {
      this.watchAgentAnswerRoomContent(false);
      return false;
    }

    room.classList.toggle('follows-padding', !!followsPadding);

    const question = this.agentQuestionBubble;
    let height = 0;
    if(question && this.hasAgentQuestion() && this.chat.isAgent) {
      const container = this.scrollable.container;
      const available = container.clientHeight - this.chat.chatPaddingTop[0]() - this.chat.chatPaddingBottom[0]();
      const taken = room.getBoundingClientRect().top - question.getBoundingClientRect().top;
      height = Math.max(0, Math.round(available - taken));
    }

    if(room.style.height !== height + 'px') {
      room.style.height = height + 'px';
    }

    if(!height) {
      this.agentQuestionBubble = undefined;
    }

    this.watchAgentAnswerRoomContent(!!height);
    return !!height;
  }

  /**
   * `.bubbles-inner` has a viewport-sized minimum height. Observing only the list would miss changes to short
   * answers.
   */
  private watchAgentAnswerRoomContent(watch: boolean) {
    let state = this.agentAnswerRoomWatch;
    if(!watch) {
      if(state?.inner) {
        state.resize.disconnect();
        state.mutation.disconnect();
        state.observed.clear();
        state.inner = undefined;
      }

      return;
    }

    const {chatInner} = this;
    const first: Element | null = this.agentQuestionBubble ? findUpAsChild(this.agentQuestionBubble, chatInner) : null;
    if(!first) {
      return;
    }

    state ??= this.agentAnswerRoomWatch = {
      inner: undefined,
      resize: new ResizeObserver(() => this.updateAgentAnswerRoom()),
      mutation: new MutationObserver(() => {
        if(this.hasAgentQuestion()) this.watchAgentAnswerRoomContent(true);
        else this.updateAgentAnswerRoom();
      }),
      observed: new Set()
    };

    const {resize, observed} = state;
    if(state.inner !== chatInner) {
      this.watchAgentAnswerRoomContent(false);
      state.inner = chatInner;
      state.mutation.observe(chatInner, {childList: true});
    }

    const parts = new Set<Element>();
    for(let part: Element | null = first; part; part = part.nextElementSibling) {
      parts.add(part);
    }

    observed.forEach((part) => {
      if(parts.has(part)) return;
      resize.unobserve(part);
      observed.delete(part);
    });

    parts.forEach((part) => {
      if(observed.has(part)) return;
      resize.observe(part);
      observed.add(part);
    });
  }

  public updateMessageAvatarsClass(peerId = this.peerId) {
    const withAvatars = isVerificationBot(peerId) || this.hasBubblelessPeerAvatars();
    [this.chatInner, this.remover].forEach((element) => {
      element.classList.toggle('with-message-avatars', withAvatars);
    });
  }

  private hasBubblelessPeerAvatars(bubbleless = !!this.chat.isBubbleless) {
    const {chat} = this;
    return bubbleless && chat.peerId.isUser() && !chat.isBot && chat.peerId !== rootScope.myId;
  }

  public reload(savedPosition?: ChatSavedPosition) {
    this.cleanupKeepingPeer(true, true);
    this.setPeer({
      peerId: this.peerId,
      type: this.chat.type,
      samePeer: true,
      sameSearch: false,
      forceIsFirstLoad: true,
      savedPosition
    });
  }

  public setInChatQuery(query?: string) {
    const nextQuery = query || undefined;
    if(nextQuery === this.inChatQuery) return;

    this.inChatQuery = nextQuery;
    this.reload();
  }

  public setLogFilters(filters?: CommittedFilters) {
    filters = filters || undefined;
    if(filters === this.committedLogsFilters) return;

    this.committedLogsFilters = filters;
    this.reload();
  }

  public async resolveAdminLog(args: BubblesResolveAdminLogArgs) {
    const promise = ensureAdminLogResolver();
    if(promise) await promise;

    return this.resolveAdminLogUnsafe(args);
  }

  public resolveAdminLogUnsafe(args: BubblesResolveAdminLogArgs) {
    if(!resolveAdminLog) return null;

    const {log} = args;

    const wrapOptions: WrapSomethingOptions | undefined = args.noJsx !== true ? {
      lazyLoadQueue: this.lazyLoadQueue,
      middleware: args.middleware,
      customEmojiSize: this.chat.appImManager.customEmojiSize,
      animationGroup: this.chat.animationGroup
    } : undefined;

    const promises = args.noJsx !== true ? args.promises : undefined;

    const isOut = log.user_id.toPeerId() === rootScope.myId;

    const entry = resolveAdminLog({
      channelId: this.peerId.toChatId(),
      event: log,
      isBroadcast: this.chat.isBroadcast,
      isForum: this.chat.isForum,
      peerId: log.user_id.toPeerId(),
      isOut,
      makePeerTitle: promises ?
        (peerId) => {
          return createPeerTitleElement({peerId, link: true}, promises);
        } :
        () => document.createElement('span'),
      makeMessagePeerTitle: wrapOptions && promises ?
        (peerId) => {
          const {element, textColorProperty} = this.createTitle(peerId, wrapOptions, false, promises);
          element.style.color = `rgb(var(--${textColorProperty}))`;
          return element;
        } :
        () => document.createElement('span')
    });

    return entry;
  }

  private getBubblePollAnswerIndex(bubble?: HTMLElement, lastMsgFullMid?: FullMid, pollOption?: string | Uint8Array) {
    if(!bubble || !lastMsgFullMid || lastMsgFullMid === EMPTY_FULL_MID || !pollOption) return -1;

    const message = this.chat.getMessage(lastMsgFullMid);
    if(!message || message?._ !== 'message' || message?.media?._ !== 'messageMediaPoll') return -1;

    let option: Uint8Array | undefined;
    if(pollOption instanceof Uint8Array) {
      option = pollOption;
    } else {
      const maxLength = 100;
      if(pollOption.length > maxLength) return -1;
      option = linkToPollOption(pollOption);
      if(!option) return -1;
    }

    const resolvedOption = option;
    return message.media.poll.answers.findIndex((answer) => answer._ === 'pollAnswer' && compareUint8Arrays(answer.option, resolvedOption));
  }

  private highlightBubblePollAnswer(bubble?: HTMLElement, lastMsgFullMid?: FullMid, pollOption?: string | Uint8Array) {
    if(!bubble) return;
    const pollOptionIndex = this.getBubblePollAnswerIndex(bubble, lastMsgFullMid, pollOption);
    if(pollOptionIndex === -1) return;

    this.contexts.get(bubble)?.pollMessageContentControls?.highlightAnswerWithTimeout?.(pollOptionIndex, 3000);
  }
}

if(import.meta.hot) {
  import.meta.hot.accept();
  hotHostsBy(import.meta.hot, '.bubble[data-mid]', ChatBubbles, {remake: '.chat.active', once: ['attachContainerListeners', 'constructPeerHelpers']});
}
