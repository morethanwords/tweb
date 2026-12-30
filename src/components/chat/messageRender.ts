import type LazyLoadQueue from '@components/lazyLoadQueue';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';
import {formatDate, formatFullSentTimeRaw, formatTime, isSameDay} from '@helpers/date';
import {getFullDate} from '@helpers/date/getFullDate';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import {Middleware} from '@helpers/middleware';
import formatNumber from '@helpers/number/formatNumber';
import {AvailableEffect, Message, MessageReplyHeader} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import I18n, {i18n, _i18n, LangPackKey} from '@lib/langPack';
import apiManagerProxy from '@lib/apiManagerProxy';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import rootScope from '@lib/rootScope';
import Icon from '@components/icon';
import {createPeerTitleElement} from '@components/peerTitle';
import wrapReply from '@components/wrappers/reply';
import Chat from '@components/chat/chat';
import {ChatType, isHistoryMessage, translatesMessage} from './chatType';
import RepliesElement from '@components/chat/replies';
import ChatBubbles from '@components/chat/bubbles';
import getFwdFromName from '@appManagers/utils/messages/getFwdFromName';
import deferredPromise from '@helpers/cancellablePromise';
import wrapSticker from '@components/wrappers/sticker';
import cancelEvent from '@helpers/dom/cancelEvent';
import getStickerEffectThumb from '@appManagers/utils/stickers/getStickerEffectThumb';
import wrapStickerAnimation from '@components/wrappers/stickerAnimation';
import Scrollable from '@components/scrollable';
import appDownloadManager from '@lib/appDownloadManager';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import numberThousandSplitter, {numberThousandSplitterForStars} from '@helpers/number/numberThousandSplitter';
import {getBubbleTime, makeTime} from '@components/chat/utils';
import {useAppConfig} from '@stores/appState';
import {formatNanoton, NANOTON_DECIMALS} from '@helpers/nanoton';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {isWidgetRenderingEnabled} from '@lib/widgetSandbox/payload';
import withTimeout from '@helpers/schedulers/withTimeout';
import noop from '@helpers/noop';
import getGroupedText from '@appManagers/utils/messages/getGroupedText';
import {NULL_PEER_ID} from '@appManagers/constants';

const NBSP = '&nbsp;';

const DAY = 86400;
const SCHEDULE_REPEAT_MAP: {period: number, key: LangPackKey, args?: any[]}[] = [
  {period: DAY, key: 'Schedule.Repeated.Daily'},
  {period: 7 * DAY, key: 'Schedule.Repeated.Weekly'},
  {period: 14 * DAY, key: 'Schedule.Repeated.Biweekly'},
  {period: 30 * DAY, key: 'Schedule.Repeated.Monthly'},
  {period: 91 * DAY, key: 'Schedule.Repeated.EveryMonth', args: [3]},
  {period: 182 * DAY, key: 'Schedule.Repeated.EveryMonth', args: [6]},
  {period: 365 * DAY, key: 'Schedule.Repeated.Yearly'}
];

const makeScheduleRepeatPeriod = (period: number) => {
  const entry = SCHEDULE_REPEAT_MAP.find((e) => e.period >= period) ?? SCHEDULE_REPEAT_MAP[SCHEDULE_REPEAT_MAP.length - 1];
  const span = document.createElement('span');
  span.classList.add('time-repeat', 'time-part');
  span.append(i18n(entry.key, entry.args));
  return span;
};

const makeTimeBadge = (className: string, key: LangPackKey) => {
  const badge = document.createElement('i');
  badge.classList.add(className, 'time-part');
  _i18n(badge, key);
  return badge;
};

const makeEdited = () => makeTimeBadge('time-edited', 'EditedMessage');

const makeImported = () => makeTimeBadge('time-imported', 'ImportedMessage');

const makeUpdated = () => makeTimeBadge('time-edited', 'Ephemeral.Updated');

const makeEditedTime = (sentDate: Date, editDate: Date) => {
  const timeEl = formatTime(editDate);
  const now = new Date();
  if(isSameDay(sentDate, now) && isSameDay(editDate, now)) {
    return i18n('EditedMessage.At', [timeEl]);
  }

  const dateEl = formatDate(editDate, {shortMonth: true});
  return i18n('EditedMessage.On', [dateEl, timeEl]);
};

