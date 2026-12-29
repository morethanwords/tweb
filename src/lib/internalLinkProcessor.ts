import type AppMediaViewerBase from '@components/mediaViewer/base';
import showSharedFolderInvitePopup from '@components/popups/sharedFolderInvite';
import showJoinChatInvitePopup from '@components/popups/joinChatInvite';
import {createPaymentPopup, PopupPaymentHandle} from '@components/popups/payment';
import {confirmOpenLink} from '@components/popups/confirmOpenUrl';
import {showPickUser3Popup, showSharingPicker2Popup} from '@components/popups/pickUser';
import showStickersPopup from '@components/popups/stickers';
import {toastNew, hideToast} from '@components/toast';
import toastError from '@components/toastError';
import {MOUNT_CLASS_TO} from '@config/debug';
import IS_GROUP_CALL_SUPPORTED from '@environment/groupCallSupport';
import {CONFERENCE_CALL_SLUG_REGEXP} from '@lib/calls/constants';
import addAnchorListener, {listenForMaskedAnchorAuxClicks, setLinkHandler} from '@helpers/addAnchorListener';
import {PROXY_LINK_TYPES} from '@lib/richTextProcessor/wrapUrl';
import assumeType from '@helpers/assumeType';
import findUpAttribute from '@helpers/dom/findUpAttribute';
import findUpClassName from '@helpers/dom/findUpClassName';
import {AuthSentCode, User, AttachMenuPeerType, MessagesBotApp, BotApp, ChatlistsChatlistInvite, Chat, InputInvoice, Message} from '@layer';
import {i18n, LangPackKey, _i18n} from '@lib/langPack';
import {PHONE_NUMBER_REG_EXP} from '@lib/richTextProcessor';
import {isWebAppNameValid} from '@lib/richTextProcessor/validators';
import appImManager, {JoinConferenceOptions} from '@lib/appImManager';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {INTERNAL_LINK_TYPE, InternalLinkTypeMap, InternalLink} from '@lib/internalLink';
import {TabManagers} from '@lib/managers';
import {createStoriesViewerWithPeer} from '@components/stories/viewer';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import shake from '@helpers/dom/shake';
import showPremiumPopup from '@components/popups/premium';
import getPremiumLinkRef from '@helpers/getPremiumLinkRef';
import rootScope from '@lib/rootScope';
import showBoostPopup from '@components/popups/boost';
import showGiftLinkPopup from '@components/popups/giftLink';
import showStarsPopup, {showGiftStarsPicker} from '@components/popups/stars';
import showSendGiftPopup from '@components/popups/sendGift';
import showMyQrCodePopup from '@components/popups/myQrCode';
import showSendGiftPicker from '@components/popups/sendGiftPicker';
import type {RequestWebViewOptions} from '@appManagers/appAttachMenuBotsManager';
import {prefetchStars} from '@stores/stars';
import {getMiddleware} from '@helpers/middleware';
import anchorCallback from '@helpers/dom/anchorCallback';
import showStarGiftInfoPopup from '@components/popups/starGiftInfo';
import noop from '@helpers/noop';
import getOAuthUrl from '@lib/richTextProcessor/getOAuthUrl';
import appSidebarRight from '@components/sidebarRight';
import pause from '@helpers/schedulers/pause';
import namedPromises from '@helpers/namedPromises';
import {openInstantViewInAppBrowser} from '@components/browser';
import SolidJSHotReloadGuardProvider, {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import canInviteToBot from '@appManagers/utils/users/canInviteToBot';
import cancelEvent from '@helpers/dom/cancelEvent';
import appSidebarLeft from '@components/sidebarLeft';
import {AppContactsTab} from '@components/solidJsTabs/tabs';
import {AppNewChannelTab} from '@components/solidJsTabs/tabs';
import showConfirmPhonePopup from '@components/popups/confirmPhone';
import showCreateContactPopup from '@components/popups/createContact';
import createNewGroupTab from '@components/sidebarLeft/tabs/createNewGroupTab';
import {AppEditProfileTab, AppSettingsTab, getEditProfileInitArgs} from '@components/solidJsTabs';
import showBirthdayPopup, {saveMyBirthday} from '@components/popups/birthday';
import {getStickerSetInputByShortName} from '@lib/appManagers/utils/stickers/getStickerSetInput';
import {AppMyStoriesTab} from '@components/solidJsTabs/tabs';
import showAddBotToChat from '@components/popups/addBotToChat';
import {isJoinVoiceChatAnchor} from '@components/wrappers/joinVoiceChatAnchor';
import getBotAddToChatScope from '@appManagers/utils/bots/getBotAddToChatScope';
import parseBotAdminRights from '@appManagers/utils/bots/parseBotAdminRights';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import apiManagerProxy from '@lib/apiManagerProxy';
import parseChatSpecificTag from '@lib/richTextProcessor/parseChatSpecificTag';
import searchByTag from '@lib/richTextProcessor/searchByTag';
import {APP_TABS} from '@lib/appColumns';
import {bindManagersToSession, getSessionOf} from '@lib/accounts/bindManagersToAccount';
import openBankCardMenu from '@components/bankCardMenu';
import confirmationPopup from '@components/confirmationPopup';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {isWalletReleased} from '@lib/wallet/release';
import {tryDecodeURIComponent} from '@helpers/string/parseUriParams';
import preventInlineBotQuery from '@lib/richTextProcessor/preventInlineBotQuery';
import type {AppManagers} from '@lib/managers';
import splitBotLinkList from '@appManagers/utils/bots/splitBotLinkList';
import {ChatType} from '@components/chat/chatType';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import {paymentFinished} from '@components/popups/paymentHandle';
import toastPaymentError from '@components/popups/toastPaymentError';
import {appState} from '@stores/appState';
import {createStore} from 'solid-js/store';
import {PAYMENT_REJECTED, type ConfirmedPaymentResult} from '@components/chat/paidMessagesInterceptor';

/** For a lookup whose failure is only a miss: any error is one but MIDDLEWARE, the end of the account session it was asked in - the flow stops there rather than go on as a miss on the account the tab shows now */
const missUnlessSessionEnded = (err: ApiError): undefined => {
  if(err?.type === 'MIDDLEWARE') {
    throw err;
  }

  return undefined;
};

/** The element the event being handled landed on, if it is a click on one. A link the page opens itself (a mini app's openTelegramLink, or the link the app is started with) has no element to look at, and looking threw before the link opened */
const getEventTargetElement = (event: Event | undefined) => {
  const target = event?.target as Element;
  return typeof(target?.closest) === 'function' ? target : undefined;
};

/** A link the server turned down (any 400, as tdesktop reads it) says so in a toast of its kind; an answer this client could not read (NETWORK_RESULT_UNREADABLE, a 400 made here) says nothing of the link. Neither is said once the account session the link was opened in is on its way out */
const toastLinkRefused = (err: ApiError, langPackKey: LangPackKey, managers: object) => {
  if(err?.code !== 400) {
    return false;
  }

  if(err.type === 'NETWORK_RESULT_UNREADABLE') {
    toastError(err, 'link check unreadable', managers);
  } else if(!isSessionLeaving(getManagersSession(managers))) {
    toastNew({langPackKey});
  }

  return true;
};

// what a free-messages link says comes this long after its chat opens (Android's 300 ms)
const NO_PAID_TOKEN_TOAST_DELAY = 300;

/** A link whose section we know but whose path we do not: doing nothing is worse than not opening it (tdesktop's `Router::showUnsupportedMessage`) */
const showUnsupportedLinkToast = () => {
  toastNew({langPackKey: 'Link.NotSupported'});
};

const VIDEO_TIMESTAMP_REG_EXP = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/;
/** Where a link's video plays from (`?t=`): seconds, or the `1h2m3s` form, read as tdesktop's ParseVideoTimestamp reads it. Any other value is taken as before */
const parseLinkVideoTimestamp = (t?: string): number | undefined => {
  if(t === undefined) return undefined;
  const match = t.match(VIDEO_TIMESTAMP_REG_EXP);
  return match ?
    (+match[1] || 0) * 3600 + (+match[2] || 0) * 60 + (+match[3] || 0) :
    +t;
};

/** The affiliate's code comes as `ref`, or inside the start parameter after a prefix the server names (Android's default until it does) */
const getLinkReferer = ({ref, start, startapp}: {ref?: string, start?: string, startapp?: string}) => {
  if(ref) {
    return ref;
  }

  const param = start || startapp || '';
  const prefix = (appState.appConfig?.starref_start_param_prefixes ?? ['_tgr_']).find((prefix) => param.startsWith(prefix));
  return prefix ? param.slice(prefix.length) : undefined;
};

const isOAuthAnchor = (element?: HTMLAnchorElement) => !!element && !!getOAuthUrl(element.href);

export class InternalLinkProcessor {
  protected managers: TabManagers;
  private processingAddAiStyleSlugs: Set<string> = new Set();
  // the payment form of an invoice, one a slug at a time in an account session (tdesktop's CheckoutProcess::Start): asked for again while it is being opened or is open, the same one is the answer
  private invoicesBySession: WeakMap<object, Map<string, Promise<PopupPaymentHandle>>> = new WeakMap();
  private tagSearchVersion = 0;
  private sendingConfirmPhoneCode = false;

  public showUsernameResolveError(err: ApiError, managers: object) {
    if(!toastLinkRefused(err, 'NoUsernameFound', managers)) {
      toastError(err, 'resolve username error', managers);
    }
  }

  public async resolveLinkUsername(username: string, managers: TabManagers | AppManagers = bindManagersToSession(this.managers)) {
    try {
      return await managers.appUsersManager.resolveUsername(username);
    } catch(err) {
      this.showUsernameResolveError(err as ApiError, managers);
    }
  }

  public construct(managers: TabManagers) {
    this.managers = managers;

    // a middle click never reaches an anchor's inline `onclick`, so the alert below is wired to it separately, or the masked link opens in a new tab with nothing asked
    listenForMaskedAnchorAuxClicks();

    addAnchorListener<{}>({
      name: 'showMaskedAlert',
      callback: ({element}) => element && !isOAuthAnchor(element) && confirmOpenLink(element)
    });

    // * a link that confirms a login works only when the app is opened with it (AppImManager.openLaunchUrl): pressed
    // * inside the app it does nothing (tdesktop's InternalPassportOrOAuthLink)
    addAnchorListener<{}>({
      name: 'oauth',
      protocol: 'tg',
      callback: noop
    });

    addAnchorListener<{}>({
      name: 'unknownDeepLink',
      noPathnameParams: true,
      noUriParams: true,
      callback: ({element}) => element && this.processUnknownDeepLink(element)
    });

    // a proxy to connect to (t.me/proxy?…, tg://socks?…): a browser cannot reach Telegram through one, so it is a link this client does not open, never the profile @proxy
    PROXY_LINK_TYPES.forEach((name) => {
      addAnchorListener({name, noPathnameParams: true, noUriParams: true, callback: showUnsupportedLinkToast});
      addAnchorListener({name, protocol: 'tg', noPathnameParams: true, noUriParams: true, callback: showUnsupportedLinkToast});
    });

    const onConfirmPhoneLink = ({uriParams}: {uriParams: {phone?: string, hash?: string}}) => this.confirmPhone(uriParams);
    addAnchorListener({name: 'confirmphone', noPathnameParams: true, callback: onConfirmPhoneLink});
    addAnchorListener({name: 'confirmphone', protocol: 'tg', noPathnameParams: true, callback: onConfirmPhoneLink});

    setLinkHandler('onBankCardClick', (element: HTMLElement, e: MouseEvent) => {
      cancelEvent(e);
      openBankCardMenu(element, e);
    });

    addAnchorListener<{uriParams: {command: string, bot: string}}>({
      name: 'execBotCommand',
      callback: async({element, uriParams}) => {
        const {command} = uriParams;
        let {bot} = uriParams;
        const chat = appImManager.chat;
        // * a welcome message is what a newcomer gets, no one is there to answer a command yet
        if(chat.type === ChatType.Welcome) return;
        // * the next chat is on its way, and the link is of the one being left
        if(chat.input?.isSendHeldByOpening()) return;
        let sendingParams = chat.input?.getEphemeralSendingSnapshot() || {
          peerId: chat.peerId,
          threadId: chat.threadId,
          sendAsPeerId: chat.input?.sendAsPeerId
        };
        const bubble = findUpClassName(element, 'bubble');
        if(
          bubble?.dataset.mid &&
          bubble.dataset.peerId?.toPeerId() === chat.peerId
        ) {
          const message = chat.getMessage(+bubble.dataset.mid);
          // * in a group the command is for the bot that wrote it (tdesktop's WrapCommandInChat): without its name others answer too
          const fwdFromId = (message as Message.message)?.fwdFromId;
          const authorId = fwdFromId && fwdFromId.isUser() ? fwdFromId : message?.fromId;
          const author = !bot && chat.isAnyGroup && authorId?.isUser() ? apiManagerProxy.getUser(authorId.toUserId()) : undefined;
          if(author?.pFlags.bot) {
            bot = getPeerActiveUsernames(author)[0];
          }

          if(isEphemeralMessage(message)) {
            sendingParams = {
              ephemeral: true,
              peerId: chat.peerId,
              threadId: chat.threadId,
              replyToMsgId: message.mid
            };
          }
        }

        const text = '/' + command + (bot ? '@' + bot : '');
        // * by the chat's own managers: the time may be chosen once the tab is in another account
        const send = (confirmedPaymentResult?: ConfirmedPaymentResult) => chat.managers.appMessagesManager.sendText({
          ...sendingParams,
          ...(chat.type === ChatType.Scheduled && {
            scheduleDate: chat.input.scheduleDate,
            scheduleRepeatPeriod: chat.input.scheduleRepeatPeriod,
            silent: chat.input.sendSilent
          }),
          text,
          noMarkdown: true,
          confirmedPaymentResult
        });

        if(chat.type !== ChatType.Scheduled) {
          // * slow mode does not hold what only the bot gets (tdesktop's wouldSend)
          const isEphemeral = 'ephemeral' in sendingParams || (chat.input && chat.input.getEphemeralCommandResolution(text).state !== 'none');
          if(!isEphemeral && await chat.input?.showSlowModeTooltipIfNeeded()) return;
          const confirmedPaymentResult = await chat.input?.prepareStarsForText(text, isEphemeral, sendingParams.peerId!);
          return confirmedPaymentResult === PAYMENT_REJECTED ? undefined : send(confirmedPaymentResult);
        }

        if(chat.input.getEphemeralCommandResolution(text).state !== 'none') {
          toastNew({langPackKey: 'Ephemeral.CantSchedule'});
          return;
        }

        chat.input.getReadyToSend(() => {
          void send();
          chat.input.resetSendingFlags();
        });
      }
    });

    addAnchorListener<{uriParams: {hashtag: string}}>({
      name: 'searchByHashtag',
      callback: ({uriParams}) => {
        const {hashtag} = uriParams;
        if(!hashtag) {
          return;
        }

        const search = parseChatSpecificTag(hashtag);
        const version = ++this.tagSearchVersion;
        const managers = bindManagersToSession(this.managers);
        return searchByTag({
          query: search.query + ' ',
          username: search.username,
          activateSearch: (query) => appImManager.chat.initSearch({query, focus: true}),
          resolveUsername: (username) => managers.appUsersManager.resolveUsername(username),
          openPeer: (peer) => appImManager.setInnerPeer({
            peerId: peer.id.toPeerId(peer._ !== 'user')
          }),
          isCurrent: () => version === this.tagSearchVersion,
          onResolveError: (err) => {
            appImManager.chat.resetSearch();
            this.showUsernameResolveError(err as ApiError, managers);
          }
        });
      }
    });

    addAnchorListener<{}>({
      name: 'setMediaTimestamp',
      callback: ({element}) => {
        if(!element) return;
        const timestamp = +(element.dataset.timestamp ?? NaN);
        const bubble = findUpClassName(element, 'bubble');
        if(bubble) {
          appImManager.chat.bubbles.playMediaWithTimestamp(element, timestamp);
          return;
        }

        if(findUpClassName(element, 'media-viewer-caption')) {
          const appMediaViewer = (window as any).appMediaViewer as AppMediaViewerBase<any, any, any>;
          return appMediaViewer.setMediaTimestamp(timestamp);
        }
      }
    });

    ([
      ['addstickers', INTERNAL_LINK_TYPE.STICKER_SET],
      ['addemoji', INTERNAL_LINK_TYPE.EMOJI_SET]
    ] as [
      'addstickers' | 'addemoji',
      INTERNAL_LINK_TYPE.STICKER_SET | INTERNAL_LINK_TYPE.EMOJI_SET
    ][]).forEach(([name, type]) => {
      addAnchorListener<{pathnameParams: [typeof name, string]}>({
        name,
        callback: ({pathnameParams}) => {
          if(!pathnameParams[1]) {
            return;
          }

          const link: InternalLink = {
            _: type,
            set: pathnameParams[1]
          };

          return this.processInternalLink(link);
        }
      });

      addAnchorListener<{
        uriParams: {
          set: string
        }
      }>({
        name,
        protocol: 'tg',
        callback: ({uriParams}) => {
          const link = this.makeLink(type, uriParams);
          return this.processInternalLink(link);
        }
      });
    });

    addAnchorListener<{pathnameParams: ['invoice', string] | string}>({
      name: 'invoice',
      callback: ({pathnameParams}) => {
        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.INVOICE,
          slug: pathnameParams.length > 1 ? pathnameParams[1] : pathnameParams[0].slice(1)
        };

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{pathnameParams: ['folder', string]}>({
      name: 'addlist',
      callback: ({pathnameParams}) => {
        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.ADD_LIST,
          slug: pathnameParams[1]
        };

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{pathnameParams: ['joinchat', string]}>({
      name: 'joinchat',
      callback: ({pathnameParams}) => {
        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.JOIN_CHAT,
          invite: pathnameParams[1] || decodeURIComponent(pathnameParams[0]).slice(1)
        };

        return this.processInternalLink(link);
      }
    });

    if(IS_GROUP_CALL_SUPPORTED) {
      addAnchorListener<{
        uriParams: Omit<InternalLink.InternalLinkVoiceChat, '_'>
      }>({
        name: 'voicechat',
        protocol: 'tg',
        callback: ({uriParams, element}) => {
          const link = this.makeLink(INTERNAL_LINK_TYPE.VOICE_CHAT, uriParams);
          // * straight to the handler: only here is it known whether the press was on the chat's own "join"
          return this.processVoiceChatLink(link, {fromServiceMessage: !!element && isJoinVoiceChatAnchor(element)});
        }
      });

      addAnchorListener<{pathnameParams: ['call', string]}>({
        name: 'call',
        callback: ({pathnameParams, element, event}) => {
          if(!pathnameParams[1]) return;
          const link: InternalLink = {
            _: INTERNAL_LINK_TYPE.CONFERENCE_CALL,
            slug: pathnameParams[1]
          };
          // straight to the handler: this is the only place that still knows WHICH message the link was clicked in, and the join confirmation names its sender
          return this.processConferenceCallLink(link, {
            inviterPeerId: this.getClickedMessageSenderPeerId(element, event)
          });
        }
      });

      addAnchorListener<{uriParams: {slug: string}}>({
        name: 'call',
        protocol: 'tg',
        callback: ({uriParams}) => {
          if(!uriParams.slug) return;
          const link = this.makeLink(INTERNAL_LINK_TYPE.CONFERENCE_CALL, uriParams);
          return this.processInternalLink(link);
        }
      });
    }

    type K1 = {thread?: string, comment?: string, t?: string, option?: string, single?: string};
    type K2 = {thread?: string, comment?: string, start?: string, startgroup?: string, startchannel?: string, admin?: string, t?: string, text?: string, option?: string, single?: string, game?: string, direct?: string, free?: string, ref?: string};
    type K3 = {startattach?: string, attach?: string, choose?: TelegramChoosePeerType};
    type K4 = {startapp?: string, mode?: 'compact' | 'fullscreen', ref?: string};
    type K5 = {story?: string};
    type K6 = {boost?: string};
    type K7 = {voicechat?: string, videochat?: string, livestream?: string};
    type K8 = {text?: string, free?: string};

    addAnchorListener<{
      pathnameParams: string[],
      uriParams: K1 | K2 | K3 | K4 | K5 | K6 | K7 | K8
    }>({
      name: 'im',
      callback: async({pathnameParams, uriParams, element, masked}) => {
        if(isOAuthAnchor(element)) {
          return;
        }

        // t.me/s/<username> is the web page of a chat, and names it as t.me/<username> does (Android reads it so)
        if(pathnameParams?.[0] === 's' && pathnameParams.length > 1) {
          pathnameParams = pathnameParams.slice(1);
        }

        let link: InternalLink;
        if('voicechat' in uriParams || 'videochat' in uriParams || 'livestream' in uriParams) {
          assumeType<K7>(uriParams);
          link = this.makeLink(INTERNAL_LINK_TYPE.VOICE_CHAT, {domain: pathnameParams[0], ...uriParams});
        } else if('boost' in uriParams || pathnameParams?.[0] === 'boost') {
          const channel = pathnameParams?.[0] === 'c' ? pathnameParams[1] : (uriParams as any).c;
          link = {
            _: INTERNAL_LINK_TYPE.BOOST,
            domain: channel ? undefined : ('boost' in uriParams ? pathnameParams[0] : pathnameParams[1]),
            channel
          };
        } else if(pathnameParams?.[1] === 's') {
          link = {
            _: INTERNAL_LINK_TYPE.STORY,
            domain: pathnameParams[0],
            story: pathnameParams[2]
          };
        } else if(pathnameParams?.[1] === 'c') {
          link = {
            _: INTERNAL_LINK_TYPE.STAR_GIFT_COLLECTION,
            domain: pathnameParams[0],
            id: pathnameParams[2]
          };
        } else if(pathnameParams?.[1] === 'a') {
          link = {
            _: INTERNAL_LINK_TYPE.STORY_ALBUM,
            domain: pathnameParams[0],
            id: pathnameParams[2]
          };
        } else if(PHONE_NUMBER_REG_EXP.test(pathnameParams[0])) {
          link = {
            _: INTERNAL_LINK_TYPE.USER_PHONE_NUMBER,
            phone: pathnameParams[0],
            text: (uriParams as K8).text,
            free: (uriParams as K8).free
          };
        } else if(pathnameParams[0] === 'c') {
          assumeType<K1>(uriParams);
          pathnameParams.shift();
          const thread = 'thread' in uriParams ? uriParams.thread : pathnameParams[2] && pathnameParams[1];
          link = {
            _: INTERNAL_LINK_TYPE.PRIVATE_POST,
            channel: pathnameParams[0],
            post: pathnameParams[2] || pathnameParams[1],
            thread,
            comment: uriParams.comment,
            option: 'option' in uriParams ? uriParams.option : undefined,
            stack: element ? appImManager.getStackFromElement(element) : undefined,
            t: uriParams.t,
            single: uriParams.single
          };
        } else if(pathnameParams[1] ? isWebAppNameValid(pathnameParams[1]) : (uriParams as K4).startapp !== undefined) {
          assumeType<K4>(uriParams);
          link = {
            _: INTERNAL_LINK_TYPE.WEB_APP,
            domain: pathnameParams[0],
            appname: pathnameParams[1],
            startapp: uriParams.startapp,
            masked,
            mode: uriParams.mode,
            referer: getLinkReferer(uriParams)
          };
        } else {
          assumeType<K2>(uriParams);
          const thread = 'thread' in uriParams ? uriParams.thread : pathnameParams[2] && pathnameParams[1];
          link = {
            _: INTERNAL_LINK_TYPE.MESSAGE,
            domain: pathnameParams[0],
            post: pathnameParams[2] || pathnameParams[1],
            thread,
            comment: uriParams.comment,
            start: 'start' in uriParams ? uriParams.start : undefined,
            startgroup: 'startgroup' in uriParams ? uriParams.startgroup : undefined,
            startchannel: 'startchannel' in uriParams ? uriParams.startchannel : undefined,
            admin: 'admin' in uriParams ? uriParams.admin : undefined,
            option: 'option' in uriParams ? uriParams.option : undefined,
            stack: element ? appImManager.getStackFromElement(element) : undefined,
            t: uriParams.t,
            text: uriParams.text,
            single: uriParams.single,
            game: uriParams.game,
            direct: uriParams.direct,
            free: uriParams.free,
            referer: getLinkReferer(uriParams)
          };
        }

        if('startattach' in uriParams || 'attach' in uriParams) {
          assumeType<K3>(uriParams);
          link = this.makeLink(INTERNAL_LINK_TYPE.ATTACH_MENU_BOT, {...uriParams, nestedLink: link});
        }

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      uriParams: {
        domain: string,

        scope?: string,
        nonce?: string,
        payload?: string,
        bot_id?: string,
        public_key?: string,
        callback_url?: string,

        start?: string,
        startgroup?: string,
        startchannel?: string,
        admin?: string,
        game?: string,
        voicechat?: string,
        videochat?: string,
        livestream?: string,
        post?: string,
        thread?: string,
        comment?: string,
        phone?: string,
        t?: string,
        attach?: string,
        startattach?: string,
        choose?: TelegramChoosePeerType,
        appname?: string,
        startapp?: string,
        compact?: string,
        story?: string,
        single?: string,
        direct?: string,
        free?: string,
        ref?: string
      }
    }>({
      name: 'resolve',
      protocol: 'tg',
      callback: ({uriParams, element, masked}) => {
        if(isOAuthAnchor(element)) {
          return;
        }

        let link: InternalLink;
        if(element && isWalletReleased() && uriParams.domain?.toLowerCase() === 'sendgrams' && uriParams.startapp?.startsWith('tonconnect-')) {
          return this.processInternalLink(this.makeLink(INTERNAL_LINK_TYPE.TON_CONNECT, {url: element.href}));
        }

        if(uriParams.voicechat !== undefined || uriParams.videochat !== undefined || uriParams.livestream !== undefined) {
          link = this.makeLink(INTERNAL_LINK_TYPE.VOICE_CHAT, uriParams as Required<typeof uriParams>);
        } else if(uriParams.story) {
          link = this.makeLink(INTERNAL_LINK_TYPE.STORY, uriParams as Required<typeof uriParams>);
        } else if(uriParams.phone) {
          link = this.makeLink(INTERNAL_LINK_TYPE.USER_PHONE_NUMBER, uriParams as Required<typeof uriParams>);
        } else if(uriParams.domain === 'telegrampassport') {
          // * a Telegram Passport request, which this client cannot answer: said so, as for any link it cannot open
          return showUnsupportedLinkToast();
        } else if((uriParams.appname || uriParams.startapp) !== undefined) {
          link = this.makeLink(INTERNAL_LINK_TYPE.WEB_APP, {
            ...uriParams as Required<typeof uriParams>,
            masked,
            referer: getLinkReferer(uriParams)
          });
        } else {
          link = this.makeLink(INTERNAL_LINK_TYPE.MESSAGE, {
            ...uriParams,
            stack: element ? appImManager.getStackFromElement(element) : undefined,
            referer: getLinkReferer(uriParams)
          });
        }

        if(uriParams.attach !== undefined || uriParams.startattach !== undefined) {
          const nestedLink = link;
          link = this.makeLink(INTERNAL_LINK_TYPE.ATTACH_MENU_BOT, uriParams as Required<typeof uriParams>);
          link.nestedLink = nestedLink;
        }

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      uriParams: {
        channel: string,
        post: string,
        thread?: string,
        comment?: string,
        single?: string
      }
    }>({
      name: 'privatepost',
      protocol: 'tg',
      callback: ({uriParams}) => {
        const link = this.makeLink(INTERNAL_LINK_TYPE.PRIVATE_POST, uriParams);
        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      uriParams: {
        slug: string
      }
    }>({
      name: 'invoice',
      protocol: 'tg',
      callback: ({uriParams}) => {
        const link = this.makeLink(INTERNAL_LINK_TYPE.INVOICE, uriParams);
        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      uriParams: {
        slug: string
      }
    }>({
      name: 'addlist',
      protocol: 'tg',
      callback: ({uriParams}) => {
        const link = this.makeLink(INTERNAL_LINK_TYPE.ADD_LIST, uriParams);
        return this.processInternalLink(link);
      }
    });

    ['joinchat' as const, 'join' as const].forEach((name) => {
      addAnchorListener<{
        uriParams: {
          invite: string
        }
      }>({
        name,
        protocol: 'tg',
        callback: ({uriParams}) => {
          const link = this.makeLink(INTERNAL_LINK_TYPE.JOIN_CHAT, uriParams);
          return this.processInternalLink(link);
        }
      });
    });

    addAnchorListener<{
      uriParams: {
        channel?: string,
        domain?: string
      }
    }>({
      name: 'boost',
      protocol: 'tg',
      callback: ({uriParams}) => {
        const link = this.makeLink(INTERNAL_LINK_TYPE.BOOST, uriParams);
        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{pathnameParams: ['boost', string]}>({
      name: 'boost',
      callback: ({pathnameParams}) => {
        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.BOOST,
          domain: pathnameParams[1]
        };

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      uriParams: {
        ref?: string
      }
    }>({
      name: 'premium_offer',
      protocol: 'tg',
      callback: ({uriParams}) => {
        const link = this.makeLink(INTERNAL_LINK_TYPE.PREMIUM_FEATURES, uriParams);
        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      uriParams: {
        ref?: string
      }
    }>({
      name: 'premium_offer',
      noPathnameParams: true,
      callback: ({uriParams}) => {
        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.PREMIUM_FEATURES,
          ref: getPremiumLinkRef(uriParams.ref)
        };

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{pathnameParams: ['giftcode', string]}>({
      name: 'giftcode',
      callback: ({pathnameParams, element}) => {
        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.GIFT_CODE,
          slug: pathnameParams[1],
          stack: element ? appImManager.getStackFromElement(element) : undefined
        };

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      uriParams: {
        slug: string
      }
    }>({
      name: 'giftcode',
      protocol: 'tg',
      callback: ({uriParams, element}) => {
        const link = this.makeLink(INTERNAL_LINK_TYPE.GIFT_CODE, uriParams);
        link.stack = element ? appImManager.getStackFromElement(element) : undefined;
        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{pathnameParams: ['m', string]}>({
      name: 'm',
      callback: ({pathnameParams}) => {
        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.BUSINESS_CHAT,
          slug: pathnameParams[1]
        };

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      uriParams: {
        slug: string
      }
    }>({
      name: 'message',
      protocol: 'tg',
      callback: ({uriParams}) => {
        const link = this.makeLink(INTERNAL_LINK_TYPE.BUSINESS_CHAT, uriParams);
        return this.processInternalLink(link);
      }
    });

    // the wallet's links are known only once it is released: till then they stay what they were (a username, an unknown tg:// link, a plain one)
    if(isWalletReleased()) {
      type SendGramsParams = {to?: string, amount?: string, text?: string, comment?: string, encrypted?: string, startapp?: string, id?: string, v?: string, r?: string};
      const onSendGrams = ({uriParams, element}: {uriParams: SendGramsParams, element?: HTMLAnchorElement}) => {
        if(uriParams.startapp?.startsWith('tonconnect-') || uriParams.id !== undefined || uriParams.v !== undefined || uriParams.r !== undefined) {
          return element && this.processInternalLink(this.makeLink(INTERNAL_LINK_TYPE.TON_CONNECT, {url: element.href}));
        }

        // * a link that names two recipients or two amounts means neither (iOS)
        if(element) try {
          const search = new URL(element.href).searchParams;
          if(search.getAll('to').length > 1 || search.getAll('amount').length > 1) {
            return;
          }
        } catch(err) {}

        const link = this.makeLink(INTERNAL_LINK_TYPE.WALLET_SEND, {
          to: uriParams.to,
          amount: uriParams.amount,
          text: uriParams.text || uriParams.comment,
          encrypted: uriParams.encrypted
        });
        return this.processInternalLink(link);
      };

      addAnchorListener<{uriParams: SendGramsParams}>({
        name: 'sendgrams',
        callback: onSendGrams
      });

      addAnchorListener<{uriParams: SendGramsParams}>({
        name: 'sendgrams',
        protocol: 'tg',
        callback: onSendGrams
      });

      // a connected app's request is shown as it arrives in the service chat (iOS, tdesktop); TON Connect's code is loaded for the first one only
      rootScope.addEventListener('wallet_tonconnect_request', (action) => {
        if(action.accepted || action.declined) return;
        import('@components/wallet/tonConnect').then(({queueTonConnectRequest}) => queueTonConnectRequest(action));
      });

      const onTonConnect = ({element}: {element?: HTMLAnchorElement}) => {
        return element && this.processInternalLink(this.makeLink(INTERNAL_LINK_TYPE.TON_CONNECT, {url: element.href}));
      };

      addAnchorListener<{}>({
        name: 'tonconnect',
        protocol: 'tc',
        noPathnameParams: true,
        noUriParams: true,
        callback: onTonConnect
      });

      addAnchorListener<{}>({
        name: 'ton-connect',
        protocol: 'tg',
        noPathnameParams: true,
        noUriParams: true,
        callback: onTonConnect
      });

      addAnchorListener<{uriParams: {to?: string}}>({
        name: 'openTonAddress',
        noPathnameParams: true,
        callback: ({uriParams, element, event}) => {
          if(!element) return;
          const address = uriParams.to || element.textContent || '';
          import('@components/wallet/addressMenu').then(({default: openTonAddressMenu}) => {
            return openTonAddressMenu({address, element, event});
          });
        }
      });

      addAnchorListener<{}>({
        name: 'transfer',
        protocol: 'ton',
        noPathnameParams: true,
        noUriParams: true,
        callback: ({element}) => {
          if(!element) return;
          const link = this.makeLink(INTERNAL_LINK_TYPE.WALLET_SEND, {tonLink: element.href});
          return this.processInternalLink(link);
        }
      });
    }

    addAnchorListener<{
      uriParams: {
        balance: string,
        purpose: string
      }
    }>({
      name: 'stars_topup',
      protocol: 'tg',
      callback: ({uriParams}) => {
        const link = this.makeLink(INTERNAL_LINK_TYPE.STARS_TOPUP, uriParams);
        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{}>({
      name: 'stars',
      protocol: 'tg',
      callback: () => showStarsPopup()
    });

    (['ton', 'grams'] as const).forEach((name) => {
      addAnchorListener<{}>({
        name,
        protocol: 'tg',
        callback: () => showStarsPopup({ton: true})
      });
    });

    addAnchorListener<{pathnameParams: ['share', 'url'], uriParams: {url?: string, text?: string}}>({
      name: 'share',
      callback: ({pathnameParams, uriParams}) => {
        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.SHARE,
          url: uriParams.url,
          text: uriParams.text
        };

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      uriParams: {
        url?: string,
        text?: string
      }
    }>({
      name: 'msg_url',
      protocol: 'tg',
      callback: ({uriParams}) => {
        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.SHARE,
          url: uriParams.url,
          text: uriParams.text
        };

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{pathnameParams: ['nft', string]}>({
      name: 'nft',
      callback: ({pathnameParams}) => {
        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.UNIQUE_STAR_GIFT,
          slug: pathnameParams.slice(1).join('/') // support unescaped slash
        };

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      uriParams: {
        slug: string
      }
    }>({
      name: 'nft',
      protocol: 'tg',
      callback: ({uriParams}) => {
        const link = this.makeLink(INTERNAL_LINK_TYPE.UNIQUE_STAR_GIFT, uriParams);
        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      uriParams: {
        url: string
      },
    }>({
      name: 'iv',
      protocol: 'tg',
      noCancelEvent: true,
      callback: ({element, event}) => {
        if(!element || (event as MouseEvent)?.ctrlKey || (event as MouseEvent)?.metaKey) {
          return;
        }

        cancelEvent(event);
        const link = this.makeLink(INTERNAL_LINK_TYPE.INSTANT_VIEW, {url: element.href});
        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{
      pathnameParams: [InternalLink.InternalLinkNew['type'] | '']
    }>({
      name: 'new',
      protocol: 'tg',
      callback: ({pathnameParams}) => {
        const [type = ''] = pathnameParams;
        switch(type) {
          case 'contact':
            return showCreateContactPopup();
          case 'channel':
            return appSidebarLeft.createTab(AppNewChannelTab).open({});
          case 'group':
            return createNewGroupTab(appSidebarLeft);
          case '':
            return appSidebarLeft.createTab(AppContactsTab).open();
          default:
            return showUnsupportedLinkToast();
        }
      }
    });

    addAnchorListener<{
      pathnameParams: string[],
      uriParams: {highlight?: string}
    }>({
      name: 'settings',
      protocol: 'tg',
      callback: ({pathnameParams, uriParams}) => {
        // the table is written with trailing slashes in places and the generated index strips them: a path has to arrive here the way it was addressed there
        const path = pathnameParams.join('/').replace(/\/$/, '');
        switch(path) {
          case '':
            return (appSidebarLeft.getTab(AppSettingsTab) || appSidebarLeft.createTab(AppSettingsTab)).open();
          case 'edit':
          case 'edit/set-photo':
          case 'edit/first-name':
          case 'edit/last-name':
          case 'edit/bio':
          case 'edit/username':
          case 'edit/channel':
          case 'profile-photo': {
            // `noSame` hands back the editor when it is already open, and a tab inits once: the field is pointed at afterwards, from outside, as every other settings link points at its control
            const tab = appSidebarLeft.createTab(AppEditProfileTab);
            return tab.open(getEditProfileInitArgs()).then(async() => {
              // pointing at a field while the tab is still sliding in scrolls it
              await tab.shown;

              if(path === 'profile-photo' || path === 'edit/set-photo') {
                const avatarEdit = tab.container.querySelector<HTMLElement>('.avatar-edit');
                if(avatarEdit) shake(avatarEdit);
                return;
              }

              const [{findSettingsLink}, {focusControl, highlightSettingsEntry}] = await Promise.all([
                import('@lib/settingsSearch/link'),
                import('@lib/settingsSearch/highlight')
              ]);

              const key = findSettingsLink(path)?.highlight;
              if(!key) {
                return;
              }

              if(path === 'edit/channel') {
                highlightSettingsEntry(tab, key);
                return;
              }

              focusControl(key, {root: tab.container, middleware: tab.middlewareHelper.get()});
            });
          }
          case 'edit/birthday':
            return this.managers.appProfileManager.getProfile(rootScope.myId).then((userFull) => {
              showBirthdayPopup({
                initialDate: userFull.birthday,
                fromProfile: true,
                onSave: saveMyBirthday
              });
            });
          case 'edit/add-account':
            // tdesktop points at the control instead of starting the flow (`SettingsControl{InformationId(), "edit/add-account"}`); ours lives in the chat list's menu, so that menu is opened
            return appImManager.selectTab(APP_TABS.CHATLIST).then(() => {
              return this.highlightMenuItem(
                appSidebarLeft.sidebarEl.querySelector('.sidebar-header .btn-menu-toggle'),
                'MultiAccount.AddAccount'
              );
            });
          case 'edit/log-out': {
            // tdesktop shows Settings with the log-out control highlighted (`ShowLogOutMenu`): a link must not open the confirmation itself, so the header menu is opened and its item flashes
            const settingsTab = appSidebarLeft.getTab(AppSettingsTab) || appSidebarLeft.createTab(AppSettingsTab);
            return settingsTab.open().then(async() => {
              // a menu opened over a tab that is still sliding in would jump
              await settingsTab.shown;
              return this.highlightMenuItem(
                settingsTab.header.querySelector('.btn-menu-toggle'),
                'EditAccount.Logout'
              );
            });
          }

          // an alias of `tg://chats/emoji-status`, the way tdesktop keeps it
          case 'emoji-status':
            return this.showEmojiStatusPicker();

          case 'premium':
            return showPremiumPopup();
          case 'stars':
            return showStarsPopup();
          case 'stars/gift':
            return showGiftStarsPicker();
          case 'send-gift':
            return showSendGiftPicker();
          case 'send-gift/self':
            return showSendGiftPopup({peerId: rootScope.myId});

          // the own QR code, as tdesktop and Android open it; `/share` points at its Share button (tdesktop), where
          // Android presses it
          case 'qr-code':
            return showMyQrCodePopup();
          case 'qr-code/share':
            return showMyQrCodePopup(rootScope.myId, {highlightShare: true});

          case 'saved-messages':
            return appImManager.setPeer({peerId: appImManager.myId});
          case 'my-profile/posts/all-stories':
            return appSidebarLeft.createTab(AppMyStoriesTab).open(AppMyStoriesTab.getInitArgs());
          case 'my-profile/archived-posts':
            return appSidebarLeft.createTab(AppMyStoriesTab).open({
              ...AppMyStoriesTab.getInitArgs(),
              isArchive: true
            });
          case 'ton':
            return showStarsPopup({ton: true});

          // tdesktop, Android and iOS open the change-email screen itself, which
          // is what the Login Email row does — not the row to point at
          case 'login_email':
            return Promise.all([
              this.managers.passwordManager.getState(),
              import('@components/sidebarLeft/tabs/changeLoginEmail')
            ]).then(([passwordState, {openChangeLoginEmailTab}]) => {
              return openChangeLoginEmailTab(appSidebarLeft, passwordState);
            });

          case 'privacy/passkey':
          case 'privacy/passkey/create':
            return Promise.all([
              bindManagersToSession(this.managers).appAccountManager.getPasskeys(),
              import('@components/popups/passkey')
            ]).then(([{passkeys}, {openPasskeys}]) => {
              return openPasskeys(appSidebarLeft, createStore(passkeys), path.endsWith('/create'));
            });

          default:
            // every section the settings search indexes is addressable (@lib/settingsSearch/link); imported lazily to keep the index out of the startup bundle
            return import('@lib/settingsSearch/navigate').then(async({openSettingsDeepLink}) => {
              if(!await openSettingsDeepLink(path, uriParams.highlight || '', appSidebarLeft)) {
                showUnsupportedLinkToast();
              }
            }).catch((err) => console.error('settings link failed', path, err));
        }
      }
    });

    addAnchorListener<{
      pathnameParams: [InternalLink.InternalLinkContacts['type'] | '']
    }>({
      name: 'contacts',
      protocol: 'tg',
      callback: ({pathnameParams}) => {
        const [type = ''] = pathnameParams;
        switch(type) {
          case 'new':
            return showCreateContactPopup();
          case 'search':
          case '':
            return appSidebarLeft.createTab(AppContactsTab).open();
          case 'sort':
            return appSidebarLeft.createTab(AppContactsTab).open({highlight: 'sort'});
          default:
            return showUnsupportedLinkToast();
        }
      }
    });

    addAnchorListener<{
      pathnameParams: [InternalLink.InternalLinkChats['type'] | '']
    }>({
      name: 'chats',
      protocol: 'tg',
      callback: ({pathnameParams}) => {
        const [type] = pathnameParams;
        switch(type) {
          case 'search':
            return this.openChatListSearch();
          case 'emoji-status':
            return this.showEmojiStatusPicker();
          // tdesktop's `chats` section answers to these two paths and nothing
          // else — a bare `tg://chats` included
          default:
            return showUnsupportedLinkToast();
        }
      }
    });

    addAnchorListener<{pathnameParams: ['addstyle', string]}>({
      name: 'addstyle',
      callback: ({pathnameParams}) => {
        if(!pathnameParams[1]) {
          return;
        }

        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.ADD_AI_STYLE,
          slug: pathnameParams[1]
        };

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{pathnameParams: ['botinvite', string]}>({
      name: 'botinvite',
      callback: ({pathnameParams}) => {
        if(!pathnameParams[1]) {
          return;
        }

        return this.processInternalLink({
          _: INTERNAL_LINK_TYPE.BOT_INVITE,
          username: pathnameParams[1]
        });
      }
    });

    addAnchorListener<{uriParams: {username: string}}>({
      name: 'botinvite',
      protocol: 'tg',
      callback: ({uriParams}) => {
        if(!uriParams.username) {
          return;
        }

        return this.processInternalLink(this.makeLink(INTERNAL_LINK_TYPE.BOT_INVITE, uriParams));
      }
    });

    addAnchorListener<{pathnameParams: ['contact', string], uriParams: {free?: string}}>({
      name: 'contact',
      callback: ({pathnameParams, uriParams}) => {
        // the path keeps the token percent-encoded; a broken escape leaves it as it came, a dead link
        const token = tryDecodeURIComponent(pathnameParams[1] || '');

        const link: InternalLink = {
          _: INTERNAL_LINK_TYPE.CONTACT_TOKEN,
          token,
          free: uriParams.free
        };

        return this.processInternalLink(link);
      }
    });

    addAnchorListener<{uriParams: {token?: string, free?: string}}>({
      name: 'contact',
      protocol: 'tg',
      callback: ({uriParams}) => {
        const link = this.makeLink(INTERNAL_LINK_TYPE.CONTACT_TOKEN, {token: uriParams.token || '', free: uriParams.free});
        return this.processInternalLink(link);
      }
    });
  }

  private showEmojiStatusPicker() {
    const managers = bindManagersToSession(this.managers);
    const statusBtn = appSidebarLeft.sidebarEl.querySelector<HTMLElement>('.sidebar-emoji-status');

    // no button means no premium: the same promo the control itself shows without it (tdesktop: ShowPremiumPreviewBox). Nothing to reach, so nothing is closed to reach it
    if(!statusBtn) {
      return showPremiumPopup({feature: 'emoji_status'});
    }

    return appImManager.selectTab(APP_TABS.CHATLIST).then(async() => {
      // the button belongs to the chat list's own header, so whatever is
      // stacked over the list has to go — the natural way, letting a tab
      // that asks before closing ask
      if(!await appSidebarLeft.closeEverythingInsideNaturally()) {
        return;
      }

      // the button opens the picker on its own and plays its animation when the status changes; only a collapsed column hides it, and a hidden anchor would leave the picker in the corner of the screen
      if(statusBtn.offsetParent) {
        simulateClickEvent(statusBtn);
        return;
      }

      const {openEmojiStatusPicker} = await import('@components/sidebarLeft/emojiStatusPicker');
      openEmojiStatusPicker({
        managers,
        anchorElement: statusBtn.closest<HTMLElement>('.sidebar-header') || statusBtn
      });
    });
  }

  private async openChatListSearch() {
    await appImManager.selectTab(APP_TABS.CHATLIST);

    if(!await appSidebarLeft.closeEverythingInsideNaturally()) {
      return;
    }

    appSidebarLeft.initSearch().open();
  }

  private async highlightMenuItem(toggle: HTMLElement | null, key: LangPackKey) {
    if(!toggle) {
      return;
    }

    const {highlightMenuControl} = await import('@lib/settingsSearch/highlight');
    highlightMenuControl(toggle, key);
  }

  /** A link of `type` with what its address carries: the parameters an address spells come first, so none of them (`_=…`) chooses what the link is */
  private makeLink<T extends INTERNAL_LINK_TYPE>(type: T, uriParams: Omit<InternalLinkTypeMap[T], '_'>) {
    return {
      ...uriParams,
      _: type
    } as any as InternalLinkTypeMap[T];
  }

  /** A link's `?free=<code>`, spent on the user it names, as Android does: their chat opens whatever the answer, and a moment later says whether their message fee is gone for us. A link of one's own only opens the own chat */
  private async importNoPaidMessagesToken(managers: AppManagers, user: User.user, token: string) {
    const peerId = user.id.toPeerId(false);
    if(user.pFlags.self) {
      return appImManager.setInnerPeer({peerId});
    }

    const session = getManagersSession(managers);
    let error: ApiError | undefined;
    try {
      await managers.appUsersManager.importNoPaidMessagesToken(user.id, token);
    } catch(err) {
      error = err as ApiError;
    }

    if(isSessionLeaving(session)) return;
    await appImManager.setInnerPeer({peerId});
    await pause(NO_PAID_TOKEN_TOAST_DELAY);
    if(isSessionLeaving(session)) return;
    if(error) {
      toastNew({langPackKey: error.type?.startsWith('USER_') ? 'NoPaidMessagesToken.UserInvalid' : 'NoPaidMessagesToken.Invalid'});
      return;
    }

    toastNew({
      langPackKey: 'NoPaidMessagesToken.Imported',
      langPackArguments: [await wrapPeerTitle({peerId, onlyFirstName: true})]
    });
  }

  /** The link of a request to delete the account: the code it sends cancels that request */
  private async confirmPhone({phone, hash}: {phone?: string, hash?: string}) {
    if(!phone || !hash) {
      toastNew({langPackKey: 'ConfirmPhone.LinkInvalid'});
      return;
    }

    if(this.sendingConfirmPhoneCode) {
      return;
    }

    const managers = bindManagersToSession(this.managers);
    let sentCode: AuthSentCode;
    this.sendingConfirmPhoneCode = true;
    try {
      sentCode = await managers.appAccountManager.sendConfirmPhoneCode(hash);
    } catch(err) {
      if((err as ApiError)?.type?.startsWith('FLOOD_WAIT_')) {
        toastNew({langPackKey: 'PasscodeLock.TooManyAttempts'});
      } else if(!toastLinkRefused(err as ApiError, 'ConfirmPhone.LinkInvalid', managers)) {
        toastError(err as ApiError, 'send confirm phone code failed', managers);
      }

      return;
    } finally {
      this.sendingConfirmPhoneCode = false;
    }

    showConfirmPhonePopup({managers, phone, phoneCodeHash: (sentCode as AuthSentCode.authSentCode).phone_code_hash});
  }

  /** `t.me/<username>?free=<code>`: the code removes the message fee of the user it names; the rest of the link is not looked at. A name that is not a user's is "no account", as on Android */
  private async useNoPaidMessagesToken(link: InternalLink.InternalLinkMessage) {
    const token = link.free;
    if(!token) {
      return;
    }

    const managers = bindManagersToSession(this.managers);
    const peer = await this.resolveLinkUsername(link.domain, managers);
    if(!peer) {
      return;
    }

    if(peer._ !== 'user') {
      toastNew({langPackKey: 'NoUsernameFound'});
      return;
    }

    await this.importNoPaidMessagesToken(managers, peer, token);
  }

  /** Tells the server whose affiliate link is followed, before the bot is opened: false when the link leads nowhere any more. A failure that is not the code's leaves the opening to say what is wrong */
  private async useReferer(username: string, referer: string, managers: AppManagers) {
    let error: ApiError | undefined;
    try {
      await managers.appUsersManager.resolveUsername(username, referer);
    } catch(err) {
      missUnlessSessionEnded(err as ApiError);
      error = err as ApiError;
    }

    if(isSessionLeaving(getManagersSession(managers))) {
      return false;
    }

    if(error?.type === 'STARREF_EXPIRED') {
      toastNew({langPackKey: 'ContactLinkInvalid'});
      return false;
    }

    // * the bot known by the name here has given it up
    if(error?.type === 'USERNAME_NOT_OCCUPIED' || error?.type === 'USERNAME_INVALID') {
      this.showUsernameResolveError(error, managers);
      return false;
    }

    return true;
  }

  public processMessageLink = async(link: InternalLink.InternalLinkMessage) => {
    const managers = bindManagersToSession(this.managers);
    if(link.referer && !await this.useReferer(link.domain, link.referer, managers)) {
      return;
    }

    if(link.free) {
      return this.useNoPaidMessagesToken(link);
    }

    if(link.game) {
      return this.shareGame(link);
    }

    if(link.startgroup !== undefined || link.startchannel !== undefined) {
      const requestedRights = parseBotAdminRights(link.admin);
      const scope = getBotAddToChatScope(link, requestedRights);
      return this.resolveLinkUsername(link.domain, managers).then(async(peer) => {
        if(!peer) {
          return;
        }

        if(peer._ === 'user' && peer.pFlags.bot) {
          await showAddBotToChat({
            botId: peer.id as BotId,
            scope,
            startParam: link.startgroup,
            requestedRights
          });
          return;
        }

        await appImManager.openUsername({userName: link.domain});
      });
    }

    if(link.direct !== undefined) {
      const peer = await this.resolveLinkUsername(link.domain, managers);
      if(!peer) {
        return;
      }

      // a chat with no direct messages opens itself, as in tdesktop
      const monoforumId = peer._ === 'channel' && !peer.pFlags.monoforum ? peer.linked_monoforum_id : undefined;
      if(monoforumId !== undefined) {
        // the resolved channel comes without its direct messages chat, which the full info brings
        let isKnown = await managers.appChatsManager.hasChat(monoforumId);
        if(!isKnown) {
          try {
            await managers.appProfileManager.getChannelFull(peer.id);
          } catch(err) {
            // * the channel is not opened in their place, as in tdesktop
            this.showUsernameResolveError(err as ApiError, managers);
            return;
          }

          isKnown = await managers.appChatsManager.hasChat(monoforumId, true);
        }

        if(isSessionLeaving(getManagersSession(managers))) {
          return;
        }

        if(isKnown) {
          return appImManager.setInnerPeer({
            peerId: monoforumId.toPeerId(true),
            stack: link.stack,
            text: link.text
          });
        }
      }
    }

    const postId = link.post ? +link.post : undefined;
    const commentId = link.comment ? +link.comment : undefined;
    const threadId = link.thread ? +link.thread : undefined;

    return appImManager.openUsername({
      userName: link.domain,
      lastMsgId: postId,
      pollOption: link.option,
      commentId,
      startParam: link.start,
      stack: link.stack,
      threadId,
      mediaTimestamp: parseLinkVideoTimestamp(link.t),
      text: link.text,
      wholeAlbum: link.single === undefined
    });
  };

  /** `t.me/<bot>?game=<short_name>`: the game goes to a chat the user picks (a forum's topic, never Saved Messages) once they confirm, and that chat opens (tdesktop's `ShowShareGameBox`). A name that is not a bot's opens as it would without the game */
  private async shareGame(link: InternalLink.InternalLinkMessage): Promise<unknown> {
    const shortName = link.game;
    if(!shortName) {
      return;
    }

    const managers = bindManagersToSession(this.managers);
    const bot = await managers.appUsersManager.resolveUserByUsername(link.domain).catch(missUnlessSessionEnded);
    if(!bot || !bot.pFlags.bot) {
      return this.processMessageLink({...link, game: undefined, referer: undefined});
    }

    let chosen: Awaited<ReturnType<typeof showSharingPicker2Popup>>;
    try {
      chosen = await showSharingPicker2Popup({
        chatRightsActions: ['send_games'],
        exceptSelf: true
      });

      await confirmationPopup({
        descriptionLangKey: 'SendGameToText',
        descriptionLangArgs: [await wrapPeerTitle({peerId: chosen.peerId, threadId: chosen.threadId ?? chosen.monoforumThreadId})],
        button: {langKey: 'OK'}
      });
    } catch{
      return;
    }

    // * confirmed for the account it was asked on: nothing is sent or opened once the tab is on another
    if(isSessionLeaving(getManagersSession(managers))) {
      return;
    }

    const {peerId, threadId, monoforumThreadId} = chosen;
    managers.appGamesManager.shareGame({
      peerId,
      threadId,
      monoforumThreadId,
      botId: bot.id,
      shortName
    }).catch((err: ApiError) => {
      // no message stands for the game until the server sends it, so the chat cannot show that it failed: said here, as tdesktop does; what has its own popup (showSendError) is said already
      if(err?.type === 'MIDDLEWARE' || err?.type === 'PEER_FLOOD' || err?.type === 'USER_BANNED_IN_CHANNEL' || err?.type?.startsWith('SLOWMODE_WAIT')) {
        return;
      }

      toastNew({langPackKey: 'Error.AnError'});
    });

    return appImManager.setInnerPeer({peerId, threadId, monoforumThreadId});
  }

  public processPrivatePostLink = async(link: InternalLink.InternalLinkPrivatePost) => {
    const managers = bindManagersToSession(this.managers);
    const chatId = link.channel.toChatId();
    const userId = link.channel.toUserId();

    let {chat, isBotforum, user} = await namedPromises({
      chat: managers.appChatsManager.getChat(chatId),
      isBotforum: managers.appUsersManager.isBotforum(userId),
      user: managers.appUsersManager.getUser(userId)
    });

    if(!chat && !isBotforum) {
      try {
        await managers.appChatsManager.resolveChannel(chatId);
      } catch(err) {
        toastNew({langPackKey: 'LinkNotFound'});
        throw err;
      }

      chat = await managers.appChatsManager.getChat(chatId);
      if(chat?._ !== 'channel') {
        toastNew({langPackKey: 'LinkNotFound'});
        return;
      }
    }

    const postId = +link.post;
    const threadId = link.thread ? +link.thread : undefined;
    const commentId = link.comment ? +link.comment : undefined;

    return appImManager.op({
      peer: chat || user,
      lastMsgId: postId,
      threadId,
      commentId,
      pollOption: link.option,
      stack: link.stack,
      mediaTimestamp: parseLinkVideoTimestamp(link.t),
      wholeAlbum: link.single === undefined
    });
  };

  public processStickerSetLink = (link: InternalLink.InternalLinkStickerSet | InternalLink.InternalLinkEmojiSet) => {
    return showStickersPopup(getStickerSetInputByShortName(link.set), link._ === INTERNAL_LINK_TYPE.EMOJI_SET);
  };

  public processJoinChatLink = (link: InternalLink.InternalLinkJoinChat) => {
    const managers = bindManagersToSession(this.managers);
    return managers.appChatInvitesManager.checkChatInvite(link.invite).then(async(chatInvite) => {
      if(!chatInvite) {
        return;
      }

      if(chatInvite._ === 'chatInviteAlready' ||
        chatInvite._ === 'chatInvitePeek'/*  && chatInvite.expires > tsNow(true) */) {
        // `open` (not `setInnerPeer`) so a forum routes through `op` and opens the topics tab in the left sidebar (as for openChatFromInvite)
        appImManager.open({
          peerId: chatInvite.chat.id.toPeerId(true)
        });
        return;
      }

      if(chatInvite.subscription_pricing && !chatInvite.pFlags.can_refulfill_subscription) {
        const inputInvoice: InputInvoice = {
          _: 'inputInvoiceChatInviteSubscription',
          hash: link.invite
        };

        const popup = await createPaymentPopup({
          inputInvoice,
          chatInvite,
          noPaymentForm: true
        });

        popup.addEventListener('finish', (result) => {
          if(result === 'paid') {
            this.processJoinChatLink(link);
          }
        });

        return popup;
      }

      return showJoinChatInvitePopup(link.invite, chatInvite as any);
    }, (err: ApiError) => {
      // an expired link has a toast of its own; any other refusal (INVITE_HASH_INVALID: mistyped, cut short) is a dead link too, as tdesktop says on a 400 (lng_group_invite_bad_link, VoiceChat.LinkInvalid here). Anything else (MIDDLEWARE) says nothing
      toastLinkRefused(err, err.type === 'INVITE_HASH_EXPIRED' ? 'InviteExpired' : 'VoiceChat.LinkInvalid', managers);
    });
  };

  /** A chat's video chat or live stream (t.me/<chat>?videochat, ?voicechat, ?livestream, tg://voicechat?chat_id=…&id=…): the chat is opened first; a link then joins only the call running there, the one it names, never a new one, and only once asked (`joinCallFromLink`, as tdesktop's joinVoiceChatFromLink). Only the service message's own anchor joins as the chat's Join button does (tdesktop GroupCallClickHandler): the same address can come from anywhere */
  public processVoiceChatLink = async(
    link: InternalLink.InternalLinkVoiceChat,
    options?: {fromServiceMessage?: boolean}
  ) => {
    let peerId: PeerId;
    if(link.chat_id !== undefined) {
      if(!IS_GROUP_CALL_SUPPORTED || !link.id) {
        return;
      }

      peerId = link.chat_id.toPeerId(true);
    } else if(link.domain) {
      const peer = await this.resolveLinkUsername(link.domain);
      if(!peer) {
        return;
      }

      // * a call is a chat's: a user's link is the user's (tdesktop shows the peer)
      if(peer._ === 'user') {
        return appImManager.openUsername({userName: link.domain});
      }

      peerId = peer.id.toPeerId(true);
    } else {
      return;
    }

    if(appImManager.chat.peerId !== peerId) {
      await appImManager.setInnerPeer({peerId});
    }

    if(options?.fromServiceMessage) {
      return appImManager.joinGroupCall(peerId, link.id);
    }

    const inviteHash = link.livestream ?? link.videochat ?? link.voicechat;
    return appImManager.joinCallFromLink(peerId, link.id, inviteHash || undefined);
  };

  public processConferenceCallLink = (
    link: InternalLink.InternalLinkConferenceCall,
    options?: JoinConferenceOptions
  ) => {
    if(typeof(link.slug) !== 'string' || !CONFERENCE_CALL_SLUG_REGEXP.test(link.slug)) {
      toastNew({langPackKey: 'InviteExpired'});
      return Promise.resolve();
    }

    return appImManager.joinConference({_: 'inputGroupCallSlug', slug: link.slug}, options);
  };

  /** Sender of the message a link was clicked in, named in the conference join confirmation (tdesktop threads the clicked item through the click handler's context; here the click is the only thread back). A surface that already knows its message says so on the anchor it builds (`getWebPageActionOnClick`); otherwise the bubble the link is text in identifies it */
  private getClickedMessageSenderPeerId(element?: HTMLElement, event?: Event) {
    const target = getEventTargetElement(event);
    const stamped = element?.dataset?.fromId ||
      (target && findUpAttribute(target, 'data-from-id'))?.dataset.fromId;
    if(stamped) {
      return stamped.toPeerId();
    }

    const bubble = findUpClassName(element, 'bubble') ||
      (target && findUpClassName(target, 'bubble'));
    const chat = appImManager.chat;
    if(!bubble || !bubble.dataset.mid || !chat || bubble.dataset.peerId !== '' + chat.peerId) {
      return;
    }

    return chat.getMessage(makeFullMid(chat.peerId, +bubble.dataset.mid))?.fromId;
  }

  // the bot's owner picks whom to invite; to anyone else the link is the bot (tdesktop)
  public processBotInviteLink = async(link: InternalLink.InternalLinkBotInvite) => {
    const managers = bindManagersToSession(this.managers);
    const peer = await this.resolveLinkUsername(link.username, managers);
    if(!peer) {
      return;
    }

    if(canInviteToBot(peer as User.user)) {
      const {default: showInviteToBotPopup} = await import('@components/popups/inviteToBot');
      showInviteToBotPopup((peer as User.user).id, managers);
      return;
    }

    return appImManager.setInnerPeer({peerId: peer.id.toPeerId(peer._ !== 'user')});
  };

  public processAddAiStyleLink = async(link: InternalLink.InternalLinkAddAiStyle) => {
    if(this.processingAddAiStyleSlugs.has(link.slug)) return;
    this.processingAddAiStyleSlugs.add(link.slug);

    try {
      const {module: {default: showViewTonePopup}, tone, tones} = await namedPromises({
        module: import('@components/popups/aiEditorPopup/viewTonePopup'),
        tone: this.managers.aiTonesManager.getToneBySlug(link.slug),
        tones: this.managers.aiTonesManager.getTones()
      });
      if(!tone) throw new Error();

      const savedTones = tones.filter((t) => t._ === 'aiComposeTone').length;
      const isSaved = !tone.pFlags.creator && tones.some((t) => t._ === 'aiComposeTone' && t.id.toString() === tone.id.toString());

      showViewTonePopup({
        tone,
        isSaved,
        savedTones,
        HotReloadGuard: SolidJSHotReloadGuardProvider
      });
    } catch{
      toastNew({
        langPackKey: 'AiEditor.StyleNotFound'
      });
    } finally {
      this.processingAddAiStyleSlugs.delete(link.slug);
    }
  };

  public processUserPhoneNumberLink = (link: InternalLink.InternalLinkUserPhoneNumber) => {
    const managers = bindManagersToSession(this.managers);
    return managers.appUsersManager.resolvePhone(link.phone).then((user): Promise<unknown> => {
      if(link.free) {
        return this.importNoPaidMessagesToken(managers, user as User.user, link.free);
      }

      return appImManager.setInnerPeer({
        peerId: user.id.toPeerId(false),
        text: link.text
      });
    }).catch((err: ApiError) => {
      if(err.type === 'PHONE_NOT_OCCUPIED') {
        toastNew({langPackKey: 'Alert.UserDoesntExists'});
      }
    });
  };

  public processInvoiceLink = (link: InternalLink.InternalLinkInvoice) => {
    const {slug} = link;
    const managers = bindManagersToSession(this.managers);
    // * an account session's own: another's, or the same account's once switched back to, opens its own form
    const session: object = getSessionOf(managers) || this;
    let invoicesBySlug = this.invoicesBySession.get(session);
    if(!invoicesBySlug) this.invoicesBySession.set(session, invoicesBySlug = new Map());
    let opening = invoicesBySlug.get(slug);
    if(opening) {
      return opening;
    }

    opening = managers.appPaymentsManager.getInputInvoiceBySlug(slug).then((inputInvoice) => {
      return managers.appPaymentsManager.getPaymentForm(inputInvoice).then((paymentForm) => {
        return createPaymentPopup({inputInvoice, paymentForm});
      }, (err) => {
        toastPaymentError(err as ApiError, 'invoice link error', managers);
        throw err;
      });
    });

    // * kept as long as the form is (tdesktop's process lives as long as its panel): until it ends - every form does,
    // * one that could not be made too - or does not open
    invoicesBySlug.set(slug, opening);
    const ended = opening.then(paymentFinished);
    return forgetSettledRequest(invoicesBySlug, slug, opening, ended);
  };

  /**
   * The chat on screen now, for a Mini App to be launched from it later: the app is given the chat its link was pressed
   * in, wherever the person is by then (as in tdesktop)
   */
  private launchWebAppFromHere() {
    const params = appImManager.chat.getMessageSendingParams();
    return (options: Partial<RequestWebViewOptions>) => appImManager.chat.openWebApp(options, params);
  }

  /** The same for a chat that was just being opened for the app: the person may have opened another one meanwhile */
  private launchWebAppFrom(peerId: PeerId) {
    return appImManager.chat.peerId === peerId ?
      this.launchWebAppFromHere() :
      (options: Partial<RequestWebViewOptions>) => appImManager.chat.openWebApp(options, {peerId});
  }

  public processAttachMenuBotLink = async(link: InternalLink.InternalLinkAttachMenuBot) => {
    const managers = bindManagersToSession(this.managers);
    let launchWebApp = this.launchWebAppFromHere();
    const botUsername = link.attach || link.domain || (link.nestedLink as InternalLink.InternalLinkMessage).domain;
    let user: User.user | undefined;
    let error: ApiError | undefined;
    try {
      user = await managers.appUsersManager.resolveUserByUsername(botUsername);
    } catch(err) {
      missUnlessSessionEnded(err as ApiError);
      error = err as ApiError;
    }

    // * the chat the app is launched for is of the account the link was pressed in
    if(isSessionLeaving(getManagersSession(managers))) return;

    let processInternalLinkResult: any;
    if(link.attach !== undefined && link.nestedLink) {
      processInternalLinkResult = this.processInternalLink(link.nestedLink);
    }

    if(error) {
      this.showUsernameResolveError(error, managers);
      return;
    }

    // only a bot has an app: a link naming anyone else opens their chat, as tdesktop does
    if(link.attach === undefined && link.nestedLink && !user?.pFlags.bot) {
      return this.processInternalLink(link.nestedLink);
    }

    if(!user?.pFlags.bot_attach_menu) {
      toastNew({langPackKey: 'BotCantAddToAttachMenu'});
      return;
    }

    if(processInternalLinkResult) {
      await processInternalLinkResult;
      const {domain, comment} = link.nestedLink as InternalLink.InternalLinkMessage;
      // a link to a phone number has no name, and one to a comment opens another chat, the discussion
      if(domain && !comment) {
        const peer = await managers.appUsersManager.resolveUsername(domain).catch(missUnlessSessionEnded);
        // it names nobody, which has been said by now: there is no chat for the app
        if(!peer) {
          return;
        }

        launchWebApp = this.launchWebAppFrom(peer.id.toPeerId(peer._ !== 'user'));
      } else {
        launchWebApp = this.launchWebAppFromHere();
      }
    }

    const attachMenuBot = await appImManager.toggleBotInAttachMenu(user.id, true);

    if(link.choose) {
      const choose = splitBotLinkList(link.choose) as TelegramChoosePeerType[];
      const verifyMap: {
        [type in TelegramChoosePeerType]: AttachMenuPeerType['_']
      } = {
        bots: 'attachMenuPeerTypeBotPM',
        users: 'attachMenuPeerTypePM',
        groups: 'attachMenuPeerTypeChat',
        channels: 'attachMenuPeerTypeBroadcast'
      };

      const filteredTypes = choose.filter((type) => {
        const peerTypePredicate = verifyMap[type];
        return !!attachMenuBot.peer_types?.some((peerType) => peerType._ === peerTypePredicate);
      });

      const chosenPeerId = await showPickUser3Popup(filteredTypes);
      await appImManager.setInnerPeer({peerId: chosenPeerId});
      launchWebApp = this.launchWebAppFrom(chosenPeerId);
    }

    launchWebApp({attachMenuBot, startParam: link.startattach});
  };

  public processWebAppLink = async(link: InternalLink.InternalLinkWebApp) => {
    const managers = bindManagersToSession(this.managers);
    const launchWebApp = this.launchWebAppFromHere();
    if(link.referer && !await this.useReferer(link.domain, link.referer, managers)) {
      return;
    }

    let user: User.user | undefined;
    try {
      user = await managers.appUsersManager.resolveUserByUsername(link.domain);
    } catch(err) {
      this.showUsernameResolveError(err as ApiError, managers);
      return;
    }

    if(!user?.pFlags.bot) {
      return appImManager.openUsername({userName: link.domain});
    }

    const botId = user.id;
    const commonOptions: Partial<RequestWebViewOptions> = {
      compact: link.mode === 'compact',
      fullscreen: link.mode === 'fullscreen',
      startParam: link.startapp,
      botId
    };

    // a link that does not show where it leads asks before it launches an app, whatever the user did with the bot before (Android's launch alert for a hidden link to an app): the answer is kept so openWebApp does not ask again, for the account it was asked on only
    const confirmIfMasked = async() => {
      if(!link.masked) return true;
      await appImManager.confirmBotWebView({botId, ignoreConfirmedState: true});
      return !isSessionLeaving(getManagersSession(managers));
    };

    if(!link.appname) {
      if(!user.pFlags.bot_has_main_app) {
        toastNew({langPackKey: 'Alert.BotAppDoesntExist'});
        return;
      }

      if(!(await confirmIfMasked())) return;

      launchWebApp({
        ...commonOptions,
        main: true
      });

      return;
    }

    let messagesBotApp: MessagesBotApp;
    try {
      messagesBotApp = await managers.appAttachMenuBotsManager.getBotApp(botId, link.appname);
    } catch(err) {
      if((err as ApiError).type === 'BOT_APP_INVALID') {
        toastNew({langPackKey: 'Alert.BotAppDoesntExist'});
        return;
      } else {
        throw err;
      }
    }

    // a bot of the attachment menu is asked about before it is added, so a refusal adds nothing: being in the menu says the user added the bot once, not that they mean to open whatever app a link names now
    if(user.pFlags.bot_attach_menu && !(await confirmIfMasked())) {
      return;
    }

    const attachMenuBot = user.pFlags.bot_attach_menu && await appImManager.toggleBotInAttachMenu(botId, true);

    let haveWriteAccess: boolean | undefined;
    if(attachMenuBot) {

    } else if(link.masked || messagesBotApp.pFlags.inactive) {
      haveWriteAccess = await appImManager.confirmBotWebViewInner({
        botId,
        requestWriteAccess: messagesBotApp.pFlags.request_write_access,
        showDisclaimer: user.pFlags.bot_attach_menu && messagesBotApp.pFlags.inactive
      });
    }

    launchWebApp({
      ...commonOptions,
      attachMenuBot,
      writeAllowed: haveWriteAccess,
      app: messagesBotApp.app as BotApp.botApp,
      noConfirmation: !attachMenuBot,
      hasSettings: messagesBotApp.pFlags.has_settings
    });
  };

  public processListLink = async(link: InternalLink.InternalLinkAddList) => {
    const managers = bindManagersToSession(this.managers);
    let chatlistInvite: ChatlistsChatlistInvite;
    try {
      chatlistInvite = await managers.filtersStorage.checkChatlistInvite(link.slug);
    } catch(err) {
      if(toastLinkRefused(err as ApiError, 'SharedFolder.Link.Expired', managers)) {
        return;
      }

      throw err;
    }

    // * the owner took every chat out of it: tdesktop and Android say the same as for a broken link
    if(chatlistInvite._ === 'chatlists.chatlistInvite' && !chatlistInvite.peers.length) {
      toastNew({langPackKey: 'SharedFolder.Link.Expired'});
      return;
    }

    showSharedFolderInvitePopup({
      chatlistInvite,
      slug: link.slug
    });
  };

  public processStoryLink = async(link: InternalLink.InternalLinkStory) => {
    const managers = bindManagersToSession(this.managers);
    const target = getEventTargetElement(window.event);
    // a link in the message's text, or in the card's own, may name another story than the card shows
    const isPressOnCard = !!target?.closest('a, .webpage')?.classList.contains('webpage');
    const bubble = isPressOnCard && findUpClassName(target, 'bubble');
    if(bubble && bubble.classList.contains('story')) {
      const media = bubble.querySelector('.media-container')?.querySelector<HTMLElement>('img, video');
      if(media) simulateClickEvent(media);
      return;
    }

    const peer = await this.resolveLinkUsername(link.domain, managers);
    if(!peer) {
      return;
    }

    const peerId = peer.id.toPeerId(peer._ !== 'user');
    // * `t.me/<name>/s/live` names the peer's current live stream, not a story id — open the peer's
    // * stories, as tdesktop does
    if(link.story === 'live') {
      const peerStories = await managers.appStoriesManager.getPeerStories(peerId);
      if(!peerStories?.stories.length) {
        toastNew({langPackKey: 'NoStoryFound'});
        return;
      }

      createStoriesViewerWithPeer({peerId});
      return;
    }

    const storyItem = await managers.appStoriesManager.getStoryById(peerId, +link.story);
    if(!storyItem) {
      toastNew({langPackKey: 'NoStoryFound'});
      return;
    }

    createStoriesViewerWithPeer({
      peerId,
      id: +link.story
    });
  };

  public processBoostLink = async(link: InternalLink.InternalLinkBoost) => {
    let peerId = link.channel ? link.channel.toPeerId(true) : undefined;
    if(peerId === undefined) {
      if(!link.domain) {
        return;
      }

      const chat = await this.resolveLinkUsername(link.domain) as Chat;
      if(!chat) {
        return;
      }

      peerId = chat.id.toPeerId(true);
    }

    showBoostPopup(peerId);
  };

  public processPremiumFeaturesLink = async(link: InternalLink.InternalLinkPremiumFeatures) => {
    if(rootScope.premium) {
      toastNew({langPackKey: 'Premium.Offset.AlreadyHave'});
      return;
    }

    showPremiumPopup({ref: link.ref || 'deeplink'});
  };

  public processGiftCodeLink = (link: InternalLink.InternalLinkGiftCode) => {
    showGiftLinkPopup(link.slug, link.stack);
  };

  public processBusinessChatLink = async(link: InternalLink.InternalLinkBusinessChat) => {
    const managers = bindManagersToSession(this.managers);
    let resolved: Awaited<ReturnType<typeof managers.appBusinessManager.resolveBusinessChatLink>>;
    try {
      resolved = await managers.appBusinessManager.resolveBusinessChatLink(link.slug);
    } catch(err) {
      if(toastLinkRefused(err as ApiError, 'BusinessLinkInvalid', managers)) {
        return;
      }

      throw err;
    }

    appImManager.setInnerPeer({
      peerId: resolved.peerId,
      text: resolved.message,
      entities: resolved.entities
    });
  };

  public processWalletSendLink = (link: InternalLink.InternalLinkWalletSend) => {
    return import('@components/wallet').then(({default: showWalletPopup}) => {
      showWalletPopup({send: {
        to: link.to,
        amount: link.amount,
        comment: link.text,
        // Match Android's link flag parsing. The strings `0` and `false` turn the flag off.
        encrypted: !!link.encrypted && !/^(0|false)$/i.test(link.encrypted),
        tonLink: link.tonLink
      }});
    });
  };

  public processTonConnectLink = (link: InternalLink.InternalLinkTonConnect) => {
    return import('@components/wallet/tonConnect').then(({openTonConnectLink}) => openTonConnectLink(link.url));
  };

  public processStarsTopupLink = async(link: InternalLink.InternalLinkStarsTopup) => {
    let balance: number;
    try {
      balance = +(await prefetchStars());
    } catch(err) {
      toastError(err as ApiError, 'stars balance error');
      return;
    }

    const purpose = link.purpose || 'topup';
    const onTopup = (stars: number) => toastNew({langPackKey: 'Stars.TopUp.Acquired', langPackArguments: [stars]});

    const itemPrice = +link.balance;
    if(balance >= itemPrice) {
      toastNew({
        langPackKey: 'Stars.TopUp.Enough',
        langPackArguments: [
          anchorCallback(() => {
            hideToast();
            showStarsPopup({
              onTopup,
              purpose
            });
          })
        ]
      });
      return;
    }

    showStarsPopup({
      itemPrice,
      onTopup,
      purpose
    });
  };

  public processShareLink = async(link: InternalLink.InternalLinkShare) => {
    const managers = bindManagersToSession(rootScope.managers);
    const {peerId, threadId, monoforumThreadId} = await showSharingPicker2Popup();
    // the shared text becomes a draft of the chosen chat, any chat (tdesktop's `MainWidget::shareUrl`); `setInnerPeer({text})` is the `?text=` deep-link path, which only prefills private chats
    const text = [link.url, link.text].filter(Boolean).join('\n');
    if(text) {
      await managers.appDraftsManager.setDraft(peerId, (threadId || monoforumThreadId)!, preventInlineBotQuery({text}).text);
    }

    appImManager.setInnerPeer({peerId, threadId, monoforumThreadId});
  };

  public processUniqueStarGiftLink = async(link: InternalLink.InternalLinkUniqueStarGift) => {
    const gift = await this.managers.appGiftsManager.getGiftBySlug(link.slug).catch(noop);
    if(!gift) {
      toastNew({langPackKey: 'Error.AnError'});
      return;
    }

    showStarGiftInfoPopup({gift});
  };

  public processStarGiftCollectionLink = async(link: InternalLink.InternalLinkStarGiftCollection) => {
    const peer = await this.resolveLinkUsername(link.domain);
    if(!peer) {
      return;
    }

    const peerId = peer.id.toPeerId(peer._ !== 'user');
    if(appImManager.chat.peerId !== peerId) {
      await appImManager.setInnerPeer({peerId});
      await pause(500);
    }
    appSidebarRight.toggleSidebar(true, true);
    const sharedMediaTab = appSidebarRight.sharedMediaTab;
    if(!sharedMediaTab) return;
    await sharedMediaTab.setSearchTab('gifts');
    if(appSidebarRight.sharedMediaTab !== sharedMediaTab) return;
    sharedMediaTab.searchSuper.stargiftsActions?.setFilters({chosenCollection: Number(link.id)});
  };

  public processStoryAlbumLink = async(link: InternalLink.InternalLinkStoryAlbum) => {
    const peer = await this.resolveLinkUsername(link.domain);
    if(!peer) {
      return;
    }

    const peerId = peer.id.toPeerId(peer._ !== 'user');
    const albumId = +link.id;

    if(peerId === rootScope.myId) {
      const existing = appSidebarRight.getTab(AppMyStoriesTab);
      if(existing) {
        (existing as any).setAlbum(albumId);
        return;
      }

      await appSidebarRight.createTab(AppMyStoriesTab).open({...AppMyStoriesTab.getInitArgs(), initialAlbumId: albumId});
      appSidebarRight.toggleSidebar(true, true);
    } else {
      if(appImManager.chat.peerId !== peerId) {
        await appImManager.setInnerPeer({peerId});
        await pause(500);
      }
      appSidebarRight.toggleSidebar(true, true);
      const sharedMediaTab = appSidebarRight.sharedMediaTab;
      if(!sharedMediaTab) return;
      await sharedMediaTab.setSearchTab('stories');
      if(appSidebarRight.sharedMediaTab !== sharedMediaTab) return;
      sharedMediaTab.searchSuper.storiesSetAlbum?.(albumId);
    }
  };

  /** Someone's "My QR code" link: the server makes its owner a contact; a token that has expired, or a user who is gone, is a dead link (tdesktop's `resolveContactToken`). With `?free=<code>` the code is spent on them before their chat opens, as Android does */
  public processContactTokenLink = async(link: InternalLink.InternalLinkContactToken) => {
    const managers = bindManagersToSession(this.managers);
    const user = link.token ?
      await managers.appUsersManager.importContactToken(link.token).catch(missUnlessSessionEnded) :
      undefined;
    if(!user || user._ !== 'user' || user.pFlags.deleted) {
      toastNew({langPackKey: 'ContactLinkInvalid'});
      return;
    }

    if(link.free) {
      return this.importNoPaidMessagesToken(managers, user, link.free);
    }

    return appImManager.setInnerPeer({peerId: user.id.toPeerId(false)});
  };

  /** A tg:// link this client does not know: the server is asked about it and what it says is shown (tdesktop's `HandleUnknown`). With nothing to say, the link may still be another Telegram app's: it is offered to the system on a press of Open, as after the lookup the click no longer counts as the user's and the browser would block it */
  public processUnknownDeepLink = async(element: HTMLAnchorElement) => {
    const managers = bindManagersToSession(this.managers);
    // Match tdesktop by sending only the path before the query to getDeepLinkInfo.
    const path = element.href.replace(/^tg:(?:\/\/)?/i, '').split(/[?#]/)[0];
    const info = await managers.apiManager.getDeepLinkInfo(path).catch(missUnlessSessionEnded);
    if(info && info._ === 'help.deepLinkInfo') {
      return confirmationPopup({
        button: {langKey: 'OK', isCancel: true},
        description: wrapRichText(info.message, {entities: info.entities})
      }).catch(noop);
    }

    confirmOpenLink(element);
  };

  public processInstantViewLink = (link: InternalLink.InternalLinkInstantView) => {
    openInstantViewInAppBrowser({
      cachedPage: link.url,
      HotReloadGuardProvider: SolidJSHotReloadGuardProvider
    });
  };

  public processInternalLink(link: InternalLink) {
    const map: {
      [key in InternalLink['_']]?: (link: any) => any
    } = {
      [INTERNAL_LINK_TYPE.MESSAGE]: this.processMessageLink,
      [INTERNAL_LINK_TYPE.PRIVATE_POST]: this.processPrivatePostLink,
      [INTERNAL_LINK_TYPE.EMOJI_SET]: this.processStickerSetLink,
      [INTERNAL_LINK_TYPE.STICKER_SET]: this.processStickerSetLink,
      [INTERNAL_LINK_TYPE.JOIN_CHAT]: this.processJoinChatLink,
      [INTERNAL_LINK_TYPE.VOICE_CHAT]: this.processVoiceChatLink,
      [INTERNAL_LINK_TYPE.USER_PHONE_NUMBER]: this.processUserPhoneNumberLink,
      [INTERNAL_LINK_TYPE.INVOICE]: this.processInvoiceLink,
      [INTERNAL_LINK_TYPE.ATTACH_MENU_BOT]: this.processAttachMenuBotLink,
      [INTERNAL_LINK_TYPE.WEB_APP]: this.processWebAppLink,
      [INTERNAL_LINK_TYPE.ADD_LIST]: this.processListLink,
      [INTERNAL_LINK_TYPE.STORY]: this.processStoryLink,
      [INTERNAL_LINK_TYPE.BOOST]: this.processBoostLink,
      [INTERNAL_LINK_TYPE.PREMIUM_FEATURES]: this.processPremiumFeaturesLink,
      [INTERNAL_LINK_TYPE.GIFT_CODE]: this.processGiftCodeLink,
      [INTERNAL_LINK_TYPE.BUSINESS_CHAT]: this.processBusinessChatLink,
      [INTERNAL_LINK_TYPE.STARS_TOPUP]: this.processStarsTopupLink,
      [INTERNAL_LINK_TYPE.SHARE]: this.processShareLink,
      [INTERNAL_LINK_TYPE.UNIQUE_STAR_GIFT]: this.processUniqueStarGiftLink,
      [INTERNAL_LINK_TYPE.STAR_GIFT_COLLECTION]: this.processStarGiftCollectionLink,
      [INTERNAL_LINK_TYPE.STORY_ALBUM]: this.processStoryAlbumLink,
      [INTERNAL_LINK_TYPE.INSTANT_VIEW]: this.processInstantViewLink,
      [INTERNAL_LINK_TYPE.CONFERENCE_CALL]: this.processConferenceCallLink,
      [INTERNAL_LINK_TYPE.ADD_AI_STYLE]: this.processAddAiStyleLink,
      [INTERNAL_LINK_TYPE.CONTACT_TOKEN]: this.processContactTokenLink,
      [INTERNAL_LINK_TYPE.WALLET_SEND]: this.processWalletSendLink,
      [INTERNAL_LINK_TYPE.TON_CONNECT]: this.processTonConnectLink,
      [INTERNAL_LINK_TYPE.BOT_INVITE]: this.processBotInviteLink
    };

    const processor = map[link._];
    if(!processor) {
      console.warn('Not supported internal link:', link);
      return;
    }

    return processor(link);
  }
}

const internalLinkProcessor = new InternalLinkProcessor();
MOUNT_CLASS_TO && (MOUNT_CLASS_TO.internalLinkProcessor = internalLinkProcessor);
registerHotReloadGuard({internalLinkProcessor});
export default internalLinkProcessor;

if(import.meta.hot) import.meta.hot.accept();
