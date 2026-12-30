import {formatTime, isSameDay, ONE_DAY} from '@helpers/date';
import htmlToSpan from '@helpers/dom/htmlToSpan';
import setInnerHTML, {setDirection} from '@helpers/dom/setInnerHTML';
import {wrapCallDuration} from '@components/wrappers/wrapDuration';
import paymentsWrapCurrencyAmount from '@helpers/paymentsWrapCurrencyAmount';
import wrapStarsAmount from '@components/wrappers/starsAmount';
import {absNanos, formatFiat} from '@components/wallet/format';
import {getWalletFiatRate, loadWalletFiatRate, WalletFiatRate} from '@components/wallet/fiat';
import {formatTransferGrams, wrapGramTransferCompactText} from '@components/wallet/transferText';
import {ForumTopic, Message, MessageAction, MessageEntity, MessageMedia, MessageReplyHeader, StarGift, TextWithEntities} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import I18n, {FormatterArgument, FormatterArguments, i18n, join, langPack, LangPackKey, UNSUPPORTED_LANG_PACK_KEY, _i18n} from '@lib/langPack';
import {GENERAL_TOPIC_ID, NULL_PEER_ID, SERVICE_PEER_ID} from '@appManagers/constants';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapPlainText from '@lib/richTextProcessor/wrapPlainText';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import rootScope from '@lib/rootScope';
import isMessageRestricted from '@appManagers/utils/messages/isMessageRestricted';
import isOwnMessage from '@appManagers/utils/messages/isOwnMessage';
import topicAvatar from '@components/topicAvatar';
import {wrapCustomEmojiAwaited} from '@components/wrappers/customEmoji';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import wrapJoinVoiceChatAnchor from '@components/wrappers/joinVoiceChatAnchor';
import {getConferenceCallLangKey, getConferenceCallState} from '@lib/calls/helpers/conferenceCallAction';
import {WrapMessageActionTextOptions} from '@components/wrappers/messageActionTextNew';
import wrapMessageForReply, {WrapMessageForReplyOptions} from '@components/wrappers/messageForReply';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import shouldDisplayGiftCodeAsGift from '@helpers/shouldDisplayGiftCodeAsGift';
import apiManagerProxy from '@lib/apiManagerProxy';
import Icon from '@components/icon';
import {getPriceChangedActionMessageLangParams, getStarGiftActionLangParams} from '@lib/lang';
import {getCollectibleName} from '@appManagers/utils/gifts/getCollectibleName';
import {truncateTextWithEntities} from '@lib/richTextProcessor/truncateTextWithEntities';
import getCommunityServiceMessageKey, {
  getCommunityServiceTitle
} from '@components/wrappers/getCommunityServiceMessageKey';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import sanitizeDappName from '@lib/wallet/dappName';
import {getServerTime} from '@stores/serverTime';

function getPinnedMediaKey(media: MessageMedia): LangPackKey | undefined {
  if(media._ === 'messageMediaPhoto') return 'ActionPinnedPhoto';
  if(media._ === 'messageMediaContact') return 'ActionPinnedContact';
  if(media._ === 'messageMediaGeo' || media._ === 'messageMediaVenue') return 'ActionPinnedGeo';
  if(media._ === 'messageMediaGeoLive') return 'ActionPinnedGeoLive';
  if(media._ !== 'messageMediaDocument' || media.ttl_seconds) return;

  const type = media.document?._ === 'document' ? media.document.type : undefined;
  if(type === 'round' || media.pFlags.round) return 'ActionPinnedRound';
  if(type === 'voice' || media.pFlags.voice) return 'ActionPinnedVoice';
  if(type === 'gif') return 'ActionPinnedGif';
  if(type === 'sticker') return 'ActionPinnedSticker';
  if(type === 'audio') return 'ActionPinnedMusic';
  if(type === 'video' || media.pFlags.video) return 'ActionPinnedVideo';
  return 'ActionPinnedFile';
}

async function wrapLinkToMessage(options: WrapMessageForReplyOptions & {labelInTranslation?: boolean}) {
  const wrapped = options.labelInTranslation ? '' : await wrapMessageForReply(options);

  if(options.plain) {
    return wrapped;
  }

  const a = document.createElement('i');
  a.dataset.savedFrom = (options.message as Message.message).peerId + '_' + (options.message as Message.message).mid;
  a.append(wrapped);
  setDirection(a);
  return a;
}

function wrapSomeText(text: string, plain?: boolean, entities?: MessageEntity[]) {
  return plain ? wrapPlainText(text, entities) : htmlToSpan(wrapEmojiText(text, false, entities));
}

function joinTexts(texts: (string | HTMLElement)[], params: {
  delimiter: string,
  wrap?: (text: string | HTMLElement) => string | HTMLElement,
  prepend?: string,
  append?: string
}) {
  const {delimiter, prepend, append} = params
  // * not a fragment: the text is built from it again when the language changes, and a fragment is empty by then
  const container = document.createElement('span')
  let first = true
  for(const it of texts) {
    if(first) {
      first = false
    } else {
      container.append(delimiter)
    }

    if(prepend) {
      container.append(prepend)
    }
    if(params.wrap) {
      container.append(params.wrap(it));
    } else {
      container.append(it);
    }
    if(append) {
      container.append(append)
    }
  }
  return container
}

const TODO_JOIN_OPTIONS: Parameters<typeof joinTexts>[1] = {
  delimiter: ', ',
  prepend: '"',
  append: '"',
  wrap: el => {
    const b = document.createElement('b');
    b.append(el);
    return b;
  }
};

const MAX_ANSWER_TEXT_LENGTH = 20;

type WrapTopicIconOptions = {
  topic?: Pick<ForumTopic.forumTopic, 'icon_color' | 'icon_emoji_id' | 'title' | 'id'>,
  plain?: boolean
} & WrapSomethingOptions;

const UNSUPPORTED_ACTIONS = new Set<string>(['messageActionGramTransfer', 'messageActionWalletTonConnectRequest', 'messageActionStarGiftOnchainOffer']);