const makeEffect = (props: {
  onlyElement: true
} | {
  onlyElement?: false,
  docId: DocId,
  middleware?: Middleware,
  loadPromises?: Promise<any>[]
}) => {
  const managers = bindManagersToSession(rootScope.managers);
  const span = document.createElement('span');
  span.classList.add('time-effect');
  if(props.onlyElement) {
    return span;
  }

  const deferred = deferredPromise<void>();

  span.dataset.effectId = '' + props.docId;

  managers.acknowledged.appReactionsManager.getAvailableEffect(props.docId)
  .then(async(result) => {
    if(!result.cached) {
      deferred.resolve();
    }

    const availableEffect = await result.result;
    if(!availableEffect) {
      deferred.resolve();
      return;
    }

    const loadPromises: Promise<any>[] = [];
    if(availableEffect.static_icon_id) {
      wrapSticker({
        doc: await managers.appDocsManager.getDoc(availableEffect.static_icon_id),
        div: span,
        middleware: props.middleware,
        loadPromises,
        width: 12,
        height: 12
      });
    }

    Promise.all(loadPromises).then(async() => {
      if(result.cached) {
        deferred.resolve();
      }

      const {doc, thumb} = await getDocForEffect(availableEffect);
      appDownloadManager.downloadMedia({
        media: doc,
        thumb
      });
    });
  });

  props.loadPromises?.push(deferred);

  return span;
};

const getDocForEffect = async(availableEffect: AvailableEffect) => {
  const isPremiumEffect = !availableEffect.effect_animation_id;
  const doc = await rootScope.managers.appDocsManager.getDoc(availableEffect.effect_animation_id || availableEffect.effect_sticker_id);
  return {isPremiumEffect, doc, thumb: getStickerEffectThumb(doc)};
};

export const fireMessageEffect = ({e, isOut, element, middleware, scrollable, effectId}: {
  e?: Event,
  isOut?: boolean,
  element: HTMLElement,
  middleware: Middleware,
  scrollable?: Scrollable,
  effectId: DocId
}) => {
  if(element.dataset.playing) {
    e && cancelEvent(e);
    return;
  }

  element.dataset.playing = '1';
  const release = () => {
    delete element.dataset.playing;
  };

  rootScope.managers.appReactionsManager.getAvailableEffect(effectId).then(async(availableEffect) => {
    if(!availableEffect) {
      release();
      return;
    }

    const {doc, thumb: fullThumb} = await getDocForEffect(availableEffect);
    if(!middleware()) {
      release();
      return;
    }

    const isOnRight = !!isOut !== I18n.getIsRTL();
    const {animationDiv, stickerPromise} = wrapStickerAnimation({
      doc,
      middleware,
      side: isOnRight ? 'right' : 'left',
      size: 240,
      target: element,
      play: true,
      scrollable,
      fullThumb: getStickerEffectThumb(doc),
      addOffsetX: 40,
      onUnmount: release
    });

    // * onUnmount is not called when the animation never loaded
    stickerPromise.catch(release);

    if(isOut !== undefined && !isOnRight) {
      animationDiv.classList.add('reflect-x');
    }
  }).catch((err) => {
    // * a failed load must not leave the effect unplayable
    release();
    console.error('message effect failed', err);
  });

  e && cancelEvent(e);
};

export const fireMessageEffectByBubble = ({timeEffect, bubble, e, scrollable}: {
  timeEffect: HTMLElement,
  bubble: HTMLElement,
  e?: Event,
  scrollable?: Scrollable
}) => {
  const middleware = bubble.middlewareHelper?.get();
  if(!middleware) return;
  const effectId = timeEffect.dataset.effectId as DocId;
  return fireMessageEffect({
    element: timeEffect,
    isOut: bubble.classList.contains('is-out'),
    e,
    scrollable,
    effectId,
    middleware
  });
};

// * the refreshes of a bubble's reply quote asked for: the one put in is the one asked for last, whichever comes first
const replyRefreshes: WeakMap<HTMLElement, number> = new WeakMap();

// * how long a quote made anew waits to show all of itself before it is put in: the one shown stays till then
const REPLY_SWAP_TIMEOUT = 3000;

