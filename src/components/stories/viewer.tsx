import {keepsKeyFromComposer, shouldPreserveKeyboardFocus} from '@helpers/dom/isKeyboardControl';
import createFocusTrap, {FocusTrap} from '@helpers/dom/focusTrap';
import {animateSingle} from '@helpers/animation';
import {bindActiveWindowListener, getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import cancelEvent from '@helpers/dom/cancelEvent';
import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';
import getInlineArrowKeys from '@helpers/dom/getInlineArrowKeys';
import {DEFAULT_MENU_WINDOW_MARGIN} from '@helpers/positionMenu';
import overlayCounter from '@helpers/overlayCounter';
import throttle from '@helpers/schedulers/throttle';
import clamp from '@helpers/number/clamp';
import classNames from '@helpers/string/classNames';
import windowSize from '@helpers/windowSize';
import {Document, DocumentAttribute, MediaArea, MessageMedia, Reaction, StoryItem, User, Chat as MTChat, AvailableReaction, MessageEntity, StoriesStealthMode} from '@layer';
import animationIntersector from '@components/animationIntersector';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import PeerTitle from '@components/peerTitle';
import SwipeHandler from '@components/swipeHandler';
import styles from '@components/stories/viewer.module.scss';
import {createSignal, createEffect, JSX, For, Accessor, onCleanup, createMemo, mergeProps, splitProps, untrack, on, getOwner, runWithOwner, createRoot, ParentProps, Signal, onMount, Setter, createReaction, Show, createRenderEffect} from 'solid-js';
import {unwrap} from 'solid-js/store';
import {assign, Portal} from 'solid-js/web';
import rootScope from '@lib/rootScope';
import {Middleware, MiddlewareHelper, getMiddleware} from '@helpers/middleware';
import wrapRichText, {WrapRichTextOptions} from '@lib/richTextProcessor/wrapRichText';
import wrapMessageEntities from '@lib/richTextProcessor/wrapMessageEntities';
import I18n, {LangPackKey, i18n, joinElementsWith} from '@lib/langPack';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import Modes from '@config/modes';
import formatDuration, {DurationType} from '@helpers/formatDuration';
import {easeOutCubicApply} from '@helpers/easing/easeOutCubic';
import findUpClassName from '@helpers/dom/findUpClassName';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import InputFieldAnimated from '@components/inputFieldAnimated';
import ChatInput from '@components/chat/input';
import Chat from '@components/chat/chat';
import {ChatType} from '@components/chat/chatType';
import middlewarePromise from '@helpers/middlewarePromise';
import emoticonsDropdown from '@components/emoticonsDropdown';
import showStoryViewersPopup from '@components/popups/storyViewers';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import {hideToast, toastNew} from '@components/toast';
import appDownloadManager from '@lib/appDownloadManager';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';
import confirmationPopup from '@components/confirmationPopup';
import {formatDateAccordingToTodayNew, formatFullSentTime} from '@helpers/date';
import getVisibleRect from '@helpers/dom/getVisibleRect';
import onMediaLoad from '@helpers/onMediaLoad';
import {AvatarNew, avatarNew} from '@components/avatarNew';
import documentFragmentToNodes from '@helpers/dom/documentFragmentToNodes';
import {SERVICE_PEER_ID} from '@appManagers/constants';
import idleController from '@helpers/idleController';
import {useIsCleaned} from '@hooks/useIsCleaned';
import OverlayClickHandler from '@helpers/overlayClickHandler';
import getStoryPrivacyType, {StoryPrivacyType} from '@appManagers/utils/stories/privacyType';
import {STORY_PRIVACY_ICONS} from '@components/stories/privacyIcons';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import removeStoriesFromRecent from '@components/stories/removeFromRecent';
import StackedAvatars from '@components/stackedAvatars';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {isTouchPress} from '@helpers/dom/clickEvent';
import focusInput from '@helpers/dom/focusInput';
import {preloadStoriesMedia, wrapStoryMedia} from '@components/stories/preview';
import {StoriesContextPeerState, useStories, StoriesProvider, STORY_DURATION} from '@components/stories/store';
import createUnifiedSignal from '@helpers/solid/createUnifiedSignal';
import liteMode from '@helpers/liteMode';
import Icon from '@components/icon';
import {ChatReactionsMenu} from '@components/chat/reactionsMenu';
import setCurrentTime from '@helpers/dom/setCurrentTime';
import ReactionElement, {REACTION_EFFECT_SIZES} from '@components/chat/reaction';
import {reactionToMessage} from '@components/chat/reactionMessage';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import apiManagerProxy from '@lib/apiManagerProxy';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';
import wrapSticker from '@components/wrappers/sticker';
import createContextMenu from '@helpers/dom/createContextMenu';
import isTargetAnInput from '@helpers/dom/isTargetAnInput';
import {setQuizHint} from '@components/quizHint';
import {doubleRaf} from '@helpers/schedulers';
import {resolveFirst} from '@solid-primitives/refs';
import {IS_MOBILE} from '@environment/userAgent';
import formatNumber from '@helpers/number/formatNumber';
import callbackify from '@helpers/callbackify';
import noop from '@helpers/noop';
import createReadDebounce from '@components/stories/readDebounce';
import {dispatchHeavyAnimationEvent} from '@hooks/useHeavyAnimationCheck';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import wrapReply from '@components/wrappers/reply';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import AppStatisticsTab from '@components/sidebarRight/tabs/statistics';
import getStoryRepostInfo from '@appManagers/utils/stories/repostInfo';
import anchorCallback from '@helpers/dom/anchorCallback';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import {IconTsx} from '@components/iconTsx';
import {Transition} from 'solid-transition-group';
import {TransitionGroup} from '@helpers/solid/transitionGroup';
import openStoriesSearch, {openStoriesSearchByHashtag} from '@components/stories/openStoriesSearch';
import {getAccountSession} from '@lib/accounts/getCurrentAccount';
import createMiddleware from '@helpers/solid/createMiddleware';
import showTooltip from '@components/tooltip';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import isVideoStalled from '@helpers/dom/isVideoStalled';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';
import {normalizeUrlProtocol} from '@lib/richTextProcessor/matchUrlProtocol';
import wrapLinkAddress from '@components/linkAddress';
import {showStoryReport} from '@components/popups/reportAd';
import {useAppSettings} from '@stores/appSettings';
import showStoriesStealthModePopup from '@components/popups/storiesStealthMode';
import {showStorySettingsForStory} from '@components/popups/storySettings';
import {useAppConfig} from '@stores/appState';
import {wrapSingleUnitDuration} from '@components/wrappers/wrapDuration';
import {copyStoryLink, handleShareStory, hasStoryLink} from './share';
import createListenerSetter from '@helpers/solid/createListenerSetter';
import pillStyles from '@components/stories/storyPill.module.scss';
import StoryWeatherArea, {toggleTemperatureUnit} from '@components/stories/weatherArea';
import getMediaAreaRadius from '@components/stories/mediaAreaRadius';
import StoryMusicPanel, {STORY_MUSIC_PANEL_CLASS} from '@components/stories/musicPanel';
import getAudioTitles from '@appManagers/utils/docs/getAudioTitles';
import type {MyDocument} from '@appManagers/appDocsManager';
import A11yButton from '@components/a11yButton';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {hotListen} from '@helpers/hotModule';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import createSubmenuTrigger from '@components/createSubmenuTrigger';
import {ButtonMenuItemOptionsVerifiable, ButtonMenuSync, setButtonMenuItemDisabled} from '@components/buttonMenu';
import {PLAYBACK_RATES, getPlaybackRateIcon, getPlaybackRateMenuButton, setPlaybackRateMenuState} from '@components/playbackRateButton';
import {getStoryVideoDocuments, isStoryHighQuality, showStoryQualityUpgradePopup, STORY_QUALITY_ICON} from '@components/stories/quality';
import {createAddToAlbumSubmenuTrigger, openCreateAlbumPopup} from '@components/stories/albums';
import {createStoriesNotifyMuteButtons} from '@components/stories/notifyMute';
import {TranslatableMessageTsx} from '@components/translatableMessage';
import detectLanguageForTranslation from '@helpers/detectLanguageForTranslation';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import replaceContent from '@helpers/dom/replaceContent';
import showStickersPopup from '@components/popups/stickers';
import {getStoryContainedPacks, storyHasContainedPacks, StoryContainedPacks, StoryContainedPacksKind, wrapStoryContainedPacks} from '@components/stories/containedPacks';
import {attachContextMenuListener} from '@helpers/dom/attachContextMenuListener';
import openBoosts from '@components/openBoosts';
import type {StoryReplyMode} from '@appManagers/appStoriesManager';
import {getServerTimeOffset} from '@stores/serverTime';

const STORY_HEADER_AVATAR_SIZE = 32;
const STORY_SCALE_SMALL = 0.33;
const STORIES_PRESERVE = 2;
const STORIES_PRESERVE_HIDDEN = 2;
const STORIES_PRELOAD = 3;
const STORY_VIEWS_POLL_INTERVAL = 10e3;
const STORY_REPOST_ICON: Icon = 'storyrepost';
const STORY_MENU_PADDING = 8;
// noLinks would also hide phone numbers and email addresses that tdesktop's StripLinks keeps.
const STORY_CAPTION_LINKS: ReadonlySet<MessageEntity['_']> = new Set([
  'messageEntityUrl',
  'messageEntityTextUrl',
  'messageEntityMention',
  'messageEntityHashtag'
]);
let CHANGELOG_PEER_ID = SERVICE_PEER_ID;

hotListen(import.meta.hot, rootScope, 'app_config', (appConfig) => {
  const userId = appConfig.stories_changelog_user_id;
  CHANGELOG_PEER_ID = userId ? userId.toPeerId(false) : SERVICE_PEER_ID;
});

const x = new OverlayClickHandler(undefined, true);

const StorySlides = (props: {
  state: StoriesContextPeerState,
  index: Accessor<number>,
  currentStory: Accessor<StoryItem>,
  splitByDays?: boolean
}) => {
  let storyIndex: Accessor<number>, storiesForSlides: Accessor<StoryItem[]>;
  if(props.splitByDays) {
    const getStoryDateTimestamp = (storyItem: StoryItem.storyItem) => {
      const timestamp = storyItem.date;
      const date = new Date(timestamp * 1000);
      date.setHours(0, 0, 0);
      return date.getTime();
    };

    const storiesSplittedByDays = createMemo(() => {
      const stories = props.state.stories;
      const days: Record<number, StoryItem[]> = {};
      (stories as StoryItem.storyItem[]).forEach((story) => {
        const dateTimestamp = getStoryDateTimestamp(story);
        (days[dateTimestamp] ??= []).push(story);
      });
      return days;
    });

    storiesForSlides = createMemo(() => {
      const days = storiesSplittedByDays();
      const story = props.currentStory();
      const dateTimestamp = getStoryDateTimestamp(story as StoryItem.storyItem);
      return days[dateTimestamp];
    });

    storyIndex = createMemo(() => {
      const story = props.currentStory();
      const stories = storiesForSlides();
      return stories.indexOf(story);
    });
  } else {
    storiesForSlides = () => props.state.stories;
    storyIndex = () => props.state.index ?? 0;
  }

  const slides = (
    <For each={storiesForSlides()}>
      {(_, i) => <StorySlide {...mergeProps(props, {slideIndex: i, storyIndex})} />}
    </For>
  );

  return slides;
};

// * The bar of a story fills by itself: from where the story is to its end in the time left, a linear
// * animation of its scale the compositor runs. Set from a frame loop as the width of a pseudo-element,
// * it had the page restyle, lay out and paint the bar in every frame of every story played
const StorySlide = (props: {
  slideIndex: Accessor<number>,
  state: StoriesContextPeerState,
  storyIndex: Accessor<number>,
  index: Accessor<number>
}) => {
  const [stories] = useStories();
  let animation: Animation | undefined;

  const fill = document.createElement('div');
  fill.classList.add(styles.ViewerStorySlidesSlideFill);

  const show = (progress: number, left?: number) => {
    animation?.cancel();
    animation = undefined;
    const from = `scaleX(${Math.min(1, Math.max(0, progress))})`;
    fill.style.transform = from;
    if(left && left > 0) {
      animation = fill.animate([{transform: from}, {transform: 'scaleX(1)'}], {
        duration: left,
        easing: 'linear',
        fill: 'forwards'
      });
    }
  };

  const getProgress = () => {
    const {startTime, storyDuration} = stories;
    return startTime && storyDuration ? (Date.now() - startTime) / storyDuration : undefined;
  };

  createEffect(() => {
    if(stories.peer !== props.state) {
      animation?.pause();
      return;
    }

    createEffect(on(
      () => [props.storyIndex(), props.slideIndex()],
      ([storyIndex, slideIndex]) => {
        if(storyIndex !== slideIndex) {
          show(storyIndex > slideIndex ? 1 : 0);
          return;
        }

        show(0);
        createEffect(() => {
          if(stories.paused || stories.buffering) {
            animation?.pause();
          } else {
            const progress = getProgress();
            show(progress ?? 0, progress === undefined ? 0 : stories.storyDuration * (1 - progress));
          }
        });
      })
    );
  });

  onCleanup(() => animation?.cancel());

  return (
    <div class={styles.ViewerStorySlidesSlide}>
      {fill}
    </div>
  );
};

const DEFAULT_REACTION_EMOTICON = '❤';
const SWIPE_UP_RISE = 20;
const isDefaultReaction = (reaction?: Reaction) => (reaction as Reaction.reactionEmoji)?.emoticon === DEFAULT_REACTION_EMOTICON;

import createStoryDictationFocus, {followStoryReplyTarget, isStoryHeldByReply} from '@components/stories/dictationFocus';
import keepStoryReplies, {StoryReplyDrafts} from '@components/stories/replyDrafts';

const StoryInput = (props: {
  state: StoriesContextPeerState,
  currentStory: Accessor<StoryItem>,
  isActive: Accessor<boolean>,
  focusedSignal: Signal<boolean>,
  inputEmptySignal: Signal<boolean>,
  inputMenuOpenSignal: Signal<boolean>,
  isPublic: Accessor<boolean>,
  likeButton: StoryLikeButton,
  shareStory: () => void,
  reaction: Accessor<JSX.Element>,
  onShareButtonClick: (e: MouseEvent, listenTo: HTMLElement) => void,
  onMessageSent: () => void,
  takeHeldStart: () => boolean,
  setInputReady: Setter<boolean>,
  isFull: Accessor<boolean>,
  confirmSending: () => Promise<boolean>,
  setChatInput: (input: ChatInput | undefined) => void,
  swipeProgress: Accessor<number>,
  replyDrafts: StoryReplyDrafts
}) => {
  const [stories, actions] = useStories();
  const [focused, setFocused] = props.focusedSignal;
  const [inputEmpty, setInputEmpty] = props.inputEmptySignal;
  const [inputMenuOpen, setInputMenuOpen] = props.inputMenuOpenSignal;
  const middlewareHelper = createMiddleware();
  const middleware = middlewareHelper.get();

  const chatManagers = bindManagersToSession(rootScope.managers);
  const chat = new Chat(hotReloadGuard.appImManager, chatManagers, false, {elements: true, sharedMedia: true});
  chat.setType(ChatType.Stories);
  chat.isStandalone = true;

  let btnReactionEl!: HTMLButtonElement;
  const btnReaction = (
    <ButtonIconTsx
      ref={btnReactionEl}
      onClick={() => props.likeButton.toggle(btnReactionEl)}
      class="btn-reaction"
      noRipple={true}
      aria-label={I18n.format('Reactions', true)}
      aria-pressed={!!(props.currentStory() as StoryItem.storyItem)?.sent_reaction}
    >
      {props.reaction()}
    </ButtonIconTsx>
  );
  props.likeButton.bind(btnReactionEl);

  const input = chat.input = new ChatInput(chat, hotReloadGuard.appImManager, chatManagers, 'stories-input');
  input.noRipple = true;
  input.btnReaction = btnReactionEl;
  input.confirmSending = props.confirmSending;
  props.setChatInput(input);
  input.excludeParts = {
    replyMarkup: true,
    scheduled: true,
    downButton: true,
    reply: true,
    forwardOptions: true,
    mentionButton: true,
    attachMenu: true,
    commandsHelper: true,
    botCommands: true,
    emoticons: IS_MOBILE
  };
  input.globalMentions = true;
  input.getMiddleware = (...args) => middleware.create().get(...args);

  const onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    const good = !findUpClassName(target, styles.ViewerStoryReactions) && (
      findUpClassName(target, styles.ViewerStory) ||
      target.classList.contains(styles.Viewer)
    );
    if(!good) {
      return;
    }

    cancelEvent(e);
    setFocused(false);
  };

  onCleanup(() => {
    if(navigationItem) {
      appNavigationController.removeItem(navigationItem);
      navigationItem = undefined;
    }

    if(untrack(focused)) {
      dictationFocus.dispose();
      setFocused(false);
      if(playAfterFocus) {
        actions.play();
      }
    }
  });

  const dictationFocus = createStoryDictationFocus({
    isFocused: () => untrack(focused),
    setFocused,
    cancelDictation: () => input.cancelDictation(),
    stopDictation: () => input.pressDictationStop(),
    onClick
  });

  let playAfterFocus = false;
  let playAfter = false;
  let navigationItem: NavigationItem | undefined;
  createEffect(
    on(
      () => focused(),
      (focused) => {
        if(focused) {
          playAfterFocus = untrack(() => !stories.paused);
          dictationFocus.onFocusSet();
          appNavigationController.pushItem(navigationItem = {
            type: 'stories-focus',
            onPop: () => {
              setFocused(false);
            },
            onEscape: (e) => {
              if(!dictationFocus.onEscape()) return true;
              cancelEvent(e);
              return false;
            }
          });
        } else {
          if(navigationItem) {
            appNavigationController.removeItem(navigationItem);
            navigationItem = undefined;
          }
          dictationFocus.onFocusCleared();
          playAfterFocus = props.takeHeldStart() || playAfterFocus;
          // * a menu opened over the focused field found the story paused by it
          playAfter ||= playAfterFocus;
        }

        actions.toggle(focused ? false : playAfterFocus);
        input.freezeFocused(focused);
        input.chatInput.classList.toggle('is-focused', focused);
      },
      {defer: true}
    )
  );

  input.onFocusChange = (_focused: boolean) => {
    if(input.emoticonsDropdown.isActive()) {
      return;
    }

    if(!_focused) {
      return;
    }

    dictationFocus.onFocusTaken();
    setFocused(_focused);
  };

  input.onDictationChange = dictationFocus.onDictationChange;
  input.isFocusHeldByDictation = dictationFocus.isHeldByDictation;

  const onMenuToggle = (open: boolean) => {
    if(open) {
      playAfter = !stories.paused;
    }

    actions.toggle(open ? false : playAfter);
    setInputMenuOpen(open);
  };
  input.onMenuToggle = onMenuToggle;
  input.construct();
  input.constructPeerHelpers();
  input.messageInput.dataset.textColor = 'white';

  createEffect(() => {
    if(props.isActive()) {
      const onOpen = (): void => (onMenuToggle(true), undefined);
      const onClose = (): void => {
        onMenuToggle(false);
        // * a focus taken under the open panel was left to the panel, which held the story. Looked at after the close:
        // * Escape takes the focus away right after it
        queueMicrotask(() => {
          if(!untrack(focused) && input.messageInput.contains(input.messageInput.ownerDocument.activeElement)) {
            dictationFocus.onFocusTaken();
            setFocused(true);
          }
        });
      };
      emoticonsDropdown.addEventListener('open', onOpen);
      emoticonsDropdown.addEventListener('close', onClose);
      emoticonsDropdown.chatInput = input;

      onCleanup(() => {
        emoticonsDropdown.removeEventListener('open', onOpen);
        emoticonsDropdown.removeEventListener('close', onClose);
      });
    }
  });

  followStoryReplyTarget({isActive: props.isActive, input});

  createEffect(() => {
    input.chatInput.classList.toggle('is-private', !props.isPublic());
    input.setCanForwardStory(props.isPublic());
  });

  createEffect(() => {
    const progress = props.swipeProgress();
    // Clear the transform when the swipe ends. Leaving it set changes the containing block of fixed descendants.
    input.chatInput.style.transform = progress ? `translateY(${-progress * SWIPE_UP_RISE}px)` : '';
  });

  createEffect(() => {
    const _focused = focused();
    const chatInputPadding = props.isFull() ? 8 : 0;
    const focusOffset = props.isFull() ? 0 : 135;
    const width = stories.width + (_focused ? focusOffset : 0) - chatInputPadding * 2;
    input.rowsWrapper.style.setProperty('width', width + 'px', 'important');
    input.chatInput.classList.toggle('is-focused', _focused);
  });

  const owner = getOwner();

  chat.peerId = props.state.peerId;
  chat.onChangePeer({
    peerId: chat.peerId,
    type: ChatType.Stories
  }, middlewarePromise(middleware)).then(() => {
    if(!middleware()) return;
    return chat.finishPeerChange({
      peerId: chat.peerId,
      middleware
    });
  }).then(() => {
    if(!middleware()) return;
    props.setInputReady(true);

    runWithOwner(owner, () => {
      keepStoryReplies({
        peerId: props.state.peerId,
        storyId: () => props.currentStory()?.id,
        input,
        drafts: props.replyDrafts
      });

      createEffect(async() => {
        JSON.stringify(stories.stealthMode);
        chat.stealthMode = stories.stealthMode;
        // Track the server clock offset so a correction refreshes the Stealth Mode countdown in the placeholder.
        getServerTimeOffset();
        input.updateMessageInputPlaceholder(await input.getPlaceholderParams());
      });
    });
  });

  onCleanup(() => {
    input.onFocusChange =
      input.onDictationChange =
      input.onFileSelection =
      input.onMenuToggle =
      input.onUpdateSendBtn =
      input.onMessageSent2 =
      input.forwardStoryCallback =
      input.confirmSending =
      undefined;
    props.setChatInput(undefined);
    middlewareHelper.destroy();
    chat.destroy();
  });

  input.onFileSelection = (promise) => {
    onMenuToggle(true);
    promise.finally(() => {
      onMenuToggle(false);
    });
  };

  input.onUpdateSendBtn = (icon) => {
    setInputEmpty(icon === 'record' || icon === 'forward');
  };

  input.onMessageSent2 = (composerTaken) => {
    if(!composerTaken) {
      blurActiveElement();
      // * a lost focus would be put on the viewer's first button by the trap of a closing popup: on Close, which Space presses
      if(Modes.a11y) input.chatInput.closest<HTMLElement>('[role="dialog"]')?.focus();
      setFocused(false);
    }

    props.onMessageSent();
  };

  input.forwardStoryCallback = (e) => {
    props.onShareButtonClick(e, input.btnSendContainer);
  };

  return input.chatInput;
};