export async function wrapTopicIcon(options: WrapTopicIconOptions & {plain: true}): Promise<string>;
export async function wrapTopicIcon(options: WrapTopicIconOptions & {plain?: false}): Promise<HTMLElement | DocumentFragment>;
export async function wrapTopicIcon(options: WrapTopicIconOptions): Promise<string | HTMLElement | DocumentFragment>;

export async function wrapTopicIcon(options: WrapTopicIconOptions): Promise<string | HTMLElement | DocumentFragment> {
  const topic = options.topic;

  let iconEmojiId = topic?.icon_emoji_id;
  if(topic?.id === GENERAL_TOPIC_ID) {
    iconEmojiId = '5390854796011906616';
  }

  if(!iconEmojiId) {
    if(options.plain) return '' as any;

    return topicAvatar(topic?.icon_color, topic?.title) as any;
  }

  return options.plain ?
    (options.managers || rootScope.managers).appEmojiManager.getCustomEmojiDocument(iconEmojiId).then((doc) => doc?.stickerEmojiRaw || '') :
    wrapCustomEmojiAwaited({
      ...options,
      docIds: [iconEmojiId]
    }).then((fragment) => {
      fragment.lastElementChild?.classList.add('topic-icon');
      return fragment;
    });
}

function wrapMessageActionTopicIcon(options: WrapMessageActionTextOptions) {
  const action = ((options.message as Message.messageService).action as MessageAction.messageActionTopicCreate);
  return wrapTopicIcon({
    ...options,
    topic: action as any as ForumTopic.forumTopic
  });
}

async function wrapMessageActionTopicIconAndName(options: WrapMessageActionTextOptions) {
  const action = ((options.message as Message.messageService).action as MessageAction.messageActionTopicCreate);
  const span = document.createElement('span');
  span.classList.add('topic-name');
  span.append(await wrapMessageActionTopicIcon(options), wrapSomeText(action.title, options.plain));
  return span;
}

export function wrapMessageGiveawayResults(action: MessageAction.messageActionGiveawayResults | MessageMedia.messageMediaGiveawayResults, plain?: boolean) {
  let langPackKey: LangPackKey = 'Giveaway.Results';
  let args: FormatterArguments = [action.winners_count];

  const setCombined = (addLangPackKey: LangPackKey, addArgs?: FormatterArguments) => {
    args = [
      plain ?
        I18n.format(langPackKey, true, args as FormatterArguments) :
        i18n(langPackKey, args as FormatterArguments)
    ];

    langPackKey = 'Giveaway.Results.Combined';
    args.push(
      plain ?
        I18n.format(addLangPackKey, true, addArgs) :
        i18n(addLangPackKey, addArgs)
    );
  };

  if(!action.winners_count) {
    langPackKey = (action as MessageAction.messageActionGiveawayResults).pFlags.stars ? 'Giveaway.Results.NoWinners.Stars' : 'Giveaway.Results.NoWinners';
    args = [action.unclaimed_count];
  } else if(action.unclaimed_count) {
    setCombined('Giveaway.Results.Unclaimed', [action.unclaimed_count]);
  }

  return {langPackKey, args};
}