type ReplySource = {
  replyTo: MessageReplyHeader,
  original: ReturnType<typeof apiManagerProxy.getMessageByPeer>,
  // * the caption of its album, which a quote of any of the album's messages shows, whichever of them holds it
  // * (`wrapMessageForReply`)
  caption?: Message.message
};
const replySources: WeakMap<HTMLElement, ReplySource> = new WeakMap();
// * what a quote does not show, and a download of the same message renews anyway: the references of its files
const REPLY_SOURCE_RENEWED_KEYS = new Set<string>(['file_reference']);
// * and the dates of the message, of its forward header and of its files, in the clock of the moment
// * (`getServerTimeOffset`); a date anywhere else, such as one its text shows (`messageEntityFormattedDate`), counts
const REPLY_SOURCE_DATE_KEYS = new Set<string>(['date', 'edit_date', 'saved_date']);
const REPLY_SOURCE_DATED_TYPES = new Set<string>(['message', 'messageService', 'messageFwdHeader', 'photo', 'document']);
// * and of the message replied to itself: its counters (a post is downloaded anew for its comments', `RepliesElement`)
// * and its flags
const REPLY_SOURCE_COUNTER_KEYS = new Set<string>(['views', 'forwards', 'replies', 'reactions', 'pFlags']);

function getReplySourceKey(source: ReplySource) {
  const {caption} = source;
  try {
    return JSON.stringify({
      ...source,
      caption: caption && [caption.message, caption.totalEntities]
    }, function(this: any, key: string, value: any) {
      if(
        REPLY_SOURCE_RENEWED_KEYS.has(key) ||
        (REPLY_SOURCE_DATE_KEYS.has(key) && REPLY_SOURCE_DATED_TYPES.has(this?._)) ||
        (this === source.original && REPLY_SOURCE_COUNTER_KEYS.has(key))
      ) return;
      return value;
    });
  } catch(err) {}
}

function isSameReplySource(shown: ReplySource | undefined, source: ReplySource) {
  if(!shown) return false;
  if(shown.replyTo === source.replyTo && shown.original === source.original && shown.caption === source.caption) {
    return true;
  }

  // The mirror creates a fresh message object on save, so compare reply content when references differ.
  const key = getReplySourceKey(source);
  return key !== undefined && key === getReplySourceKey(shown);
}

export namespace MessageRender {
  export const getTimeParts = (options: {
    chatType: ChatType,
    message: Message.message | Message.messageService,
    isOut: boolean
  }) => {
    const {chatType, message} = options;
    const isMessage = !('action' in message);
    const includeDate = message.peerId === rootScope.myId && (!options.isOut);

    const messageTime = getBubbleTime(message, chatType);
    const fwdFrom = isMessage ? message.fwd_from : undefined;
    const fwdTime = includeDate && fwdFrom && (fwdFrom.saved_date || fwdFrom.date);
    const date = messageTime === undefined ? undefined : new Date((fwdTime || messageTime) * 1000);

    const editDate = isMessage ? (message as Message.message).edit_date : undefined;
    const editedPrimary = isMessage &&
      !!useAppConfig().message_primary_edited_date &&
      !!editDate &&
      chatType !== ChatType.Scheduled &&
      !(message as Message.message).pFlags.edit_hide &&
      !(includeDate && !!fwdFrom);

    return {includeDate, date, messageTime, fwdFrom, editDate, editedPrimary};
  };

  export const makeTimeEffect = (docId: DocId, middleware: Middleware, loadPromises?: Promise<any>[]) => {
    return makeEffect({docId, middleware, loadPromises});
  };

  export const makeTimeOf = ({date, includeDate, editDate, editedPrimary}: ReturnType<typeof getTimeParts>) => {
    if(!date) return '';
    return editedPrimary && editDate ?
      makeEditedTime(date, new Date(editDate * 1000)) :
      makeTime(date, includeDate);
  };

  export const makePostViews = (views: number) => {
    const postViewsSpan = document.createElement('span');
    postViewsSpan.classList.add('post-views');
    postViewsSpan.textContent = formatNumber(views, 1);
    return postViewsSpan;
  };

  // Widgets outside chat history cannot query the bot even if `can_query` is set.
  export const makeWidgetNetworkMarker = (chatType: ChatType, message: Message.message | Message.messageService) => {
    if(message._ !== 'message') {
      return;
    }

    const messageMedia = message.media;
    if(
      messageMedia?._ !== 'messageMediaWidget' ||
      !messageMedia.pFlags.can_query ||
      !isHistoryMessage(chatType, message) ||
      !isWidgetRenderingEnabled()
    ) {
      return;
    }

    const marker = Icon('web_filled', 'time-icon', 'time-part', 'time-widget-network');
    const explanation = I18n.format('Widget.NetworkMarker', true);
    marker.removeAttribute('aria-hidden');
    marker.setAttribute('role', 'img');
    marker.setAttribute('aria-label', explanation);
    return marker;
  };