const JOINER = ' • ';
const MEDIA_AREA_URL_TAIL_LENGTH = 48;

export const renderStoryReaction = async(props: {
  reaction: Reaction,
  uReaction: ReturnType<typeof createUnifiedSignal<JSX.Element>>,
  div: HTMLDivElement,
  size: number,
  textColor?: string,
  play: boolean
}) => {
  let doc: Document.document | undefined;
  const {reaction, div, size, textColor, play, uReaction} = props;
  const isCustomEmoji = reaction._ === 'reactionCustomEmoji';
  const middleware = createMiddleware().get();
  try {
    let availableReaction: MaybePromise<AvailableReaction | undefined>;
    if(isCustomEmoji) {
      doc = await rootScope.managers.appEmojiManager.getCustomEmojiDocument(reaction.document_id);
      if(!middleware()) return;
      availableReaction = doc?.stickerEmojiRaw ? apiManagerProxy.getReaction(doc.stickerEmojiRaw) : undefined;
    } else {
      const availableReactions = await apiManagerProxy.getAvailableReactions();
      if(!middleware()) return;
      const foundAvailableReaction = availableReactions.find((availableReaction) => reactionsEqual(reaction, availableReaction));
      availableReaction = foundAvailableReaction;
      doc = play ? foundAvailableReaction?.select_animation : foundAvailableReaction?.static_icon;
    }

    if(!doc) {
      uReaction(undefined);
      return;
    }

    availableReaction && callbackify(availableReaction, (availableReaction) => {
      if(availableReaction?.around_animation) {
        appDownloadManager.downloadMedia({
          media: availableReaction.around_animation
        });
      }
    });

    const loadPromises: Promise<any>[] = [];
    await wrapSticker({
      div,
      doc,
      width: size,
      height: size,
      play,
      textColor,
      middleware,
      loadPromises,
      loop: play || undefined
    });

    await Promise.all(loadPromises);
    if(!middleware()) return;
    uReaction(div);
  } catch(err) {
    console.error('story reaction error', err);
    if(middleware()) uReaction(undefined);
  }
};

const StoryMediaArea = (props: {
  story: StoryItem.storyItem,
  mediaArea: MediaArea,
  isActive: Accessor<boolean>,
  setTooltipCloseCallback: Setter<VoidFunction | undefined>,
  setReady: Setter<boolean>,
  sendReaction: StorySendReaction,
  close: (callback?: () => void) => void,
}) => {
  const [stories, actions] = useStories();
  const {x, y, w, h, rotation} = props.mediaArea.coordinates;
  const playingMemo = createMemo((prev) => prev || (props.isActive() && !!stories.startTime));
  const [children, setChildren] = createSignal<JSX.Element>();
  const isLocation = createMemo(() => props.mediaArea._ === 'mediaAreaGeoPoint' || props.mediaArea._ === 'mediaAreaVenue');
  const isReaction = createMemo(() => props.mediaArea._ === 'mediaAreaSuggestedReaction');
  const isPost = createMemo(() => props.mediaArea._ === 'mediaAreaChannelPost');
  const isLink = createMemo(() => props.mediaArea._ === 'mediaAreaUrl');
  const isWeather = createMemo(() => props.mediaArea._ === 'mediaAreaWeather');
  const isGift = createMemo(() => props.mediaArea._ === 'mediaAreaStarGift');
  const middleware = createMiddleware().get();

  const onLocationClick = () => {
    showNotCenteredTooltip({
      callback: () => {
        const area = unwrap(props.mediaArea);
        const session = getAccountSession();
        props.close(() => openStoriesSearch({area}, session));
      },
      text: i18n('StoryViewLocation')
    });
  };

  const onReactionClick = () => {
    const mediaArea = props.mediaArea as MediaArea.mediaAreaSuggestedReaction;
    const size = stories.width * w / 100;
    const multiplier = 2.6875;
    props.sendReaction({
      reaction: mediaArea.reaction,
      target: div,
      sizes: {
        genericEffect: size * 0.375,
        genericEffectSize: size * 1.5,
        size,
        effectSize: size * multiplier
      },
      textColor: mediaArea.pFlags.dark ? 'white' : undefined,
      fireSame: true
    });
  };

  const showNotCenteredTooltip = (_props: {
    callback: () => void | Promise<void>,
    text: HTMLElement,
    subtitle?: HTMLElement
  }) => {
    // * what the action waits for before it goes: the story stands still until then, or it could run
    // * out and take the area, and the action with it, along to the next one
    let acting: Promise<void> | undefined;
    const a = anchorCallback(() => {
      acting = Promise.resolve(_props.callback()).catch(noop);
      close();
    });
    a.append(..._props.subtitle ? [_props.text, _props.subtitle] : [_props.text]);
    const wasPlaying = !stories.paused;
    actions.pause();
    const {close} = showTooltip({
      element: div,
      vertical: 'top',
      textElement: a,
      centerVertically: false,
      onClose: async() => {
        await acting;
        if(wasPlaying && middleware()) {
          actions.play();
        }
      }
    });
    props.setTooltipCloseCallback(() => close);
  };

  const onPostClick = () => {
    const {channel_id, msg_id} = props.mediaArea as MediaArea.mediaAreaChannelPost;
    const peerId = channel_id.toPeerId(true);
    // * `lastMsgId` is the client's id of the post, not the server's: given the server's, the chat
    // * stopped at the nearest post and said the one asked for did not exist
    const open = (lastMsgId?: number) => {
      props.close(() => {
        hotReloadGuard.appImManager.setInnerPeer({peerId, lastMsgId});
      });
    };

    const openPost = async() => {
      const managers = bindManagersToSession(rootScope.managers);
      const chatId = peerId.toChatId();
      const mid = await managers.appMessagesIdsManager.generateMessageId(msg_id, chatId);
      const message = await managers.appMessagesManager.reloadMessage(peerId, mid);
      if(!middleware()) return;
      if(message) {
        open(mid);
        return;
      }

      const [chat, isInChat, username] = await Promise.all([
        managers.appChatsManager.getChat(chatId),
        managers.appChatsManager.isInChat(chatId),
        managers.appPeersManager.getPeerUsername(peerId)
      ]);
      if(!middleware()) return;
      if(chat && !isInChat && !username) {
        open();
      } else {
        toastNew({langPackKey: 'MessageNotFound'});
      }
    };

    showNotCenteredTooltip({
      callback: openPost,
      text: i18n('Story.ViewPost')
    });
  };

  const onLinkClick = () => {
    const url = (props.mediaArea as MediaArea.mediaAreaUrl).url;
    // Keep the full host visible so the story author cannot hide the site's actual domain behind a long subdomain.
    const urlElement = wrapLinkAddress(normalizeUrlProtocol(url), MEDIA_AREA_URL_TAIL_LENGTH);
    urlElement.classList.add(styles.ViewerStoryMediaAreaUrl);

    showNotCenteredTooltip({
      callback: () => {
        if(wrapUrl(url).onclick) {
          props.close(() => {
            hotReloadGuard.appImManager.openUrl(url);
          });
        } else {
          safeWindowOpen(url);
        }
      },
      text: i18n('OpenUrlTitle'),
      subtitle: urlElement
    });
  };

  const onGiftClick = () => {
    const {slug} = props.mediaArea as MediaArea.mediaAreaStarGift;
    showNotCenteredTooltip({
      callback: () => {
        props.close(() => {
          hotReloadGuard.appImManager.openUrl(`https://t.me/nft/${slug}`);
        });
      },
      text: i18n('Story.ViewGift')
    });
  };

  const onClick = (e: MouseEvent) => {
    if(!props.isActive()) {
      return;
    }

    cancelEvent(e);
    onTypeClick?.(e);
  };

  const renderReaction = (mediaArea: MediaArea.mediaAreaSuggestedReaction) => {
    const reaction = mediaArea.reaction;
    const [count, setCount] = createSignal<number>(0);
    const uReaction = createUnifiedSignal<JSX.Element>();
    const size = stories.width * w / 100 * 0.72;

    let div!: HTMLDivElement;
    (<div
      ref={div}
      class={classNames(
        styles.ViewerStoryMediaAreaReactionInner,
        !!count() && styles.hasCount
      )}
    />);

    renderStoryReaction({
      reaction,
      uReaction,
      div,
      size,
      textColor: mediaArea.pFlags.dark ? 'white' : undefined,
      play: true
    });

    createRenderEffect(() => {
      const views = props.story.views;
      const reactions = views?.reactions;
      const reactionCount = reactions?.find((reactionCount) => reactionsEqual(reactionCount.reaction, reaction));
      setCount(reactionCount?.count ?? 0);
    });

    createEffect(() => {
      const element = uReaction();
      // * nothing to show of it yet, and so nothing to press
      if(!element) {
        return;
      }

      onTypeClick = onReactionClick;
      setChildren((
        <>
          <div
            class={classNames(
              styles.ViewerStoryMediaAreaReactionBubbles,
              mediaArea.pFlags.dark && styles.dark,
              mediaArea.pFlags.flipped && styles.flipped,
              !!count() && styles.hasCount
            )}
          >
            <div class={styles.ViewerStoryMediaAreaReactionBubble}></div>
            <div class={classNames(styles.ViewerStoryMediaAreaReactionBubble, styles.small)}></div>
          </div>
          {element}
          <div
            class={classNames(
              styles.ViewerStoryMediaAreaReactionCount,
              mediaArea.pFlags.dark && styles.dark,
              !!count() && styles.hasCount
            )}
            style={{'font-size': `calc(var(--stories-width) * ${w / 100 * 0.72 * .275})`}}
          >
            {count() ? formatNumber(count(), 1) : ''}
          </div>
        </>
      ));
    });
  };

  let onTypeClick: ((e: MouseEvent) => any) | undefined;
  if(isReaction()) {
    renderReaction(props.mediaArea as MediaArea.mediaAreaSuggestedReaction);
    props.setReady(true);
  } else if(isLocation()) {
    onTypeClick = onLocationClick;
    props.setReady(true);
  } else if(isPost()) {
    onTypeClick = onPostClick;
    props.setReady(true);
  } else if(isLink()) {
    onTypeClick = onLinkClick;
    props.setReady(true);
  } else if(isGift()) {
    onTypeClick = onGiftClick;
    props.setReady(true);
  } else if(isWeather()) {
    onTypeClick = toggleTemperatureUnit;
    setChildren(
      <StoryWeatherArea
        mediaArea={props.mediaArea as MediaArea.mediaAreaWeather}
        height={h}
        storyHeight={stories.height}
      />
    );
    props.setReady(true);
  } else {
    props.setReady(true);
  }

  const interactiveLabel = createMemo<LangPackKey | undefined>(() => {
    if(isReaction()) return children() ? 'Reactions' : undefined;
    if(isLocation()) return 'StoryViewLocation';
    if(isPost()) return 'Story.ViewPost';
    if(isLink()) return 'OpenUrlTitle';
    if(isGift()) return 'Story.ViewGift';
    return undefined;
  });

  const ariaLabel = () => {
    const label = interactiveLabel();
    return label ? I18n.format(label, true) : undefined;
  };

  let div!: HTMLDivElement;
  return (
    <div
      ref={div}
      class={classNames(
        styles.ViewerStoryMediaArea,
        ...(isLocation() ? [
          playingMemo() && 'shimmer',
          'shimmer-bright',
          'shimmer-once'
        ] : []),
        ...(isReaction() ? [
          styles.ViewerStoryMediaAreaReaction
        ] : []),
        isWeather() && styles.ViewerStoryMediaAreaWeather
      )}
      style={`left: ${x}%; top: ${y}%; width: ${w}%; height: ${h}%; --rotate: ${rotation}deg; --area-radius: ${getMediaAreaRadius(props.mediaArea.coordinates)}${isReaction() && !children() ? '; pointer-events: none' : ''}`}
      onClick={onClick}
      role={interactiveLabel() ? 'button' : undefined}
      tabindex={Modes.a11y && interactiveLabel() ? 0 : undefined}
      onKeyDown={interactiveLabel() ? buttonKeyDown : undefined}
      aria-label={ariaLabel()}
    >
      {children()}
    </div>
  );
};

type StorySendReactionAnimation = {
  reaction?: Reaction | Promise<Reaction | undefined>,
  target?: HTMLElement,
  sizes?: Parameters<(typeof ReactionElement)['fireAroundAnimation']>[0]['sizes'],
  textColor?: string,
  fireSame?: boolean
};
type StorySendReaction = (params: StorySendReactionAnimation) => void;

type StoryAuthor = {peerId: PeerId, name: string, header: JSX.Element};

type StoryLikeButton = {
  toggle: (target: HTMLElement) => void,
  bind: (button: HTMLElement) => void
};

type StorySwipeUp = {
  move: (offset: number) => void,
  end: () => void
};