export default async function wrapMessageActionTextNewUnsafe(options: WrapMessageActionTextOptions) {
  const {message, noLinks} = options;
  const plain = !!options.plain;
  const element = plain ? undefined : document.createElement('span');
  if(!('action' in message) || !message.action) {
    return element ?? '';
  }

  const action = message.action;

  if(action._ === 'messageActionCustomAction' && action.message) {
    const unsafeMessage = action.message;
    if(!element) {
      return wrapPlainText(unsafeMessage);
    } else {
      setInnerHTML(element, wrapRichText(unsafeMessage, {noLinebreaks: true}));
      return element;
    }
  } else {
    let _: string = action._;
    let langPackKey: LangPackKey | undefined;
    let icon: HTMLElement | undefined;
    let args: Array<FormatterArgument | Promise<FormatterArgument>> | undefined;
    const peerId = message.peerId ?? (message.peer_id ? getPeerId(message.peer_id) : NULL_PEER_ID);
    const fromId = message.fromId ?? (message.from_id ? getPeerId(message.from_id) : peerId);

    // a notification may belong to an account other than the one the tab shows
    const managers = options.managers || bindManagersToSession(rootScope.managers);
    const myId = options.managers ? await options.managers.rootScope.getMyId() : rootScope.myId;

    const getNameDivHTML = (peerId: PeerId, plain: boolean, onlyFirstName?: boolean) => {
      return plain ? getPeerTitle({peerId, plainText: plain, onlyFirstName, managers: options.managers, useManagers: !!options.managers}) : wrapPeerTitle({peerId, link: !noLinks, onlyFirstName});
    };

    const wrapTruncatedText = (text: string, entities: MessageEntity[] | undefined, maxLength: number) => {
      const truncated = truncateTextWithEntities(text, entities || [], maxLength);
      const resultEntities = entities ? truncated.entities : undefined;

      if(plain) {
        return wrapPlainText(truncated.text, resultEntities);
      } else {
        return htmlToSpan(wrapEmojiText(truncated.text, false, resultEntities));
      }
    };

    const getSeveralNameDivHTML = async(peerIds: PeerId[], plain: boolean) => {
      if(peerIds.length === 1) {
        return getNameDivHTML(peerIds[0], plain);
      }

      const joined = join(
        await Promise.all(peerIds.map((peerId) => getNameDivHTML(peerId, plain))),
        false,
        plain
      );

      if(plain) {
        return Array.isArray(joined) ? joined.join('') : joined;
      } else {
        const fragment = document.createElement('span');
        fragment.append(...joined);
        return fragment;
      }
    };

    switch(action._) {
      case 'messageActionPhoneCall': {
        _ += '.' + (action as any).type;

        args = [wrapCallDuration(action.duration || 0, plain)];
        break;
      }

      case 'messageActionGroupCall': {
        _ += '.' + (action as any).type;

        args = [];
        if(!_.endsWith('You') && !message.pFlags.post) {
          args.push(getNameDivHTML(fromId, plain));
        }

        if(action.duration !== undefined) {
          args.push(wrapCallDuration(action.duration, plain));
        } else if(noLinks) {
          args.push('');
        } else {
          args.push(wrapJoinVoiceChatAnchor(message as any));
        }

        break;
      }

      case 'messageActionInviteToGroupCall': {
        const invitedIds = action.users.map((userId) => userId.toPeerId(false));
        const isByMe = fromId === myId;
        const isForMe = !isByMe && invitedIds.length === 1 && invitedIds[0] === myId;

        langPackKey = `Chat.Service.VoiceChatInvitation${isByMe ? 'ByYou' : (isForMe ? 'ForYou' : '')}`;
        args = [];
        if(!isByMe) args.push(getNameDivHTML(fromId, plain));
        if(!isForMe) args.push(getSeveralNameDivHTML(invitedIds, plain));
        args.push(noLinks ? '' : wrapJoinVoiceChatAnchor(message as any));
        break;
      }

      case 'messageActionConferenceCall': {
        langPackKey = getConferenceCallLangKey(
          getConferenceCallState(action),
          !!message.pFlags.out
        );
        args = [];
        break;
      }

      case 'messageActionGroupCallScheduled': {
        const today = new Date();
        const date = new Date(action.schedule_date * 1000);
        const tomorrowDate = new Date(today);
        tomorrowDate.setDate(tomorrowDate.getDate() + 1);

        const isBroadcast = await managers.appPeersManager.isBroadcast(peerId);
        langPackKey = isBroadcast ? 'ChatList.Service.VoiceChatScheduled.Channel' : 'ChatList.Service.VoiceChatScheduled';
        args = [];
        if(!isBroadcast && fromId === myId) {
          langPackKey = (langPackKey + 'You') as LangPackKey;
        } else if(!isBroadcast) {
          args.push(getNameDivHTML(fromId, plain));
        }

        let k: LangPackKey;
        const _args: FormatterArguments = [];
        if(isSameDay(date, today)) {
          k = 'TodayAtFormattedWithToday';
        } else if(isSameDay(date, tomorrowDate)) {
          k = 'Time.TomorrowAt';
        } else {
          k = 'formatDateAtTime';
          _args.push(new I18n.IntlDateElement({
            date,
            options: {
              day: '2-digit',
              month: '2-digit',
              year: '2-digit'
            }
          }).element);
        }

        _args.push(formatTime(date));
        const t = i18n(k, _args);
        args.push(t);

        break;
      }

      case 'messageActionChatCreate': {
        if(fromId === myId) {
          _ += 'You';
        } else {
          args = [getNameDivHTML(fromId, plain)];
        }

        break;
      }

      case 'messageActionGameScore': {
        const fromMe = fromId === myId;
        args = [];
        if(!fromMe) {
          args.push(getNameDivHTML(fromId, plain));
        }
        args.push('' + action.score);

        let gameTitle: string | undefined;
        if(message.reply_to_mid) {
          const gameMessage = await managers.appMessagesManager.getMessageByPeer(peerId, message.reply_to_mid);
          const media = (gameMessage as Message.message)?.media;
          if(media?._ === 'messageMediaGame' && media.game?._ === 'game') {
            gameTitle = media.game.title;
          } else if(!gameMessage) {
            managers.appMessagesManager.fetchMessageReplyTo(message);
          }
        }

        if(gameTitle) {
          if(plain) {
            args.push(wrapSomeText(gameTitle, plain));
          } else {
            const link = document.createElement('i');
            link.classList.add('is-game-link');
            link.dataset.savedFrom = peerId + '_' + message.reply_to_mid;
            link.append(wrapSomeText(gameTitle, false));
            setDirection(link);
            args.push(link);
          }
          langPackKey = fromMe ? 'ActionYouScoredInGame' : 'ActionUserScoredInGame';
        } else {
          langPackKey = fromMe ? 'ActionYouScored' : 'ActionUserScored';
        }
        break;
      }

      case 'messageActionPinMessage': {
        const pinnedMessage = message.reply_to_mid ?
          await managers.appMessagesManager.getMessageByPeer(peerId, message.reply_to_mid) :
          undefined;

        args = [
          getNameDivHTML(fromId, plain)
        ];

        if(!pinnedMessage) {
          langPackKey = 'ActionPinnedNoText';

          if(message.reply_to_mid) {
            managers.appMessagesManager.fetchMessageReplyTo(message);
          }
          break;
        }

        const media = pinnedMessage._ === 'message' && !isMessageRestricted(pinnedMessage) ? pinnedMessage.media : undefined;
        langPackKey = media && getPinnedMediaKey(media);
        if(langPackKey) {
          if(!plain) args.push(wrapLinkToMessage({message: pinnedMessage, labelInTranslation: true}));
        } else {
          const isText = pinnedMessage._ === 'message' && (!pinnedMessage.media || pinnedMessage.media._ === 'messageMediaWebPage');
          args.push(wrapLinkToMessage({
            ...options,
            message: pinnedMessage,
            ...(isText ? {compact: 'pin'} : {text: ''})
          }));
        }

        break;
      }

      case 'messageActionChatJoinedByRequest': {
        const isBroadcast = await managers.appPeersManager.isBroadcast(peerId);
        if(message.pFlags.out) {
          langPackKey = isBroadcast ? 'RequestToJoinChannelApproved' : 'RequestToJoinGroupApproved';
        } else {
          langPackKey = isBroadcast ? 'ChatService.UserJoinedChannelByRequest' : 'ChatService.UserJoinedGroupByRequest';
          args = [getNameDivHTML(fromId, plain)];
        }
        break;
      }

      case 'messageActionGiveawayLaunch': {
        langPackKey = action.stars ? 'BoostingStarsGiveawayJustStarted' : 'BoostingGiveawayJustStarted';
        args = [getNameDivHTML(fromId, plain)];

        if(action.stars) {
          args.unshift(+action.stars);
        }
        break;
      }

      case 'messageActionContactSignUp':
      case 'messageActionChatReturn':
      case 'messageActionChatLeave':
      case 'messageActionChatJoined':
      case 'messageActionChatEditPhoto':
      case 'messageActionChatDeletePhoto':
      case 'messageActionChatEditVideo':
      case 'messageActionChatJoinedByLink':
      case 'messageActionChannelEditVideo':
      case 'messageActionChannelDeletePhoto': {
        args = [getNameDivHTML(fromId, plain)];
        break;
      }

      case 'messageActionSuggestProfilePhoto': {
        const isOutgoing = fromId === myId;
        langPackKey = isOutgoing ?
          'Action.YouSuggestedProfilePhoto' :
          'Action.SuggestedProfilePhoto';
        args = isOutgoing ? [getNameDivHTML(peerId, plain)] : [getNameDivHTML(fromId, plain)];
        break;
      }

      case 'messageActionChannelEditTitle':
      case 'messageActionChatEditTitle': {
        args = [];
        if(action._ === 'messageActionChatEditTitle') {
          args.push(getNameDivHTML(fromId, plain));
        }

        args.push(wrapSomeText(action.title ?? '', plain));
        break;
      }

      case 'messageActionChatDeleteUser':
      case 'messageActionChatAddUsers':
      case 'messageActionChatAddUser': {
        const users = (action as MessageAction.messageActionChatAddUser).users ||
          [(action as MessageAction.messageActionChatDeleteUser).user_id];

        args = [getNameDivHTML(fromId, plain)];

        const peerIds = users.map((userId) => userId.toPeerId(false));
        args.push(getSeveralNameDivHTML(peerIds, plain));
        break;
      }

      case 'messageActionBotAllowed': {
        if(action.pFlags?.attach_menu) {
          langPackKey = 'ActionAttachMenuBotAllowed';
          break;
        } else if(action.pFlags?.from_request) {
          langPackKey = 'ActionBotAllowedRequest';
          break;
        } else if(!action.domain) {
          break;
        }

        const anchorHTML = wrapRichText(action.domain, {
          entities: [{
            _: 'messageEntityUrl',
            length: action.domain.length,
            offset: 0
          }],
          noLinks
        });

        const node = htmlToSpan(anchorHTML);

        args = [node];
        break;
      }

      case 'messageActionPaymentSent': {
        const isRecurringInit = action.pFlags.recurring_init;
        const isRecurringUsed = action.pFlags.recurring_used;
        langPackKey = isRecurringUsed ? 'Chat.Service.PaymentSentRecurringUsedNoTitle' : (isRecurringInit ? 'Chat.Service.PaymentSentRecurringInitNoTitle' : 'Chat.Service.PaymentSent1NoTitle');
        const price = paymentsWrapCurrencyAmount(action.total_amount, action.currency, undefined, undefined, plain);
        args = [price, getNameDivHTML(peerId, plain)];

        if(message.reply_to_mid) {
          const replyTo = message.reply_to as MessageReplyHeader.messageReplyHeader;
          const invoiceMessage = await managers.appMessagesManager.getMessageByPeer(
            replyTo?.reply_to_peer_id ? getPeerId(replyTo.reply_to_peer_id) : peerId,
            message.reply_to_mid
          );

          if(!invoiceMessage) {
            managers.appMessagesManager.fetchMessageReplyTo(message);
          } else {
            langPackKey = isRecurringUsed ? 'Chat.Service.PaymentSentRecurringUsed' : (isRecurringInit ? 'Chat.Service.PaymentSentRecurringInit' : 'Chat.Service.PaymentSent1');
            args.push(wrapLinkToMessage({
              ...options,
              message: invoiceMessage
            }).then((el) => {
              if(el instanceof HTMLElement) {
                el.classList.add('is-receipt-link');
              }

              return el;
            }));
          }
        }

        break;
      }

      case 'messageActionPaymentRefunded': {
        const price = paymentsWrapCurrencyAmount(action.total_amount, action.currency, undefined, undefined, plain);
        args = [getNameDivHTML(fromId, plain), price];
        langPackKey = 'Chat.Service.Refund';
        break;
      }

      case 'messageActionSetMessagesTTL': {
        args = [];

        const isBroadcast = await managers.appPeersManager.isBroadcast(peerId);
        if(action.period) {
          if(isBroadcast) {
            langPackKey = 'ActionTTLChannelChanged';
          } else if(fromId === myId) {
            langPackKey = 'ActionTTLYouChanged';
          } else {
            langPackKey = 'ActionTTLChanged';
            args.push(await getNameDivHTML(fromId, plain));
          }

          let duration: ReturnType<typeof wrapCallDuration>;
          if(action.period > 1814400) {
            let key: LangPackKey;
            const args: FormatterArguments = [];
            const year = 31536000;
            if(action.period >= year) {
              key = 'Years';
              args.push(action.period / year | 0);
            } else {
              key = 'Months';
              args.push(action.period / (ONE_DAY * 30) | 0);
            }

            duration = plain ? I18n.format(key, true, args) : i18n(key, args);
          } else {
            duration = wrapCallDuration(action.period, plain);
          }

          args.push(duration);
        } else {
          if(isBroadcast) {
            langPackKey = 'ActionTTLChannelDisabled';
          } else if(fromId === myId) {
            langPackKey = 'ActionTTLYouDisabled';
          } else {
            langPackKey = 'ActionTTLDisabled';
            args.push(getNameDivHTML(fromId, plain));
          }
        }
        break;
      }

      case 'messageActionTopicEdit': {
        const isMe = !!message.pFlags.out;
        const isIconChanged = action.icon_emoji_id !== undefined;
        const isIconRemoved = action.icon_emoji_id !== undefined && !+action.icon_emoji_id;
        const isTitleChanged = action.title !== undefined;
        const isHiddenChanged = action.hidden !== undefined;

        const authorElement = !isMe ? getNameDivHTML(fromId, plain) : undefined;
        const titleElement = action.title !== undefined ? wrapSomeText(action.title, plain) : undefined;
        const iconElement = isIconChanged && !isIconRemoved ? wrapMessageActionTopicIcon(options) : undefined;

        args = authorElement ? [authorElement] : [];

        if(action.closed) {
          langPackKey = isMe ? 'Chat.Service.Group.TopicEdited.You.Paused' : 'Chat.Service.Group.TopicEdited.Paused';
        } else if(action.closed === false) {
          langPackKey = isMe ? 'Chat.Service.Group.TopicEdited.You.Resumed' : 'Chat.Service.Group.TopicEdited.Resumed';
        } else if(isIconRemoved && titleElement !== undefined) {
          langPackKey = isMe ? 'Chat.Service.TopicEdited.You.Mixed.IconRemoved' : 'Chat.Service.TopicEdited.Mixed.IconRemoved';
          args.push(titleElement);
        } else if(isIconChanged && isTitleChanged) {
          langPackKey = isMe ? 'Chat.Service.TopicEdited.You.Mixed' : 'Chat.Service.TopicEdited.Mixed';
          args.push(wrapMessageActionTopicIconAndName(options));
        } else if(isIconRemoved) {
          langPackKey = isMe ? 'Chat.Service.Group.TopicEdited.You.Icon.Removed' : 'Chat.Service.Group.TopicEdited.Icon.Removed';
        } else if(titleElement !== undefined) {
          langPackKey = isMe ? 'Chat.Service.Group.TopicEdited.You.Title' : 'Chat.Service.Group.TopicEdited.Title';
          args.push(titleElement);
        } else if(iconElement !== undefined) {
          langPackKey = isMe ? 'Chat.Service.Group.TopicEdited.You.Icon' : 'Chat.Service.Group.TopicEdited.Icon';
          args.push(iconElement);
        } else if(isHiddenChanged) {
          langPackKey = isMe ?
            (action.hidden ? 'Chat.Service.Group.TopicEdited.You.Hided' : 'Chat.Service.Group.TopicEdited.You.Unhided') :
            (action.hidden ? 'Chat.Service.Group.TopicEdited.Hided' : 'Chat.Service.Group.TopicEdited.Unhided');
        }

        break;
      }

      case 'messageActionTopicCreate': {
        args = [wrapMessageActionTopicIconAndName(options)];
        langPackKey = 'TopicWasCreatedAction';
        break;
      }

      case 'messageActionSetChatTheme': {
        const isMe = isOwnMessage(message, myId);
        const authorElement = !isMe ? getNameDivHTML(fromId, plain) : undefined;

        args = authorElement ? [authorElement] : [];

        const theme = action.theme;
        if(theme._ === 'chatThemeUniqueGift') {
          args.push(wrapSomeText(getCollectibleName(theme.gift as StarGift.starGiftUnique), plain));
          langPackKey = isMe ? 'GiftThemesSetByYou' : 'GiftThemesSetByOther';
        } else if(theme.emoticon) {
          args.push(wrapSomeText(theme.emoticon, plain));
          langPackKey = isMe ? 'ChatThemeChangedYou' : 'ChatThemeChangedTo';
        } else {
          langPackKey = isMe ? 'ChatThemeDisabledYou' : 'ChatThemeDisabled';
        }
        break;
      }

      case 'messageActionPrizeStars': {
        langPackKey = 'BoostingReceivedGiftNoName';
        break;
      }

      case 'messageActionGiftStars':
      case 'messageActionGiftCode':
      case 'messageActionGiftTon':
      case 'messageActionGiftPremium': {
        const isGiftCode = action._ === 'messageActionGiftCode';
        if(isGiftCode && !shouldDisplayGiftCodeAsGift(action)) {
          langPackKey = 'BoostingReceivedGiftNoName';
          if(action.boost_peer) {
            langPackKey = 'BoostingReceivedGiftFrom';
            args = [getNameDivHTML(getPeerId(action.boost_peer), plain)];
          }

          break;
        }

        const isMe = !!message.pFlags.out;
        const authorElement = !isMe ? getNameDivHTML(fromId, plain) : undefined;

        args = authorElement ? [authorElement] : [];

        args.push(paymentsWrapCurrencyAmount(action.amount ?? 0, action.currency ?? '', false, true, plain));

        langPackKey = isMe ? 'ActionGiftOutbound' : 'ActionGiftInbound';

        break;
      }

      case 'messageActionWalletTonConnectRequest': {
        const name = sanitizeDappName(action.dapp_name || '');
        const state = action.pFlags.accepted ? 'Processed' : action.pFlags.declined ? 'Declined' : action.expires <= getServerTime() ? 'Expired' : 'Pending';
        const asks = state === 'Pending' && name && (action.topic === 'signData' || action.topic === 'disconnect') ? action.topic : '';
        langPackKey = (asks ?
          (asks === 'signData' ? 'Wallet.Action.TonConnectAppSignData' : 'Wallet.Action.TonConnectAppDisconnect') :
          name ? 'WalletTonConnectRequestApp' + state : 'WalletTonConnectRequest' + state) as LangPackKey;
        args = name ? [wrapSomeText(name, plain, [{_: 'messageEntityBold', offset: 0, length: name.length}])] : [];
        break;
      }

      case 'messageActionGramTransfer': {
        const out = !!message.pFlags.out;
        const anonymous = peerId === SERVICE_PEER_ID;
        if(options.compact) {
          const text = wrapGramTransferCompactText({transfer: action, out, anonymous, notification: options.compact === 'notification'});
          if(!element) return text;
          element.append(wrapSomeText(text, plain));
          return element;
        }

        const nanos = absNanos(action.amount);
        const grams = formatTransferGrams(nanos);
        const withFiat = (rate?: WalletFiatRate) => {
          // * "(2 308,64 €)" stays on one line
          const fiat = rate && formatFiat(nanos, rate.perGram, rate.currency).replace(/ /g, '\u00a0');
          return fiat ? I18n.format('WalletTransferWorth', true, [grams, fiat]) : grams;
        };
        const rate = getWalletFiatRate();
        let amount: FormatterArgument = withFiat(rate);
        if(!plain) {
          const span = document.createElement('span');
          span.textContent = amount;
          if(!rate) loadWalletFiatRate().then((rate) => rate && (span.textContent = withFiat(rate)));
          amount = span;
        }

        if(anonymous) {
          langPackKey = out ? 'Wallet.Action.SentUnknown' : 'Wallet.Action.ReceivedUnknown';
          args = [amount];
        } else if(out) {
          langPackKey = 'Wallet.Action.Sent';
          args = [amount, getNameDivHTML(peerId, plain, true)];
        } else {
          langPackKey = 'Wallet.Action.Received';
          args = [getNameDivHTML(fromId, plain, true), amount];
        }

        break;
      }

      case 'messageActionWebViewDataSent': {
        langPackKey = 'ActionBotWebViewData';
        args = [wrapSomeText(action.text, plain)];
        break;
      }

      case 'messageActionRequestedPeer': {
        langPackKey = 'Chat.Service.PeerRequested';
        args = [
          getSeveralNameDivHTML(action.peers.map((peer) => getPeerId(peer)), plain),
          getNameDivHTML(peerId, plain)
        ];
        break;
      }

      case 'messageActionGiveawayResults': {
        const r = wrapMessageGiveawayResults(action, plain);
        langPackKey = r.langPackKey;
        args = r.args;
        break;
      }

      case 'messageActionSetChatWallPaper': {
        const isUser = peerId.isUser();
        args = [
          getNameDivHTML(isUser ? peerId : fromId, plain)
        ];

        if(isUser) {
          if(isOwnMessage(message, myId)) {
            langPackKey = action.pFlags.for_both ?
              'ActionSetWallpaperForThisChatSelfBoth' : (
                action.pFlags.same ?
                  'ActionSetSameWallpaperForThisChatSelf' :
                  'ActionSetWallpaperForThisChatSelf'
              );
          } else {
            langPackKey = action.pFlags.for_both ?
              'ActionSetWallpaperForThisChatBoth' : (
                action.pFlags.same ?
                  'ActionSetSameWallpaperForThisChat' :
                  'ActionSetWallpaperForThisChat'
              );
          }

          break;
        }

        const isBroadcast = await managers.appPeersManager.isBroadcast(peerId);
        if(isBroadcast) {
          langPackKey = 'ActionSetWallpaperForThisChannel';
          break;
        }

        langPackKey = message.fromId === message.peerId ?
          'ActionSetWallpaperForThisGroup' :
          'ActionSetWallpaperForThisGroupByUser';

        break;
      }

      case 'messageActionPaidMessagesPrice': {
        const isBroadcast = message.fromId ? await managers.appChatsManager.isBroadcast(message.fromId.toChatId()) : false;
        const result = await getPriceChangedActionMessageLangParams(action, isBroadcast, () => getNameDivHTML(fromId, plain));
        langPackKey = result.langPackKey;
        args = result.args;
        break;
      }

      case 'messageActionNoPaidMessagesTokenUsed': {
        if(message.pFlags.out) {
          langPackKey = 'NoPaidMessagesToken.UsedOut';
          args = [getNameDivHTML(peerId, plain)];
        } else {
          langPackKey = 'NoPaidMessagesToken.Used';
          args = [getNameDivHTML(fromId, plain)];
        }

        break;
      }

      case 'messageActionPaidMessagesRefunded': {
        langPackKey = 'PaidMessages.StarsRefundedShort';
        args = [+action.stars];
        break;
      }
      case 'messageActionStarGift':
      case 'messageActionStarGiftUnique': {
        const params = getStarGiftActionLangParams({
          message,
          action,
          myId,
          peerTitle: (peerId) => getNameDivHTML(peerId, plain)
        });

        langPackKey = params.langPackKey;
        args = params.args;
        break;
      }

      case 'messageActionTodoAppendTasks': {
        let listMsg = message.reply_to_mid ?
          await managers.appMessagesManager.getMessageByPeer(peerId, message.reply_to_mid) :
          undefined;
        if(!listMsg) {
          listMsg = await managers.appMessagesManager.fetchMessageReplyTo(message) as Message.message;
        }

        icon = Icon('checklist_add');

        if(listMsg?._ === 'message' && listMsg.media?._ === 'messageMediaToDo') {
          if(action.list.length === 1) {
            langPackKey = `ChecklistAddedTask${message.pFlags.out ? 'You' : ''}`;
            args = [
              message.pFlags.out ? '' : getNameDivHTML(fromId, plain),
              wrapSomeText(action.list[0].title.text, plain, action.list[0].title.entities),
              wrapSomeText(listMsg.media.todo.title.text, plain, listMsg.media.todo.title.entities)
            ];
          } else {
            langPackKey = `ChecklistAddedTaskMany${message.pFlags.out ? 'You' : ''}`;
            args = [
              message.pFlags.out ? '' : getNameDivHTML(fromId, plain),
              joinTexts(action.list.map((it) => wrapSomeText(it.title.text, plain, it.title.entities)), TODO_JOIN_OPTIONS),
              wrapSomeText(listMsg.media.todo.title.text, plain, listMsg.media.todo.title.entities)
            ];
          }
        }
        break;
      }
      case 'messageActionTodoCompletions': {
        let listMsg = message.reply_to_mid ?
          await managers.appMessagesManager.getMessageByPeer(peerId, message.reply_to_mid) :
          undefined;
        if(!listMsg) {
          listMsg = await managers.appMessagesManager.fetchMessageReplyTo(message) as Message.message;
        }

        if(listMsg?._ === 'message' && listMsg.media?._ === 'messageMediaToDo') {
          const list = listMsg.media.todo;
          const itemsMap = new Map<number, TextWithEntities>();
          for(const it of list.list) {
            itemsMap.set(it.id, it.title);
          }

          const completed = action.completed.map((it) => itemsMap.get(it)).filter((it): it is TextWithEntities => !!it);
          const incompleted = action.incompleted.map((it) => itemsMap.get(it)).filter((it): it is TextWithEntities => !!it);

          if(completed.length === 0) {
            icon = Icon('checklist_undone');
            langPackKey = `ChecklistMarkedUndone${message.pFlags.out ? 'You' : ''}`;
            args = [
              message.pFlags.out ? '' : getNameDivHTML(fromId, plain),
              joinTexts(incompleted.map((it) => wrapSomeText(it.text, plain, it.entities)), TODO_JOIN_OPTIONS)
            ];
            break;
          }

          if(incompleted.length === 0) {
            icon = Icon('checklist_done');
            langPackKey = `ChecklistMarkedDone${message.pFlags.out ? 'You' : ''}`;
            args = [
              message.pFlags.out ? '' : getNameDivHTML(fromId, plain),
              joinTexts(completed.map((it) => wrapSomeText(it.text, plain, it.entities)), TODO_JOIN_OPTIONS)
            ];
            break;
          }

          icon = Icon('checklist_done');
          langPackKey = `ChecklistMarkedMixed${message.pFlags.out ? 'You' : ''}`;
          args = [
            message.pFlags.out ? '' : getNameDivHTML(fromId, plain),
            joinTexts(completed.map((it) => wrapSomeText(it.text, plain, it.entities)), TODO_JOIN_OPTIONS),
            joinTexts(incompleted.map((it) => wrapSomeText(it.text, plain, it.entities)), TODO_JOIN_OPTIONS)
          ];
        }

        break;
      }
      case 'messageActionChannelCreate': {
        const chat = message?.peerId ? apiManagerProxy.getChat(message.peerId) : undefined;

        if(chat?._ === 'channel' && chat?.pFlags?.monoforum) {
          langPackKey = 'ActionCreateDirectMessages';
        } else if(!message.pFlags.post) {
          if(fromId === myId) {
            langPackKey = 'ActionYouCreateGroup';
          } else {
            langPackKey = 'ActionCreateGroup';
            args = [getNameDivHTML(fromId, plain)];
          }
        }

        break;
      }
      case 'messageActionSuggestedPostApproval': {
        if(action.pFlags.balance_too_low) {
          langPackKey = 'SuggestedPosts.BalanceTooLow';
          args = [wrapEmojiText('❌')];
        } else if(action.pFlags.rejected) {
          langPackKey = 'SuggestedPosts.GenericRejectedPost';
          args = [wrapEmojiText('❌')];
        } else {
          langPackKey = 'SuggestedPosts.AgreementReached';
          args = [wrapEmojiText('🤝')];
        }
        break;
      }
      case 'messageActionSuggestedPostSuccess': {
        langPackKey = 'SuggestedPosts.PostSuccess';
        args = [wrapEmojiText('✅'), wrapStarsAmount(action.price)];
        break;
      }
      case 'messageActionSuggestedPostRefund': {
        langPackKey = action.pFlags.payer_initiated ?
          'SuggestedPosts.GenericRefundByPayer' :
          'SuggestedPosts.GenericRefundByDeletion';
        break;
      }
      case 'messageActionSuggestBirthday': {
        langPackKey = message.pFlags.out ? 'BirthdaySuggestOutgoing' : 'BirthdaySuggestIncoming';
        args = [getNameDivHTML(peerId, plain)];

        break;
      }
      case 'messageActionStarGiftPurchaseOffer': {
        langPackKey = message.pFlags.out ? 'StarGiftOffer.Outgoing' : 'StarGiftOffer.Incoming';
        args = [
          getNameDivHTML(peerId, plain),
          wrapStarsAmount(action.price),
          getCollectibleName(action.gift as StarGift.starGiftUnique)
        ];
        break;
      }
      case 'messageActionStarGiftPurchaseOfferDeclined':
        if(action.pFlags.expired) {
          langPackKey = message.pFlags.out ? 'StarGiftOffer.ExpiredFullOutgoing' : 'StarGiftOffer.ExpiredFull';
        } else {
          langPackKey = message.pFlags.out ? 'StarGiftOffer.RejectedFullOutgoing' : 'StarGiftOffer.RejectedFullIncoming';
        }
        args = [
          getNameDivHTML(peerId, plain),
          wrapStarsAmount(action.price),
          getCollectibleName(action.gift as StarGift.starGiftUnique)
        ];
        break;
      case 'messageActionNewCreatorPending': {
        langPackKey = 'Chat.Service.NewCreatorPending';
        args = [
          getNameDivHTML(action.new_creator_id.toPeerId(), plain),
          getNameDivHTML(fromId, plain)
        ];
        break;
      }
      case 'messageActionChangeCreator': {
        langPackKey = 'Chat.Service.ChangeCreator';
        args = [
          getNameDivHTML(fromId, plain),
          getNameDivHTML(action.new_creator_id.toPeerId(), plain)
        ];
        break;
      }
      case 'messageActionScreenshotTaken': {
        if(message.pFlags.out) {
          langPackKey = 'ActionTakeScreenshootYou';
        } else {
          langPackKey = 'ActionTakeScreenshoot';
          args = [getNameDivHTML(fromId, plain)];
        }
        break;
      }
      case 'messageActionGeoProximityReached': {
        const comingPeerId = getPeerId(action.from_id);
        const targetPeerId = getPeerId(action.to_id);
        const distanceArgs: [LangPackKey, FormatterArguments] = action.distance < 1000 ?
          ['MetersShort', [action.distance]] :
          ['KMetersShort', [+(action.distance / 1000).toFixed(2)]];
        const distance = plain ? I18n.format(distanceArgs[0], true, distanceArgs[1]) : i18n(...distanceArgs);
        if(targetPeerId === myId) {
          langPackKey = 'ActionUserWithinRadius';
          args = [getNameDivHTML(comingPeerId, plain), distance];
        } else if(comingPeerId === myId) {
          langPackKey = 'ActionUserWithinYouRadius';
          args = [distance, getNameDivHTML(targetPeerId, plain)];
        } else {
          langPackKey = 'ActionUserWithinOtherRadius';
          args = [getNameDivHTML(comingPeerId, plain), distance, getNameDivHTML(targetPeerId, plain)];
        }
        break;
      }
      case 'messageActionBoostApply': {
        langPackKey = 'UserBoostedGroupTimes';
        args = [
          action.boosts,
          getNameDivHTML(fromId, plain)
        ];
        break;
      }
      case 'messageActionNoForwardsToggle': {
        if(action.new_value === action.prev_value) {
          // the value is whether sharing is forbidden
          langPackKey = action.new_value ? 'SharingStillDisabled' : 'SharingStillEnabled';
        } else {
          langPackKey = `Chat.Service.NoForwardsToggle${message.pFlags.out ? '.You' : ''}.${action.new_value ? 'Enabled' : 'Disabled'}` as const;
        }
        args = [getNameDivHTML(fromId, plain)];
        break;
      }
      case 'messageActionNoForwardsRequest': {
        if(action.pFlags.expired) {
          langPackKey = 'EnableSharingRequested.Expired';
        } else {
          langPackKey = `Chat.Service.NoForwardsRequest${message.pFlags.out ? '.You' : ''}.${action.new_value ? 'Enable' : 'Disable'}` as const;
          args = [getNameDivHTML(fromId, plain)];
        }
        break;
      }
      case 'messageActionPollAppendAnswer': {
        const truncatedAnswerText = wrapTruncatedText(action.answer.text.text, action.answer.text.entities, MAX_ANSWER_TEXT_LENGTH);

        if(message.pFlags.out) {
          langPackKey = 'Chat.Poll.OptionAddedMe';
          args = [truncatedAnswerText];
        } else {
          langPackKey = 'Chat.Poll.OptionAdded';
          args = [getNameDivHTML(fromId, plain), truncatedAnswerText];
        }
        break;
      }
      case 'messageActionPollDeleteAnswer': {
        const truncatedAnswerText = wrapTruncatedText(action.answer.text.text, action.answer.text.entities, MAX_ANSWER_TEXT_LENGTH);
        if(message.pFlags.out) {
          langPackKey = 'Chat.Poll.OptionDeletedMe';
          args = [truncatedAnswerText];
        } else {
          langPackKey = 'Chat.Poll.OptionDeleted';
          args = [getNameDivHTML(fromId, plain), truncatedAnswerText];
        }
        break;
      }
      case 'messageActionBotInvite': {
        const inviterPeerId = action.inviter_id.toPeerId(false);
        // the invited user's copy comes from the bot, the bot's own from the user it invites (tdesktop)
        const fromBot = fromId.isUser() && !!apiManagerProxy.getUser(fromId.toUserId())?.pFlags?.bot;
        if(fromBot) {
          langPackKey = 'Chat.Service.BotInvitedYou';
          args = [getNameDivHTML(inviterPeerId, plain)];
        } else {
          langPackKey = 'Chat.Service.BotInvitedUser';
          args = [getNameDivHTML(fromId, plain), getNameDivHTML(inviterPeerId, plain)];
        }
        break;
      }
      case 'messageActionManagedBotCreated': {
        langPackKey = 'CreateBot.BotWasCreated';
        args = [getNameDivHTML(action.bot_id.toPeerId(), plain)];
        break;
      }
      case 'messageActionChatJoinedViaCommunity': {
        const communityId = action.community_id &&
          action.community_id !== '0' &&
          action.community_id !== 0 ?
          action.community_id.toChatId() :
          undefined;
        const community = communityId ?
          apiManagerProxy.getChat(communityId) :
          undefined;
        const communityTitle = getCommunityServiceTitle(community);

        args = [getNameDivHTML(fromId, plain)];

        if(communityTitle && communityId) {
          langPackKey = 'Chat.Service.JoinedViaCommunity';

          if(plain) {
            args.push(communityTitle);
          } else if(noLinks) {
            const bold = document.createElement('b');
            bold.textContent = communityTitle;
            args.push(bold);
          } else {
            args.push(getNameDivHTML(communityId.toPeerId(true), plain));
          }
        } else {
          langPackKey = 'Chat.Service.JoinedViaCommunity.Unknown';
        }

        break;
      }
      case 'messageActionChangeCommunity': {
        const communityId = action.community_id &&
          action.community_id !== '0' &&
          action.community_id !== 0 ?
          action.community_id.toChatId() :
          undefined;
        const community = communityId ?
          apiManagerProxy.getChat(communityId) :
          undefined;
        const communityTitle = getCommunityServiceTitle(community);
        const peer = apiManagerProxy.getPeer(peerId);
        const peerKind = peerId.isUser() ?
          'bot' as const :
          (
            (
              peer?._ === 'channel' ||
              peer?._ === 'channelForbidden'
            ) && !peer.pFlags.megagroup ?
              'channel' as const :
              'group' as const
          );
        const messageFromId = message.fromId;
        const authorKind = messageFromId === myId ?
          'self' as const :
          (messageFromId?.isUser() ? 'user' as const : 'unknown' as const);

        langPackKey = getCommunityServiceMessageKey({
          isAdded: !!communityId,
          peerKind,
          authorKind
        });

        args = [];
        if(
          peerKind === 'group' &&
          authorKind !== 'self' &&
          (!communityId || authorKind === 'user')
        ) {
          if(authorKind === 'unknown' || messageFromId === undefined) {
            args.push('');
          } else if(noLinks && !plain) {
            args.push(getPeerTitle({
              peerId: messageFromId,
              plainText: true
            }).then((title) => {
              const bold = document.createElement('b');
              bold.textContent = title;
              return bold;
            }));
          } else {
            args.push(getNameDivHTML(messageFromId, plain));
          }
        }

        if(communityId) {
          if(plain) {
            args.push(communityTitle || '');
          } else {
            const bold = document.createElement('b');
            bold.textContent = communityTitle || '';
            args.push(bold);
          }
        }
        break;
      }
      default:
        if(UNSUPPORTED_ACTIONS.has(_)) langPackKey = noLinks ? 'UnsupportedMessageTitle' : UNSUPPORTED_LANG_PACK_KEY;
        else langPackKey = (langPack[_] || `[${action._}]`) as LangPackKey;
        break;
    }

    if(!langPackKey) {
      langPackKey = langPack[_] ?? (`[${_}]` as LangPackKey);
    }

    const waited = args && await Promise.all(args);

    if(!element) {
      return I18n.format(langPackKey, true, waited);
    } else {
      const res = _i18n(element, langPackKey, waited);
      if(icon) {
        icon.classList.add('message-action-icon');
        res.prepend(icon);
      }
      return res;
    }
  }
}