  export type TimeInner = HTMLDivElement & {updateViewsTooltip?: (views: number, forwards?: number) => void};

  export const setTime = (options: {
    chat: Chat,
    chatType: ChatType,
    message: Message.message | Message.messageService,
    groupedMessagesCount?: number,
    reactionsMessage?: Message.message | Message.messageService,
    isOut: boolean,
    middleware: Middleware,
    loadPromises?: Promise<any>[]
  }) => {
    const {chatType, message, groupedMessagesCount} = options;
    const isMessage = !('action' in message);
    const timeParts = getTimeParts(options);
    const {fwdFrom, editedPrimary} = timeParts;
    const args: (HTMLElement | string)[] = [];

    let editedSpan: HTMLElement | undefined,
      importedSpan: HTMLElement | undefined,
      effectSpan: HTMLElement | undefined;

    const time = makeTimeOf(timeParts);

    let title = timeParts.messageTime === undefined ? '' : getFullDate(new Date(timeParts.messageTime * 1000));
    if(isMessage) {
      title += (message.edit_date && !message.pFlags.edit_hide ? `\nEdited: ${getFullDate(new Date(message.edit_date * 1000))}` : '') +
        (fwdFrom ? `\nOriginal: ${getFullDate(new Date(fwdFrom.date * 1000))}` : '');
      if(fwdFrom?.pFlags?.imported) {
        title = I18n.format('ImportedInfo', true) + '\n\n' + title;
      }

      const messageMedia = message.media;
      if(messageMedia?._ === 'messageMediaDice' && messageMedia.game_outcome) {
        const span = document.createElement('span');
        span.classList.add('time-dice');
        span.textContent = formatNanoton(messageMedia.game_outcome.stake_ton_amount, NANOTON_DECIMALS);

        const icon = Icon('gram_filled', 'time-icon', 'time-part');

        args.push(span, icon);
      }

      const marker = makeWidgetNetworkMarker(chatType, message);
      if(marker) {
        args.push(marker);
        title += '\n' + marker.getAttribute('aria-label');
      }

      if(message.views) {
        const postViewsSpan = makePostViews(message.views);

        const channelViews = Icon('channelviews_filled', 'time-icon', 'time-part', 'time-icon-views');

        args.push(postViewsSpan, channelViews);
      }

      const postAuthor = options.chat.getPostAuthor(message);
      if(postAuthor) {
        const span = document.createElement('span');
        span.classList.add('time-post-author');
        setInnerHTML(span, wrapEmojiText(postAuthor));
        span.insertAdjacentHTML('beforeend', '<span class="time-post-author-comma">,' + NBSP + '</span>');
        args.push(span);
      }

      if(message.via_business_bot_id) {
        const bot = apiManagerProxy.getUser(message.via_business_bot_id as UserId);
        const botName = [bot?.first_name, bot?.last_name].filter(Boolean).join(' ') || bot?.username || 'Bot';
        const span = document.createElement('span');
        span.classList.add('time-post-author', 'time-business-bot');
        span.title = I18n.format('ChatAutomation.ViaBotTooltip', true);
        span.append(wrapEmojiText(botName));
        span.insertAdjacentHTML('beforeend', '<span class="time-post-author-comma">,' + NBSP + '</span>');
        args.push(span);
      }

      if(isAnchoredEphemeralMessage(message)) {
        args.unshift(editedSpan = makeUpdated());
      } else if(!editedPrimary && message.edit_date && chatType !== ChatType.Scheduled && !message.pFlags.edit_hide) {
        args.unshift(editedSpan = makeEdited());
      }

      if(fwdFrom?.pFlags?.imported) {
        args.unshift(importedSpan = makeImported());
      }

      if(chatType !== ChatType.Pinned && message.pFlags.pinned) {
        const i = Icon('pinnedchat_filled', 'time-icon', 'time-pinned', 'time-part');
        args.unshift(i);
      }

      if(message.effect && !(options.chat?.isBubbleless && !options.isOut)) {
        effectSpan = makeEffect({onlyElement: true});
        args.push(effectSpan);
      }

      if(message.paid_message_stars && options.chat.isAnyGroup) {
        const inlineStars = document.createElement('span');
        inlineStars.classList.add('inline-stars', 'bubble-meta-inline-stars');
        inlineStars.append(
          numberThousandSplitterForStars(+message.paid_message_stars * Math.max(groupedMessagesCount || 0, 1)),
          Icon('star', 'inline-stars-icon')
        );
        args.push(inlineStars)
      }
    }

    const repeatPeriod = isMessage ? message.schedule_repeat_period : undefined;
    const effectId = isMessage ? message.effect : undefined;
    let repeatSpan: HTMLElement | undefined;
    if(repeatPeriod) {
      repeatSpan = makeScheduleRepeatPeriod(repeatPeriod);
      args.push(repeatSpan);
    }

    if(time) {
      args.push(time);
    }

    const timeSpan = document.createElement('span');
    timeSpan.classList.add('time');
    timeSpan.append(...args);

    const inner = document.createElement('div') as TimeInner;
    inner.classList.add('time-inner');
    if(!timeParts.date) title = title.trimStart();
    if(isMessage && message.views) {
      let forwards = message.forwards;
      inner.updateViewsTooltip = (views, count) => {
        forwards = count ?? forwards;
        const shares = forwards ? '\n' + I18n.format('SharesTooltip', true, [numberThousandSplitter(forwards)]) : '';
        inner.title = title + '\n' + I18n.format('ViewsTooltip', true, [numberThousandSplitter(views)]) + shares;
      };
      inner.updateViewsTooltip(message.views);
    } else if(title) inner.title = title;

    let clonedArgs = args;
    if(editedSpan) {
      clonedArgs[clonedArgs.indexOf(editedSpan)] = isAnchoredEphemeralMessage(message) ?
        makeUpdated() :
        makeEdited();
    }
    if(importedSpan) {
      clonedArgs[clonedArgs.indexOf(importedSpan)] = makeImported();
    }
    if(repeatSpan && repeatPeriod) {
      clonedArgs[clonedArgs.indexOf(repeatSpan)] = makeScheduleRepeatPeriod(repeatPeriod);
    }
    if(effectSpan && effectId) {
      clonedArgs[clonedArgs.indexOf(effectSpan)] = makeTimeEffect(effectId, options.middleware, options.loadPromises);
    }
    clonedArgs = clonedArgs.map((a) => {
      return a instanceof HTMLElement &&
        !a.classList.contains('i18n') &&
        !a.classList.contains('reactions') &&
        !a.classList.contains('time-effect') ?
          a.cloneNode(true) as HTMLElement :
          a;
    });
    if(time) {
      clonedArgs[clonedArgs.length - 1] = makeTimeOf(timeParts);
    }
    inner.append(...clonedArgs);

    timeSpan.append(inner);

    return timeSpan;
  };