const Stories = (props: {
  state: StoriesContextPeerState,
  index: Accessor<number>,
  splitByDays?: boolean,
  onReady?: () => void,
  close: (callback?: () => void) => void,
  peers: StoriesContextPeerState[],
  isFull: Accessor<boolean>,
  transitionSignal: Signal<boolean>,
  swipeUpHandlers: Map<StoriesContextPeerState, StorySwipeUp>,
  replyDrafts: StoryReplyDrafts
}) => {
  const avatar = AvatarNew({
    size: STORY_HEADER_AVATAR_SIZE,
    peerId: props.state.peerId,
    isDialog: false
  });
  avatar.node.classList.add(styles.ViewerStoryHeaderAvatar);
  const isMe = rootScope.myId === props.state.peerId;
  const peerTitle = !isMe && new PeerTitle();
  let peerTitleElement: HTMLElement;
  if(peerTitle) {
    peerTitle.update({peerId: props.state.peerId, dialog: false});
    peerTitleElement = peerTitle.element;
  } else {
    peerTitleElement = i18n('YourStory');
  }

  peerTitleElement.classList.add(styles.ViewerStoryHeaderName);

  // * `wasPlaying` is resolved in the body, not as a parameter default: the production
  // * minifier binds a closure variable read from a parameter default to the wrong symbol
  const wasPlayingOr = (wasPlaying?: boolean) => wasPlaying ?? !stories.paused;
  const bindOnAnyPopupClose = (wasPlaying?: boolean) => {
    const _wasPlaying = wasPlayingOr(wasPlaying);
    return () => onAnyPopupClose(_wasPlaying);
  };
  const onAnyPopupClose = (wasPlaying: boolean) => {
    if(wasPlaying) {
      actions.play();
    }
  };

  const settingsMiddleware = createMiddleware().get();
  let openingSettings = false;
  const openStorySettings = async(previouslyPlaying?: boolean) => {
    const story = currentStory();
    if(story?._ !== 'storyItem' || openingSettings) return;
    openingSettings = true;
    const storyId = story.id;
    const resume = wasPlayingOr(previouslyPlaying);
    const isRelevant = () => settingsMiddleware() && isActive() && currentStory()?.id === storyId;
    const onClose = () => {
      openingSettings = false;
      if(isRelevant()) onAnyPopupClose(resume);
    };
    actions.pause();
    try {
      if(!await rootScope.managers.appStoriesManager.canEditStorySettings(props.state.peerId, storyId)) {
        onClose();
        return;
      }
      await showStorySettingsForStory({peerId: props.state.peerId, storyId, onClose, isRelevant});
    } catch{
      if(isRelevant()) toastNew({langPackKey: 'StorySettingsLoadError'});
      onClose();
    }
  };

  const onShareClick = (_wasPlaying?: boolean) => {
    const wasPlaying = wasPlayingOr(_wasPlaying);
    actions.pause();
    handleShareStory({
      story: currentStory(),
      peerId: props.state.peerId,
      onSent: (text) => showMessageSentTooltip(text),
      onClose: bindOnAnyPopupClose(wasPlaying)
    });
  };

  const onShareButtonClick = (e: MouseEvent, listenTo: HTMLElement) => {
    const story = currentStory() as StoryItem.storyItem;
    if(story.pFlags.noforwards) {
      if(!hasStoryLink(story, props.state.peerId)) {
        return;
      }

      const {open} = createContextMenu({
        buttons: [{
          icon: 'link',
          text: 'CopyLink',
          onClick: copyLink
        }],
        listenTo: listenTo,
        ...topMenuOptions
      });
      open(e);
    } else {
      onShareClick();
    }
  };

  const avatarInfo = AvatarNew({
    size: 162,
    peerId: props.state.peerId,
    isDialog: false,
    withStories: true,
    storyColors: {
      read: 'rgba(255, 255, 255, .3)'
    }
  });
  avatarInfo.node.classList.add(styles.ViewerStoryInfoAvatar);
  let peerTitleInfoElement: HTMLElement;
  if(isMe) {
    peerTitleInfoElement = i18n('MyStory');
  } else {
    const peerTitleInfo = new PeerTitle();
    peerTitleInfo.update({peerId: props.state.peerId, dialog: false, onlyFirstName: true});
    peerTitleInfoElement = peerTitleInfo.element;
  }
  peerTitleInfoElement.classList.add(styles.ViewerStoryInfoName);

  const [stories, actions] = useStories();
  const [content, setContent] = createSignal<JSX.Element>();
  const [videoDuration, setVideoDuration] = createSignal<number>();
  const [caption, setCaption] = createSignal<JSX.Element>();
  const [repost, setRepost] = createSignal<{reply: JSX.Element, header: JSX.Element}>();
  const [author, setAuthor] = createSignal<StoryAuthor>();
  const [mediaUnsupported, setMediaUnsupported] = createSignal(false);
  const [reaction, setReaction] = createSignal<JSX.Element>();
  const [captionOpacity, setCaptionOpacity] = createSignal(0);
  const [captionActive, setCaptionActive] = createSignal(false);
  const [date, setDate] = createSignal<{timestamp: number, edited?: boolean}>();
  const [loading, setLoading] = createSignal(true);
  const [videoReady, setVideoReady] = createSignal(false);
  const [canShareStory, setCanShareStory] = createSignal(false);
  const focusedSignal = createSignal(false);
  const sendingReactionSignal = createSignal<StorySendReactionAnimation>();
  const inputEmptySignal = createSignal(true);
  const inputMenuOpenSignal = createSignal(false);
  const isPublicSignal = createSignal(false);
  const [focused, setFocused] = focusedSignal;
  const [sendingReaction, setSendingReaction] = sendingReactionSignal;
  const [inputEmpty] = inputEmptySignal;
  const [inputMenuOpen] = inputMenuOpenSignal;
  const [isPublic, setIsPublic] = isPublicSignal;
  const [noSound, setNoSound] = createSignal(false);
  const [sliding, setSliding] = props.transitionSignal;
  const [privacyType, setPrivacyType] = createSignal<StoryPrivacyType>();
  const [music, setMusic] = createSignal<MyDocument>();
  const [mediaAreas, setMediaAreas] = createSignal<JSX.Element>();
  const [stackedAvatars, setStackedAvatars] = createSignal<StackedAvatars>();
  const [tooltipCloseCallback, setTooltipCloseCallback] = createSignal<VoidFunction>();
  /** The press that closes the tip still does its own: a tip about a button must not swallow the press on that button */
  const showPassingTooltip = (options: Parameters<typeof showTooltip>[0]) => {
    const doc = options.element.ownerDocument;
    const {close} = showTooltip({
      ...options,
      useOverlay: false,
      onClose: () => doc.removeEventListener('click', close, true)
    });
    doc.addEventListener('click', close, {capture: true, once: true});
    setTooltipCloseCallback(() => close);
  };
  const [translatedStories, setTranslatedStories] = createSignal(new Set<number>(), {equals: false});
  const isCaptionTranslated = (storyId: number) => translatedStories().has(storyId);
  const toggleCaptionTranslation = (storyId: number, translated: boolean) => {
    setTranslatedStories((storyIds) => {
      if(translated) storyIds.add(storyId);
      else storyIds.delete(storyId);
      return storyIds;
    });
  };
  const [appSettings, setAppSettings] = useAppSettings();
  const currentStory = createMemo(() => props.state.stories[props.state.index ?? 0]);
  const isExpired = createMemo(() => {
    const story = currentStory();
    const expireDate = (story as StoryItem.storyItem).expire_date;
    if(!expireDate) return false;
    return expireDate <= stories.serverNow;
  });
  const isActive = createMemo(() => stories.peer === props.state);
  const [forceReaction, setForceReaction] = createSignal(false, {equals: false});

  let currentStoryMiddleware: Middleware;
  createEffect(() => {
    currentStory();
    currentStoryMiddleware = createMiddleware().get();
  });

  const fireReactionAnimation = (reaction: Reaction, _params?: StorySendReactionAnimation) => {
    const params = _params ?? untrack(() => sendingReaction());
    if(!params?.target || params.target === storyDiv) {
      return;
    }

    ReactionElement.fireAroundAnimation({
      middleware: params.fireSame ? currentStoryMiddleware : createMiddleware().get(),
      reaction,
      sizes: params.sizes ?? REACTION_EFFECT_SIZES,
      stickerContainer: params.target,
      cache: params.fireSame ? {} : params.target as any,
      textColor: params.textColor
    });
  };

  createEffect(() => {
    const reaction = (currentStory() as StoryItem.storyItem).sent_reaction;
    if(!reaction) {
      return;
    }

    // ! DO NOT REMOVE ! it handles update, since I don't observe any property in reaction
    (reaction as Reaction.reactionCustomEmoji)?.document_id;
    forceReaction();
    fireReactionAnimation(reaction);
  });

  // Replies and added reactions can put a hidden view back in the viewer list. Warn before the first such action in Stealth Mode.
  const confirmStealthReply = async() => {
    if(
      !((stories.stealthMode?.active_until_date || 0) > stories.serverNow) ||
      appSettings.seenTooltips.storyStealthReply
    ) {
      return true;
    }

    setAppSettings('seenTooltips', 'storyStealthReply', true);
    try {
      await confirmationPopup({
        titleLangKey: 'Story.StealthModeConfirm.Title',
        descriptionLangKey: 'Story.StealthModeConfirm.Text',
        button: {
          langKey: 'Proceed'
        }
      });
      return true;
    } catch{
      return false;
    }
  };

  const sendReaction: StorySendReaction = async(params) => {
    const managers = bindManagersToSession(rootScope.managers);
    let {reaction} = params;
    const peerId = props.state.peerId;
    const story = currentStory() as StoryItem.storyItem;
    const storyId = story.id;
    const sentReaction = story.sent_reaction;

    if(reaction instanceof Promise) {
      reaction = await reaction;
      if(!reaction) {
        return;
      }
    }

    const isNewReaction = !(sentReaction && reaction ? reactionsEqual(sentReaction, reaction) : sentReaction === reaction);
    if(!isNewReaction && !params.fireSame) {
      reaction = undefined;
    }

    if(reaction && !(await confirmStealthReply())) {
      return;
    }

    setFocused(false);
    setSendingReaction(params);

    if(!isNewReaction && params.fireSame) {
      setForceReaction(true);
    }

    await managers.acknowledged.appStoriesManager.sendReaction(
      peerId,
      storyId,
      reaction ? unwrap(reaction) : {_: 'reactionEmpty'}
    );
    setSendingReaction();
  };

  let storyChatInput: ChatInput | undefined;

  const sendReactionAsMessage = async(_reaction?: Reaction | Promise<Reaction | undefined>) => {
    const input = storyChatInput;
    if(!input) {
      return;
    }

    const {managers} = input;
    const peerId = props.state.peerId;
    const storyId = currentStory().id;
    const reaction = await _reaction;
    const message = await reactionToMessage(reaction, managers);
    if(!reaction || !message) {
      return;
    }

    blurActiveElement();
    setFocused(false);
    if(!(await confirmStealthReply())) {
      return;
    }

    const result = await ChatInput.sendMessageWithForward({
      sendingParams: {...input.chat.getMessageSendingParams(), replyToStoryId: storyId},
      text: message,
      chatType: ChatType.Stories,
      slowModeParams: input.getDefaultParamsForSlowModeTooltip(),
      paidMessageInterceptor: input.paidMessageInterceptor
    });
    if(!result || !result.messageCount) {
      return;
    }

    if(currentStory().id === storyId) {
      fireReactionInCenter(reaction);
    }

    showMessageSentTooltip(i18n('Story.Tooltip.ReactionSent'), peerId);
  };

  const fireReactionInCenter = (reaction: Reaction) => {
    const size = Math.min(stories.width, stories.height) * .4;
    const center = document.createElement('div');
    center.classList.add(styles.ViewerStoryReactionCenter);
    center.style.setProperty('--size', size + 'px');
    storyDiv.append(center);
    fireReactionAnimation(reaction, {
      reaction,
      target: center,
      sizes: {
        genericEffect: size * .375,
        genericEffectSize: size * 1.5,
        size,
        effectSize: size * 2.6875
      },
      fireSame: true
    });
    setTimeout(() => center.remove(), 3000);
  };

  const [likePicker, setLikePicker] = createSignal<HTMLElement>();
  const [likeButtonElement, setLikeButtonElement] = createSignal<HTMLElement>();
  let playAfterLikePicker = false;
  const likePickerOverlay = new OverlayClickHandler('menu');
  likePickerOverlay.addEventListener('toggle', (open) => !open && closeLikePicker());
  onCleanup(() => likePickerOverlay.close());

  const openLikePicker = (button: HTMLElement) => {
    if(likePicker() || !isActive()) {
      return;
    }

    setAppSettings('seenTooltips', 'storyReactions', true);
    tooltipCloseCallback()?.();
    playAfterLikePicker = !stories.paused;
    actions.pause();
    setLikePicker(button);
    likePickerOverlay.open(untrack(reactionsMenu)?.menu.widthContainer);
  };

  const closeLikePicker = (waitFor?: Promise<any>) => {
    if(!likePicker()) {
      return;
    }

    setLikePicker();
    likePickerOverlay.close();
    const play = playAfterLikePicker;
    Promise.resolve(waitFor).finally(() => {
      if(play && isActive() && stories.paused && !untrack(focused)) {
        actions.play();
      }
    });
  };

  const likeButton: StoryLikeButton = {
    toggle: (target) => {
      if(likePicker()) {
        return;
      }

      const story = currentStory() as StoryItem.storyItem;
      sendReaction({
        reaction: story.sent_reaction ? undefined : {_: 'reactionEmoji', emoticon: DEFAULT_REACTION_EMOTICON},
        target
      });
    },
    bind: (button) => {
      setLikeButtonElement(button);
      onCleanup(() => {
        if(untrack(likeButtonElement) === button) {
          setLikeButtonElement();
        }
      });

      attachContextMenuListener({
        element: button,
        callback: (e) => {
          cancelEvent(e);
          openLikePicker(button);
          if('touches' in e || (e as PointerEvent).pointerType === 'touch') {
            button.addEventListener('touchend', cancelEvent, {once: true});
          }
        },
        listenerSetter: createListenerSetter()
      });
    }
  };

  let expandedMenu: ChatReactionsMenu | undefined;
  const watchExpanded = (menu: ChatReactionsMenu, picked: Promise<Reaction | undefined>) => {
    expandedMenu = menu;
    picked.finally(() => {
      if(expandedMenu === menu) expandedMenu = undefined;
    });
  };
  const closeExpanded = () => {
    expandedMenu?.closeExpanded();
    expandedMenu = undefined;
  };
  onCleanup(closeExpanded);

  createEffect(on([currentStory, isActive], () => {
    closeLikePicker();
    closeExpanded();
  }, {defer: true}));

  const onLikePicked = (reaction?: Reaction | Promise<Reaction | undefined>) => {
    const target = likePicker();
    closeLikePicker(reaction instanceof Promise ? reaction : undefined);
    sendReaction({reaction, target});
  };

  type StoryReactionsMenuMode = 'message' | 'like';
  type StoryReactionsMenu = {
    mode: StoryReactionsMenuMode,
    menu: ChatReactionsMenu,
    middlewareHelper: MiddlewareHelper,
    timeout?: number,
    restoreFocus?: HTMLElement
  };
  const [reactionsMenu, setReactionsMenu] = createSignal<StoryReactionsMenu>();
  const reactionsMenuMode = createMemo<StoryReactionsMenuMode | undefined>(() => {
    if(likePicker()) return 'like';
    if(focused() && inputEmpty() && !inputMenuOpen()) return 'message';
  });

  // Give each reactions menu its own middleware so closing the menu can release its resources before the story ends.
  const createReactionsMenu = (mode: StoryReactionsMenuMode) => {
    const middlewareHelper = getMiddleware();
    const menu = new ChatReactionsMenu({
      managers: rootScope.managers,
      type: 'horizontal',
      middleware: middlewareHelper.get(),
      onFinish: (reaction) => {
        // the menu takes clicks until it has faded out
        if(!menu.widthContainer.classList.contains('is-visible')) return;

        if(reaction instanceof Promise) {
          watchExpanded(menu, reaction);
        }

        return mode === 'like' ? onLikePicked(reaction) : sendReactionAsMessage(reaction);
      },
      size: 36,
      openSide: 'top',
      night: true,
      description: mode === 'message' ? i18n(
        props.state.peerId.isUser() ? 'Story.SendReactionAsMessage' : 'Story.SendReactionAsGroupMessage'
      ) : undefined
    });

    menu.widthContainer.classList.add(styles.ViewerStoryReactions);
    if(mode === 'like') {
      menu.widthContainer.classList.add(styles.isLike);
    }

    const item: StoryReactionsMenu = {mode, menu, middlewareHelper};
    setReactionsMenu(item);
    menu.init().finally(() => {
      if(reactionsMenu() !== item || untrack(reactionsMenuMode) !== mode) {
        return;
      }

      menu.widthContainer.classList.add('is-visible');
      const button = likePicker();
      if(mode !== 'like' || !Modes.a11y || !button) {
        return;
      }

      menu.rendered.then(() => {
        const first = menu.container.querySelector<HTMLElement>('.btn-menu-reactions-reaction');
        if(
          reactionsMenu() !== item ||
          untrack(likePicker) !== button ||
          !first ||
          !button.contains(getAppWindow().document.activeElement)
        ) {
          return;
        }

        first.focus();
        item.restoreFocus = button;
      });
    });
  };

  const hideReactionsMenu = (item: StoryReactionsMenu) => {
    item.menu.widthContainer.classList.remove('is-visible');
    if(item.restoreFocus && item.menu.widthContainer.contains(getAppWindow().document.activeElement)) {
      item.restoreFocus.focus();
    }

    item.timeout = window.setTimeout(() => retireReactionsMenu(item), liteMode.isAvailable('animations') ? 200 : 0);
  };

  const retireReactionsMenu = (item: StoryReactionsMenu) => {
    clearTimeout(item.timeout);
    item.menu.cleanup();
    item.middlewareHelper.destroy();
    if(untrack(reactionsMenu) === item) {
      setReactionsMenu();
    }
  };

  onCleanup(() => {
    const item = untrack(reactionsMenu);
    item && retireReactionsMenu(item);
  });

  createEffect(on(reactionsMenuMode, (mode) => {
    const current = untrack(reactionsMenu);
    if(current && current.mode === mode) {
      clearTimeout(current.timeout);
      current.menu.inited && current.menu.widthContainer.classList.add('is-visible');
      return;
    }

    current && hideReactionsMenu(current);
    mode && createReactionsMenu(mode);
  }));

  const setVideoListeners = (video: HTMLVideoElement) => {
    let cleaned = false;
    const onPlaying = () => setVideoReady(true);
    video.addEventListener('playing', onPlaying, {once: true});
    onCleanup(() => {
      cleaned = true;
      video.pause();
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('canplay', onCanPlay);
    });

    const setVideoBuffering = (buffering: boolean) => actions.setBuffering(video, buffering);

    const onCanPlay = () => {
      setLoading(false);
      setVideoBuffering(false);
    };

    const onWaiting = () => {
      if(isVideoStalled(video)) {
        setLoading(true);
        if(isActive()) {
          setVideoBuffering(true);
        }
        video.addEventListener('canplay', onCanPlay, {once: true});
      }
    };

    const reset = () => {
      if(!video.currentTime) {
        return;
      }

      setCurrentTime(video, 0);
    };

    const seekToProgress = (progress: number | undefined) => {
      const duration = video.duration;
      if(progress === undefined || !Number.isFinite(duration)) {
        return;
      }

      setCurrentTime(video, clamp(progress * duration, 0, Math.max(0, duration - 0.3)));
    };

    video.addEventListener('waiting', onWaiting);

    onCleanup(() => setVideoBuffering(false));
    createEffect(on(isActive, (isActive) => !isActive && setVideoBuffering(false), {defer: true}));

    createEffect(() => {
      if(stories.paused || !isActive()) {
        video.pause();
      } else {
        video.play();
      }
    });

    const onFirstActive = () => {
      createEffect(on(
        () => [isActive()],
        ([isActive]) => {
          if(isActive) {
            return;
          }

          reset();
        }
      ));

      createEffect(() => {
        video.muted = stories.muted;
      });
    };

    if(isActive()) {
      onFirstActive();
    } else {
      createReaction(onFirstActive)(() => isActive());
    }

    const story = untrack(() => currentStory());
    createEffect(() => {
      if(isActive() && !stories.startTime && currentStory() === story) {
        reset();
      }
    });

    if(untrack(() => isActive() && stories.startTime && currentStory() === story)) {
      seekToProgress(actions.getProgress());
    }

    const setPlaybackRate = (rate: number) => {
      video.defaultPlaybackRate = video.playbackRate = rate;
    };

    setPlaybackRate(untrack(() => stories.playbackRate));
    createEffect(on(() => stories.playbackRate, (rate) => {
      setPlaybackRate(rate);
      if(isActive() && currentStory() === story) {
        actions.setStoryDuration(getVideoStoryDuration(rate));
      }
    }, {defer: true}));

    createEffect(() => {
      if(!stories.seeking || !isActive() || currentStory() !== story) {
        return;
      }

      const seek = () => seekToProgress(actions.getProgress());
      const throttledSeek = throttle(seek, 150, true);
      createEffect(on(() => stories.elapsedTimeOnPause, throttledSeek, {defer: true}));
      onCleanup(() => {
        throttledSeek.clear();
        seek();
      });
    });

    if(!untrack(noSound)) {
      if(!cleaned && !appSettings.seenTooltips.storySound) {
        const playingMemo = createMemo((prev) => prev || (isActive() && !!stories.startTime));
        createEffect(() => {
          if(playingMemo()) {
            showPassingTooltip({
              ...muteTooltipOptions,
              textElement: i18n('Story.SoundTooltip')
            });
          }
        });

        setAppSettings('seenTooltips', 'storySound', true);
      }
    }
  };

  const setStoryMeta = (story: StoryItem.storyItemSkipped | StoryItem.storyItem) => {
    let privacyType = getStoryPrivacyType(story as StoryItem.storyItem);
    if(!isMe && privacyType === 'public') {
      privacyType = undefined;
    }

    const messageMedia = unwrap((story as StoryItem.storyItem).media);
    const document = (messageMedia as MessageMedia.messageMediaDocument)?.document as Document.document;
    const videoAttribute = document && document.attributes.find((attribute) => attribute._ === 'documentAttributeVideo') as DocumentAttribute.documentAttributeVideo;
    const noSound = videoAttribute ? !!videoAttribute.pFlags.nosound : false;
    const videoDuration = videoAttribute?.duration;
    const date = story.date;
    const edited = (story as StoryItem.storyItem).pFlags.edited;
    const isPublic = !!(story as StoryItem.storyItem).pFlags.public;
    // only a track that can be named gets a pill — a nameless document would render an empty one.
    // `unwrap` like the media above: the panel hands this document to a manager, and a Solid store
    // proxy cannot be structure-cloned across the worker port
    const musicDoc = unwrap((story as StoryItem.storyItem).music) as MyDocument;

    // Update music with the other story metadata so the next track does not appear while the previous story is still showing.
    setMusic(musicDoc && getAudioTitles(musicDoc) ? musicDoc : undefined);
    setPrivacyType(privacyType);
    setDate({timestamp: date, edited});
    setNoSound(noSound);
    setVideoDuration(videoDuration && (videoDuration * 1000));
    setIsPublic(isPublic);
    setCanShareStory(isPublic && (!(story as StoryItem.storyItem).pFlags.noforwards || hasStoryLink(story, props.state.peerId)));
  };

  const setStory = async(story: StoryItem) => {
    setLoading(true);
    setVideoReady(false);
    if(story._ !== 'storyItem') {
      setStackedAvatars();
      setContent();
      setCaption();
      setReaction();
      setMediaAreas();
      setRepost();
      setAuthor();
      setMediaUnsupported(false);
      setStoryMeta(story as StoryItem.storyItemSkipped);
      rootScope.managers.appStoriesManager.getStoryById(props.state.peerId, story.id);
      props.onReady?.();
      return;
    }

    const middleware = createMiddleware().get();
    const uStackedAvatars = isMe ? createUnifiedSignal<StackedAvatars | null | undefined>() : undefined;
    const uCaption = createUnifiedSignal<JSX.Element>();
    const uContent = createUnifiedSignal<JSX.Element>();
    const uReaction = createUnifiedSignal<JSX.Element>();
    const uMediaAreas = createUnifiedSignal<JSX.Element>();
    const uRepost = createUnifiedSignal<{reply: JSX.Element, header: JSX.Element} | null | undefined>();
    const uAuthor = createUnifiedSignal<StoryAuthor | null | undefined>();
    const recentViewersMemo = isMe ? createMemo<UserId[] | undefined>((previousRecentViewers) => {
      const views = story.views;
      const recentViewers = views?.recent_viewers;
      if(previousRecentViewers?.join() === recentViewers?.join()) {
        return previousRecentViewers;
      }
      return recentViewers;
    }) : undefined;

    const getRichTextOptions = (
      peerId: PeerId | undefined,
      entities: MessageEntity[] | undefined,
      loadPromises?: Promise<any>[]
    ): WrapRichTextOptions => {
      const author = peerId ? apiManagerProxy.getPeer(peerId) : undefined;
      const stripLinks = author?._ === 'user' && peerId !== CHANGELOG_PEER_ID && !author.pFlags.verified && !author.pFlags.premium;
      return {
        entities,
        middleware,
        textColor: 'white',
        loadPromises,
        disabledEntities: stripLinks ? STORY_CAPTION_LINKS : undefined,
        passMaskedLinks: CHANGELOG_PEER_ID === peerId
      };
    };

    if(uStackedAvatars && recentViewersMemo) {
      createEffect(async() => {
        let stackedAvatars: StackedAvatars | undefined;
        const recentViewers = recentViewersMemo();
        if(recentViewers?.length) {
          stackedAvatars = new StackedAvatars({
            avatarSize: 30,
            middleware
          });

          const peerIds = recentViewers.map((userId) => {
            return userId.toPeerId(false);
          });

          uStackedAvatars(null);
          await stackedAvatars.render(peerIds);
          if(!middleware()) {
            return;
          }
        }

        uStackedAvatars(stackedAvatars);
      });
    }

    createEffect(async() => {
      const runMiddleware = createMiddleware().get();
      let captionNode: JSX.Element;
      const {caption, entities} = story;
      if(caption?.trim()) {
        const loadPromises: Promise<any>[] = [];
        let translated: HTMLElement | undefined, wrapped: DocumentFragment | undefined;
        if(isCaptionTranslated(story.id)) {
          translated = TranslatableMessageTsx({
            peerId: props.state.peerId,
            textWithEntities: {_: 'textWithEntities', text: caption, entities: unwrap(entities) || []},
            richTextOptions: getRichTextOptions(props.state.peerId, undefined, loadPromises),
            enabled: true,
            onError: () => {
              toastNew({langPackKey: 'Translate.Error'});
              toggleCaptionTranslation(story.id, false);
            }
          });
        } else {
          const {message, totalEntities} = wrapMessageEntities(caption, entities);
          wrapped = wrapRichText(
            message,
            getRichTextOptions(props.state.peerId, totalEntities, loadPromises)
          );
        }

        uCaption(null);
        await Promise.all(loadPromises);
        if(!middleware() || !runMiddleware()) {
          return;
        }

        captionNode = translated || (wrapped && documentFragmentToNodes(wrapped));
      }

      uCaption(captionNode);
    });

    const videoDocId = story.media?._ === 'messageMediaDocument' && createMemo(() => {
      const media = story.media as MessageMedia.messageMediaDocument;
      return getStoryVideoDocuments(media, isStoryHighQuality(props.state.peerId, story)).doc?.id;
    });

    let wasWrapped = false;
    createEffect(() => {
      void untrack(() => getMediaFromMessage(story))?.id;
      videoDocId && videoDocId();

      uContent(null);

      const replacing = wasWrapped;
      wasWrapped = true;
      const bufferingOwner = {};
      const stopBuffering = () => actions.setBuffering(bufferingOwner, false);

      if(replacing && untrack(isActive)) {
        setLoading(true);
        actions.setBuffering(bufferingOwner, true);
        onCleanup(stopBuffering);
        createEffect(on(isActive, (isActive) => !isActive && stopBuffering(), {defer: true}));
      }

      const wrapped = wrapStoryMedia({
        peerId: props.state.peerId,
        storyItem: unwrap(story),
        forViewer: true,
        containerProps: {
          class: styles.ViewerStoryContentMediaContainer
        },
        childrenClassName: styles.ViewerStoryContentMedia,
        useBlur: 40,
        highQuality: untrack(() => isStoryHighQuality(props.state.peerId, story))
      });

      const onReady = () => {
        setMediaUnsupported(wrapped.unsupported);
        uContent(wrapped.container);
      };

      const onLoad = () => {
        if(!middleware()) {
          return;
        }

        setLoading(false);
        stopBuffering();
        if(!replacing || !untrack(() => stories.startTime)) {
          untrack(() => playOnOpen());
        }
      };

      const onMedia = () => {
        const media = wrapped.media();

        if(media instanceof HTMLVideoElement) {
          setVideoListeners(media);
          onMediaLoad(media).then(onLoad);
        } else {
          onLoad();
        }
      };

      createReaction(onReady)(() => wrapped.ready());
      createReaction(onMedia)(() => wrapped.media());
    });

    createEffect(() => {
      let reactionNode: JSX.Element;
      const sentReaction = story.sent_reaction;
      const isDefault = isDefaultReaction(sentReaction);
      if(!sentReaction || isDefault) {
        reactionNode = Icon(isDefault ? 'reactions_filled' : 'reactions', 'btn-reaction-icon', ...(isDefault ? ['btn-reaction-default'] : []));
        uReaction(reactionNode);
      } else {
        const div = document.createElement('div');
        div.classList.add('btn-reaction-sticker', 'night');
        // * the signal is not set to null here: the story would stay blank until the picture is loaded
        renderStoryReaction({
          reaction: sentReaction,
          uReaction,
          div,
          size: 26,
          textColor: 'white',
          play: false
        });
      }
    });

    createEffect(() => {
      if(!(story as StoryItem.storyItem).media_areas?.length) {
        uMediaAreas();
        return;
      }

      uMediaAreas(null);

      const [allReady, setAllReady] = createSignal(false);
      const [readyCount, setReadyCount] = createSignal(0);
      const mediaAreas = (
        <For each={(story as StoryItem.storyItem).media_areas}>
          {(mediaArea) => {
            const [ready, setReady] = createSignal(false);

            createReaction(() => {
              setReadyCount((count) => count + 1);
              if(readyCount() === story.media_areas?.length) {
                setAllReady(true);
              }
            })(ready);

            return (
              <StoryMediaArea
                story={story}
                mediaArea={mediaArea}
                isActive={isActive}
                setTooltipCloseCallback={setTooltipCloseCallback}
                setReady={setReady}
                sendReaction={sendReaction}
                close={props.close}
              />
            );
          }}
        </For>
      );

      createReaction(() => {
        uMediaAreas(mediaAreas);
      })(allReady);
    });

    createEffect(async() => {
      const managers = bindManagersToSession(rootScope.managers);
      const repostInfo = getStoryRepostInfo(story);
      if(!repostInfo) {
        uRepost();
        return;
      }

      const {fwdFrom, mediaAreaChannelPost} = repostInfo;
      uRepost(null);

      const [headerContent, setHeaderContent] = createSignal<JSX.Element>();
      const [subtitle, setSubtitle] = createSignal<JSX.Element>();

      const ret: {reply: JSX.Element, header: JSX.Element} = {
        header: (
          <span class={styles.ViewerStoryHeaderRepost}>
            {headerContent()}
          </span>
        )
      } as any;

      let fwdFromPeerId: PeerId | undefined, fwdFromName: string | undefined, fwdFromStoryId: number | undefined;
      if(fwdFrom) {
        fwdFromPeerId = fwdFrom.from && getPeerId(fwdFrom.from);
        fwdFromName = fwdFrom.from_name;
        fwdFromStoryId = fwdFrom.story_id;
      } else {
        fwdFromPeerId = mediaAreaChannelPost.channel_id.toPeerId(true);
      }

      const peerTitleOptions: Parameters<typeof wrapPeerTitle>[0] = {
        peerId: fwdFromPeerId,
        fromName: fwdFromName
      };

      const {node: headerAvatar} = avatarNew({
        peerId: fwdFromPeerId,
        peerTitle: fwdFromName,
        size: 16,
        middleware
      });

      const subtitleElement = (
        <span>{subtitle()}</span>
      );

      const processStoryPromise = async(promise: Promise<StoryItem.storyItem | undefined>) => {
        const storyItem = await promise;
        if(!middleware()) {
          return;
        }

        if(!storyItem?.caption) {
          setSubtitle(i18n('Story'));
          return;
        }

        const loadPromises: Promise<any>[] = [];
        const {message, totalEntities} = wrapMessageEntities(storyItem.caption, storyItem.entities);
        const wrapped = wrapRichText(
          message,
          getRichTextOptions(fwdFromPeerId, totalEntities, loadPromises)
        );
        await Promise.all(loadPromises);
        if(!middleware()) {
          return;
        }

        setSubtitle(documentFragmentToNodes(wrapped));
      };

      const storyPromise = fwdFromPeerId && fwdFromStoryId && managers.acknowledged.appStoriesManager.getStoryById(
        fwdFromPeerId,
        fwdFromStoryId
      ).then(async(ackedResult) => {
        const promise = processStoryPromise(ackedResult.result);
        if(!ackedResult.cached) {
          setSubtitle(i18n('Story'));
          return;
        }

        return promise;
      });

      const [reply, headerPeerTitle] = await Promise.all([
        wrapPeerTitle(peerTitleOptions).then(async(peerTitle) => {
          const title = document.createDocumentFragment();
          if(fwdFromPeerId) {
            const isBroadcast = await managers.appPeersManager.isBroadcast(fwdFromPeerId);
            const icon = Icon(
              isBroadcast ? 'newchannel_filled' : (fwdFromPeerId.isUser() ? 'newprivate_filled' : 'group_filled'),
              'inline-icon',
              'reply-title-icon',
              'with-margin'
            );
            title.append(icon);
          }

          title.append(peerTitle);

          if(fwdFromName || mediaAreaChannelPost) {
            const container = document.createElement('div');
            container.classList.add(pillStyles.Pill);
            container.append(title);
            return container;
          }

          const {container, fillPromise} = wrapReply({
            title,
            subtitle: subtitleElement as HTMLElement,
            useHighlightingColor: true,
            setColorPeerId: fwdFromPeerId
          });

          await fillPromise;
          return container;
        }),
        wrapPeerTitle(peerTitleOptions),
        storyPromise
      ]);
      if(!middleware()) return;

      headerPeerTitle.classList.add(styles.ViewerStoryHeaderRepostTitle);

      reply.classList.add(styles.ViewerStoryRepost);
      ret.reply = reply;
      setHeaderContent([
        Icon(STORY_REPOST_ICON),
        headerAvatar,
        headerPeerTitle
      ]);

      uRepost(ret);
    });

    createEffect(async() => {
      const authorPeerId = !props.state.peerId.isUser() && story.from_id && getPeerId(story.from_id);
      if(!authorPeerId || authorPeerId === props.state.peerId) {
        uAuthor();
        return;
      }

      uAuthor(null);
      const {node} = avatarNew({
        peerId: authorPeerId,
        size: 16,
        middleware
      });

      const title = await wrapPeerTitle({peerId: authorPeerId});
      if(!middleware()) return;

      title.classList.add(styles.ViewerStoryHeaderRepostTitle);
      uAuthor({
        peerId: authorPeerId,
        name: title.textContent ?? '',
        header: (
          <span class={styles.ViewerStoryHeaderAuthor}>
            {node}
            {title}
          </span>
        )
      });
    });

    createEffect(
      on(
        () => [inputReady(), uStackedAvatars?.(), uCaption(), uContent(), uReaction?.(), uMediaAreas(), uRepost(), uAuthor()] as const,
        ([inputReady, stackedAvatars, caption, content, reaction, mediaAreas, repost, author]) => {
          if(
            !inputReady ||
            stackedAvatars === null ||
            caption === null ||
            content === null ||
            reaction === null ||
            mediaAreas === null ||
            repost === null ||
            author === null
          ) {
            return;
          }

          setStackedAvatars(stackedAvatars);
          setCaption(caption);
          setContent(content);
          setReaction(reaction);
          setMediaAreas(mediaAreas);
          setRepost(repost);
          setAuthor(author);
          props.onReady?.();

          createEffect(() => {
            setStoryMeta(story);
          });
        },
        {defer: true}
      )
    );
  };

  createEffect(() => {
    const story = currentStory();
    setCaptionOpacity(0);
    setCaptionActive(false);

    createEffect(() => {
      setStory(story);
    });
  });

  createEffect(() => {
    if(!isActive() || loading()) {
      return;
    }

    const middleware = createMiddleware().get();
    const next = untrack(() => stories.getNearestStories(true, STORIES_PRELOAD));
    preloadStoriesMedia(
      next.flatMap(({peer, index}) => index !== undefined && peer.stories[index] ? [{peerId: peer.peerId, storyItem: peer.stories[index]}] : []),
      middleware
    );
  });

  const pollViewedStories = () => {
    if(!pollViewedStoriesSet.size) {
      return;
    }

    const ids = Array.from(pollViewedStoriesSet);
    pollViewedStoriesSet.clear();
    rootScope.managers.appStoriesManager.getStoriesById(props.state.peerId, ids, true);
  };
  const pollViewedStoriesSet: Set<number> = new Set();
  createEffect(() => {
    if(!isActive()) {
      return;
    }

    const pollViewedStoriesInterval = window.setInterval(pollViewedStories, 60e3);
    onCleanup(() => clearInterval(pollViewedStoriesInterval));

    createEffect(() => {
      pollViewedStoriesSet.add(currentStory().id);
    });
  });

  const storyManagers = bindManagersToSession(rootScope.managers);
  if(!props.state.peerId.isUser()) {
    createEffect(() => {
      if(!isActive() || !stories.hasViewer) return;
      const story = currentStory();
      if(story?._ !== 'storyItem') return;

      const refreshViews = () => {
        if(isSessionLeaving(getManagersSession(storyManagers))) return;
        storyManagers.appStoriesManager.getStoriesViews(props.state.peerId, [story.id]).catch(noop);
      };
      refreshViews();
      const interval = setInterval(refreshViews, STORY_VIEWS_POLL_INTERVAL);
      onCleanup(() => clearInterval(interval));
    });
  }

  const readStories = (maxId: number) => {
    if(isSessionLeaving(getManagersSession(storyManagers))) return;
    if(viewedStories.size) {
      storyManagers.appStoriesManager.incrementStoryViews(props.state.peerId, Array.from(viewedStories));
      viewedStories.clear();
    }

    storyManagers.appStoriesManager.readStories(props.state.peerId, maxId);
  };

  const viewedStories: Set<number> = new Set();
  const readDebounced = createReadDebounce(readStories);
  createEffect(() => {
    if(!isActive()) {
      return;
    }

    createEffect(() => {
      const story = currentStory();
      if(story?._ !== 'storyItem') return;
      const isCleaned = useIsCleaned();
      let marked = false;
      const clearSkip = () => {
        if(actions.readOnSkip === read) actions.readOnSkip = undefined;
      };
      const read = () => {
        if(marked) return;
        marked = true;
        clearSkip();
        // wherever it is opened from, as in tdlib (open_story) and tdesktop, which leaves one's own out
        if(story.pFlags.pinned && !isMe && untrack(() => isExpired())) {
          viewedStories.add(story.id);
        }

        readDebounced(story.id);
      };

      // Desktop also counts an explicit step forward while the picture is still loading.
      actions.readOnSkip = read;
      onCleanup(clearSkip);

      createEffect(() => {
        if(!stories.hasViewer || loading() || stories.paused || stories.buffering || !stories.startTime) return;
        if(videoDuration() && !videoReady()) return;
        idleController.getFocusPromise().then(() => !isCleaned() && read());
      });
    });

    onCleanup(() => {
      if(!readDebounced.isDebounced()) {
        return;
      }

      readDebounced.clearTimeout();
      readStories(readDebounced.getMaxId());
    });
  });

  const playOnOpen = () => {
    if(!stories.hasViewer || untrack(() => !isActive())) {
      return;
    }

    playOnReady();
  };

  createEffect(playOnOpen);

  const slides = <StorySlides {...mergeProps(props, {currentStory})} />;

  let shouldAddTranslateX = true;
  const calculateTranslateX = () => {
    let diff = diffToActive();
    if(!diff) {
      return '0px';
    }

    if(
      shouldShow() &&
      stories.hasViewer &&
      fadeIn() &&
      shouldAddTranslateX
    ) {
      if(diff > 0) ++diff;
      else --diff;
    }

    const storyWidth = stories.width;
    const MARGIN = 40;
    const multiplier = (diff > 0 ? 1 : -1) * (I18n.isRTL() ? -1 : 1);
    const smallStoryWidth = storyWidth * STORY_SCALE_SMALL;
    let offset = storyWidth * multiplier;
    const distance = (storyWidth - smallStoryWidth) / 2 - MARGIN;
    offset = (storyWidth - distance) * multiplier;
    if(Math.abs(diff) !== 1) {
      const d = (Math.abs(diff) - 1) * multiplier;
      offset += d * smallStoryWidth + MARGIN * d;
    }
    return offset + 'px';
  };

  // * add 0.001 just to differ video and photo stories
  const getVideoStoryDuration = (playbackRate: number, duration?: number) => {
    const d = duration ?? untrack(() => videoDuration());
    return d ? d / playbackRate + 0.001 : STORY_DURATION;
  };

  // * the field was pressed before the story was ready: the reply holds it from the start, until the field is left
  let isStartHeld = false;
  const playOnReady = () => {
    if(untrack(() => loading())) {
      return;
    }

    const activeVideoDuration = untrack(() => videoDuration());
    const storyDuration = activeVideoDuration ? getVideoStoryDuration(untrack(() => stories.playbackRate), activeVideoDuration) : STORY_DURATION;
    isStartHeld = untrack(focused);
    if(isStartHeld) {
      actions.setStoryDuration(storyDuration);
      return;
    }

    actions.play(storyDuration);
  };

  const onTransitionStart = (e?: TransitionEvent) => {
    if(e && e.target !== div) {
      return;
    }

    setSliding(true);
  };

  const onTransitionEnd = (e?: TransitionEvent) => {
    if(e && e.target !== div) {
      return;
    }

    shouldAddTranslateX = true;
    setSliding(false);
    if(!isActive()) {
      return;
    }

    playOnReady();
  };

  const toggleMute = (e: MouseEvent) => {
    if(noSound()) {
      const {close} = showTooltip({
        ...muteTooltipOptions,
        textElement: i18n('Story.NoSound')
      });
      setTooltipCloseCallback(() => close);
      return;
    }

    actions.toggleMute();
  };

  let muteButtonButton!: HTMLButtonElement;
  const muteButton = (
    <ButtonIconTsx
      ref={muteButtonButton}
      classList={{[styles.noSound]: noSound()}}
      icon={stories.muted || noSound() ? 'speakeroff_filled' : 'speaker_filled'}
      onClick={toggleMute}
      aria-label={I18n.format(stories.muted || noSound() ? 'VoipUnmute' : 'Call.Mute', true)}
      aria-pressed={!!(stories.muted || noSound())}
    />
  );

  const copyLink = () => {
    copyStoryLink(bindManagersToSession(rootScope.managers), props.state.peerId, currentStory().id);
  };

  const topMenuOptions: Partial<Parameters<typeof createContextMenu>[0]> = {
    onOpenBefore: async() => {
      peer = await rootScope.managers.appStoriesManager.getPeer(props.state.peerId);
      story = currentStory() as StoryItem.storyItem;
      peerId = props.state.peerId;
    },
    onOpen: () => {
      wasPlaying = !stories.paused;
      actions.pause();
    },
    onCloseAfter: () => {
      if(wasPlaying && !ignoreOnClose) {
        actions.play();
      }

      ignoreOnClose = false;
    }
  };

  const CAPTION_ACTIVE_THRESHOLD = 0.2;
  createEffect(() => {
    if(!isActive()) {
      return;
    }

    actions.setLoop(videoDuration() !== undefined && captionActive());
  });

  let wasPlayingBeforeCaption: boolean | undefined;
  const onCaptionScrollTop = (scrollTop: number) => {
    const progress = Math.min(1, scrollTop / 100);
    const active = progress >= CAPTION_ACTIVE_THRESHOLD;
    setCaptionOpacity(progress);
    setCaptionActive(active);

    if(videoDuration() !== undefined) {
      return;
    }

    if(active) {
      if(wasPlayingBeforeCaption === undefined) {
        wasPlayingBeforeCaption = !stories.paused;
        actions.pause();
      }
    } else if(wasPlayingBeforeCaption) {
      wasPlayingBeforeCaption = undefined;
      actions.play();
    }
  };

  let captionScrollable!: HTMLDivElement, captionText!: HTMLDivElement, scrolling = false;
  const onCaptionScroll = () => {
    if(scrolling) {
      return;
    }

    const scrollTop = captionScrollable.scrollTop;
    onCaptionScrollTop(scrollTop);
  };

  const scrollPath = (path: number) => {
    const target = Math.max(0, path);
    const startTime = Date.now();
    const duration = liteMode.isAvailable('motion') ? 300 : 0;
    scrolling = true;

    const story = currentStory();
    animateSingle(() => {
      if(currentStory() !== story) {
        return false;
      }

      const t = duration ? Math.min(1, (Date.now() - startTime) / duration) : 1;
      const value = easeOutCubicApply(t, 1);
      const currentPath = path * (1 - value);
      const scrollTop = Math.round(target - currentPath);
      captionScrollable.scrollTop = scrollTop;
      onCaptionScrollTop(scrollTop);

      return t < 1;
    }, captionScrollable).finally(() => {
      scrolling = false;
    });
  };

  const onCaptionClick = (e: MouseEvent) => {
    if((captionScrollable.scrollHeight <= captionScrollable.clientHeight) || captionScrollable.scrollTop) {
      return;
    }

    cancelEvent(e);
    const visibleTextHeight = 56;
    const path = Math.min(captionText.scrollHeight - visibleTextHeight, captionScrollable.clientHeight - 60);
    scrollPath(path);
  };

  const captionContainer = (
    <div
      ref={captionScrollable}
      tabindex={Modes.a11y ? 0 : undefined}
      role="region"
      aria-label={I18n.format('AccDescr.StoryCaption', true)}
      class={classNames(
        'scrollable',
        'scrollable-y',
        'no-scrollbar',
        styles.ViewerStoryCaption,
        !!(repost() && caption()) && styles.hasReply,
        music() && styles.hasMusic,
        !!mediaAreas() && !captionOpacity() && styles.overMediaAreas
      )}
      onScroll={onCaptionScroll}
    >
      <div
        ref={captionText}
        class={classNames('spoilers-container', styles.ViewerStoryCaptionText)}
        onClick={onCaptionClick}
      >
        <div class={styles.ViewerStoryCaptionTextCell} dir="auto">
          {repost()?.reply}
          {caption()}
        </div>
      </div>
    </div>
  );

  const contentItem = (
    <div
      class={styles.ViewerStoryContentItem}
      role="img"
      aria-label={I18n.format(videoDuration() ? 'AttachVideo' : 'AttachPhoto', true)}
      style={captionOpacity() ? {opacity: 1 - captionOpacity() * 0.5} : undefined}
    >
      {content()}
    </div>
  );

  const getDateText = () => {
    const {timestamp, edited} = date() || {};
    if(!timestamp) {
      return;
    }

    const elapsedTime = Math.max(0, stories.serverNow - timestamp);
    const formatted = formatDuration(elapsedTime);
    const map: {[type in DurationType]?: LangPackKey} = {
      [DurationType.Seconds]: 'StoryJustNow',
      [DurationType.Minutes]: 'MinutesShortAgo',
      [DurationType.Hours]: 'HoursShortAgo'
    };

    const first = formatted[0];
    const key = map[first.type];
    const elements: (Node | string | (Node | string)[])[] = [];
    if(!key) {
      elements.push(<span>{documentFragmentToNodes(formatFullSentTime(timestamp))}</span> as any);
    } else if(first.type === DurationType.Days && first.duration !== 1) {
      elements.push(formatDateAccordingToTodayNew(new Date(timestamp * 1000)));
    } else {
      elements.push(i18n(key, [first.duration]));
    }

    if(edited) {
      elements.push(i18n('EditedMessage'));
    }

    const source = repost()?.header ?? author()?.header;
    if(source) {
      elements.unshift(source as HTMLElement);
    }

    let joined: JSX.Element[] = joinElementsWith(elements, JOINER);
    if(source) {
      joined = [
        joined[0],
        <span class={styles.ViewerStoryHeaderSecondary}>{joined.slice(1)}</span>
      ];
    }

    return joined;
  };

  const showMessageSentTooltip = (textElement: HTMLElement, peerId?: PeerId) => {
    let a: HTMLAnchorElement | undefined;
    if(peerId) {
      a = document.createElement('a');
      a.href = '#';
      a.addEventListener('click', (e) => {
        cancelEvent(e);
        props.close(() => {
          hotReloadGuard.appImManager.setInnerPeer({peerId});
        });
      }, {capture: true, passive: false});
      a.append(i18n('ViewInChat'));
    }

    setQuizHint({
      textElement,
      textRight: a,
      appendTo: storyDiv,
      from: 'bottom',
      duration: 3000,
      icon: 'checkround_filled'
    });
  };

  const isChangelog = props.state.peerId === CHANGELOG_PEER_ID;
  const [replyMode, setReplyMode] = createSignal<StoryReplyMode | undefined>(
    isMe || isChangelog ? 'none' : (props.state.peerId.isUser() ? 'reply' : undefined)
  );
  const [boostsNeeded, setBoostsNeeded] = createSignal<number>();
  if(replyMode() === undefined) {
    const managers = bindManagersToSession(rootScope.managers);
    const middleware = createMiddleware().get();
    const peerId = props.state.peerId;
    const chatId = peerId.toChatId();
    const updateReplyMode = () => {
      managers.appStoriesManager.getReplyMode(peerId).then((result) => {
        if(!middleware()) return;
        setBoostsNeeded(result?.boostsNeeded);
        setReplyMode(result?.mode || 'none');
      }, () => {
        if(!middleware()) return;
        setReplyMode('none');
      });
    };

    updateReplyMode();
    const listenerSetter = createListenerSetter();
    const onChatUpdate = (id: ChatId) => id === chatId && updateReplyMode();
    listenerSetter.add(rootScope)('chat_update', onChatUpdate);
    listenerSetter.add(rootScope)('chat_full_update', onChatUpdate);
  }

  const canReply = () => replyMode() === 'reply' && !mediaUnsupported();
  const [inputReady, setInputReady] = createSignal(replyMode() === 'none');
  createEffect(() => {
    if(replyMode() && !canReply()) {
      setInputReady(true);
    }
  });

  const storyInput = () => (
    <StoryInput
      {
        ...mergeProps(props, {
          currentStory,
          isActive,
          focusedSignal,
          inputEmptySignal,
          inputMenuOpenSignal,
          likeButton,
          isPublic,
          shareStory: onShareClick,
          reaction,
          onShareButtonClick,
          onMessageSent: () => {
            showMessageSentTooltip(i18n('Story.Tooltip.MessageSent'), props.state.peerId);
          },
          takeHeldStart: () => {
            const wasHeld = isStartHeld;
            isStartHeld = false;
            return wasHeld;
          },
          setInputReady,
          confirmSending: confirmStealthReply,
          setChatInput: (input: ChatInput | undefined) => storyChatInput = input,
          swipeProgress: swipeUpProgress
        })
      }
    />
  );

  const [canViewInteractions, setCanViewInteractions] = createSignal(isMe);
  if(!props.state.peerId.isUser()) {
    const managers = bindManagersToSession(rootScope.managers);
    const middleware = createMiddleware().get();
    const peerId = props.state.peerId;
    const chatId = peerId.toChatId();
    const updateCanViewInteractions = () => {
      managers.appStoriesManager.canViewStoryInteractions(peerId).then((value) => {
        if(middleware()) setCanViewInteractions(!!value);
      }, noop);
    };

    updateCanViewInteractions();
    createListenerSetter().add(rootScope)('chat_update', (id) => id === chatId && updateCanViewInteractions());
  }

  const [swipeUpProgress, setSwipeUpProgress] = createSignal(0);
  const canSwipeToViews = () => canViewInteractions() && currentStory()?._ === 'storyItem';
  const canSwipeToReply = () => canReply() && props.state.peerId.isUser();
  const swipeUp: StorySwipeUp = {
    move: (offset) => {
      const distance = Math.min(200, windowSize.height * .15);
      setSwipeUpProgress(canSwipeToViews() || canSwipeToReply() ? Math.min(1, offset / distance) : 0);
    },
    end: () => {
      const done = swipeUpProgress() >= 1;
      setSwipeUpProgress(0);
      if(!done) {
        return;
      }

      if(canSwipeToViews()) {
        openViewsList();
      } else if(canSwipeToReply() && storyChatInput) {
        // Focus synchronously in the touchend handler so the mobile browser opens the keyboard.
        focusInput(storyChatInput.messageInput);
      }
    }
  };
  props.swipeUpHandlers.set(props.state, swipeUp);
  onCleanup(() => {
    if(props.swipeUpHandlers.get(props.state) === swipeUp) {
      props.swipeUpHandlers.delete(props.state);
    }
  });

  createEffect(() => {
    const button = likeButtonElement();
    if(
      appSettings.seenTooltips.storyReactions ||
      !button ||
      !isActive() ||
      !stories.startTime ||
      stories.paused ||
      focused() ||
      untrack(tooltipCloseCallback)
    ) {
      return;
    }

    const timeout = window.setTimeout(() => {
      if(!button.isConnected || tooltipCloseCallback()) {
        return;
      }

      setAppSettings('seenTooltips', 'storyReactions', true);
      showPassingTooltip({
        element: button,
        container: div,
        vertical: 'top',
        textElement: i18n(IS_TOUCH_SUPPORTED ? 'Story.ReactionsHint.LongTap' : 'Story.ReactionsHint.RightClick'),
        paddingX: 13
      });
    }, 1000);
    onCleanup(() => clearTimeout(timeout));
  });

  const isPeerArchived = async(visible: boolean) => {
    const peerId = props.state.peerId;
    if(peerId === rootScope.myId || peerId === CHANGELOG_PEER_ID) {
      return false;
    }

    const [peer, isSubscribed] = await Promise.all([
      rootScope.managers.appStoriesManager.getPeer(peerId),
      rootScope.managers.appStoriesManager.isSubcribedToPeer(peerId)
    ]);
    const isHidden = !!peer.pFlags.stories_hidden;
    return (visible ? !isHidden : isHidden) && isSubscribed;
  };

  const togglePeerHidden = async(hidden: boolean) => {
    const peerId = props.state.peerId;
    rootScope.managers.appStoriesManager.toggleStoriesHidden(peerId, hidden);
    toastNew({
      langPackKey: hidden ? 'StoriesMovedToContacts' : 'StoriesMovedToDialogs',
      langPackArguments: [await wrapPeerTitle({peerId})]
    });
  };

  const togglePinned = async(pinned: boolean) => {
    const peerId = props.state.peerId;
    rootScope.managers.appStoriesManager.togglePinned(peerId, currentStory().id, pinned).then(() => {
      toastNew({
        langPackKey: pinned ?
          (peerId.isUser() ? 'StoryPinnedToProfile' : 'StoryPinnedToPosts') :
          (peerId.isUser() ? 'StoryArchivedFromProfile' : 'StoryUnpinnedFromPosts')
      });
    });
  };

  let wasPlaying = false,
    peer: User.user | MTChat.channel,
    peerId: PeerId,
    story: StoryItem.storyItem | StoryItem.storyItemSkipped,
    ignoreOnClose = false,
    canEdit = false;

  const isVideoStory = () => !!videoDuration();
  const isOthersStory = () => story?._ === 'storyItem' && !canEdit;

  const speedButton: ButtonMenuItemOptionsVerifiable = createSubmenuTrigger({
    options: {
      icon: getPlaybackRateIcon(1),
      text: 'Story.PlaybackSpeed',
      separatorDown: true,
      verify: () => {
        speedButton.icon = getPlaybackRateIcon(stories.playbackRate);
        return isVideoStory();
      }
    },
    createSubmenu: () => {
      const menu = ButtonMenuSync({
        buttons: PLAYBACK_RATES.map((rate) => ({
          ...getPlaybackRateMenuButton(rate),
          icon: rate === stories.playbackRate ? 'check' : undefined,
          onClick: () => actions.setPlaybackRate(rate)
        }))
      });
      menu.classList.add('checkable-button-menu');
      setPlaybackRateMenuState(menu, stories.playbackRate);
      return menu;
    }
  });

  const albumButton = createAddToAlbumSubmenuTrigger({
    getPeerId: () => props.state.peerId,
    getStoryIds: () => [story.id],
    getAlbums: () => rootScope.managers.appStoriesManager.getAlbums(props.state.peerId),
    verify: () => canEdit,
    onCreateAlbum: async() => {
      const managers = bindManagersToSession(rootScope.managers);
      const peerId = props.state.peerId;
      ignoreOnClose = true;
      const onAnyPopupClose = bindOnAnyPopupClose(wasPlaying);
      let albumId: number | undefined;
      try {
        albumId = await openCreateAlbumPopup(peerId, [story.id]);
      } catch(err) {
        toastNew({langPackKey: 'Error.AnError'});
      } finally {
        onAnyPopupClose();
      }

      if(albumId === undefined) {
        return;
      }

      const albums = await managers.appStoriesManager.getAlbums(peerId);
      const album = albums.find((album) => album.album_id === albumId);
      toastNew({
        langPackKey: 'Story.AddedToAlbum',
        langPackArguments: [wrapEmojiText(album?.title ?? '')]
      });
    }
  });

  const setHighQuality = (highQuality: boolean) => {
    setAppSettings('stories', 'highQuality', highQuality);
    setQuizHint({
      title: i18n(highQuality ? 'Story.ToastQualityHD.Title' : 'Story.ToastQualitySD.Title'),
      textElement: i18n(highQuality ? 'Story.ToastQualityHD.Text' : 'Story.ToastQualitySD.Text'),
      appendTo: storyDiv,
      from: 'bottom',
      duration: 3000,
      icon: STORY_QUALITY_ICON
    });
  };

  const isQualityShown = async() => isVideoStory() && isOthersStory() && !(await apiManagerProxy.isPremiumFeaturesHidden());
  const isHighQuality = () => isStoryHighQuality(peerId, story as StoryItem.storyItem);

  const canSaveFreely = () => props.state.peerId === rootScope.myId || canEdit;
  const canSaveWithPremium = () => story?._ === 'storyItem' && !story.pFlags.noforwards;

  let containedPacks: Promise<Record<StoryContainedPacksKind, StoryContainedPacks>> | undefined;
  const createContainedPacksButton = (kind: StoryContainedPacksKind) => {
    const button: ButtonMenuItemOptionsVerifiable = {
      text: 'Loading',
      multiline: true,
      separator: kind === 'stickers',
      onClick: () => {
        ignoreOnClose = true;
        const onAnyPopupClose = bindOnAnyPopupClose(wasPlaying);
        if(!containedPacks) {
          onAnyPopupClose();
          return;
        }
        containedPacks.then((packs) => {
          const {inputs} = packs[kind];
          if(inputs.length) {
            // Pass null when the story has no reply field so the sticker picker cannot send to the chat behind the viewer.
            showStickersPopup(inputs, kind === 'emoji', storyChatInput ?? null, onAnyPopupClose);
          } else {
            onAnyPopupClose();
          }
        });
      },
      verify: () => !!containedPacks,
      onOpen: () => {
        const {element, textElement} = button;
        if(!element) {
          return;
        }

        if(kind === 'emoji') {
          element.classList.add('hide');
        }

        setButtonMenuItemDisabled(button, true);
        containedPacks?.then((packs) => {
          if(button.element !== element) {
            return;
          }

          const has = !!packs[kind].inputs.length;
          element.classList.toggle('hide', !has);
          setButtonMenuItemDisabled(button, !has);
          if(has && textElement) {
            replaceContent(textElement, wrapStoryContainedPacks(kind, packs[kind]));
          }

          if(kind === 'stickers') {
            (button.separator as HTMLElement)?.classList?.toggle('hide', !has && !packs.emoji.inputs.length);
          }
        });
      }
    };

    return button;
  };

  const containedPacksButtons = [createContainedPacksButton('stickers'), createContainedPacksButton('emoji')];

  const menuButtonsWithSetup = [albumButton, speedButton, ...containedPacksButtons];

  const btnMenu = ButtonMenuToggle({
    buttons: [albumButton, speedButton, {
      icon: 'settings',
      text: 'StorySettings',
      onClick: () => {
        ignoreOnClose = true;
        void openStorySettings(wasPlaying);
      },
      verify: () => story?._ === 'storyItem' && rootScope.managers.appStoriesManager.canEditStorySettings(peerId, story.id)
    }, {
      icon: 'plusround',
      text: 'Story.AddToProfile',
      onClick: () => togglePinned(true),
      verify: () => peerId === rootScope.myId && !(story as StoryItem.storyItem).pFlags?.pinned
    }, {
      icon: 'crossround',
      text: 'Story.RemoveFromProfile',
      onClick: () => togglePinned(false),
      verify: () => peerId === rootScope.myId && !!(story as StoryItem.storyItem).pFlags?.pinned
    }, {
      icon: 'plusround',
      text: 'SaveToPosts',
      onClick: () => togglePinned(true),
      verify: () => !peerId.isUser() && !(story as StoryItem.storyItem).pFlags?.pinned && rootScope.managers.appStoriesManager.hasRights(peerId, story.id, 'pin')
    }, {
      icon: 'crossround',
      text: 'RemoveFromPosts',
      onClick: () => togglePinned(false),
      verify: () => !peerId.isUser() && !!(story as StoryItem.storyItem).pFlags?.pinned && rootScope.managers.appStoriesManager.hasRights(peerId, story.id, 'pin')
    }, {
      icon: 'forward',
      text: 'ShareFile',
      onClick: () => {
        ignoreOnClose = true;
        onShareClick(wasPlaying);
      },
      verify: () => {
        return !!(story as StoryItem.storyItem)?.pFlags?.public && !(story as StoryItem.storyItem).pFlags.noforwards;
      }
    }, {
      icon: 'link',
      text: 'CopyLink',
      onClick: copyLink,
      verify: () => hasStoryLink(story, peerId)
    }, {
      icon: STORY_QUALITY_ICON,
      text: 'Story.ContextMenuSD',
      onClick: () => setHighQuality(false),
      verify: async() => isHighQuality() && await isQualityShown()
    }, {
      icon: STORY_QUALITY_ICON,
      text: 'Story.ContextMenuHD',
      onClick: () => setHighQuality(true),
      verify: async() => rootScope.premium && !isHighQuality() && await isQualityShown()
    }, {
      icon: 'premium_lock',
      text: 'Story.ContextMenuHD',
      onClick: () => {
        ignoreOnClose = true;
        showStoryQualityUpgradePopup(bindOnAnyPopupClose(wasPlaying));
      },
      verify: async() => !rootScope.premium && await isQualityShown()
    }, {
      icon: 'download',
      text: 'MediaViewer.Context.Download',
      onClick: () => {
        const story = currentStory();
        const media = getMediaFromMessage(story as StoryItem.storyItem, true);
        if(!media) {
          return;
        }
        appDownloadManager.downloadToDisc({media: unwrap(media)});
      },
      verify: () => canSaveFreely() || (canSaveWithPremium() && rootScope.premium)
    }, {
      icon: 'premium_lock',
      text: 'MediaViewer.Context.Download',
      onClick: () => {
        toastNew({
          langPackKey: 'Story.ToastPremiumSaveToGallery',
          langPackArguments: [anchorCallback(() => {
            hideToast();
            hotReloadGuard.showPremiumPopup({feature: 'stories'});
          })],
          duration: 5000
        });
      },
      verify: async() => !canSaveFreely() &&
        canSaveWithPremium() &&
        !rootScope.premium &&
        !(await apiManagerProxy.isPremiumFeaturesHidden())
    }, {
      icon: 'eyecross',
      text: 'Stories.StealthMode.View',
      onClick: async() => {
        const managers = bindManagersToSession(rootScope.managers);
        ignoreOnClose = true;
        const onAnyPopupClose = bindOnAnyPopupClose(wasPlaying);
        const stealthMode = await managers.appStoriesManager.getStealthMode();
        const activeFor = (stealthMode?.active_until_date || 0) - stories.serverNow;
        if(activeFor > 0) {
          setQuizHint({
            title: i18n('Story.ToastStealthModeActiveTitle'),
            textElement: i18n('Story.ToastStealthModeActiveText', [wrapSingleUnitDuration(activeFor)]),
            appendTo: storyDiv,
            from: 'bottom',
            duration: 5000,
            icon: 'eyecross'
          });
          onAnyPopupClose();
          return;
        }

        const appConfig = useAppConfig();
        showStoriesStealthModePopup({
          onActivate: () => {
            setQuizHint({
              title: i18n('Stories.StealthMode.Activated.Title'),
              textElement: i18n('Stories.StealthMode.Activated.Subtitle', [
                wrapSingleUnitDuration(appConfig.stories_stealth_past_period ?? 0),
                wrapSingleUnitDuration(appConfig.stories_stealth_future_period ?? 0)
              ]),
              appendTo: storyDiv,
              from: 'bottom',
              duration: 8000,
              icon: 'checkround_filled'
            });
          },
          onClose: onAnyPopupClose
        });
      },
      verify: () => props.state.peerId.isUser()
    }, ...createStoriesNotifyMuteButtons(
      () => props.state.peerId,
      () => isOthersStory() && props.state.peerId !== CHANGELOG_PEER_ID
    ), {
      icon: 'archive',
      text: 'ArchivePeerStories',
      onClick: () => togglePeerHidden(true),
      verify: () => isPeerArchived(true)
    }, {
      icon: 'unarchive',
      text: 'UnarchiveStories',
      onClick: () => togglePeerHidden(false),
      verify: () => isPeerArchived(false)
    }, {
      icon: 'delete',
      text: 'StoriesRemoveFromRecent',
      onClick: () => removeStoriesFromRecent(props.state.peerId),
      verify: async() => props.state.peerId !== rootScope.myId &&
        await rootScope.managers.appStoriesManager.getPeerStoriesRemoval(props.state.peerId) === 'remove'
    }, {
      icon: 'premium_translate',
      text: 'TranslateMessage',
      onClick: () => toggleCaptionTranslation(story.id, true),
      verify: async() => isOthersStory() &&
        !isCaptionTranslated(story.id) &&
        !!(await detectLanguageForTranslation((story as StoryItem.storyItem).caption))
    }, {
      icon: 'premium_translate',
      text: 'Story.HideTranslation',
      onClick: () => toggleCaptionTranslation(story.id, false),
      verify: () => story?._ === 'storyItem' && isCaptionTranslated(story.id)
    }, {
      icon: 'statistics_filled',
      text: 'ViewStatistics',
      onClick: () => {
        const storyId = currentStory().id;
        props.close(() => {
          setTimeout(() => {
            hotReloadGuard.appSidebarRight.createTab(AppStatisticsTab).open(peerId.toChatId(), undefined, storyId);
            hotReloadGuard.appSidebarRight.toggleSidebar(true);
          }, 0);
        });
      },
      verify: () => rootScope.managers.appProfileManager.canViewStatistics(peerId)
    }, {
      // The reply field replaces the reactions footer. This menu item gives mouse and keyboard users a way to open the list.
      icon: 'reactions',
      text: 'Reactions',
      onClick: () => {
        ignoreOnClose = true;
        openViewsList(wasPlaying);
      },
      verify: () => story?._ === 'storyItem' && !peerId.isUser() && canViewInteractions() && canReply()
    }, {
      icon: 'delete danger' as Icon,
      text: 'Delete',
      onClick: async() => {
        const managers = bindManagersToSession(rootScope.managers);
        const id = currentStory().id;
        const peerId = props.state.peerId;
        ignoreOnClose = true;
        const onAnyPopupClose = bindOnAnyPopupClose(wasPlaying);
        try {
          await confirmationPopup({
            titleLangKey: 'DeleteStoryTitle',
            descriptionLangKey: 'DeleteStorySubtitle',
            button: {
              langKey: 'Delete',
              isDanger: true
            }
          });
        } catch(err) {
          onAnyPopupClose();
          return;
        }

        managers.appStoriesManager.deleteStories(peerId, [id]);
      },
      verify: () => rootScope.managers.appStoriesManager.hasRights(peerId, story.id, 'delete')
    }, {
      icon: 'flag',
      className: 'danger',
      text: 'ReportChat',
      onClick: () => {
        ignoreOnClose = true;
        const onAnyPopupClose = bindOnAnyPopupClose(wasPlaying);
        showStoryReport(props.state.peerId, [currentStory().id], onAnyPopupClose);
      },
      verify: () => !(story as StoryItem.storyItem).pFlags?.out && props.state.peerId !== CHANGELOG_PEER_ID
    }, ...containedPacksButtons],
    direction: 'bottom-left',
    positionPadding: {top: STORY_MENU_PADDING, bottom: STORY_MENU_PADDING},
    ...topMenuOptions,
    onOpenBefore: async() => {
      const managers = bindManagersToSession(rootScope.managers);
      await topMenuOptions.onOpenBefore?.();
      containedPacks = story?._ === 'storyItem' && storyHasContainedPacks(story) ?
        getStoryContainedPacks(story, managers) :
        undefined;
      canEdit = story?._ === 'storyItem' && await managers.appStoriesManager.hasRights(peerId, story.id, 'edit');
    },
    onOpen: (e, element) => {
      topMenuOptions.onOpen?.(e, element);
      const top = btnMenu.getBoundingClientRect().bottom + STORY_MENU_PADDING;
      element.style.maxHeight = `${Math.max(0, getAppWindow().innerHeight - top - DEFAULT_MENU_WINDOW_MARGIN)}px`;
      element.style.overflowY = 'auto';
      menuButtonsWithSetup.forEach((button) => button.onOpen?.());
    },
    onClose: () => {
      menuButtonsWithSetup.forEach((button) => button.onClose?.());
    }
  });
  btnMenu.classList.add('night');
  btnMenu.setAttribute('aria-label', I18n.format('MultiAccount.More', true));

  const onPrivacyIconClick = async() => {
    if(isMe) {
      await openStorySettings();
      return;
    }
    const type = privacyType();
    const peerTitle = await wrapPeerTitle({peerId: props.state.peerId, onlyFirstName: true});
    const {close} = showTooltip({
      container: headerDiv,
      element: privacyIconElement,
      vertical: 'bottom',
      textElement: i18n(
        type === 'close' ? 'StoryCloseFriendsHint' : (type === 'selected' ? 'StorySelectedContactsHint' : 'StoryContactsHint'),
        [peerTitle]
      ),
      paddingX: 13
    });

    setTooltipCloseCallback(() => close);
  };

  createEffect(() => {
    const close = tooltipCloseCallback();
    if(!close) {
      return;
    }

    onCleanup(close);

    createEffect(
      on(
        () => [isActive(), currentStory()],
        () => {
          close();
          setTooltipCloseCallback();
        },
        {defer: true}
      )
    );
  });

  let privacyIconElement!: HTMLButtonElement;
  const privacyIconContent = () => {
    const type = privacyType();
    return type && Icon(STORY_PRIVACY_ICONS[type]);
  };
  const privacyIcon = (
    <A11yButton
      ref={privacyIconElement}
      class={classNames(
        styles.ViewerStoryPrivacy,
        'privacy-bg',
        `privacy-bg-${privacyType()}`
      )}
      onClick={() => onPrivacyIconClick()}
      aria-label={I18n.format('PrivacyTitle', true)}
    >
      {privacyIconContent()}
    </A11yButton>
  );

  const getViews = isMe ? () => {
    const story = currentStory();
    if(story._ !== 'storyItem') {
      return;
    }

    const viewsCount = story.views?.views_count ?? 0;
    if(!viewsCount) {
      const isExpired = story.expire_date <= stories.serverNow;
      if(isExpired) {
        return i18n('NobodyViewsArchived');
      } else {
        return i18n('NobodyViews');
      }
    } else {
      return i18n('Views', [viewsCount]);
    }
  } : undefined;

  const openViewsList = (wasPlaying?: boolean) => {
    const story = currentStory();
    if(story?._ !== 'storyItem' || !canViewInteractions()) {
      return;
    }

    const onClose = bindOnAnyPopupClose(wasPlaying);
    actions.pause();
    showStoryViewersPopup({
      peerId: props.state.peerId,
      storyId: story.id,
      stories: () => props.state.stories,
      onStoryChange: (id) => {
        const index = props.state.stories.findIndex((story) => story.id === id);
        if(index !== -1) {
          actions.set({peer: props.state, index});
        }
      },
      onOpenPeer: (peerId) => {
        props.close(() => hotReloadGuard.appImManager.setInnerPeer({peerId}));
      },
      onOpenStory: (peerId, id) => {
        props.close(() => createStoriesViewerWithPeer({peerId, id}));
      },
      onOpenMessage: (peerId, mid) => {
        props.close(() => hotReloadGuard.appImManager.setInnerPeer({peerId, lastMsgId: mid}));
      },
      onClose
    });
  };

  const onDeleteClick = isMe ? async() => {
    const managers = bindManagersToSession(rootScope.managers);
    const peerId = props.state.peerId;
    const storyId = currentStory().id;
    await confirmationPopup({
      titleLangKey: 'DeleteStoryTitle',
      descriptionLangKey: 'DeleteStorySubtitle',
      button: {
        isDanger: true,
        langKey: 'Delete'
      }
    });

    managers.appStoriesManager.deleteStories(peerId, [storyId]);
  } : undefined;

  if(isMe) {
    const viewedStories: Set<number> = new Set();
    const getAround = 2;
    let promise: Promise<any> | undefined;
    const getStoriesViews = async() => {
      // let's clear after last execution, not before viewer is closed - and even if the one before never ends
      if(cleaned) {
        clearInterval(interval);
      }

      if(promise) {
        return;
      }

      const story = currentStory();
      const index = props.state.stories.indexOf(story);
      const slice = props.state.stories.slice(Math.max(0, index - getAround), index + getAround);
      slice.forEach((story) => {
        viewedStories.add(story.id);
      });

      const ids = Array.from(viewedStories);
      viewedStories.clear();
      promise = rootScope.managers.appStoriesManager.getStoriesViews(props.state.peerId, ids).catch(noop).finally(() => {
        promise = undefined;
      });
    };
    const interval = setInterval(getStoriesViews, STORY_VIEWS_POLL_INTERVAL);

    createEffect(() => {
      const story = currentStory();
      viewedStories.add(story.id);
    });

    let cleaned = false;
    onCleanup(() => {
      cleaned = true;
    });

    onMount(() => {
      getStoriesViews();
    });
  }

  const openBoostToUnrestrict = async() => {
    const managers = bindManagersToSession(rootScope.managers);
    const peerId = props.state.peerId;
    const onClose = bindOnAnyPopupClose();
    actions.pause();
    try {
      const peerTitle = await wrapPeerTitle({peerId});
      await openBoosts({
        peerId,
        managers,
        slider: hotReloadGuard.appSidebarRight,
        reason: {
          titleLangKey: 'BoostGroup',
          descriptionLangKey: 'Story.BoostToUnrestrict',
          descriptionArgs: [i18n('Story.BoostToUnrestrict.Times', [boostsNeeded() ?? 0]), peerTitle]
        },
        onClose
      });
    } catch{
      onClose();
    }
  };

  let footerReactionIcon!: HTMLElement, footerShareButton!: HTMLElement;
  const storyViews = () => (currentStory() as StoryItem.storyItem).views;
  const storyReactionsCount = () => (storyViews()?.views_count || 0) > 0 ? (storyViews()?.reactions_count || 0) : 0;
  const storyForwardsCount = () => (storyViews()?.views_count || 0) > 0 ? (storyViews()?.forwards_count || 0) : 0;
  const footerCount = (count = 0) => count > 0 && (
    <span class={styles.ViewerStoryFooterCount}>{formatNumber(count, 1)}</span>
  );
  const reactionsCount = () => Math.max((currentStory() as StoryItem.storyItem).sent_reaction ? 1 : 0, storyViews()?.reactions_count || 0);
  const channelViews = () => [
    Icon('eye1_filled', styles.ViewerStoryFooterIconIcon),
    footerCount(storyViews()?.views_count || 1)
  ];
  const footer = () => (
    <div
      class={classNames(
        styles.ViewerStoryFooter,
        styles.hideOnSmall,
        isMe && styles.isMe,
        isChangelog && styles.isChangelog
      )}
      style={swipeUpProgress() ? {transform: `translateY(${-swipeUpProgress() * SWIPE_UP_RISE}px)`} : undefined}
    >
      {isMe ? (
        <>
          <A11yButton class={styles.ViewerStoryFooterLeft} onClick={() => openViewsList()}>
            {stackedAvatars()?.container}
            {getViews?.()}
            {storyReactionsCount() > 0 && (
              <span class={classNames(styles.ViewerStoryFooterStat, styles.reactions)}>
                {Icon('reactions_filled', styles.ViewerStoryFooterStatIcon)}
                <span aria-hidden="true">{formatNumber(storyReactionsCount(), 1)}</span>
                <span class="sr-only">{i18n('ReactionsTooltip', [storyReactionsCount()])}</span>
              </span>
            )}
            {storyForwardsCount() > 0 && (
              <span class={classNames(styles.ViewerStoryFooterStat, styles.reposts)}>
                {Icon(STORY_REPOST_ICON, styles.ViewerStoryFooterStatIcon)}
                <span aria-hidden="true">{formatNumber(storyForwardsCount(), 1)}</span>
                <span class="sr-only">{i18n('SharesTooltip', [storyForwardsCount()])}</span>
              </span>
            )}
          </A11yButton>
          <div class={styles.ViewerStoryFooterRight}>
            <ButtonIconTsx icon="delete" onClick={onDeleteClick} />
          </div>
        </>
      ) : (!isChangelog && (!props.state.peerId.isUser() || mediaUnsupported()) ? (
        <>
          <div class={styles.ViewerStoryFooterLeft}>
            {mediaUnsupported() ? (
              <span class={styles.ViewerStoryFooterText}>{i18n('StoryCantReply')}</span>
            ) : replyMode() === 'boost' ? (
              <A11yButton class={styles.ViewerStoryFooterLocked} onClick={openBoostToUnrestrict}>
                <IconTsx icon="lock" class={styles.ViewerStoryFooterLockedIcon} />
                <span class={styles.ViewerStoryFooterLockedText}>{i18n('Story.CommentsRestricted')}</span>
                <span class={styles.ViewerStoryFooterLockedButton}>{i18n('Unlock')}</span>
              </A11yButton>
            ) : canViewInteractions() ? (
              <A11yButton
                as="span"
                class={classNames(styles.ViewerStoryFooterIcon, styles.ViewerStoryFooterReaction)}
                aria-label={I18n.format('Reactions', true)}
                onClick={() => openViewsList()}
              >
                {channelViews()}
              </A11yButton>
            ) : (
              <span class={styles.ViewerStoryFooterIcon}>
                {channelViews()}
              </span>
            )}
          </div>
          <div class={styles.ViewerStoryFooterRight}>
            {canShareStory() && !mediaUnsupported() && (
              <A11yButton
                as="span"
                ref={footerShareButton}
                aria-label={I18n.format('Forward', true)}
                class={classNames(styles.ViewerStoryFooterIcon, styles.ViewerStoryFooterReaction)}
                onClick={(e) => {
                  onShareButtonClick(e, footerShareButton);
                }}
              >
                {Icon('forward', styles.ViewerStoryFooterIconIcon)}
                {footerCount(storyViews()?.forwards_count)}
              </A11yButton>
            )}
            <A11yButton
              as="span"
              aria-label={I18n.format('Reactions', true)}
              aria-pressed={!!(currentStory() as StoryItem.storyItem).sent_reaction}
              ref={likeButton.bind}
              class={classNames(styles.ViewerStoryFooterIcon, styles.ViewerStoryFooterReaction)}
              onClick={() => likeButton.toggle(footerReactionIcon)}
            >
              <span ref={footerReactionIcon} class={styles.ViewerStoryFooterReactionIcon}>{reaction()}</span>
              {!props.state.peerId.isUser() && footerCount(reactionsCount())}
            </A11yButton>
          </div>
        </>
      ) : i18n('StoryCantReply'))}
    </div>
  );

  createEffect(
    on(
      () => [isActive(), currentStory()],
      () => {
        if(liteMode.isAvailable('motion')) {
          return;
        }

        untrack(() => {
          onTransitionStart();
          onTransitionEnd();
        });
      }
    )
  );

  const onProfileClick = (e: MouseEvent) => {
    if(findUpClassName(e.target, styles.ViewerStoryHeaderRepost)) {
      return;
    }

    const storyAuthor = author();
    openPeer(findUpClassName(e.target, styles.ViewerStoryHeaderAuthor) && storyAuthor ?
      storyAuthor.peerId :
      props.state.peerId);
  };

  const openPeer = (peerId: PeerId) => {
    props.close(() => {
      hotReloadGuard.appImManager.setInnerPeer({peerId});
    });
  };

  const diffToActive = createMemo(() => {
    return props.index() - (stories.peer ? props.peers.indexOf(stories.peer) : -1);
  });

  const fromLeft = createMemo<boolean>((prev) => {
    return sliding() ? !!prev : (I18n.isRTL() ? diffToActive() > 0 : diffToActive() < 0);
  });

  const fromRight = createMemo<boolean>((prev) => {
    return sliding() ? !!prev : (I18n.isRTL() ? diffToActive() < 0 : diffToActive() > 0);
  });

  const [fadeIn, setFadeIn] = createSignal(false);

  const shouldShow = createMemo((/* prev */) => {
    const diff = Math.abs(diffToActive());
    let shouldBeVisible: boolean;
    if(/* props.isFull() &&  */!stories.hasViewer) {
      shouldBeVisible = diff === 0;

      if(!props.isFull() && diff <= STORIES_PRESERVE) {
        shouldAddTranslateX = false;
      }
    } else {
      shouldBeVisible = diff <= STORIES_PRESERVE;
    }

    return shouldBeVisible;
  });

  createEffect<boolean | undefined>((prev) => {
    if(!shouldShow()) {
      setFadeIn(true);

      return true;
    } else if(prev) {
      setFadeIn(true);

      doubleRaf().then(() => {
        setFadeIn(false);
      });

      return true;
    }
  });

  const seekProgress = () => stories.storyDuration ? clamp(stories.elapsedTimeOnPause / stories.storyDuration, 0, 1) : 0;

  let div!: HTMLDivElement, storyDiv!: HTMLDivElement, headerDiv!: HTMLDivElement;
  const ret = (
    <div
      ref={div}
      class={styles.ViewerStoryContainer}
      role={!isActive() ? 'button' : undefined}
      tabindex={Modes.a11y && !isActive() ? 0 : undefined}
      aria-label={!isActive() ? I18n.format('OpenStory', true) : undefined}
      onKeyDown={!isActive() ? buttonKeyDown : undefined}
      classList={{
        ...(props.isFull() ? {
          [styles.fromLeft]: fromLeft(),
          [styles.current]: isActive(),
          [styles.fromRight]: fromRight()
        } : {
          [styles.small]: !isActive()
        }),
        [styles.hold]: stories.hideInterface && isActive(),
        [styles.focused]: focused(),
        [styles.fadeIn]: fadeIn()
      }}
      style={!props.isFull() ? {
        '--translateX': calculateTranslateX()
      } : undefined}
      onClick={(e) => {
        if(!isActive()) {
          actions.set({peer: props.state, index: props.state.index});
        } else if(
          findUpClassName(e.target, styles.ViewerStoryRepost) ||
          findUpClassName(e.target, styles.ViewerStoryHeaderRepost)
        ) {
          const story = currentStory();
          const repostInfo = getStoryRepostInfo(story as StoryItem.storyItem);
          if(!repostInfo) {
            toastNew({
              langPackKey: 'HidAccount'
            });
            return;
          }

          const {fwdFrom, mediaAreaChannelPost} = repostInfo;
          const peerId = fwdFrom?.from ?
            getPeerId(fwdFrom.from) :
            mediaAreaChannelPost?.channel_id.toPeerId(true);
          if(peerId) {
            e.stopPropagation();
            const managers = bindManagersToSession(rootScope.managers);
            props.close(async() => {
              if(fwdFrom?.story_id && !findUpClassName(e.target, styles.ViewerStoryHeaderRepost)) {
                createStoriesViewerWithPeer({
                  peerId,
                  id: fwdFrom.story_id
                });
              } else {
                // setInnerPeer expects a client message ID. The channel post area carries the server ID.
                const lastMsgId = mediaAreaChannelPost && await managers.appMessagesIdsManager.generateMessageId(
                  mediaAreaChannelPost.msg_id,
                  peerId.toChatId()
                );
                hotReloadGuard.appImManager.setInnerPeer({peerId, lastMsgId});
              }
            });
          }
        } else if(
          captionScrollable.scrollTop &&
          !findUpAsChild(e.target, captionText) &&
          !findUpClassName(e.target, styles.ViewerStoryHeader)
        ) {
          scrollPath(-captionScrollable.scrollTop);
        } else if(
          !stories.paused &&
          !stories.hideInterface &&
          !findUpAsChild(e.target, captionText) &&
          !findUpClassName(e.target, styles.ViewerStoryHeader) &&
          !findUpClassName(e.target, 'stories-input') &&
          !findUpClassName(e.target, styles.ViewerStoryReactions) &&
          findUpClassName(e.target, styles.ViewerStory)
        ) {
          const rect = div.getBoundingClientRect();
          const x = I18n.getIsRTL() ? rect.right - e.clientX : e.clientX - rect.left;
          const next = x > rect.width / 3;
          actions.goToNearestStorySafe(next);
        }
      }}
      onTransitionStart={onTransitionStart}
      onTransitionEnd={onTransitionEnd}
    >
      <div ref={storyDiv} class={styles.ViewerStory}>
        <Transition name="fade-2">
          {loading() && isActive() && <div class={classNames(styles.ViewerStoryShimmer, 'shimmer')} />}
        </Transition>
        <div class={styles.ViewerStoryContent}>
          {contentItem}
        </div>
        <div class={styles.hideOnSmall}>
          <div class={classNames(styles.ViewerStoryShadow, !!(caption() || music()) && styles.hasCaption)}></div>
          <div class={styles.ViewerStorySlides}>
            {slides}
          </div>
          <div ref={headerDiv} class={classNames(styles.ViewerStoryHeader, 'night')}>
            <A11yButton class={styles.ViewerStoryHeaderLeft} onClick={onProfileClick}>
              {avatar.element}
              <div class={styles.ViewerStoryHeaderInfo}>
                <div class={styles.ViewerStoryHeaderRow}>
                  {peerTitleElement}
                  {props.splitByDays && (
                    <span class={styles.ViewerStoryHeaderSecondary}>
                      {`${JOINER}${(props.state.index ?? 0) + 1}/${props.state.stories.length}`}
                    </span>
                  )}
                </div>
                <div
                  class={classNames(
                    repost() || author() ? styles.hasRepost : styles.ViewerStoryHeaderSecondary,
                    styles.ViewerStoryHeaderTime
                  )}
                >
                  {getDateText()}
                </div>
              </div>
            </A11yButton>
            <Show when={Modes.a11y && author()}>
              {(storyAuthor) => (
                <button type="button" class="sr-only sr-only-focusable" onClick={() => openPeer(storyAuthor().peerId)}>
                  {storyAuthor().name}
                </button>
              )}
            </Show>
            <div class={styles.ViewerStoryHeaderRight}>
              {privacyType() && privacyIcon}
              <ButtonIconTsx
                icon={stories.paused && !stories.playAfterGesture ? 'play_filled' : 'pause_filled'}
                onClick={() => actions.toggle()}
                aria-label={I18n.format(stories.paused && !stories.playAfterGesture ? 'Play' : 'Pause', true)}
              />
              {videoDuration() && muteButton}
              {btnMenu}
              {props.isFull() && (
                <ButtonIconTsx
                  icon={'close'}
                  onClick={() => props.close()}
                  aria-label={I18n.format('Close', true)}
                />
              )}
            </div>
          </div>
          {(caption() || repost()) && captionContainer}
          {/* outside the caption's scroller so a long caption can't push it out of sight; the
            caption reserves the room for it instead. keyed: the panel binds its menu to one
            element, so a different track has to rebuild it */}
          <Show keyed when={music()}>
            {(doc) => <StoryMusicPanel doc={doc} menuOptions={topMenuOptions} />}
          </Show>
          {reactionsMenu()?.menu.widthContainer}
        </div>
        <Transition name="fade-2">
          {isActive() && stories.seeking && (
            <div class={styles.ViewerStorySeek}>
              <div class={styles.ViewerStorySeekBar} dir="ltr">
                <div class={styles.ViewerStorySeekBarFill} style={{transform: `scaleX(${seekProgress()})`}} />
              </div>
              <div class={styles.ViewerStorySeekHint}>{i18n('Story.SlideToSeek')}</div>
            </div>
          )}
        </Transition>
        {mediaAreas() && (
          <div
            class={styles.ViewerStoryMediaAreas}
            style={captionOpacity() ? {opacity: 1 - captionOpacity() * 0.5} : undefined}
          >
            {mediaAreas()}
          </div>
        )}
        {!props.isFull() && (
          <div class={styles.ViewerStoryInfo}>
            {avatarInfo.node}
            {peerTitleInfoElement}
          </div>
        )}
      </div>
      <Show when={canReply()} fallback={replyMode() && footer()}>
        {storyInput()}
      </Show>
    </div>
  );

  const muteTooltipOptions: Parameters<typeof showTooltip>[0] = {
    container: headerDiv,
    element: muteButtonButton,
    vertical: 'bottom',
    paddingX: 13
  };

  return (
    <Show when={shouldShow()}>
      {ret}
    </Show>
  );
}

