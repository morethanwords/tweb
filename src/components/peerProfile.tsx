import isBirthdayOnDate from '@helpers/date/isBirthdayOnDate';
import {batch, children, createContext, createEffect, createMemo, createResource, createSignal, For, JSX, lazy, on, onCleanup, Show, untrack, useContext} from 'solid-js';
import {render} from 'solid-js/web';
import Badge from '@components/badge';
import Section from '@components/section';
import getLinkedCommunityId from '@appManagers/utils/communities/getLinkedCommunityId';
import numberThousandSplitter from '@helpers/number/numberThousandSplitter';
import {useChat, usePeer} from '@stores/peers';
import {BusinessWorkHours, Chat, ChatFull, GeoPoint, GroupCall, HelpTimezonesList, InputGroupCall, Photo, StoryItem, Document, MessageMedia, Timezone, User, UserFull, UserStatus} from '@layer';
import getAudioTitles from '@appManagers/utils/docs/getAudioTitles';
import {useFullPeer} from '@stores/fullPeers';
import {appSettings} from '@stores/appSettings';
import getPeerPhoto from '@appManagers/utils/peers/getPeerPhoto';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import createMiddleware from '@helpers/solid/createMiddleware';
import {Skeleton} from '@components/skeleton';
import {Middleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import classNames from '@helpers/string/classNames';
import Row from '@components/rowTsx';
import formatUserPhone from '@components/wrappers/formatUserPhone';
import {copyTextToClipboard} from '@helpers/clipboard';
import {copyPeerId, copyPhoneNumber, copyUsername} from '@helpers/copyContact';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import anchorCopy from '@helpers/dom/anchorCopy';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import isCollectibleUsername from '@appManagers/utils/peers/isCollectibleUsername';
import {appState, useAppConfig} from '@stores/appState';
import {useCommunity, useCommunityFull} from '@stores/communities';
import detectLanguageForTranslation from '@helpers/detectLanguageForTranslation';
import usePeerTranslation from '@hooks/usePeerTranslation';
import getWebFileLocation from '@helpers/getWebFileLocation';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import canShowBotProfileWidget from '@components/botProfileWidget/canShow';
import canInviteToBot from '@appManagers/utils/users/canInviteToBot';
import {isWidgetRenderingEnabledBy} from '@lib/widgetSandbox/payload';
import useContentSettings, {isAccountSensitiveBlocked} from '@stores/contentSettings';
import isPeerRestricted from '@appManagers/utils/peers/isPeerRestricted';
import {StoriesProvider, useStories} from '@components/stories/store';
import type SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import type Scrollable from '@components/scrollable';
import {wrapStarsRatingLevel} from '@components/wrappers/starsRating';
import cancelEvent from '@helpers/dom/cancelEvent';
import {HIDDEN_PEER_ID} from '@appManagers/constants';
import {rgbIntToHex} from '@helpers/color';
import type {MyStarGift} from '@appManagers/appGiftsManager';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {refocusIfLost} from '@helpers/dom/focusTrap';
import attachClickEventRef from '@helpers/solid/attachClickEventRef';
import ListenerSetter from '@helpers/listenerSetter';
import {resolveFirst} from '@solid-primitives/refs';
import differenceInYears from '@helpers/date/differenceInYears';
import prepareTextWithEntitiesForCopying from '@helpers/prepareTextWithEntitiesForCopying';
import generateVerifiedIcon from '@components/generateVerifiedIcon';
import {IconTsx} from './iconTsx';
import {StoriesSegments} from '@components/avatarNew';
import {MyDocument} from '../lib/appManagers/appDocsManager';
import wrapEmojiText, {EmojiTextTsx} from '@lib/richTextProcessor/wrapEmojiText';
import {unwrapSolidElement, wrapSolidComponent} from '../helpers/solid/wrapSolidComponent';
import showStarGiftInfoPopup from './popups/starGiftInfo';
import showCollectibleInfoPopup from '@components/popups/collectibleInfo';
import {openSavedMusicTab} from '@components/savedMusicActions';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import wrapPhoto from './wrappers/photo';
import {unwrap} from 'solid-js/store';
import Button from '@components/buttonTsx';
import {openBotPrivacyPolicy} from '@helpers/getBotPrivacyPolicy';
import showAddBotToChat from '@components/popups/addBotToChat';
import getAddBotToChatAction from '@appManagers/utils/bots/getAddBotToChatAction';
import canReportBot from '@appManagers/utils/bots/canReportBot';
import {showPeerReport} from '@components/popups/reportAd';
import CommunityPeerDialogList
from '@components/communities/communityPeerDialogList';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import type {LangPackKey} from '@lib/langPack';
import type {BotFrameAccess} from '@appManagers/appBotsManager';
import type {ChatSetPeerOptions} from '@lib/appImManager';
import type {BroadcastEvents} from '@lib/rootScope';
import type SidebarSlider from '@components/slider';
import type {CallType} from '@lib/calls/types';
import blockUserWithConfirmation, {unblockUser} from '@components/blockUser';
import {toggleBotBlocked} from '@components/blockUserMenu';
import isNonSupportBot from '@appManagers/utils/bots/isNonSupportBot';
import canSendToUser from '@appManagers/utils/users/canSendToUser';
import shareContact, {canShareContact} from '@components/shareContact';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import ButtonMenuToggle, {filterButtonMenuItems} from '@components/buttonMenuToggle';
import getChatMembershipAction from '@appManagers/utils/chats/getChatMembershipAction';
import hasRights from '@appManagers/utils/chats/hasRights';
import joinChat from '@components/chat/joinChat';
import showDeleteDialogPopup from '@components/popups/deleteDialog';
import IS_GROUP_CALL_SUPPORTED from '@environment/groupCallSupport';
import IS_LIVE_STREAM_SUPPORTED from '@environment/liveStreamSupport';
import noop from '@helpers/noop';
import {useCurrentGroupCall} from '@components/groupCall/hooks';
import {useCurrentRtmpCall} from '@components/rtmp/hooks';
import addContact from '@components/addContact';
import showMutePopup from '@components/popups/mute';
import IS_CALL_SUPPORTED from '@environment/callSupport';
import A11yButton from '@components/a11yButton';
import {isWalletAvailable, isWalletReleased} from '@lib/wallet/release';
import Modes from '@config/modes';
import ensureButtonSemantics from '@helpers/dom/ensureButtonSemantics';
import {formatGramsBalance} from '@components/wallet/format';
import {walletGramsInline} from '@components/wallet/gramsAmount';
import type {WalletProfileCardOptions} from '@components/wallet/profileCardPopup';

export function getPeerProfileTitleKey(peer: {
  isTopic?: boolean,
  isBot: boolean,
  isBroadcast: boolean,
  isUser: boolean
}): LangPackKey {
  if(peer.isTopic) {
    return 'Profile.Info.Topic';
  } else if(peer.isBot) {
    return 'Profile.Info.Bot';
  } else if(peer.isBroadcast) {
    return 'Profile.Info.Channel';
  } else if(peer.isUser) {
    return 'Profile.Info.User';
  } else {
    return 'Profile.Info.Group';
  }
}

type PeerProfileContextValue = {
  peerId: PeerId,
  threadId?: number,
  scrollable: Scrollable,
  setCollapsedOn: HTMLElement,
  isDialog?: boolean,
  onPinnedGiftsChange?: (gifts: MyStarGift[]) => void,
  onAvatarReady?: (promise: Promise<void>) => void,
  slider: SidebarSlider,
  openChatStack: ChatSetPeerOptions['stack'],
  hasActions: boolean,
  needWhite: boolean,
  setNeedWhite: (needWhite: boolean) => void,

  peer: ReturnType<typeof usePeer>,
  fullPeer: ReturnType<ReturnType<typeof useFullPeer>>,
  canBeDetailed: () => boolean,
  isSavedDialog: boolean,
  isTopic: boolean,
  isBotforum: boolean,
  hasSavedMusic: boolean,
  walletCard?: WalletProfileCardOptions['card'],
  getDetailsForUse: () => {peerId: PeerId, threadId?: number},
  verifyContext: (peerId: PeerId, threadId?: number) => boolean
};

const PeerProfileContext = createContext<PeerProfileContextValue>();

const BotProfileWidgetPage = lazy(() => import('@components/botProfileWidget/page'));

function openBotMainApp(peerId: PeerId) {
  hotReloadGuard.appImManager.openWebApp({botId: peerId.toUserId(), main: true, peerId});
}

function usePeerProfileContext(): PeerProfileContextValue {
  const context = useContext(PeerProfileContext);
  if(!context) {
    throw new Error('PeerProfileContext is not provided');
  }
  return context;
}

function onUsernameClick(peerId: PeerId, peer: User.user | Chat.channel, username: string, copy: () => void) {
  if(isCollectibleUsername(peer, username)) {
    showCollectibleInfoPopup({peerId, username, onFail: copy});
  } else {
    copy();
  }
}

function getUsernamesAlso(peerId: PeerId, peer: User.user | Chat.channel, usernames: string[]) {
  const {i18n, join} = useHotReloadGuard();
  const also = usernames.slice(1);
  if(also.length) {
    const a = also.map((username) => anchorCopy({
      username,
      onClick: (copy) => onUsernameClick(peerId, peer, username, copy)
    }));
    const i = i18n('UsernameAlso', [join(a, false)]);
    return i;
  }
}

function getStatusHiddenShow(peerId: PeerId) {
  const {i18n, showToggleReadDatePopup} = useHotReloadGuard();
  return (
    <span
      class="show-when"
      ref={attachClickEventRef((e) => {
        cancelEvent(e);
        showToggleReadDatePopup(peerId, 'lastSeen');
      })}
    >
      {i18n('StatusHiddenShow')}
    </span>
  );
}

function ProfilePill(props: {class?: string, onClick: (e: Event) => void, children: JSX.Element}) {
  return (
    <A11yButton
      class={classNames('profile-music rp-overflow', props.class)}
      ref={(element) => {
        ensureButtonSemantics(element);
        attachClickEventRef(props.onClick)(element);
      }}
      ripple
    >
      <span class="profile-music-inner">
        {props.children}
        <IconTsx icon="next" class="profile-music-arrow" aria-hidden="true" />
      </span>
    </A11yButton>
  );
}

const PeerProfile = (props: {
  peerId: PeerId,
  threadId?: number,
  isDialog?: boolean,
  scrollable: Scrollable,
  setCollapsedOn: HTMLElement,
  searchSuperContainer?: HTMLElement,
  // the shared media are out of sight (a bot's widget page in the profile's place): they load nothing more meanwhile
  onSearchSuperHeld?: (held: boolean) => void,
  onPinnedGiftsChange?: (gifts: MyStarGift[]) => void,
  onAvatarReady?: (promise: Promise<void>) => void,
  slider?: SidebarSlider,
  openChatStack?: ChatSetPeerOptions['stack']
}) => {
  const {rootScope, appSidebarRight} = useHotReloadGuard();
  const fullPeer = useFullPeer(props.peerId);
  const [needWhite, setNeedWhite] = createSignal(false);
  const value: PeerProfileContextValue = {
    peerId: props.peerId,
    threadId: props.threadId,
    scrollable: props.scrollable,
    setCollapsedOn: props.setCollapsedOn,
    isDialog: props.isDialog,
    onPinnedGiftsChange: props.onPinnedGiftsChange,
    onAvatarReady: props.onAvatarReady,
    get slider() {
      return props.slider ?? appSidebarRight;
    },
    openChatStack: props.openChatStack,
    hasActions: props.peerId !== rootScope.myId,
    get needWhite() { return needWhite() },
    setNeedWhite,

    peer: usePeer(props.peerId),
    get fullPeer() {
      return fullPeer();
    },
    isSavedDialog: !!(props.peerId === rootScope.myId && props.threadId),
    get isTopic() {
      return !!(props.threadId && ((value.peer as Chat.channel).pFlags.forum || value.isBotforum));
    },
    get isBotforum() {
      return !!(value.peer as User.user).pFlags.bot_forum_view;
    },
    get hasSavedMusic() {
      return !!(value.fullPeer as UserFull)?.saved_music;
    },
    // A public balance is visible even when the viewer cannot use the wallet. Wallet availability controls what the opened card offers.
    get walletCard() {
      if(props.threadId || !props.peerId.isUser() || !isWalletReleased()) return;
      return (value.fullPeer as UserFull)?.wallet_card;
    },
    canBeDetailed: () => value.peerId !== rootScope.myId || !value.isDialog,
    getDetailsForUse: () => {
      const {peerId, threadId} = value;
      return value.isSavedDialog && threadId ? {
        peerId: threadId,
        threadId: undefined
      } : {
        peerId,
        threadId
      };
    },
    verifyContext: (peerId: PeerId, threadId?: number) => {
      if(value.peerId !== peerId) {
        return false;
      }

      const isForum = !!(value.peer as Chat.channel).pFlags.forum;
      if(isForum && value.threadId ? value.threadId === threadId : true) {
        return true;
      }

      return false;
    }
  };

  props.setCollapsedOn.classList.add('profile-container');

  if(value.peerId.isUser() && value.peerId !== rootScope.myId) {
    const refreshCurrentUser = () => {
      rootScope.managers.appUsersManager.getApiUsers([value.peerId.toUserId()]);
    };

    subscribeOn(rootScope)('premium_toggle', refreshCurrentUser);
    subscribeOn(rootScope)('privacy_update', (updatePrivacy) => {
      if(updatePrivacy.key._ === 'privacyKeyStatusTimestamp') {
        refreshCurrentUser();
      }
    });
  }

  // a bot's widget takes the profile's place; "View Profile" shows the profile itself until the column shows another peer
  const [showNativeProfile, setShowNativeProfile] = createSignal(false);
  // the app config as it is now, a later change of it included; none yet is no answer yet
  const widgetsEnabled = () => !!appState.appConfig && isWidgetRenderingEnabledBy(appState.appConfig);
  // the account's own decision, its sensitive content setting included (tdesktop's computeUnavailableReason), as
  // appPeersManager.isPeerRestricted makes it
  const contentSettings = useContentSettings();
  const restricted = () => isPeerRestricted(
    value.peer as User.user,
    !isAccountSensitiveBlocked(),
    contentSettings.ignoredRestrictionReasons()
  );
  const widgetPage = createMemo(() => {
    return !props.threadId &&
      !showNativeProfile() &&
      props.peerId.isUser() &&
      !(value.peer as User.user)?.pFlags?.deleted &&
      canShowBotProfileWidget(fullPeer() as UserFull.userFull, !!widgetsEnabled()) &&
      !restricted();
  });

  createEffect(on(widgetPage, (shown, wasShown) => {
    if(shown || wasShown) props.onSearchSuperHeld?.(shown);
  }));

  let profileContent!: HTMLDivElement;
  // the plain profile opens at its top, not where the widget was scrolled to
  const openNativeProfile = () => {
    setShowNativeProfile(true);
    props.scrollable.container.scrollTop = 0;
    // the pressed button is gone with the widget's page
    if(Modes.a11y) refocusIfLost(profileContent, {focusVisible: false});
  };

  return (
    <PeerProfileContext.Provider value={value}>
      {/* renderPeerProfile hands one node to its caller: the switch happens inside it */}
      <div class="profile-root">
        <Show
          when={widgetPage()}
          fallback={
            <div
              ref={profileContent}
              tabIndex={Modes.a11y && showNativeProfile() ? -1 : undefined}
              class={classNames(
                'profile-content',
                (value.hasSavedMusic || value.walletCard) && 'has-music',
                value.walletCard && 'has-wallet',
                value.hasActions && 'has-actions',
                value.peerId === rootScope.myId && 'is-me'
              )}
            >
              <PeerProfile.AutoAvatar />
              <div class="profile-content-delimiter"></div>
              <PeerProfile.UnofficialWarning />
              <PeerProfile.PersonalChannel />
              <PeerProfile.MainSection />
              <PeerProfile.BotMainApp />
              <PeerProfile.LinkedCommunity />
              <PeerProfile.BotVerification />
              <PeerProfile.BotPermissions />
              {props.searchSuperContainer}
            </div>
          }
        >
          {/* the shared media stay in the page, unseen: their tab expects a parent */}
          <div class="hide">{props.searchSuperContainer}</div>
          <BotProfileWidgetPage
            user={() => value.peer as User.user}
            userFull={() => fullPeer() as UserFull.userFull}
            scrollable={props.scrollable}
            onShowProfile={openNativeProfile}
            onOpenApp={() => openBotMainApp(props.peerId)}
            warning={<PeerProfile.UnofficialWarning />}
          />
        </Show>
      </div>
    </PeerProfileContext.Provider>
  );
};

PeerProfile.Avatar = () => {
  const context = usePeerProfileContext();
  const {rootScope, PeerProfileAvatars} = useHotReloadGuard();

  const name = unwrapSolidElement(<PeerProfile.Name />) as HTMLElement;
  const subtitle = unwrapSolidElement(<PeerProfile.Subtitle />) as HTMLElement;

  const middleware = createMiddleware()
  const avatars = new PeerProfileAvatars(
    context.scrollable,
    rootScope.managers,
    context.setCollapsedOn
  );
  avatars.onNeedWhiteChanged = context.setNeedWhite;

  // the host (e.g. a settings tab's promiseCollector) waits for the avatar before showing the tab, or the gradient header renders empty during the setPeer pipeline.
  // Optional-call short-circuits arg evaluation, so setPeer MUST be called first and its result passed through. A topic renders through the same carousel as a topic-icon avatar: pass the topic id
  const setPeerPromise = avatars.setPeer(context.peerId, context.isTopic ? context.threadId : undefined);
  context.onAvatarReady?.(setPeerPromise);
  avatars.info.append(name, subtitle);
  avatars.container.append(
    wrapSolidComponent(PeerProfile.PinnedGifts, middleware.get()),
    wrapSolidComponent(PeerProfile.PinnedMusic, middleware.get()),
    wrapSolidComponent(() => PeerProfile.StoryPreviews({
      info: avatars.info
    }), middleware.get())
  );

  if(context.hasActions) {
    avatars.container.append(wrapSolidComponent(PeerProfile.Actions, middleware.get()));
  }

  onCleanup(() => {
    avatars.cleanup();
  });

  return avatars.container;
};

PeerProfile.AutoAvatar = () => {
  const context = usePeerProfileContext();
  const {rootScope} = useHotReloadGuard();
  const [needAvatar, setNeedAvatar] = createSignal(true);
  const rebuild = (data: BroadcastEvents['avatar_update']) => {
    if(context.verifyContext(data.peerId, data.threadId)) {
      setNeedAvatar(!needAvatar());
    }
  };
  subscribeOn(rootScope)('avatar_update', rebuild);
  subscribeOn(rootScope)('peer_photos_update', rebuild);

  return (
    <Show when={needAvatar()} fallback={<PeerProfile.Avatar />}><PeerProfile.Avatar /></Show>
  );
};

PeerProfile.Name = () => {
  const context = usePeerProfileContext();
  const {rootScope, wrapPeerTitle} = useHotReloadGuard();
  const {peerId} = context.getDetailsForUse();
  const [element] = createResource(() => [context.needWhite] as const, async([needWhite]) => {
    return wrapPeerTitle({
      peerId,
      dialog: context.isDialog,
      withIcons: !context.threadId,
      threadId: context.threadId,
      wrapOptions: {
        middleware: createMiddleware().get(),
        textColor: needWhite ? 'white' : 'primary-color'
      },
      meAsNotes: !!(peerId === rootScope.myId && context.threadId),
      clickableEmojiStatus: true
    });
  });

  return (
    <div class="profile-name">{element()}</div>
  );
};

PeerProfile.Subtitle = () => {
  return (
    <div class="profile-subtitle">
      <PeerProfile.SubtitleRating />
      <PeerProfile.SubtitleStatus />
    </div>
  );
};

PeerProfile.SubtitleRating = () => {
  const context = usePeerProfileContext();
  const {showStarsRatingPopup} = useHotReloadGuard();
  const starsRating = createMemo(() => (context.fullPeer as UserFull.userFull)?.stars_rating);
  return (
    <Show when={starsRating()}>
      {(rating) => (
        <div
          class="profile-subtitle-rating"
          ref={attachClickEventRef((e) => {
            cancelEvent(e);
            showStarsRatingPopup({
              user: context.peer as User.user,
              userFull: context.fullPeer as UserFull
            });
          })}
        >
          {wrapStarsRatingLevel(rating().level)}
        </div>
      )}
    </Show>
  );
};

PeerProfile.SubtitleStatus = () => {
  const context = usePeerProfileContext();
  const {rootScope, appDialogsManager, appImManager, wrapTopicNameButton} = useHotReloadGuard();
  const needWhen = createMemo(() => {
    const user = (context.peer as User.user);
    return !!(user.status as UserStatus.userStatusRecently)?.pFlags?.by_me;
  });
  const needStatus = createMemo(() => {
    const {peerId, isDialog} = context;
    return !(!peerId || (rootScope.myId === peerId && isDialog)) &&
      peerId !== HIDDEN_PEER_ID;
  });
  const status = createMemo(() => {
    if(!needStatus()) {
      return;
    }

    const {peerId, isDialog} = context;
    const middleware = createMiddleware().get();
    if(context.isTopic) {
      const [element] = createResource(() => {
        const listenerSetter = new ListenerSetter();
        onCleanup(() => listenerSetter.removeAll());
        return wrapTopicNameButton({
          peerId,
          withIcons: false,
          noAvatarAndLink: true,
          wrapOptions: {
            middleware
          }
        }).then(({element}) => {
          attachClickEvent(element, () => {
            appDialogsManager.toggleForumTabByPeerId(peerId, true, true);
          }, {listenerSetter});
          return element;
        });
      });

      return (
        <Show when={element()}>{element()}</Show>
      );
    }

    let span!: HTMLSpanElement;
    const ret = (<span ref={span} class="profile-subtitle-status"></span>);
    let first = true;
    const [ready, {refetch}] = createResource(() => {
      const _first = first;
      first = false;
      return appImManager.setPeerStatus({
        peerId,
        element: span,
        needClear: _first,
        useWhitespace: true,
        middleware,
        ignoreSelf: !isDialog,
        inProfile: true,
        resize: true
      }).then((callback) => (callback?.(), true));
    });

    subscribeOn(rootScope)('peer_typings', ({peerId}) => {
      if(context.peerId === peerId) {
        refetch();
      }
    });

    if(context.peerId.isUser()) {
      subscribeOn(rootScope)('user_update', (userId) => {
        if(context.peerId === userId.toPeerId(false)) {
          refetch();
        }
      });
    } else {
      subscribeOn(rootScope)('peer_full_update', (updatedPeerId) => {
        if(context.peerId !== updatedPeerId) return;
        // * the status is not redrawn while the number of those online is still on its way: it is asked for first
        rootScope.managers.appProfileManager.getOnlines(updatedPeerId.toChatId()).catch(noop).then(() => {
          if(middleware()) refetch();
        });
      });
    }

    const interval = window.setInterval(() => refetch(), 60e3);
    onCleanup(() => {
      clearInterval(interval);
    });

    return (
      <Show when={!ready.loading || ready.latest}>
        {ret}
      </Show>
    );
  });

  return (
    <div class="profile-subtitle-text">
      {status()}
      <Show when={needWhen()}>
        {getStatusHiddenShow(context.peerId)}
      </Show>
    </div>
  );
};

PeerProfile.PinnedGifts = () => {
  const context = usePeerProfileContext();
  const {rootScope, wrapSticker} = useHotReloadGuard();
  const {peerId} = context.getDetailsForUse();
  const giftsCount = createMemo(() => (context.fullPeer as UserFull.userFull)?.stargifts_count);
  const [pinnedGifts] = createResource(giftsCount, (count) => {
    if(!peerId.isUser() || !count) {
      return;
    }

    return rootScope.managers.appGiftsManager.getPinnedGifts(peerId);
  });
  const [elements] = createResource(pinnedGifts, async(gifts) => {
    context.onPinnedGiftsChange?.(gifts);
    if(!gifts) {
      return;
    }

    const middleware = createMiddleware().get();
    const promises = gifts
    .filter((it) => it.saved?.pFlags.pinned_to_top)
    .map(async(gift, idx) => {
      const div = document.createElement('div');
      div.className = 'profile-pinned-gift';
      div.setAttribute('data-idx', idx.toString());
      if(gift.collectibleAttributes) {
        div.style.setProperty(
          '--halo-color',
          rgbIntToHex(gift.collectibleAttributes.backdrop.center_color)
        );
      }
      await wrapSticker({
        doc: gift.sticker,
        static: true,
        middleware,
        width: 30,
        height: 30,
        div
      }).then((r) => r.render);
      attachClickEvent(div, (e) => {
        cancelEvent(e)
        showStarGiftInfoPopup({gift})
      })
      return div;
    });

    return Promise.all(promises);
  });

  return (
    <div class="profile-pinned-gifts">
      {elements()}
    </div>
  );
};

PeerProfile.PersonalChannel = () => {
  const context = usePeerProfileContext();
  const {appDialogsManager, apiManagerProxy, rootScope, i18n} = useHotReloadGuard();
  const channelId = createMemo(() => (context.fullPeer as UserFull)?.personal_channel_id);
  const chat = createMemo(() => {
    const id = channelId();
    return id ? useChat(id) : undefined;
  });

  const list = createMemo(() => {
    const id = channelId();
    if(!id) {
      return;
    }

    const peerId = id.toPeerId(true);
    const mid = (context.fullPeer as UserFull).personal_channel_message;
    const middleware = createMiddleware().get();

    const loadPromises: Promise<any>[] = [];
    const list = appDialogsManager.createChatList();
    const dialogElement = appDialogsManager.addDialogNew({
      peerId: peerId,
      container: list,
      rippleEnabled: true,
      avatarSize: 'abitbigger',
      append: true,
      wrapOptions: {middleware},
      withStories: true,
      loadPromises
    });

    dialogElement.container.classList.add('personal-channel');

    const makeSkeleton = (props: {
      element: HTMLElement,
      middleware: Middleware
    }) => {
      const [children, setChildren] = createSignal<JSX.Element>();
      const dispose = render(() => {
        return Skeleton({
          children,
          loading: createMemo(() => !children())
        });
      }, props.element);

      props.element.classList.add('skeleton-container');
      props.middleware.onDestroy(dispose);

      return setChildren;
    };

    if(mid) {
      const TEST = false;
      const isCached = !!apiManagerProxy.getMessageByPeer(peerId, mid) && !TEST;
      const messagePromise = rootScope.managers.appMessagesManager.reloadMessage(peerId, mid);
      const readyPromise = messagePromise.then(async(message) => {
        TEST && await pause(1000);
        await appDialogsManager.setLastMessageN({
          dialog: {
            _: 'dialog',
            peerId
          } as any,
          lastMessage: message,
          dialogElement
        });

        setSubtitleChildren?.(dialogElement.subtitle);
        setTimeChildren?.(dialogElement.dom.lastTimeSpan);
      });

      let setSubtitleChildren: ((children: JSX.Element) => void) | undefined,
        setTimeChildren: ((children: JSX.Element) => void) | undefined;
      if(!isCached) {
        const _subtitle = dialogElement.subtitle.cloneNode(true) as HTMLElement;
        dialogElement.subtitle.replaceWith(_subtitle);
        setSubtitleChildren = makeSkeleton({
          element: _subtitle,
          middleware
        });

        const timeSpan = dialogElement.dom.lastTimeSpan.cloneNode(true) as HTMLElement;
        dialogElement.dom.lastTimeSpan.replaceWith(timeSpan);
        setTimeChildren = makeSkeleton({
          element: timeSpan,
          middleware
        });
      }

      if(isCached) {
        loadPromises.push(readyPromise);
      }
    }

    return list;
  });

  return (
    <Show when={channelId()}>
      <Section
        ref={(element) => {
          appDialogsManager.setListClickListener({
            list: element,
            autonomous: false,
            openInner: true
          });
        }}
        name={
          <>
            <span class="personal-channel-name">
              {i18n('AccDescrChannel')}
              <Badge tag="span" rectangle class="personal-channel-counter">
                {i18n('Subscribers', [
                  numberThousandSplitter((chat() as Chat.channel | undefined)?.participants_count ?? '')
                ])}
              </Badge>
            </span>
          </>
        }
      >
        {list()}
      </Section>
    </Show>
  );
};

PeerProfile.PinnedMusic = () => {
  const context = usePeerProfileContext();
  const {rootScope, i18n} = useHotReloadGuard();
  const managers = bindManagersToSession(rootScope.managers);
  const appConfig = useAppConfig();
  const openWallet = async(e: Event) => {
    cancelEvent(e);
    const source = e.currentTarget as HTMLElement;
    const card = context.walletCard;
    const peerId = context.peerId;
    if(Modes.a11y) source.focus({preventScroll: true});
    const {default: showWalletProfileCard} = await import('@components/wallet/profileCardPopup');
    if(card && source?.isConnected) {
      showWalletProfileCard({
        source,
        peerId,
        card,
        managers,
        canSend: isWalletAvailable(appConfig),
        isOffered: () => !!context.walletCard,
        label: source.querySelector<HTMLElement>('.profile-music-inner') ?? undefined
      });
    }
  };
  const openSavedMusic = (e: Event) => {
    cancelEvent(e);
    openSavedMusicTab(context.slider, context.peerId);
  };

  const pills = createMemo<{music?: MyDocument, wallet?: PeerProfileContextValue['walletCard']}>((prev) => {
    const music = context.hasSavedMusic ? (context.fullPeer as UserFull).saved_music as MyDocument : undefined;
    const wallet = context.walletCard;
    return music || wallet ? {music, wallet} : prev;
  }, {});
  const titles = createMemo(() => {
    const music = pills().music;
    return music ? getAudioTitles(music) : undefined;
  });

  return (
    <div class={classNames('profile-music-container', pills().wallet && 'profile-music-container-with-wallet')}>
      <div class="profile-music-row">
        <Show when={pills().music}>
          <ProfilePill onClick={openSavedMusic}>
            <IconTsx icon="note_filled" class="profile-music-icon" />
            {/* `EmojiTextTsx` rather than a bare `wrapEmojiText`: that returns a fragment, and a
              reactive expression handing Solid a fragment with a sibling beside it — the dash below —
              appends the new value next to the old one instead of replacing it, so the row read as two
              track names run together the moment the top track changed */}
            <Show when={titles()?.performer}>
              {(performer) => (
                <span class="profile-music-performer text-overflow-no-wrap">
                  <EmojiTextTsx text={performer()} />
                </span>
              )}
            </Show>
            <span class={`profile-music-title text-overflow-no-wrap ${titles()?.performer ? '' : 'only-title'}`}>
              <Show when={titles()?.performer}>
                &nbsp;-&nbsp;
              </Show>
              <EmojiTextTsx text={titles()?.title || ''} />
            </span>
          </ProfilePill>
        </Show>
        <Show when={pills().wallet}>
          {(state) => (
            <ProfilePill class="profile-wallet" onClick={openWallet}>
              {i18n('WalletBalanceAmount', [
                walletGramsInline(state().balance, {text: formatGramsBalance(state().balance), class: 'profile-wallet-amount'})
              ])}
            </ProfilePill>
          )}
        </Show>
      </div>
    </div>
  );
};

PeerProfile.Phone = () => {
  const context = usePeerProfileContext();
  const {i18n} = useHotReloadGuard();
  const appConfig = useAppConfig();

  const phoneDetails = createMemo(() => {
    if(!context.peerId.isUser() || !context.canBeDetailed()) {
      return;
    }

    const phone = (context.peer as User.user).phone;
    if(!phone) {
      return;
    }

    return {
      phone,
      isAnonymous: appConfig.fragment_prefixes?.some((prefix) => phone.startsWith(prefix)) ?? false,
      formatted: formatUserPhone(phone)
    };
  });

  const copyPhone = () => {
    const details = phoneDetails();
    if(details) copyPhoneNumber(details.formatted);
  };

  const onClick = () => {
    const details = phoneDetails();
    if(!details) return;
    if(details.isAnonymous) showCollectibleInfoPopup({peerId: context.peerId, phone: details.phone, onFail: copyPhone});
    else copyPhone();
  };

  return (
    <Show when={phoneDetails()}>
      {(details) => (
        <Row
          clickable={onClick}
          contextMenu={{
            buttons: [{
              icon: 'copy',
              text: 'Text.CopyLabel_PhoneNumber',
              onClick: copyPhone
            }, {
              icon: 'info',
              text: 'PeerInfo.Phone.AnonymousInfo',
              textArgs: [(() => {
                const a = document.createElement('a');
                return a;
              })()],
              onClick: () => {
                safeWindowOpen('https://fragment.com/numbers');
              },
              separator: true,
              secondary: true,
              verify: () => !!phoneDetails()?.isAnonymous
            }]
          }}
        >
          <Row.Icon icon="phone_filled" />
          {/* a phone number reads left to right in any language */}
          <Row.Title><span dir="ltr">{details().formatted}</span></Row.Title>
          <Row.Subtitle>{i18n(details().isAnonymous ? 'AnonymousNumber' : 'Phone')}</Row.Subtitle>
        </Row>
      )}
    </Show>
  );
};

PeerProfile.Username = () => {
  const context = usePeerProfileContext();
  const {i18n} = useHotReloadGuard();
  const usernames = createMemo(() => {
    if(!context.peerId.isUser() || !context.canBeDetailed()) {
      return;
    }

    const list = getPeerActiveUsernames(context.peer as User.user).filter((u): u is string => !!u);
    return list.length ? list : undefined;
  });

  const mainUsername = createMemo(() => usernames()?.[0]);

  const copyMainUsername = () => {
    const username = mainUsername();
    if(username) copyUsername(username);
  };

  return (
    <Show when={usernames()}>
      {(list) => (
        <Row
          clickable={() => onUsernameClick(context.peerId, context.peer as User.user, list()[0], copyMainUsername)}
          contextMenu={{
            buttons: [{
              icon: 'copy',
              text: 'Text.CopyLabel_Username',
              onClick: copyMainUsername
            }]
          }}
        >
          <Row.Icon icon="mention_filled" />
          <Row.Title>{list()[0]}</Row.Title>
          <Row.Subtitle>{
            getUsernamesAlso(context.peerId, context.peer as User.user, list()) || i18n('Username')
          }</Row.Subtitle>
          <PeerProfile.QrButton />
        </Row>
      )}
    </Show>
  );
};

PeerProfile.QrButton = () => {
  const context = usePeerProfileContext();
  const {I18n, showMyQrCodePopup, rootScope} = useHotReloadGuard();
  return (
    <Show when={context.peerId !== rootScope.myId}>
      <Row.RightContent>
        <Button.Icon
          icon="qr"
          aria-label={I18n.format('QRCode.Show', true)}
          onClick={(e) => {
            cancelEvent(e);
            showMyQrCodePopup(context.peerId);
          }}
        />
      </Row.RightContent>
    </Show>
  );
};

PeerProfile.Birthday = () => {
  const context = usePeerProfileContext();
  const {I18n, i18n, wrapEmojiText, rootScope, showSendGiftPopup, showBirthdayPopup, saveMyBirthday, toastNew} = useHotReloadGuard();
  const birthday = createMemo(() => (context.fullPeer as UserFull.userFull)?.birthday);
  const isToday = createMemo(() => {
    const birthday$ = birthday();
    return !!birthday$ && isBirthdayOnDate(birthday$, new Date());
  });

  const text = createMemo(() => {
    const birthday$ = birthday();
    if(!birthday$) return '';

    // a leap year stands in for a hidden one, or February 29 becomes March 1
    const date = new Date(birthday$.year ?? 2000, birthday$.month - 1, birthday$.day);

    const el = new I18n.IntlDateElement({
      date,
      options: {
        day: 'numeric',
        month: 'long',
        year: birthday$.year ? 'numeric' : undefined
      }
    }).element;

    if(isToday()) el.prepend(wrapEmojiText('🎂 '));

    if(birthday$.year) {
      const years = differenceInYears(date, new Date());
      el.append(i18n('BirthdayYearsOld', [years]));
    }

    return el;
  });

  const onCopyClick = () => {
    const el = text();
    copyTextToClipboard((typeof(el) === 'string' ? el : el.textContent) ?? '');
    toastNew({langPackKey: 'TextCopied'});
  };

  const onClick = createMemo(() => {
    if(context.peerId === rootScope.myId) {
      return () => showBirthdayPopup({
        initialDate: birthday(),
        fromProfile: true,
        onSave: saveMyBirthday
      });
    }

    if(isToday()) {
      return () => showSendGiftPopup({
        peerId: context.peerId,
        birthday: true
      });
    }

    return onCopyClick;
  });


  return (
    <Show when={birthday()}>
      <Row
        clickable={onClick()}
        contextMenu={{
          buttons: [{
            icon: 'copy',
            text: 'Copy',
            onClick: onCopyClick
          }]
        }}
      >
        <Row.Icon icon="birthday_filled" />
        <Row.Title>{text()}</Row.Title>
        <Row.Subtitle>
          {i18n('Birthday')}
        </Row.Subtitle>
      </Row>
    </Show>
  );
};

PeerProfile.ContactNote = () => {
  const context = usePeerProfileContext();
  const {i18n, wrapEmojiText, toastNew} = useHotReloadGuard();
  const note = createMemo(() => (context.fullPeer as UserFull.userFull)?.note);
  const text = createMemo(() => {
    const note$ = note();
    if(!note$) return;

    return wrapEmojiText(note$.text, false, note$.entities);
  });

  const onClick = () => {
    const note$ = note();
    if(!note$) return;
    const {text, html} = prepareTextWithEntitiesForCopying(note$);
    copyTextToClipboard(text, html);
    toastNew({langPackKey: 'TextCopied'});
  };

  return (
    <Show when={text()}>
      <Row
        clickable={onClick}
        class="profile-notes"
        contextMenu={{
          buttons: [{
            icon: 'copy',
            text: 'Text.CopyLabel_Note',
            onClick
          }]
        }}
      >
        <Row.Icon icon="newchat_filled" />
        <Row.Title>{text()}</Row.Title>
        <Row.Subtitle subtitleRight={i18n('ContactNoteRowDesc')}>
          {i18n('ContactNoteRow')}
        </Row.Subtitle>
      </Row>
    </Show>
  );
};

PeerProfile.PeerId = () => {
  const context = usePeerProfileContext();
  const {i18n} = useHotReloadGuard();
  const peerId = createMemo(() => {
    if(!appSettings.showPeerIds || !context.canBeDetailed() || context.isTopic) {
      return;
    }

    return '' + Math.abs(context.peerId);
  });

  const dcId = createMemo(() => {
    const photo = getPeerPhoto(context.peer as User | Chat);
    if(photo?._ === 'userProfilePhoto' && photo.pFlags.personal) {
      return ((context.fullPeer as UserFull.userFull)?.profile_photo as Photo.photo)?.dc_id;
    }

    return photo?.dc_id;
  });

  const onClick = () => {
    const id = peerId();
    if(id) copyPeerId(id);
  };

  const getSubtitleRight = () => {
    const id = dcId();
    return id ? i18n('PeerInfo.DataCenter', [id]) : undefined;
  };

  return (
    <Show when={peerId()}>
      <Row
        clickable={onClick}
        contextMenu={{
          buttons: [{
            icon: 'copy',
            text: 'Text.CopyLabel_Id',
            onClick
          }]
        }}
      >
        <Row.Icon icon="tag_alt_filled" text="ID" />
        <Row.Title><span dir="ltr">{peerId()}</span></Row.Title>
        <Row.Subtitle subtitleRight={getSubtitleRight()}>
          {i18n('PeerInfo.Id')}
        </Row.Subtitle>
      </Row>
    </Show>
  );
};

PeerProfile.Location = () => {
  const context = usePeerProfileContext();
  const {i18n} = useHotReloadGuard();

  const location = createMemo(() => {
    const location = (context.fullPeer as ChatFull.channelFull)?.location;
    if(location?._ === 'channelLocation') {
      return location;
    }
  });

  return (
    <Show when={location()}>
      <Row>
        <Row.Icon icon="location_filled" />
        <Row.Title>{location()?.address}</Row.Title>
        <Row.Subtitle>{i18n('ChatLocation')}</Row.Subtitle>
      </Row>
    </Show>
  );
};

PeerProfile.Bio = () => {
  const context = usePeerProfileContext();
  const {i18n, showPremiumPopup, HotReloadGuard, I18n, wrapRichText, toast} = useHotReloadGuard();
  const appConfig = useAppConfig();
  const peerTranslation = usePeerTranslation(context.peerId);

  // * a group's description is not its topic's; a bot's is shown in its topics too (tdesktop)
  const about = createMemo(() => context.isTopic && !context.peerId.isUser() ? undefined : context.fullPeer?.about);
  const bioLanguagePromise = createMemo(() => detectLanguageForTranslation(about()));

  const aboutWrapped = createMemo(() => {
    const text = about();
    if(!text) {
      return;
    }

    // only groups and people without Premium are held to the known domains, as in desktop's AboutWithEntities
    const peer = context.peer as User.user | Chat;
    const canLinkAnywhere = peer._ === 'user' ?
      peer.pFlags.premium || peer.pFlags.bot :
      peer._ === 'channel' && !peer.pFlags.megagroup;
    return wrapRichText(text, {
      whitelistedDomains: canLinkAnywhere ? undefined : appConfig.whitelisted_domains
    });
  });

  const onClick = (e: MouseEvent | TouchEvent) => {
    if((e.target as HTMLElement).tagName === 'A') {
      return;
    }

    const text = about();
    if(!text) {
      return;
    }

    copyTextToClipboard(text);
    toast(I18n.format('BioCopied', true));
  };

  return (
    <Show when={about()}>
      <Row
        clickable={onClick}
        contextMenu={{
          buttons: [{
            icon: 'copy',
            text: 'Text.CopyLabel_About',
            onClick,
            verify: () => !context.peerId.isUser()
          }, {
            icon: 'copy',
            text: 'Text.CopyLabel_Bio',
            onClick,
            verify: () => context.peerId.isUser()
          }, {
            icon: 'premium_translate',
            text: 'TranslateMessage',
            onClick: async() => {
              if(!peerTranslation.canTranslate(true)) {
                showPremiumPopup({feature: 'translations'});
              } else {
                const text = about();
                const detectedLanguage = await bioLanguagePromise();
                if(!text || !detectedLanguage) {
                  return;
                }

                const {openTranslatePopup} = await import('@components/popups/translate');
                openTranslatePopup({
                  peerId: context.peerId,
                  textWithEntities: {
                    _: 'textWithEntities',
                    text,
                    entities: []
                  },
                  detectedLanguage
                }, HotReloadGuard);
              }
            },
            verify: async() => !!(await bioLanguagePromise())
          }]
        }}
      >
        <Row.Icon icon="info_filled" />
        <Row.Title class="pre-wrap">{aboutWrapped()}</Row.Title>
        <Row.Subtitle>{i18n(context.peerId.isUser() ? 'UserBio' : 'Info')}</Row.Subtitle>
      </Row>
    </Show>
  );
};

PeerProfile.Link = () => {
  const context = usePeerProfileContext();
  const {i18n, I18n, toast, showMyQrCodePopup} = useHotReloadGuard();

  // `username` only where the link is the bare username one — a topic's link is not
  const toFill = createMemo<{url: string, username?: string, also?: JSX.Element} | undefined>(() => {
    if(context.peerId.isUser()) {
      return;
    }

    const usernames = getPeerActiveUsernames(context.peer as Chat.channel).filter((u): u is string => !!u);
    if(context.isTopic && context.threadId) {
      let url = 't.me/';
      const threadId = getServerMessageId(context.threadId);
      const username = usernames[0];
      if(username) {
        url += `${username}/${threadId}`;
      } else {
        url += `c/${context.peerId.toChatId()}/${threadId}`;
      }

      return {url};
    }

    if(usernames.length) {
      return {
        url: 't.me/' + usernames[0],
        username: usernames[0],
        also: getUsernamesAlso(context.peerId, context.peer as Chat.channel, usernames)
      };
    }

    const exportedInvite = (context.fullPeer as ChatFull.channelFull)?.exported_invite;
    if(exportedInvite?._ === 'chatInviteExported') {
      return {
        url: exportedInvite.link.slice(exportedInvite.link.indexOf('t.me/'))
      };
    }
  });

  const copyLink = () => {
    const fill = toFill();
    if(!fill) return;
    const url = 'https://' + fill.url;
    copyTextToClipboard(url);
    const isPrivate = url.includes('/c/');
    toast(I18n.format(isPrivate ? 'LinkCopiedPrivateInfo' : 'LinkCopied', true));
  };

  const onClick = () => {
    const fill = toFill();
    if(!fill) return;
    if(fill.username) onUsernameClick(context.peerId, context.peer as Chat.channel, fill.username, copyLink);
    else copyLink();
  };

  return (
    <Show when={toFill()}>
      {(fill) => (
        <Row
          clickable={onClick}
          contextMenu={{
            buttons: [{
              icon: 'copy',
              text: 'Text.CopyLabel_ShareLink',
              onClick: copyLink
            }]
          }}
        >
          <Row.Icon icon="link_filled" />
          <Row.Title>{fill().url}</Row.Title>
          <Row.Subtitle>{fill().also || i18n('SetUrlPlaceholder')}</Row.Subtitle>
          {/* the code of a public chat, as on Android: a topic's or an invite link is not one the QR screen carries */}
          <Show when={fill().username}>
            <PeerProfile.QrButton />
          </Show>
        </Row>
      )}
    </Show>
  );
};

PeerProfile.BotPrivacyPolicy = () => {
  const context = usePeerProfileContext();
  const {i18n, rootScope, appImManager} = useHotReloadGuard();
  const botInfo = createMemo(() => (context.fullPeer as UserFull)?.bot_info);
  const isBot = createMemo(() => !!(context.peer as User.user)?.pFlags?.bot && !!botInfo());

  const onClick = () => {
    const info = botInfo();
    if(!info) return;
    openBotPrivacyPolicy(info, () => {
      appImManager.setPeer({peerId: context.peerId});
      rootScope.managers.appMessagesManager.sendText({peerId: context.peerId, text: '/privacy'});
    });
  };

  return (
    <Show when={isBot()}>
      <Row clickable={onClick}>
        <Row.Icon icon="policy_filled" />
        <Row.Title>{i18n('BotPrivacyPolicy')}</Row.Title>
      </Row>
    </Show>
  );
};

PeerProfile.BotAddToChat = () => {
  const context = usePeerProfileContext();
  const {i18n} = useHotReloadGuard();
  const action = createMemo(() => getAddBotToChatAction(
    context.peer as User.user,
    context.fullPeer as UserFull.userFull
  ));

  return (
    <Show when={action()}>
      {(action) => (
        <Row clickable={() => showAddBotToChat({botId: context.peerId.toUserId()})}>
          <Row.Icon icon="addmember_filled" />
          <Row.Title>{i18n(action().text)}</Row.Title>
          <Show when={action().about}>
            {(about) => <Row.Subtitle>{i18n(about())}</Row.Subtitle>}
          </Show>
        </Row>
      )}
    </Show>
  );
};

PeerProfile.BotReport = () => {
  const context = usePeerProfileContext();
  const {i18n} = useHotReloadGuard();
  const canReport = createMemo(() => canReportBot(context.peerId, context.peer as User));

  return (
    <Show when={canReport()}>
      <Row clickable={() => showPeerReport(context.peerId)}>
        <Row.Icon icon="flag_filled" />
        <Row.Title>{i18n('ReportChat')}</Row.Title>
      </Row>
    </Show>
  );
};

PeerProfile.ContactActions = () => {
  const context = usePeerProfileContext();
  const {i18n, rootScope} = useHotReloadGuard();
  const managers = bindManagersToSession(rootScope.managers);
  const user = () => context.peer as User.user;
  const userFull = () => context.fullPeer as UserFull.userFull;
  const isStranger = createMemo(() => {
    const {pFlags} = user();
    return context.peerId.isUser() &&
      context.peerId !== rootScope.myId &&
      !pFlags.contact &&
      !pFlags.bot &&
      !pFlags.deleted;
  });
  const isBot = () => isNonSupportBot(user()) && canSendToUser(user());
  const isBlocked = () => context.peerId.isUser() && !!userFull()?.pFlags.blocked;

  return (
    <>
      <Show when={isStranger()}>
        <Row
          clickable={() => addContact(context.peerId, context.slider)}
        >
          <Row.Icon icon="addmember_filled" />
          <Row.Title>{i18n('AddContactTitle')}</Row.Title>
        </Row>
      </Show>
      <Show
        when={isBlocked()}
        fallback={
          <Show when={(isBot() || isStranger() && !user().pFlags.support) && userFull()}>
            <Row color="danger" clickable={() => isBot() ? toggleBotBlocked(context.peerId, true, managers) : blockUserWithConfirmation({peerId: context.peerId})}>
              <Row.Icon icon="lock_filled" />
              <Row.Title class="danger">{i18n(isBot() ? 'lng_profile_block_bot' : 'BlockUser')}</Row.Title>
            </Row>
          </Show>
        }
      >
        <Row clickable={() => isBot() ? toggleBotBlocked(context.peerId, false, managers) : unblockUser(context.peerId)}>
          <Row.Icon icon="lockoff" />
          <Row.Title>{i18n(isBot() ? 'BotRestart' : 'Unblock')}</Row.Title>
        </Row>
      </Show>
    </>
  );
};

PeerProfile.BusinessHours = () => {
  const context = usePeerProfileContext();
  const {rootScope, BusinessHours} = useHotReloadGuard();
  const [timezonesList] = createResource(() => {
    return rootScope.managers.apiManager.getTimezonesList() as Promise<HelpTimezonesList.helpTimezonesList>;
  });
  const [hours, setHours] = createSignal<BusinessWorkHours>();
  const [timezones, setTimezones] = createSignal<Timezone[]>();

  createEffect(() => {
    const fullPeer = context.fullPeer as UserFull;
    const timezones = timezonesList()?.timezones;
    batch(() => {
      if(!fullPeer || !timezones) {
        setHours();
        setTimezones();
        return;
      }

      setHours(fullPeer.business_work_hours);
      setTimezones(timezones);
    });
  });

  const businessHoursData = createMemo(() => {
    const _hours = hours();
    const _timezones = timezones();
    return _hours && _timezones ? {hours: _hours, timezones: _timezones} : undefined;
  });

  return (
    <Show when={businessHoursData()}>
      {(data) => (
        <BusinessHours
          hours={() => data().hours}
          timezones={() => data().timezones}
        />
      )}
    </Show>
  );
};

PeerProfile.BusinessLocation = () => {
  const context = usePeerProfileContext();
  const {i18n, wrapPhoto, wrapEmojiText, confirmOpenGoogleMaps, toastNew} = useHotReloadGuard();
  const location = createMemo(() => (context.fullPeer as UserFull)?.business_location);

  const copyAddress = () => {
    const _location = location();
    if(!_location) return;
    copyTextToClipboard(_location.address);
    toastNew({langPackKey: 'BusinessLocationCopied'});
  };

  const onClick = async() => {
    const _location = location();
    if(!_location) return;
    if(!_location.geo_point) {
      copyAddress();
      return;
    }

    await confirmOpenGoogleMaps(_location.geo_point as GeoPoint.geoPoint);
  };

  return (
    <Show when={location()}>
      {(loc) => (
        <Row
          class="business-location"
          clickable={onClick}
          contextMenu={{
            buttons: [{
              icon: 'copy',
              text: 'Copy',
              onClick: copyAddress
            }]
          }}
        >
          <Row.Icon icon="location_filled" />
          <Row.Title>{wrapEmojiText(loc().address)}</Row.Title>
          <Row.Subtitle>{i18n('BusinessProfileLocation')}</Row.Subtitle>
          <Show when={loc().geo_point}>
            {(geoPoint) => (
              <Row.Media
                size="big"
                ref={(media) => {
                  const loadPromises: Promise<any>[] = [];
                  wrapPhoto({
                    photo: getWebFileLocation(geoPoint() as GeoPoint.geoPoint, 48, 48, 16),
                    container: media,
                    middleware: createMiddleware().get(),
                    loadPromises
                  });
                }}
              />
            )}
          </Show>
        </Row>
      )}
    </Show>
  );
};

function PeerProfileAction(props: {
  icon: Icon,
  text: LangPackKey,
  onClick?: () => void,
  ref?: (element: HTMLElement) => void
}) {
  return (
    <Button.Tile
      class="profile-action"
      icon={props.icon}
      text={props.text}
      ref={(element: HTMLElement) => {
        // the header under it opens the photo on a click, and its listener runs before a delegated `onClick` could stop it
        if(props.onClick) attachClickEventRef((e) => {
          cancelEvent(e);
          props.onClick?.();
        })(element);
        props.ref?.(element);
      }}
    />
  );
}

type PeerProfileActionItem = {
  icon: () => Icon,
  text: () => LangPackKey,
  menuText?: () => LangPackKey,
  danger?: boolean,
  shown: () => boolean,
  onClick: () => void
};

const PEER_PROFILE_ACTIONS_MAX = 4;

PeerProfile.Actions = () => {
  const context = usePeerProfileContext();
  const {rootScope, appImManager, showSendGiftPopup, toastNew} = useHotReloadGuard();
  const {peerId, threadId} = context;
  const isUser = peerId.isUser();
  const userFull = () => isUser ? context.fullPeer as UserFull.userFull : undefined;
  const isContact = () => isUser && !!(context.peer as User.user).pFlags.contact;
  const chat = () => isUser ? undefined : context.peer as Chat.channel | Chat.chat;
  const isBroadcast = () => !!(chat() as Chat.channel)?.pFlags.broadcast;
  const canOpenChat = peerId !== appImManager.chat?.peerId;
  const membership = createMemo(() => {
    const action = context.isTopic ? undefined : getChatMembershipAction(chat());
    return action === 'leave' || chat()?._ === 'channel' ? action : undefined;
  });
  const linkedChatId = () => isBroadcast() ? (context.fullPeer as ChatFull.channelFull)?.linked_chat_id : undefined;

  // the peer's own settings come with its full peer; an update changes them with or without a dialog (`dialog_notify_settings` needs one)
  const [muted, {refetch}] = createResource(() => ({fullPeer: context.fullPeer}), () => {
    return rootScope.managers.appNotificationsManager.isPeerLocalMuted({
      peerId,
      threadId
    });
  });

  subscribeOn(rootScope)('dialog_notify_settings', (dialog) => {
    if(dialog.peerId === peerId) {
      refetch();
    }
  });

  subscribeOn(rootScope)('notify_settings', ({peer}) => {
    if((peer._ === 'notifyPeer' || peer._ === 'notifyForumTopic') && getPeerId(peer.peer) !== peerId) {
      return;
    }

    refetch();
  });

  const canCall = (type: CallType) => {
    return IS_CALL_SUPPORTED && !!userFull()?.pFlags[type === 'voice' ? 'phone_calls_available' : 'video_calls_available'];
  };

  const isRtmpCall = async(call: InputGroupCall) => {
    const groupCall = await rootScope.managers.appGroupCallsManager.getGroupCallFull((call as InputGroupCall.inputGroupCall).id);
    return !!(groupCall as GroupCall.groupCall)?.pFlags?.rtmp_stream;
  };
  const [rtmpCallResource] = createResource(() => (context.fullPeer as ChatFull.channelFull)?.call, isRtmpCall);
  // * the resource keeps its last answer once the call is gone, and no call is no stream
  const isRtmp = () => !!(context.fullPeer as ChatFull.channelFull)?.call && rtmpCallResource.latest;
  const currentGroupCall = useCurrentGroupCall();
  const currentRtmpCall = useCurrentRtmpCall();

  const canVideoChat = () => {
    const _chat = chat();
    if(
      !IS_GROUP_CALL_SUPPORTED ||
      !_chat ||
      context.isTopic ||
      (!_chat.pFlags.call_active && !hasRights(_chat, 'manage_call'))
    ) {
      return false;
    }

    // * not the call I am in: joining it again would leave it and come back
    if(
      currentGroupCall()?.chatId === _chat.id ||
      currentRtmpCall.peerId() === peerId ||
      currentRtmpCall.call()?.peerId === peerId
    ) {
      return false;
    }

    return !isRtmp() || IS_LIVE_STREAM_SUPPORTED;
  };

  const items: PeerProfileActionItem[] = [{
    icon: () => 'message_filled',
    text: () => isUser ? 'Message' : 'Open',
    shown: () => canOpenChat,
    onClick: () => appImManager.setInnerPeer({peerId, stack: context.openChatStack})
  }, {
    icon: () => 'addmember_filled',
    text: () => membership() === 'request' ? 'ForumTopic.Context.ApplyToJoin' : isBroadcast() ? 'Chat.Subscribe' : 'ChannelJoin',
    shown: () => membership() === 'join' || membership() === 'request',
    onClick: () => {
      joinChat({peerId, managers: bindManagersToSession(rootScope.managers), appImManager}).catch(() => {
        toastNew({langPackKey: 'Error.AnError'});
      });
    }
  }, {
    icon: () => 'phone_filled',
    text: () => 'Call',
    shown: () => canCall('voice'),
    onClick: () => appImManager.callUser(peerId.toUserId(), 'voice')
  }, {
    icon: () => muted.latest ? 'unmute' : 'mute',
    text: () => muted.latest ? 'VoipUnmute' : 'Call.Mute',
    menuText: () => muted.latest ? 'ChatList.Context.Unmute' : 'ChatList.Context.Mute',
    shown: () => true,
    onClick: () => {
      if(muted.latest) rootScope.managers.appMessagesManager.togglePeerMute({peerId, threadId, mute: false});
      else showMutePopup(peerId, threadId);
    }
  }, {
    icon: () => isRtmp() ? 'livestream' : 'videochat',
    text: () => isRtmp() || isBroadcast() ? 'PeerInfo.Action.LiveStream' : 'PeerInfo.Action.VoiceChat',
    shown: canVideoChat,
    onClick: async() => {
      const call = (context.fullPeer as ChatFull.channelFull)?.call;
      // The tile can be pressed before its call-type lookup finishes. Resolve the type on click so a stream opens in the right viewer.
      const join = call && await isRtmpCall(call) ?
        appImManager.joinLiveStream(peerId) :
        appImManager.joinGroupCall(peerId);
      join.catch(noop);
    }
  }, {
    icon: () => 'comments',
    text: () => 'PeerInfo.Discussion',
    menuText: () => 'ViewDiscussion',
    shown: () => !!linkedChatId(),
    onClick: () => {
      const id = linkedChatId();
      if(id) appImManager.setInnerPeer({peerId: id.toPeerId(true), stack: context.openChatStack});
    }
  }, {
    icon: () => 'logout',
    text: () => 'VoiceChat.Leave',
    menuText: () => isBroadcast() ? 'LeaveChannelMenu' : 'LeaveMegaMenu',
    danger: true,
    shown: () => membership() === 'leave',
    onClick: () => showDeleteDialogPopup(peerId)
  }];

  const menuButtons: ButtonMenuItemOptionsVerifiable[] = [{
    icon: 'videocamera',
    text: 'VideoCall',
    onClick: () => appImManager.callUser(peerId.toUserId(), 'video'),
    verify: () => canCall('video')
  }, {
    icon: 'gift',
    text: 'Chat.Menu.SendGift',
    onClick: () => showSendGiftPopup({peerId}),
    verify: async() => isUser ?
      await rootScope.managers.appUsersManager.isRegularUser(peerId.toUserId()) :
      isBroadcast() && !context.isTopic && !!(context.fullPeer as ChatFull.channelFull)?.pFlags.stargifts_available
  }, {
    icon: 'forward',
    text: 'ShareContact',
    onClick: () => shareContact(peerId),
    verify: () => canShareContact(peerId)
  }, {
    icon: 'adduser',
    text: 'BotInvite.Title',
    onClick: async() => {
      const managers = bindManagersToSession(rootScope.managers);
      const {default: showInviteToBotPopup} = await import('@components/popups/inviteToBot');
      showInviteToBotPopup(peerId.toUserId(), managers);
    },
    verify: () => canInviteToBot(context.peer as User.user)
  }, {
    icon: 'lock',
    text: 'BlockUser',
    onClick: () => blockUserWithConfirmation({peerId}),
    verify: () => {
      const full = userFull();
      return isContact() && !!full && !full.pFlags.blocked;
    }
  }, {
    icon: 'flag',
    text: 'ReportChat',
    onClick: () => showPeerReport(peerId),
    verify: () => !isUser && !context.isTopic && !(context.peer as Chat.channel).pFlags.creator
  }];

  const [hasMenuButtons] = createResource(
    () => [context.fullPeer, isContact()],
    () => filterButtonMenuItems(menuButtons).then((buttons) => !!buttons.length)
  );

  const layout = createMemo(() => {
    const shown = items.filter((item) => item.shown());
    const hasMenu = !!hasMenuButtons.latest;
    if(shown.length + (hasMenu ? 1 : 0) <= PEER_PROFILE_ACTIONS_MAX) {
      return {buttons: shown, overflow: [] as PeerProfileActionItem[], hasMore: hasMenu};
    }

    return {
      buttons: shown.slice(0, PEER_PROFILE_ACTIONS_MAX - 1),
      overflow: shown.slice(PEER_PROFILE_ACTIONS_MAX - 1),
      hasMore: true
    };
  });

  // * the menu builds its items on every opening, so the getters give the state of the moment
  const moreButtons: ButtonMenuItemOptionsVerifiable[] = [
    ...items.map((item): ButtonMenuItemOptionsVerifiable => ({
      get icon() {
        return item.icon();
      },
      get text() {
        return (item.menuText ?? item.text)();
      },
      danger: item.danger,
      onClick: item.onClick,
      verify: () => layout().overflow.includes(item)
    })),
    ...menuButtons
  ];

  const attachMore = (element: HTMLElement) => {
    const listenerSetter = new ListenerSetter();
    onCleanup(() => listenerSetter.removeAll());
    ButtonMenuToggle({
      container: element,
      listenerSetter,
      direction: 'bottom-left',
      floatingDirection: 'bottom-end',
      buttons: moreButtons
    });
  };

  return (
    <div class="profile-actions">
      <For each={layout().buttons}>
        {(item) => (
          <PeerProfileAction
            icon={item.icon()}
            text={item.text()}
            onClick={item.onClick}
          />
        )}
      </For>
      <Show when={layout().hasMore}>
        <PeerProfileAction icon="more" text="MultiAccount.More" ref={attachMore} />
      </Show>
    </div>
  );
};

PeerProfile.BotVerification = () => {
  const context = usePeerProfileContext();
  const {wrapAdaptiveCustomEmoji, wrapRichText, i18n} = useHotReloadGuard();
  const verification = createMemo(() => (context.fullPeer as UserFull)?.bot_verification);
  const officialVerified = createMemo(() => (context.peer as User.user).pFlags.verified);

  const content = createMemo(() => {
    const _verification = verification();
    if(_verification) {
      return {
        icon: wrapAdaptiveCustomEmoji({
          docId: _verification.icon,
          size: 32,
          wrapOptions: {
            middleware: createMiddleware().get(),
            textColor: 'secondary-text-color'
          }
        }).container,
        text: wrapRichText(_verification.description.text, {entities: _verification.description.entities})
      };
    } else if(officialVerified()) {
      const langKey = context.peerId.isUser() ?
        ((context.peer as User.user).pFlags.bot ? 'Verified.Bot' : 'Verified.User') :
        ((context.peer as Chat.channel).pFlags.broadcast ? 'Verified.Channel' : 'Verified.Group');
      return {
        icon: generateVerifiedIcon(),
        text: i18n(langKey)
      };
    }
  });

  return (
    <Show when={content()}>
      {(value) => (
        <div class="profile-bot-verification">
          {value().icon}
          <div class="profile-bot-verification-content text-overflow-wrap">
            {value().text}
          </div>
        </div>
      )}
    </Show>
  );
};

PeerProfile.UnofficialWarning = () => {
  const context = usePeerProfileContext();
  const {i18n, wrapEmojiText} = useHotReloadGuard();

  const show = createMemo(() => {
    const user = context.peer as User.user;
    const fullPeer = context.fullPeer as UserFull;
    return !!(context.peerId.isUser() && user && fullPeer?.pFlags?.unofficial_security_risk);
  });

  return (
    <Show when={show()}>
      <Section>
        <Row class="profile-unofficial-warning">
          <Row.Title class="pre-wrap">
            <IconTsx icon="sendingerror_filled" class="inline-icon inline-icon-left profile-unofficial-warning-icon" />
            {i18n('ProfileUnofficialSecurityRisk', [wrapEmojiText((context.peer as User.user).first_name || '')])}
          </Row.Title>
        </Row>
      </Section>
    </Show>
  );
};

function BotPermissionRow(props: {when: boolean, checked: boolean, onChange: (checked: boolean) => void, icon: Icon, title: LangPackKey}) {
  const {i18n} = useHotReloadGuard();
  return (
    <Show when={props.when}>
      <Row>
        <Row.CheckboxFieldToggle>
          <CheckboxFieldTsx checked={props.checked} onChange={props.onChange} toggle />
        </Row.CheckboxFieldToggle>
        <Row.Icon icon={props.icon} />
        <Row.Title>{i18n(props.title)}</Row.Title>
      </Row>
    </Show>
  );
}

const FRAME_ACCESS_ROWS: {kind: keyof BotFrameAccess, icon: Icon, title: LangPackKey}[] = [
  {kind: 'geolocation', icon: 'location_filled', title: 'BotAllowAccessToLocation'},
  {kind: 'camera', icon: 'videocamera_filled', title: 'Call.Camera'},
  {kind: 'microphone', icon: 'microphone_filled', title: 'CallSettings.Microphone'}
];

PeerProfile.BotPermissions = () => {
  const context = usePeerProfileContext();
  const {i18n, rootScope} = useHotReloadGuard();
  // a channel's full peer has a `bot_info` list too
  const botInfo = createMemo(() => context.peerId.isUser() ? (context.fullPeer as UserFull)?.bot_info : undefined);
  const canManageEmojiStatus = createMemo(() => !!(botInfo() && (context.fullPeer as UserFull).pFlags.bot_can_manage_emoji_status));
  const seenEmojiStatusFlag = createMemo<boolean>((prev) => prev || canManageEmojiStatus(), false);
  const [frameAccess, {mutate: setFrameAccess}] = createResource(botInfo, (botInfo) => {
    return botInfo ? rootScope.managers.appBotsManager.getBotFrameAccess(context.peerId) : undefined;
  });
  subscribeOn(rootScope)('bot_frame_access', ({botId, access}) => {
    if(botId.toPeerId(false) === context.peerId) setFrameAccess(access);
  });

  const shouldShow = createMemo(() => {
    return botInfo() && (
      seenEmojiStatusFlag() ||
      FRAME_ACCESS_ROWS.some(({kind}) => frameAccess()?.[kind] !== undefined)
    );
  });

  return (
    <Show when={shouldShow()}>
      <Section
        name={i18n('BotAllowAccessTo')}
        noDelimiter
      >
        <BotPermissionRow
          when={seenEmojiStatusFlag()}
          checked={canManageEmojiStatus()}
          onChange={(checked) => rootScope.managers.appBotsManager.toggleEmojiStatusPermission(context.peerId, checked)}
          icon="emoji_filled"
          title="BotAllowAccessToEmojiStatus"
        />
        <For each={FRAME_ACCESS_ROWS}>{({kind, icon, title}) => (
          <BotPermissionRow
            when={frameAccess()?.[kind] !== undefined}
            checked={!!frameAccess()?.[kind]}
            onChange={(checked) => rootScope.managers.appBotsManager.setBotFrameAccess(context.peerId.toUserId(), {[kind]: checked})}
            icon={icon}
            title={title}
          />
        )}</For>
      </Section>
    </Show>
  );
};

PeerProfile.StoryPreviews = (props: {
  info: HTMLElement
}) => {
  const {rootScope} = useHotReloadGuard();
  const context = usePeerProfileContext();
  const MAX_PREVIEWS = 3;
  const CIRCLE_SIZE = 36;

  const StoryPreviewsInner = () => {
    const [stories] = useStories();

    const peer = createMemo(() => stories.peers[0]);
    const storyItems = createMemo(() => {
      const p = peer();
      if(!p) return [];
      return p.stories.slice(-MAX_PREVIEWS).filter((story) => story._ === 'storyItem').reverse();
    });

    createEffect(() => {
      props.info.dataset.storiesCount = storyItems().length.toString();
    })

    const getStorySegment = (story: StoryItem.storyItem) => {
      const p = peer();
      if(!p) return undefined;
      const maxReadId = p.maxReadId || 0;
      const isUnread = story.id > maxReadId;
      return [{length: 1, type: isUnread ? 'unread' as const : 'read' as const}];
    };

    const onCircleClick = (e: MouseEvent) => {
      cancelEvent(e);
      hotReloadGuard.createStoriesViewerWithPeer({peerId: context.peerId});
    };

    const middlewareHelper = createMiddleware();

    const StoryCircle = (props: {story: StoryItem.storyItem, index: number}) => {
      let mediaDiv!: HTMLDivElement;

      const {setStoriesSegments, storyDimensions: dims, storiesCircle} = StoriesSegments({
        size: CIRCLE_SIZE,
        colors: {read: 'rgba(0, 0, 0, .2)'},
        simple: true
      });

      setStoriesSegments(getStorySegment(props.story));
      createEffect(() => {
        setStoriesSegments(getStorySegment(props.story));
      });

      createEffect(() => {
        const messageMedia = props.story.media;
        const media = (messageMedia as MessageMedia.messageMediaPhoto).photo as Photo.photo ||
          (messageMedia as MessageMedia.messageMediaDocument).document as Document.document;
        if(!media) return;

        const size = choosePhotoSize(media, CIRCLE_SIZE, CIRCLE_SIZE);
        const middleware = middlewareHelper.get();

        wrapPhoto({
          container: mediaDiv,
          photo: media,
          size,
          middleware,
          noThumb: true,
          withoutPreloader: true
        }).then((result) => {
          if(!middleware()) return;
          result.images.full?.classList.add('profile-story-preview-img');
        });
      });

      const totalSvgSize = () => {
        const d = dims();
        return d ? `${d.totalSvgSize}px` : undefined;
      };
      const willBeSize = () => {
        const d = dims();
        return d ? `${d.willBeSize}px` : undefined;
      };

      return (
        <div
          class="profile-story-preview"
          style={{
            'z-index': MAX_PREVIEWS - props.index,
            'width': totalSvgSize(),
            'height': totalSvgSize()
          }}
          ref={attachClickEventRef(onCircleClick)}
        >
          {storiesCircle()}
          <div
            ref={mediaDiv}
            class="profile-story-preview-media"
            style={{
              'width': willBeSize(),
              'height': willBeSize()
            }}
          />
        </div>
      );
    };

    return (
      <Show when={storyItems().length}>
        <div class="profile-story-previews">
          <For each={storyItems()}>
            {(story, idx) => <StoryCircle story={unwrap(story)} index={idx()} />}
          </For>
        </div>
      </Show>
    );
  };

  return (
    <div class="profile-story-previews-container">
      {/* a basic group has no stories, and the server refuses to be asked for them */}
      <Show when={context.peerId !== rootScope.myId && (context.peer as Chat)?._ !== 'chat'}>
        <StoriesProvider needUpdates peerId={context.peerId}>
          <StoryPreviewsInner />
        </StoriesProvider>
      </Show>
    </div>
  );
};

PeerProfile.BotMainApp = () => {
  const context = usePeerProfileContext();

  const user = createMemo(() => context.peer as User.user);
  const hasMainApp = createMemo(() => !!user()?.pFlags?.bot && !!user()?.pFlags?.bot_has_main_app);
  const footerKey = createMemo(() => user()?.pFlags?.bot_can_edit ? 'PeerInfo.AppFooterAdmin' as const : 'PeerInfo.AppFooter' as const);

  const onClick = () => openBotMainApp(context.peerId);

  return (
    <Show when={hasMainApp()}>
      <Section caption={footerKey()}>
        <Button
          class="peer-profile-open-app-button"
          primaryFilled
          text="BotProfileOpenApp"
          onClick={onClick}
        />
      </Section>
    </Show>
  );
};

function CommunityProfileDialog(props: {
  community: Chat.community,
  chatsCount?: number,
  hidden: boolean
}) {
  const {appDialogsManager, appImManager, i18n} = useHotReloadGuard();
  const middleware = createMiddleware().get();

  return (
    <Section
      caption={props.hidden ? 'Community.HiddenInfo' : undefined}
    >
      <CommunityPeerDialogList
        items={[props.community]}
        middleware={middleware}
        getPeerId={(community) => community.id.toPeerId(true)}
        getCommunity={(community) => community}
        getSubtitle={() => {
          const chatsCount = props.chatsCount;
          return chatsCount === undefined ?
            i18n('Community.Title') :
            i18n('Community.ProfileStatus', [chatsCount]);
        }}
        getClass={() => 'community-profile-dialog'}
        getDataset={(community) => ({
          communityDialog: 'true',
          communityId: '' + community.id
        })}
        onClick={(community, event) => {
          if(event.ctrlKey || event.metaKey) {
            const row = (event.target as HTMLElement)
            .closest<HTMLElement>('[data-community-peer-dialog]');
            if(row) {
              appDialogsManager.openDialogInNewTab(row);
              cancelEvent(event);
              return;
            }
          }

          void appImManager.op({peer: community});
        }}
      />
    </Section>
  );
}

PeerProfile.LinkedCommunity = () => {
  const context = usePeerProfileContext();
  const {rootScope} = useHotReloadGuard();
  const peer = createMemo(() => {
    return typeof(context.peer) === 'function' ?
      context.peer() :
      context.peer;
  });
  const linkedCommunityId = createMemo(() => getLinkedCommunityId(peer()));
  const linkedCommunity = createMemo(() => {
    const communityId = linkedCommunityId();
    return communityId ? useCommunity(communityId) : undefined;
  });
  const linkedCommunityFull = createMemo(() => {
    const communityId = linkedCommunityId();
    return communityId ? useCommunityFull(communityId) : undefined;
  });
  const hasJoinedLinkedCommunity = createMemo(() => {
    const communityId = linkedCommunityId();
    if(!communityId) {
      return false;
    }

    const joinedCommunityIds = appState.joinedCommunityIds;
    if(joinedCommunityIds) {
      return joinedCommunityIds.includes(communityId);
    }

    const community = linkedCommunity();
    return community?._ === 'community' && !community.pFlags.left;
  });
  const visibleCommunity = createMemo(() => {
    const value = peer();
    if(
      !value ||
      (
        value._ !== 'channel' &&
        !(value._ === 'user' && value.pFlags.bot)
      ) ||
      !hasJoinedLinkedCommunity()
    ) {
      return;
    }

    const community = linkedCommunity();
    return community?._ === 'community' ? community : undefined;
  });
  const linkedPeer = createMemo(() => {
    return linkedCommunityFull()?.linked_peers.find((linked) => {
      return getPeerId(linked.peer) === context.peerId;
    });
  });
  createEffect(on(linkedCommunityId, (communityId) => {
    if(!communityId) {
      return;
    }

    void Promise.resolve(rootScope.managers.appProfileManager
    .getChatFull(communityId))
    .catch(() => {});
  }));

  return (
    <Show keyed when={visibleCommunity()}>
      {(community) => (
        <CommunityProfileDialog
          community={community}
          chatsCount={linkedCommunityFull()?.linked_peers.length}
          hidden={linkedPeer()?.visible === false}
        />
      )}
    </Show>
  );
};

PeerProfile.MainSection = () => {
  const context = usePeerProfileContext();

  const rows = children(() => (
    <Show when={!(context.isBotforum && context.threadId)}>
      <PeerProfile.Phone />
      <PeerProfile.Username />
      <PeerProfile.Location />
      <PeerProfile.Bio />
      <PeerProfile.PeerId />
      <PeerProfile.Link />
      <PeerProfile.Birthday />
      <PeerProfile.ContactNote />
      <PeerProfile.BusinessHours />
      <PeerProfile.BusinessLocation />
      <PeerProfile.BotAddToChat />
      <PeerProfile.BotPrivacyPolicy />
      <PeerProfile.BotReport />
      <PeerProfile.ContactActions />
    </Show>
  ));

  return (
    <Show when={rows.toArray().some(Boolean)}>
      <Section
        noDelimiter
      >
        {rows()}
      </Section>
    </Show>
  );
};

export const renderPeerProfile = (props: Parameters<typeof PeerProfile>[0], HotReloadGuardProvider: typeof SolidJSHotReloadGuardProvider) => {
  const ret = (
    <HotReloadGuardProvider>
      <PeerProfile {...props} />
    </HotReloadGuardProvider>
  );

  const resolved = resolveFirst(() => ret);
  return resolved() as HTMLElement;
};

export default PeerProfile;