  export const renderReplies = ({bubble, bubbleContainer, message, messageDiv, loadPromises, lazyLoadQueue, middleware}: {
    bubble: HTMLElement,
    bubbleContainer: HTMLElement,
    message: Message.message,
    messageDiv: HTMLElement,
    loadPromises?: Promise<any>[],
    lazyLoadQueue?: LazyLoadQueue,
    middleware: Middleware
  }) => {
    const isFooter = !bubble.classList.contains('sticker') &&
      !bubble.classList.contains('emoji-big') &&
      !bubble.classList.contains('round') &&
      !bubble.classList.contains('is-unsupported');
    const repliesFooter = RepliesElement.create();
    repliesFooter.message = message;
    repliesFooter.type = isFooter ? 'footer' : 'beside';
    if(loadPromises) repliesFooter.loadPromises = loadPromises;
    if(lazyLoadQueue) repliesFooter.lazyLoadQueue = lazyLoadQueue;
    repliesFooter.middlewareHelper = middleware.create();
    repliesFooter.init();
    bubbleContainer.append(repliesFooter);
    return isFooter;
  };

  export const setReply = async({chat, bubble, bubbleContainer, message, logId, appendCallback, middleware, lazyLoadQueue, needUpdate, isStandaloneMedia, isOut, fromUpdate, loadPromises, swap = (callback) => callback()}: {
    chat: Chat,
    bubble: HTMLElement,
    bubbleContainer?: HTMLElement,
    message: Message.message,
    logId?: string | number,
    appendCallback?: (container: HTMLElement) => void,
    middleware: Middleware,
    lazyLoadQueue: LazyLoadQueue,
    needUpdate: ChatBubbles['needUpdate'],
    isStandaloneMedia: boolean,
    isOut: boolean,
    fromUpdate?: boolean,
    loadPromises?: Promise<any>[],
    swap?: (callback: () => void) => void
  }) => {
    const managers = bindManagersToSession(rootScope.managers);
    const isReplacing = !bubbleContainer;
    const containerEl = bubbleContainer ?? bubble.querySelector<HTMLElement>('.bubble-content');

    const currentReplyDiv = isReplacing ? containerEl?.querySelector<HTMLElement>('.reply') ?? null : null;
    const refresh = (replyRefreshes.get(bubble) ?? 0) + 1;
    if(currentReplyDiv) replyRefreshes.set(bubble, refresh);
    const replyTo = message.reply_to;
    if(!replyTo) {
      currentReplyDiv?.remove();
      bubble.classList.remove('is-reply');
      return;
    }

    const isStoryReply = replyTo._ === 'messageReplyStoryHeader';

    const replyToPeerId = isStoryReply ?
      getPeerId(replyTo.peer) :
      (
        replyTo.reply_to_peer_id ?
          getPeerId(replyTo.reply_to_peer_id) :
          message.peerId!
      );

    const originalMessage = !isStoryReply && message.reply_to_mid !== undefined ?
      apiManagerProxy.getMessageByPeerOrScheduled(replyToPeerId, message.reply_to_mid, replyTo.pFlags.reply_to_scheduled) :
      undefined;
    const groupedId = (originalMessage as Message.message)?.grouped_id;
    const source: ReplySource = {
      replyTo,
      original: originalMessage || undefined,
      caption: groupedId ? getGroupedText(apiManagerProxy.getMessagesByGroupedId(groupedId)) : undefined
    };
    // * a refresh with nothing new to show leaves the quote shown as it is, rather than shown changing into itself: the
    // * message replied to, downloaded anew, says the same
    if(fromUpdate && currentReplyDiv && !isStoryReply && isSameReplySource(replySources.get(currentReplyDiv), source)) {
      return currentReplyDiv;
    }

    const originalStory = isStoryReply ? await managers.acknowledged.appStoriesManager.getStoryById(replyToPeerId, replyTo.story_id) : undefined;
    let originalPeerTitle: string | HTMLElement | DocumentFragment;
    // * what the quote waits for to show all of itself before it goes in place of the one shown
    const replyLoadPromises: Promise<any>[] = [];
    // * its names come after an await, and a quote taller than its least height grows a line when they do: a quote put
    // * in with the bubble is waited for by the bubble's render, one put in place of the one shown waits for them itself
    const titleLoadPromises = currentReplyDiv ? replyLoadPromises : loadPromises;

    let isReplyFromAnotherPeer = false;
    let titlePeerId: PeerId | undefined, setColorPeerId: PeerId | undefined, forUpdate: typeof needUpdate[0];

    if(!fromUpdate) {
      if(isStoryReply) {
        needUpdate.push(forUpdate = {replyToPeerId, replyStoryId: replyTo.story_id, mid: message.mid!, peerId: message.peerId!, logId});
      } else {
        needUpdate.push(forUpdate = {replyToPeerId, replyMid: message.reply_to_mid, mid: message.mid!, peerId: message.peerId!, logId});
      }

      middleware.onClean(() => {
        indexOfAndSplice(needUpdate, forUpdate);
      });
    }

    if(isStoryReply) {
      if(!originalStory?.cached) {
        managers.appMessagesManager.fetchMessageReplyTo(message);
        originalPeerTitle = i18n('Loading');
      } else {
        titlePeerId = replyToPeerId;
        originalPeerTitle = createPeerTitleElement({
          peerId: titlePeerId,
          dialog: false,
          onlyFirstName: false,
          plainText: false
        }, titleLoadPromises);
      }
    } else if(!originalMessage) {
      if(replyTo.reply_from) {
        isReplyFromAnotherPeer = true;
        const titlePeer = replyTo.reply_from.from_id || replyTo.reply_to_peer_id;
        titlePeerId = titlePeer ? getPeerId(titlePeer) : NULL_PEER_ID;
        originalPeerTitle = createPeerTitleElement({
          peerId: titlePeerId || undefined,
          dialog: false,
          onlyFirstName: false,
          plainText: false,
          fromName: getFwdFromName(replyTo.reply_from)
        }, titleLoadPromises);
      } else if(replyTo.reply_to_msg_deleted) {
        originalPeerTitle = i18n('DeletedMessage');
      } else {
        managers.appMessagesManager.fetchMessageReplyTo(message);

        originalPeerTitle = i18n('Loading');
      }
    } else {
      isReplyFromAnotherPeer = !!replyTo.reply_from;
      const originalMessageFwdFromId = (originalMessage as Message.message).fwdFromId;
      titlePeerId = message.fwdFromId && message.fwdFromId === originalMessageFwdFromId ?
        message.fwdFromId :
        originalMessageFwdFromId || originalMessage.fromId;
      setColorPeerId = message.fwdFromId && message.fwdFromId === originalMessageFwdFromId ?
        undefined :
        originalMessage.fromId;
      const originalFwdFrom = (originalMessage as Message.message).fwd_from;
      originalPeerTitle = createPeerTitleElement({
        peerId: titlePeerId,
        dialog: false,
        onlyFirstName: false,
        plainText: false,
        fromName: !titlePeerId && originalFwdFrom ? getFwdFromName(originalFwdFrom) : undefined
      }, titleLoadPromises);
    }

    if(!isStoryReply && replyTo.reply_from) {
      const fragment = document.createDocumentFragment();
      let icon: HTMLElement;
      if(replyTo.reply_from.channel_post) {
        fragment.append(icon = Icon('newchannel_filled', 'with-margin'), originalPeerTitle);
      } else if(replyTo.reply_to_peer_id) {
        const groupPeerTitle = createPeerTitleElement({
          peerId: getPeerId(replyTo.reply_to_peer_id),
          dialog: false,
          onlyFirstName: false,
          plainText: false
        }, titleLoadPromises);

        fragment.append(originalPeerTitle, ' ', icon = Icon('group_filled'), ' ', groupPeerTitle);
      } else {
        fragment.append(icon = Icon('newprivate_filled', 'with-margin'), originalPeerTitle);
      }

      if(icon) {
        icon.classList.add('inline-icon', 'reply-title-icon');
        originalPeerTitle = fragment;
      }
    }

    const isStoryExpired = isStoryReply && !!originalStory?.cached && !(await originalStory.result);
    const {container, fillPromise} = wrapReply({
      title: originalPeerTitle,
      animationGroup: chat.animationGroup,
      message: originalMessage || (isReplyFromAnotherPeer ? {
        _: 'message',
        pFlags: {},
        id: 0,
        date: 0,
        message: '',
        peer_id: (replyTo as MessageReplyHeader.messageReplyHeader).reply_to_peer_id || message.peer_id,
        media: (replyTo as MessageReplyHeader.messageReplyHeader).reply_media
      } : undefined),
      isStoryExpired,
      storyItem: originalStory?.cached ? await originalStory.result : undefined,
      setColorPeerId: setColorPeerId || titlePeerId,
      textColor: 'primary-text-color',
      isQuote: !isStoryReply ? replyTo.pFlags.quote : undefined,
      middleware,
      lazyLoadQueue,
      replyHeader: replyTo,
      useHighlightingColor: isStandaloneMedia,
      colorAsOut: isOut,
      canTranslate: !!originalMessage && !isReplyFromAnotherPeer &&
        translatesMessage(chat.type, originalMessage as Message.message),
      loadPromises: replyLoadPromises
    });
    replySources.set(container, source);

    await fillPromise;
    if(currentReplyDiv) {
      // * put in once it shows all of itself: its text comes after its custom emoji (`TranslatableMessage`), and a bubble
      // * measured around a quote with no text yet is shown changing to a size it does not end at (`bubbleTransitions`)
      await withTimeout(Promise.all(replyLoadPromises).catch(noop), REPLY_SWAP_TIMEOUT);
      if(!middleware()) return;
      swap(() => {
        // * the quote shown by then: another refresh, asked for earlier, put in its own in place of the one this one
        // * started from; one asked for later puts in its own
        if(replyRefreshes.get(bubble) !== refresh) return;
        const shown = containerEl?.querySelector<HTMLElement>('.reply') ?? currentReplyDiv;
        const saveClassNames = ['floating-part', 'mb-shorter'];
        const classList = shown.classList;
        saveClassNames.forEach((className) => {
          if(classList.contains(className)) {
            container.classList.add(className);
          }
        });
        shown.replaceWith(container);
        bubble.classList.add('is-reply');
      });
    } else {
      appendCallback?.(container);
      bubble.classList.add('is-reply');
    }

    return container;
  };
}