export default function StoriesViewer(props: {
  onExit?: () => void,
  /** It is being closed, or never came: until then the story pressed again is the one on the screen */
  onGone?: () => void,
  target?: Accessor<Element | null | undefined>,
  splitByDays?: boolean
}) {
  const [stories, actions] = useStories();
  const [show, setShow] = createSignal(false);
  const previouslyFocused = getOverlayRoot().ownerDocument.activeElement as HTMLElement;
  let focusTrap: FocusTrap | undefined;
  const isFull = createMemo(() => {
    return windowSize.height > windowSize.width ||
      windowSize.width < (stories.width + 135 + 8 * 2) ||
      stories.width === windowSize.width;
  });
  const wasShown = createMemo((shown) => shown || show());

  actions.viewerReady(false);

  const CANCELABLE_KEYS: Set<string> = new Set([
    'ArrowRight',
    'ArrowLeft',
    'ArrowDown',
    'Space'
  ]);

  const onKeyDown = (e: KeyboardEvent) => {
    if(Modes.a11y && shouldPreserveKeyboardFocus(e)) return;
    // The browser's own: Alt+Left and Alt+Right (Cmd on a Mac) go back and forward
    if((e.altKey || e.ctrlKey || e.metaKey) && e.key.startsWith('Arrow')) return;
    if(isTargetAnInput(getAppWindow().document.activeElement as HTMLElement)) {
      throttledKeyDown.clear();
      return;
    }

    const activeStoryContainer = getActiveStoryContainer();
    if(animating || !!activeStoryContainer.querySelector('.is-recording')) {
      throttledKeyDown.clear();
      cancelEvent(e);
      return;
    }

    if(CANCELABLE_KEYS.has(e.key) || CANCELABLE_KEYS.has(e.code)) {
      cancelEvent(e);
    } else if(!keepsKeyFromComposer(e)) {
      const input = activeStoryContainer.querySelector<HTMLElement>('.input-message-input');
      if(
        input &&
        !IS_TOUCH_SUPPORTED &&
        input.isContentEditable &&
        overlayCounter.overlaysActive === overlaysActive
      ) {
        focusInput(input, e);
      }
    }

    if(e.key === 'ArrowDown') {
      throttledKeyDown.clear();
      close();
      return;
    }

    if(e.code === 'Space' && isStoryHeldByReply(activeStoryContainer)) {
      throttledKeyDown.clear();
      return;
    }

    throttledKeyDown(e);
  };

  const throttledKeyDown = throttle((e: KeyboardEvent) => {
    const inlineKeys = getInlineArrowKeys();
    if(e.key === inlineKeys.next) {
      actions.goToNearestStorySafe(true);
    } else if(e.key === inlineKeys.previous) {
      actions.goToNearestStorySafe(false);
    } else if(e.code === 'Space') {
      actions.toggle();
    }
  }, 200, true);

  let disposeKeyDownListener: (() => void) | undefined;

  emoticonsDropdown.getElement().classList.add('night');
  emoticonsDropdown.setTextColor('white');

  onCleanup(() => {
    // a hot update takes the viewer away with no close before it
    if(import.meta.hot) dispose?.();
    disposeKeyDownListener?.();
    focusTrap?.deactivate();
    toggleOverlay(false);
    swipeHandler.removeListeners();
    appNavigationController.removeItem(navigationItem);

    emoticonsDropdown.getElement().classList.remove('night');
    emoticonsDropdown.setTextColor();
    emoticonsDropdown.chatInput = undefined;
  });

  let closed = false;
  const close = (callback?: () => void) => {
    closed = true;
    callback && runWithOwner(owner, () => {
      onCleanup(() => {
        callback();
      });
    });

    actions.viewerReady(false);
    if(dispose) {
      deferred = deferredPromise();
      dispatchHeavyAnimationEvent(deferred, 1000);
      dispose();
      dispose = undefined;
    }
    actions.pause();
    throttledKeyDown.clear();
    setShow(false);
    div.removeEventListener('click', onDivClick, {capture: true});
  };

  let div!: HTMLDivElement, backgroundDiv!: HTMLDivElement, closeButton!: HTMLButtonElement;
  let dispose: (() => void) | undefined;
  const swipeUpHandlers: Map<StoriesContextPeerState, StorySwipeUp> = new Map();
  const replyDrafts: StoryReplyDrafts = new Map();
  const ret = createRoot((_dispose) => {
    dispose = _dispose;

    createEffect(() => {
      if(stories.ended) {
        close();
      }
    });

    const storiesReadiness: Set<PeerId> = new Set();
    const storiesShouldBeReady: Set<PeerId> = new Set();
    const perf = performance.now();
    let wasReady = false;

    const openOnReady = () => {
      clearTimeout(timeout)
      if(closed) return;
      wasReady = true;
      runWithOwner(owner, () => {
        onMount(() => {
          open();
        });
      });
    };

    const timeout = setTimeout(() => {
      console.error('stories timeout');
      stories.peers
      .filter((peer) => storiesShouldBeReady.has(peer.peerId) && !storiesReadiness.has(peer.peerId))
      .forEach((peer) => {
        console.error('stories not ready', peer);
      });
      openOnReady();
    }, 250);
    onCleanup(() => {
      clearTimeout(timeout);
      props.onGone?.();
    });

    const createStories = (peer: StoriesContextPeerState, index: Accessor<number>) => {
      const onReady = () => {
        storiesReadiness.add(peer.peerId);

        if(wasReady) {
          return;
        }

        if(storiesReadiness.size === storiesShouldBeReady.size) {
          openOnReady();
        }
      };

      storiesShouldBeReady.add(peer.peerId);

      const transitionSignal = createSignal(false);
      const ret = (
        <Stories
          state={peer}
          index={index}
          splitByDays={props.splitByDays}
          onReady={onReady}
          close={close}
          peers={itemsToRender()}
          isFull={isFull}
          transitionSignal={transitionSignal}
          swipeUpHandlers={swipeUpHandlers}
          replyDrafts={replyDrafts}
        />
      );

      const ref = resolveFirst(() => ret);
      createEffect(() => {
        const element = ref();
        if(!element) {
          return;
        }

        transitions.set(element, transitionSignal[0]);

        onCleanup(() => {
          transitions.delete(element);
        });
      });

      return ret;
    };

    const preserve = STORIES_PRESERVE + STORIES_PRESERVE_HIDDEN;
    const getItemsToRender = (peers: StoriesContextPeerState[], index: number) => peers.slice(Math.max(index - preserve, 0), Math.min(index + preserve + 1, peers.length));
    const itemsToRender = createMemo(() => {
      const {shownPeers} = stories;
      return getItemsToRender(shownPeers, Math.max(shownPeers.indexOf(stories.peer), 0));
    });
    const btnClose = <ButtonIconTsx ref={closeButton} icon={'close'} class={styles.ViewerClose} onClick={() => close()} aria-label={I18n.format('Close', true)} />;
    const transitions: WeakMap<Element, Accessor<boolean>> = new WeakMap();

    return (
      <div
        ref={div}
        role="dialog"
        aria-modal="true"
        aria-label={I18n.format('Stories', true)}
        class={classNames(
          styles.Viewer,
          !show() && styles.isInvisible,
          isFull() && styles.isFull,
          stories.hasViewer && styles.isReady
        )}
        onClick={(e) => {
          if(animating) {
            cancelEvent(e);
            return;
          }

          if(e.target === div) {
            close();
          }
        }}
        style={{
          '--stories-width': stories.width + 'px',
          '--stories-height': stories.height + 'px'
        }}
      >
        <div ref={backgroundDiv} class={styles.ViewerBackground} />
        {!isFull() && btnClose}
        <TransitionGroup noWait={() => isFull()/*  || !stories.hasViewer */} transitions={transitions}>
          <For each={itemsToRender()}>{createStories}</For>
        </TransitionGroup>
        {Modes.a11y && <>
          <button type="button" class="sr-only sr-only-focusable" onClick={() => actions.goToNearestStorySafe(false)}>
            {i18n('KeyboardShortcuts.Action.PreviousStory')}
          </button>
          <button type="button" class="sr-only sr-only-focusable" onClick={() => actions.goToNearestStorySafe(true)}>
            {i18n('KeyboardShortcuts.Action.NextStory')}
          </button>
        </>}
      </div>
    );
  });

  const SEEK_HOLD = 500, SEEK_DISTANCE = 220, SEEK_MOVE_TOLERANCE = 10;
  let pauseTimeout: number, seekTimeout: number, seekFrom: number;
  const startSeeking = () => {
    const progress = actions.getProgress();
    if(!stories.paused || !stories.hideInterface || progress === undefined || stories.storyDuration === STORY_DURATION) {
      return;
    }

    seekFrom = progress;
    actions.setSeeking(true);
  };

  let swipeAxis: 'up' | 'other' | undefined, playingBeforeSwipeUp: boolean;
  const swipeHandler = new SwipeHandler({
    element: div,
    onSwipe: (xDiff, yDiff, e) => {
      if(!('touches' in e)) {
        return;
      }

      if(stories.seeking) {
        // Android seeks through the full video in 220 px. Use physical drag direction because the video keeps its orientation in RTL.
        actions.seek(seekFrom + xDiff / SEEK_DISTANCE);
        return false;
      }

      if(Math.abs(xDiff) > SEEK_MOVE_TOLERANCE || Math.abs(yDiff) > SEEK_MOVE_TOLERANCE) {
        window.clearTimeout(seekTimeout);
      }

      if(!swipeAxis && Math.max(Math.abs(xDiff), Math.abs(yDiff)) > 8) {
        swipeAxis = yDiff < 0 && -yDiff > Math.abs(xDiff) && stories.peer && swipeUpHandlers.has(stories.peer) ? 'up' : 'other';
        if(swipeAxis === 'up') {
          window.clearTimeout(pauseTimeout);
          window.clearTimeout(seekTimeout);
          playingBeforeSwipeUp = !stories.paused || stories.playAfterGesture;
          actions.pause();
        }
      }

      if(swipeAxis === 'up') {
        stories.peer && swipeUpHandlers.get(stories.peer)?.move(Math.max(0, -yDiff));
        return false;
      }

      const jumpOn = Math.min(125, windowSize.width / 3);
      const closeOn = Math.min(125, windowSize.height * 0.2);
      if(yDiff > closeOn) {
        close();
        return true;
      }

      if(Math.abs(xDiff) < jumpOn) {
        return false;
      }

      const {shownPeers} = stories;
      const peerIndex = stories.peer ? shownPeers.indexOf(stories.peer) : -1;
      const neighbourIndex = peerIndex + ((xDiff < 0) !== I18n.getIsRTL() ? 1 : -1);
      const neighbour = shownPeers[neighbourIndex];
      if(!neighbour) {
        close();
      } else {
        actions.set({peer: neighbour});
      }

      return true;
    },
    verifyTouchTarget: (e) => {
      return !findUpClassName(e.target, 'btn-icon') &&
        !findUpClassName(e.target, 'btn-corner') &&
        !findUpClassName(e.target, styles.ViewerStoryRepost) &&
        !findUpClassName(e.target, styles.ViewerStoryMediaArea) &&
        !findUpClassName(e.target, styles.ViewerStoryPrivacy) &&
        !findUpClassName(e.target, styles.ViewerStoryCaptionText) &&
        !findUpClassName(e.target, STORY_MUSIC_PANEL_CLASS) &&
        !findUpClassName(e.target, styles.ViewerStoryReactions) &&
        !!findUpClassName(e.target, styles.ViewerStory) &&
        !findUpClassName(e.target, styles.small) &&
        !findUpClassName(e.target, styles.focused);
    },
    onStart: () => {
      pauseTimeout = window.setTimeout(() => {
        actions.pause(true);
      }, 200);

      if(isTouchPress()) {
        seekTimeout = window.setTimeout(startSeeking, SEEK_HOLD);
      }
    },
    onReset: (e) => {
      window.clearTimeout(pauseTimeout);
      window.clearTimeout(seekTimeout);
      if(stories.seeking) {
        actions.setSeeking(false);
      }

      const swipedUp = swipeAxis === 'up';
      swipeAxis = undefined;
      if(swipedUp) {
        // Resume before ending the swipe so anything it opens can pause playback until it closes.
        if(playingBeforeSwipeUp) {
          actions.play();
        }

        const swipeUp = stories.peer && swipeUpHandlers.get(stories.peer);
        if(e?.type === 'touchcancel') swipeUp?.move(0); // * only a release opens the views or the reply
        swipeUp?.end();
        return;
      }

      if(!e ||
        !stories.paused ||
        findUpClassName(e.target, 'btn-icon') ||
        findUpClassName(e.target, styles.ViewerStoryPrivacy) ||
        findUpClassName(e.target, 'btn-corner') ||
        findUpClassName(e.target, styles.ViewerStoryReactions)) {
        return;
      }

      const story = findUpClassName(e.target, styles.ViewerStory);
      const caption = story?.querySelector('.' + styles.ViewerStoryCaption);
      if(caption?.scrollTop) {
        return;
      }

      const isCancelled = e.type === 'touchcancel';
      // * no click follows a touch the browser has taken away: the next one's would be lost
      if(story && stories.hideInterface && !isCancelled) {
        cancelClickOrNextIfNotClick(e);
      }

      const playStories = stories.playAfterGesture || (!stories.hideInterface && !isCancelled);
      actions.toggleInterface(false);
      if(playStories) {
        actions.play();
      }
    }
  });

  let avatarFrom: ReturnType<typeof AvatarNew> | undefined;
  const open = () => {
    const target = props.target?.();
    if(!target || !target.classList.contains('avatar') || !liteMode.isAvailable('motion')) {
      setShow(true);
      return;
    }

    avatarFrom = AvatarNew({
      size: STORY_HEADER_AVATAR_SIZE,
      isDialog: false,
      useCache: false
    });

    avatarFrom.node.style.cssText = `position: absolute; visibility: hidden; z-index: 1000; transform-origin: top left;`;
    getOverlayRoot().append(avatarFrom.node);

    if(!untrack(() => show())) {
      createEffect(() => {
        if(avatarFrom?.ready()) {
          setShow(true);
        }
      });
    }

    createEffect(() => {
      const peerId = stories.peer?.peerId;
      const currentAvatarFrom = avatarFrom;
      if(!peerId || !currentAvatarFrom) {
        return;
      }

      untrack(() => {
        currentAvatarFrom.render({peerId});
      });
    });

    onCleanup(() => {
      if(!avatarFrom) {
        return;
      }

      avatarFrom.node.remove();
    });
  };

  const onDivClick = (e: MouseEvent) => {
    if(animating) {
      cancelEvent(e);
    }

    const story = findUpClassName(e.target, styles.ViewerStory);
    const caption = story?.querySelector('.' + styles.ViewerStoryCaptionText) as HTMLElement;
    const callback = caption && hotReloadGuard.onMediaCaptionClick(caption, e);
    if(!callback) {
      return;
    }

    const hashtag = findUpClassName(e.target, 'anchor-hashtag') as HTMLAnchorElement;
    const session = getAccountSession();
    close(hashtag ? () => openStoriesSearchByHashtag(hashtag, session) : callback);
    return false;
  };

  div.addEventListener('click', onDivClick, {capture: true});

  const owner = getOwner();

  const navigationItem: NavigationItem = {
    type: 'stories',
    noBlurOnPop: Modes.a11y,
    onPop: () => {
      if(animating) {
        return false;
      }

      close();
    },
    closeOutright: async() => {
      if(!wasShown()) {
        close();
        animating = false;
        props.onExit?.();
        actions.stop();
        deferred.resolve();
        return;
      }

      while(animating) {
        await deferred;
      }

      close();
      // * and settles once it is gone: its cleanup lets go of what the next account's viewer would hold (the
      // * emoji panel's input, its night colours) - close() only starts the exit, which resolves this
      await deferred;
    }
  };

  appNavigationController.pushItem(navigationItem);

  const getActiveStoryContainer = (_el?: Element) => {
    const el = _el ?? div;
    return el.querySelector(`.${styles.ViewerStoryContainer}:not(.${styles.small})`) as HTMLElement;
  };

  const animate = (el: Element, forwards: boolean, done: () => void) => {
    const container = getActiveStoryContainer(el);
    if(!liteMode.isAvailable('animations') || !container) {
      done();
      return;
    }

    const containers = Array.from(el.querySelectorAll(`.${styles.ViewerStoryContainer}`));
    let needAvatarOpacity = false;
    const dropAvatarFrom = () => {
      if(avatarFrom) {
        avatarFrom.node.remove();
        avatarFrom = undefined;
      }
    };
    const target = untrack(() => {
      const target = props.target?.();
      if(!target) {
        return;
      }

      if(!liteMode.isAvailable('motion')) {
        dropAvatarFrom();
        return;
      }

      const overflowElement = findUpClassName(target, 'scrollable');
      if(!overflowElement) {
        return target;
      }

      const visibleRect = getVisibleRect(target as HTMLElement, overflowElement);
      if(!visibleRect) {
        dropAvatarFrom();
        return;
      }

      if(avatarFrom && (visibleRect.overflow.horizontal || visibleRect.overflow.vertical)) {
        needAvatarOpacity = true;
      }

      return target;
    });
    const rectFrom = target && (target.querySelector('.avatar') || target).getBoundingClientRect();
    const rectTo = container.getBoundingClientRect();
    const borderRadius = avatarFrom ? '50%' : window.getComputedStyle(container).borderRadius;

    // ! manually reverse the keyframes because Safari treats `direction: reverse` with lags
    const makeKeyframes = (keyframes: Keyframe[]) => {
      if(!forwards) {
        keyframes.reverse();
      }

      return keyframes;
    };

    const options: KeyframeAnimationOptions = {
      duration: 250,
      easing: 'cubic-bezier(0.4, 0.0, 0.6, 1)'
    };

    let avatarAnimation: Animation | undefined, avatar: HTMLElement | null = null;
    if(avatarFrom && rectFrom) {
      avatar = container.querySelector<HTMLElement>(`.${styles.ViewerStoryHeaderAvatar}`);
      if(avatar) {
        avatar.style.visibility = 'hidden';
        const rectTo = avatar.getBoundingClientRect();
        avatarFrom.node.style.top = `${rectFrom.top}px`;
        avatarFrom.node.style.left = `${rectFrom.left}px`;
        avatarFrom.node.style.visibility = '';
        if(!avatarFrom.node.parentElement) {
          getOverlayRoot().append(avatarFrom.node);
        }
        const translateX = rectTo.left - rectFrom.left;
        const translateY = rectTo.top - rectFrom.top;

        const keyframes: Keyframe[] = makeKeyframes([{
          transform: `translate(0, 0) scale(${rectFrom.width / STORY_HEADER_AVATAR_SIZE})`
        }, {
          transform: `translate(${translateX}px, ${translateY}px) scale(1)`
        }]);

        if(needAvatarOpacity) {
          keyframes[0].opacity = 0;
          keyframes[1].opacity = 1;
        }

        avatarAnimation = avatarFrom.node.animate(keyframes, options);
      }
    }

    const setOverflow = (overflow: boolean) => {
    };

    if(!forwards) {
      setOverflow(false);
    }

    const translateX = rectFrom && rectFrom.left - (windowSize.width / 2) + rectFrom.width / 2;
    const translateY = rectFrom && rectFrom.top - (windowSize.height / 2) + rectFrom.height / 2;
    const containerAnimation = rectFrom && container.animate(makeKeyframes([{
      borderRadius,
      transform: `translate3d(${translateX}px, ${translateY}px, 0) scale3d(${rectFrom.width / rectTo.width}, ${rectFrom.height / rectTo.height}, 1)`,
      opacity: 0
    }, {
      opacity: 1,
      offset: 0.3
    }, {
      borderRadius: '0%',
      transform: `translate3d(0, 0, 0) scale3d(1, 1, 1)`
    }]), options);

    const opacityTargets: Element[] = containerAnimation ?
      (!isFull() ? [backgroundDiv, closeButton] : [backgroundDiv]) :
      [container, el];
    const opacityAnimations = opacityTargets.map((element) => {
      return element.animate(makeKeyframes([{opacity: 0}, {opacity: 1}]), options);
    });

    const activeIndex = containers.indexOf(container);
    containers.splice(activeIndex, 1);
    const before = containers.slice(0, activeIndex);
    const after = containers.slice(activeIndex);
    const animateSmallContainers = (containers: Element[], next: boolean) => {
      if(!rectFrom) {
        return containers.map((container) => {
          return container.animate(makeKeyframes([{opacity: 0}, {opacity: 1}]), options);
        });
      }

      return containers.map((container, idx, arr) => {
        const offsetX = (next ? idx + 1 : (arr.length - idx)) * 60 * (next ? -1 : 1) * (I18n.getIsRTL() ? -1 : 1);
        return container.animate(makeKeyframes([{
          transform: `translate3d(calc(var(--translateX) + ${offsetX}px), 0, 0) scale3d(${STORY_SCALE_SMALL / 2}, ${STORY_SCALE_SMALL / 2}, 1)`,
          opacity: 0.001 // fix lag with fractal opacity so element should be prepared for animation
        }, {
          opacity: 0.001,
          offset: 0.5
        }, {
          transform: `translate3d(var(--translateX), 0, 0) scale3d(${STORY_SCALE_SMALL}, ${STORY_SCALE_SMALL}, 1)`,
          opacity: 1
        }]), options);
      })
    };

    const animations = [
      ...opacityAnimations,
      containerAnimation,
      avatarAnimation,
      ...animateSmallContainers(before, false),
      ...animateSmallContainers(after, true)
    ];

    const promises = animations.map((animation) => animation?.finished);
    return Promise.all(promises).then(() => {
      if(avatarFrom) {
        avatarFrom.node.remove();
        if(avatar) {
          avatar.style.visibility = '';
        }
      }

      if(forwards) {
        setOverflow(true);
      }

      done();
    });
  };

  let overlaysActive: number;
  let holdsOverlay = false;
  const toggleOverlay = (active: boolean) => {
    if(holdsOverlay === active) {
      return;
    }

    holdsOverlay = active;
    actions.toggleSorting('viewer', active);
    overlayCounter.isDarkOverlayActive = active;
    animationIntersector.checkAnimations2(active);

    if(active) {
      overlaysActive = overlayCounter.overlaysActive;
    }
  };

  const listenerSetter = createListenerSetter();
  // * what opens over the viewer holds the story, and so does a window that lost the focus: it plays on, if it
  // * played, once nothing is over it and the window has the focus again. The store holds it - a pause here would
  // * not: a story deleted or expired meanwhile has the next one asked to play, which has to wait as well. Taken from
  // * the event rather than `isIdle`, which is also true from the load to the first move of the mouse
  let idle = false;
  const checkCovered = () => {
    actions.setCovered(idle || overlayCounter.overlaysActive > overlaysActive);
  };

  listenerSetter.add(idleController)('change', (_idle) => {
    idle = _idle;
    checkCovered();
    if(_idle) {
      x.open();
      return;
    }

    const onMouseDown = () => {
      clearTimeout(timeout);
    };

    document.body.addEventListener('mousedown', onMouseDown, {once: true});
    const timeout = setTimeout(() => {
      document.body.removeEventListener('mousedown', onMouseDown);
      x.close();
    }, 100);
  });

  listenerSetter.add(overlayCounter)('change', checkCovered);

  let deferred: CancellablePromise<void> = deferredPromise<void>();

  let animating = true;
  return (
    <Show when={wasShown()} fallback={ret}>
      <Transition
        onEnter={(el, done) => {
          dispatchHeavyAnimationEvent(deferred, 1000);
          disposeKeyDownListener = bindActiveWindowListener((w) => w.document.body, 'keydown', onKeyDown);
          toggleOverlay(true);
          animate(el, true, done);
        }}
        onAfterEnter={() => {
          animating = false;
          focusTrap = createFocusTrap(div);
          // land on the dialog, not on its first button: that one is Close, and Space — the
          // pause key — would press it
          focusTrap.activate(previouslyFocused, div);
          actions.viewerReady(true);
          deferred.resolve();
        }}
        onExit={(el, done) => {
          focusTrap?.deactivate();
          animating = true;
          actions.viewerReady(false);
          animate(el, false, done);
        }}
        onAfterExit={() => {
          animating = false;
          props.onExit?.();
          actions.stop();
          deferred.resolve();
        }}
        appear
      >
        {show() && ret}
      </Transition>
    </Show>
  );
}

export const createStoriesViewerWithProvider = (
  viewerProps: Parameters<typeof StoriesViewer>[0],
  providerProps: Parameters<typeof StoriesProvider>[0]
): JSX.Element => {
  return createRoot((dispose) => {
    const savedOnExit = viewerProps.onExit;
    viewerProps.onExit = () => {
      dispose();
      savedOnExit?.();
    };
    return (
      <StoriesProvider {...providerProps}>
        {createStoriesViewer(viewerProps)}
      </StoriesProvider>
    );
  });
};

export const createStoriesViewer = (
  props: Parameters<typeof StoriesViewer>[0] & Parameters<typeof StoriesProvider>[0]
): JSX.Element => {
  if(props.peers && !props.onExit) {
    return createRoot((dispose) => {
      props.onExit = () => dispose();
      return (
        <StoriesProvider peers={props.peers} index={props.index}>
          {createStoriesViewer(props)}
        </StoriesProvider>
      );
    });
  }

  // * over what stands open, a popup it is opened from (a profile's shared media) included: last in
  // * the page, as the media viewer comes, and under the popups it opens itself
  const mount = getAppWindow().document.getElementById('stories-viewer') || undefined;
  if(mount?.nextElementSibling) {
    mount.parentElement?.append(mount);
  }

  return (
    <Portal mount={mount}>
      <StoriesViewer {...props} />
    </Portal>
  );
};

export const createStoriesViewerWithStory = (
  props: Omit<Parameters<typeof createStoriesViewer>[0], 'peers' | 'index'> & {
    peerId: PeerId,
    storyItem: StoryItem
  }
) => {
  const [, rest] = splitProps(props, ['peerId', 'storyItem']);
  return createStoriesViewer({
    ...rest,
    peers: [{
      peerId: props.peerId,
      stories: [props.storyItem],
      index: 0,
      count: 1
    }],
    index: 0
  });
};

let openingViewer: {peerId: PeerId, id?: number} | undefined;

/**
 * Stories pressed again do not open twice: a link may reach here when they are on the screen already. Of different ones
 * pressed before they come only the last opens.
 */
export const createStoriesViewerWithPeer = async(
  props: Omit<Parameters<typeof createStoriesViewer>[0], 'peers' | 'index'> & {
    peerId: PeerId,
    id?: number,
  }
): Promise<void> => {
  const {peerId, id} = props;
  if(openingViewer && openingViewer.peerId === peerId && openingViewer.id === id) {
    return;
  }

  const managers = bindManagersToSession(rootScope.managers);
  const [, rest] = splitProps(props, ['peerId', 'id']);
  const opening = openingViewer = {peerId, id};
  const onGone = () => {
    if(openingViewer === opening) {
      openingViewer = undefined;
    }
  };
  const isOutdated = () => {
    if(isSessionLeaving(getManagersSession(managers))) onGone();
    return openingViewer !== opening;
  };

  try {
    if(id) {
      const storyItem = await managers.appStoriesManager.getStoryById(peerId, id);
      if(isOutdated()) {
        return;
      }

      if(!storyItem) {
        onGone();
        toastNew({langPackKey: 'Story.ExpiredToast'});
        return;
      }

      createStoriesViewerWithStory({
        ...rest,
        onGone,
        peerId,
        storyItem,
        singleStory: true
      });
      return;
    }

    const peerStories = await managers.appStoriesManager.getPeerStories(peerId);
    if(isOutdated()) {
      return;
    }

    createStoriesViewer({
      ...rest,
      onGone,
      peers: [{
        peerId,
        stories: peerStories.stories,
        maxReadId: peerStories.max_read_id,
        count: peerStories.stories.length
      }],
      index: 0
    });
  } catch(err) {
    onGone();
    throw err;
  }
};
