import cutWithEllipsis from '@helpers/string/cutWithEllipsis';
import {createEffect, createMemo, createRoot, createSignal, For, on, Show} from 'solid-js';
import {render} from 'solid-js/web';
import {unwrap} from 'solid-js/store';
import {Message, MessageMedia, MessageReactions} from '@layer';
import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import isGlobalHistoryMessageId from '@appManagers/utils/messageId/isGlobalHistoryMessageId';
import I18n from '@lib/langPack';
import Modes from '@config/modes';
import liteMode, {AnimationLevel} from '@helpers/liteMode';
import deepEqual from '@helpers/object/deepEqual';
import noop from '@helpers/noop';
import classNames from '@helpers/string/classNames';
import {hotReopen} from '@helpers/hotModule';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {appState, setAppStateSilent, useAppConfig} from '@stores/appState';
import {getSolidMessageBodyStructure} from '@components/chat/bubbleParts/solidMessageShell';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';
import {readStoredJSON} from '@helpers/storedChoice';
import type {MyMessage} from '@appManagers/appMessagesManager';
import type {StreamedMessageDraft} from '@appManagers/utils/messages/streamedMessageDrafts';
import type Chat from '@components/chat/chat';
import getBubbleFullMid from '@components/chat/getBubbleFullMid';
import ChatLoadingSkeleton, {
  ChatSkeletonOptions,
  ChatSkeletonVariant,
  getTopPaginationHeight,
  measureAboveAnchorBottomPadding,
  SKELETON_OVERLAY_PADDING
} from '@components/chat/loadingSkeleton';
import type Scrollable from '@components/scrollable';
import {
  buildMessage,
  DimensionId,
  getDimensions,
  getOption,
  LATE_REPLY_MID,
  LATE_REPLY_TEXT,
  MediaKind,
  ORIGINAL_STATE,
  SandboxState,
  StateContext
} from './states';
import styles from './bubbleSandbox.module.scss';

type Target = {
  storageKey: Chat['messagesStorageKey'],
  peerId: PeerId,
  mid: number,
  previousMid?: number,
  media: StateContext['media'],
  isVoice: boolean,
  transcribed?: string,
  original?: Message.message,
  shown?: Message.message,
  edited?: Message.message
};

const STORAGE_KEY = 'bubble-sandbox';
const STREAM_TEXT = 'Sure! The train leaves at a quarter past seven from the second platform, so be there by seven. ' +
  'Take the tickets, the charger and something to eat: there is no buffet car on this one. ' +
  'If it is late, the next one is at nine, and I will wait for you at the entrance either way.';
const STREAM_PIECE = 14;
const LATE_REPLY_AFTER = 1500;
const STREAM_EVERY = 160;
const SPEEDS = [1, 0.5, 0.25, 0.1];
const LEVELS: AnimationLevel[] = [0, 1, 2];
const SKELETON_MODE_LABELS = {
  off: 'Off',
  overlay: 'Overlay',
  above: 'Above',
  top: 'Top'
} as const;
const SKELETON_VARIANT_LABELS: Record<'auto' | ChatSkeletonVariant, string> = {
  auto: 'Auto',
  dm: 'DM',
  group: 'Group',
  channel: 'Channel',
  outgoing: 'Notes'
};
const SKELETON_STYLE_LABELS = {
  auto: 'Auto',
  bubbles: 'Bubbles',
  bubbleless: 'Bubbleless'
} as const;
type SkeletonMode = keyof typeof SKELETON_MODE_LABELS;
type SkeletonVariantChoice = keyof typeof SKELETON_VARIANT_LABELS;
type SkeletonStyleChoice = keyof typeof SKELETON_STYLE_LABELS;
type SkeletonOverride = {variant?: SkeletonVariantChoice, style?: SkeletonStyleChoice};
const SKELETON_MODES = Object.keys(SKELETON_MODE_LABELS) as SkeletonMode[];
const SKELETON_VARIANTS = Object.keys(SKELETON_VARIANT_LABELS) as SkeletonVariantChoice[];
const SKELETON_STYLES = Object.keys(SKELETON_STYLE_LABELS) as SkeletonStyleChoice[];
const SKELETON_TRANSITION_HOLD = 750;
const AUTO_CHANGE = 250;
const AUTO_PAUSE = 700;

type Stored = {speed?: number, shuffled?: DimensionId[], collapsed?: boolean, customText?: string};

function readStored(): Stored {
  return readStoredJSON<Stored>(STORAGE_KEY) || {};
}

function store(patch: Stored) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({...readStored(), ...patch}));
  } catch{}
}

const getKey = (target: {peerId: PeerId, mid: number}) => `${target.peerId}_${target.mid}`;

function getChat(): Chat {
  return hotReloadGuard.appImManager?.chat;
}

function asMessage(message: MyMessage | undefined) {
  return message?._ === 'message' && !message.pending ? message : undefined;
}

function getBubbleMessage(chat: Chat, bubble: HTMLElement) {
  if(!bubble.dataset.mid || !bubble.dataset.peerId || bubble.classList.contains('is-album')) return;
  return asMessage(chat.getMessageByPeer(bubble.dataset.peerId.toPeerId(), +bubble.dataset.mid));
}

function getTargetMessage(target: Target) {
  return asMessage(apiManagerProxy.getMessageFromStorage(target.storageKey, target.mid));
}

function mirrorMessage(target: Pick<Target, 'storageKey' | 'mid'>, message: Message.message | undefined) {
  // A chat's history can contain only the ID of a message whose object lives in the global history mirror.
  const storageKey = target.storageKey.endsWith('history') && isGlobalHistoryMessageId(target.mid) ?
    apiManagerProxy.getGlobalHistoryMessagesStorage() :
    target.storageKey;
  (apiManagerProxy as unknown as {onMirrorTask: (payload: object) => void}).onMirrorTask({
    name: 'messages',
    key: joinDeepPath(storageKey, target.mid),
    value: message,
    accountNumber: getCurrentAccount()
  });
}

function getBubbles(chat: Chat) {
  return Array.from(chat.bubbles.chatInner.querySelectorAll<HTMLElement>('.bubble[data-mid]'));
}

function getVisibleBubbles(chat: Chat) {
  const view = chat.bubbles.scrollable.container.getBoundingClientRect();
  return getBubbles(chat).filter((bubble) => {
    const rect = bubble.getBoundingClientRect();
    return rect.bottom > view.top && rect.top < view.bottom && getBubbleMessage(chat, bubble);
  });
}

function getChatMedia(chat: Chat, bubbles: HTMLElement[]) {
  const media: StateContext['media'] = {};
  for(const bubble of bubbles) {
    const found = getBubbleMessage(chat, bubble)?.media;
    const kind: MediaKind | undefined = found?._ === 'messageMediaPhoto' ? 'photo' :
      found?._ === 'messageMediaWebPage' ? 'webpage' :
      found?._ !== 'messageMediaDocument' || bubble.classList.contains('round') ? undefined :
      bubble.classList.contains('video') ? 'video' :
      bubble.classList.contains('document-message') ? 'document' :
      undefined;
    if(kind) media[kind] ??= found;
  }

  return media;
}

function makeTarget(chat: Chat, bubble: HTMLElement): Target | undefined {
  const message = getBubbleMessage(chat, bubble);
  if(!message || message.peerId === undefined || message.mid === undefined) return;
  const bubbles = getBubbles(chat);
  let previousMid: number | undefined;
  for(let index = bubbles.indexOf(bubble) - 1; index >= 0 && !previousMid; --index) {
    previousMid = getBubbleMessage(chat, bubbles[index])?.mid;
  }

  return {
    storageKey: chat.messagesStorageKey,
    peerId: message.peerId,
    mid: message.mid,
    previousMid,
    media: getChatMedia(chat, bubbles),
    isVoice: bubble.classList.contains('voice-message')
  };
}

function diffReactions(before: MessageReactions | undefined, after: MessageReactions | undefined) {
  const beforeResults = before?.results || [];
  const afterResults = after?.results || [];
  const find = (results: typeof beforeResults, result: typeof beforeResults[number]) => {
    return results.find((other) => reactionsEqual(other.reaction, result.reaction));
  };

  return {
    changedResults: afterResults.filter((result) => {
      const previous = find(beforeResults, result);
      return !previous || previous.count !== result.count || previous.chosen_order !== result.chosen_order;
    }),
    removedResults: beforeResults.filter((result) => !find(afterResults, result))
  };
}

function describeEdit(before: Message.message, after: Message.message) {
  const a = getSolidMessageBodyStructure(before) as Record<string, unknown>;
  const b = getSolidMessageBodyStructure(after) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => !deepEqual(a[key], b[key]));
  return keys.length ? `rendered anew (${keys.join(', ')})` : 'in place';
}

/**
 * Every animation the page starts plays at this speed (the transitions run on WAAPI); CSS ones keep theirs —
 * DevTools' Animations panel slows those too
 */
let restoreAnimate: (() => void) | undefined;
function setAnimationSpeed(rate: number) {
  restoreAnimate?.();
  restoreAnimate = undefined;
  if(rate === 1) return;

  const animate = Element.prototype.animate;
  Element.prototype.animate = function(this: Element, ...args: Parameters<Element['animate']>) {
    const animation = animate.apply(this, args);
    animation.playbackRate = rate;
    return animation;
  };
  restoreAnimate = () => Element.prototype.animate = animate;
}

let close: (() => void) | undefined;

function showBubbleSandbox() {
  if(close) return;
  if(!hotReloadGuard.appImManager) {
    throw new Error('showBubbleSandbox: the app is not up yet — sign in first');
  }

  createRoot((disposeRoot) => {
    const stored = readStored();
    const dimensions = getDimensions();
    const now = Math.floor(Date.now() / 1000);
    const initialLevel = liteMode.getAnimationLevel();
    const initialRTL = I18n.getIsRTL();
    const initialEditedAsTime = !!useAppConfig()?.message_primary_edited_date;

    const known = new Map<string, Target>();
    const [selected, setSelected] = createSignal<string[]>([]);
    const [state, setState] = createSignal<SandboxState>(ORIGINAL_STATE);
    const [previous, setPrevious] = createSignal<SandboxState>();
    const [report, setReport] = createSignal('');
    const [picking, setPicking] = createSignal(false);
    const [auto, setAuto] = createSignal(false);
    const [collapsed, setCollapsed] = createSignal(!!stored.collapsed);
    const [speed, setSpeed] = createSignal(stored.speed !== undefined && SPEEDS.includes(stored.speed) ? stored.speed : 1);
    const [shuffled, setShuffled] = createSignal<DimensionId[]>(
      stored.shuffled || dimensions.filter((dimension) => dimension.shuffle).map((dimension) => dimension.id)
    );
    const [customText, setCustomText] = createSignal(stored.customText ?? '**Own** text');
    const [customEmojiId, setCustomEmojiId] = createSignal<DocId>();
    rootScope.managers.appStickersManager.getLocalStickerSet('inputStickerSetEmojiDefaultStatuses').then((set) => {
      setCustomEmojiId(set?.documents?.[0]?.id);
    }, noop);
    setAnimationSpeed(speed());

    const getContext = (target: Target): StateContext => ({
      now,
      previousMid: target.previousMid,
      media: target.media,
      isSaved: target.peerId === rootScope.myId,
      myId: rootScope.myId,
      hasViews: !!(target.original ?? getTargetMessage(target))?.views,
      customText: customText(),
      customEmojiId: customEmojiId(),
      isVoice: target.isVoice
    });

    const selectedTargets = () => selected().map((key) => known.get(key)).filter((target): target is Target => !!target);
    const context = createMemo(() => {
      const target = selectedTargets()[0];
      return target && getContext(target);
    });

    const ensureTargets = () => {
      if(!selected().length) selectDefault();
      return selectedTargets();
    };

    const showIn = (target: Target, next: SandboxState, force?: boolean) => {
      const message = target.original ??= getTargetMessage(target);
      if(!message) {
        known.delete(getKey(target));
        return;
      }

      const built = buildMessage(dimensions, message, next, getContext(target));
      mirrorMessage(target, deepEqual(next, ORIGINAL_STATE) ? message : built);
      const shown = target.shown ?? message;
      let edit: string | undefined;
      if(shown.views !== built.views && built.views !== undefined) {
        rootScope.dispatchEventSingle('messages_views', [{peerId: target.peerId, mid: target.mid, views: built.views}]);
      }

      if(!!shown.pFlags.pinned !== !!built.pFlags.pinned) {
        rootScope.dispatchEventSingle('peer_pinned_messages', {
          peerId: target.peerId,
          mids: [target.mid],
          pinned: !!built.pFlags.pinned
        });
      }

      if(!deepEqual(shown.reactions, built.reactions)) {
        rootScope.dispatchEventSingle('messages_reactions', [{message: built, ...diffReactions(shown.reactions, built.reactions)}]);
      }

      const ownWay = (message: Message.message): Message.message => ({
        ...message,
        reactions: undefined,
        views: undefined,
        pFlags: {...message.pFlags, pinned: undefined}
      });
      if(force || !deepEqual(ownWay(shown), ownWay(built))) {
        edit = describeEdit(target.edited ?? message, built);
        rootScope.dispatchEventSingle('message_edit', {
          storageKey: target.storageKey,
          peerId: target.peerId,
          mid: target.mid,
          message: built
        });
        target.edited = built;
      }

      if(next.reply === 'late' && built.reply_to_mid === LATE_REPLY_MID && shown.reply_to_mid !== LATE_REPLY_MID) {
        mirrorMessage({storageKey: target.storageKey, mid: LATE_REPLY_MID}, undefined);
        window.setTimeout(() => {
          if(target.shown?.reply_to_mid !== LATE_REPLY_MID) return;
          mirrorMessage({storageKey: target.storageKey, mid: LATE_REPLY_MID}, {
            _: 'message',
            id: LATE_REPLY_MID,
            mid: LATE_REPLY_MID,
            peerId: target.peerId,
            peer_id: message.peer_id,
            from_id: message.from_id,
            fromId: message.fromId,
            pFlags: {},
            date: message.date,
            message: LATE_REPLY_TEXT
          });
          rootScope.dispatchEventSingle('messages_downloaded', {peerId: target.peerId, mids: [LATE_REPLY_MID]});
        }, LATE_REPLY_AFTER);
      }

      const voiceDimension = dimensions.find(({id}) => id === 'voice');
      const transcription = voiceDimension && getOption(voiceDimension, next.voice).transcription;
      if(target.isVoice && transcription && target.transcribed !== next.voice) {
        rootScope.dispatchEventSingle('message_transcribed', {peerId: target.peerId, mid: target.mid, ...transcription});
        target.transcribed = next.voice;
      }

      target.shown = built;
      return edit;
    };

    const apply = (next: SandboxState, {force, keepHistory}: {force?: boolean, keepHistory?: boolean} = {}) => {
      const targets = ensureTargets();
      if(!keepHistory && !deepEqual(next, state())) setPrevious(state());
      setState(next);
      const edits = targets.map((target) => showIn(target, next, force)).filter((edit): edit is string => !!edit);
      const counts = new Map<string, number>();
      edits.forEach((edit) => counts.set(edit, (counts.get(edit) || 0) + 1));
      setReport(edits.length ?
        'Edit: ' + [...counts].map(([edit, count]) => (edits.length > 1 ? `${count} ` : '') + edit).join(', ') :
        'No edit');
    };

    const setOption = (dimension: DimensionId, option: string) => apply({...state(), [dimension]: option});

    const shuffle = () => {
      const [target] = ensureTargets();
      const ticked = dimensions.filter((dimension) => shuffled().includes(dimension.id));
      if(!target || !ticked.length) return;
      const targetContext = getContext(target);
      for(let attempt = 0; attempt < 10; ++attempt) {
        const next = {...state()};
        for(const dimension of ticked) {
          const options = dimension.options.filter((option) => !option.isDisabled?.(targetContext));
          next[dimension.id] = options[Math.floor(Math.random() * options.length)].id;
        }

        if(!deepEqual(next, state())) {
          apply(next);
          return;
        }
      }
    };

    const back = () => {
      const prev = previous();
      if(prev) apply(prev);
    };

    const putBack = (force?: boolean) => {
      for(const target of known.values()) {
        const original = target.original;
        showIn(target, ORIGINAL_STATE, force);
        // Transcription lives on the voice row. Mark the media as changed to force a rebuild and clear that state.
        if(target.transcribed && original?.media) {
          rootScope.dispatchEventSingle('message_edit', {
            storageKey: target.storageKey,
            peerId: target.peerId,
            mid: target.mid,
            message: {...original, media: {...original.media, sandboxRendersAnew: true} as unknown as MessageMedia}
          });
        }

        target.shown = target.edited = target.original = target.transcribed = undefined;
        mirrorMessage({storageKey: target.storageKey, mid: LATE_REPLY_MID}, undefined);
      }
    };

    const restore = () => {
      if(!deepEqual(state(), ORIGINAL_STATE)) setPrevious(state());
      setState(ORIGINAL_STATE);
      putBack();
      if(skeletonMode() !== 'off') stopSkeleton(true);
      setReport('Put back');
    };

    const select = (bubbles: HTMLElement[], add?: boolean) => {
      const chat = getChat();
      const keys = add ? [...selected()] : [];
      for(const bubble of bubbles) {
        const target = makeTarget(chat, bubble);
        if(!target) continue;
        const key = getKey(target);
        if(!known.has(key)) known.set(key, target);
        const index = keys.indexOf(key);
        if(index === -1) keys.push(key);
        else if(add) keys.splice(index, 1);
      }

      setSelected(keys);
      if(bubbles.length === 1) chat.bubbles.highlightBubble(bubbles[0]);
    };

    const selectDefault = () => {
      const chat = getChat();
      const bubble = chat && getVisibleBubbles(chat).pop();
      setSelected([]);
      if(bubble) select([bubble]);
    };

    const describeTargets = createMemo(() => {
      const targets = selectedTargets();
      if(!targets.length) return 'The last bubble in view';
      if(targets.length > 1) return `${targets.length} bubbles`;
      const [target] = targets;
      const message = target.original ?? getTargetMessage(target);
      const text = message?.message.replace(/\s+/g, ' ') || 'no text';
      return `#${target.mid}: ${cutWithEllipsis(text, 32)}`;
    });

    const onPick = (e: MouseEvent) => {
      const chat = getChat();
      const bubble = (e.target as HTMLElement).closest?.<HTMLElement>('.bubble[data-mid]');
      if(!chat || !bubble || !chat.bubbles.chatInner.contains(bubble)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if(e.type !== 'click' || !getBubbleMessage(chat, bubble)) return;
      select([bubble], e.shiftKey);
      if(!e.shiftKey) setPickingAndListen(false);
    };
    const onPickKey = (e: KeyboardEvent) => {
      if(e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setPickingAndListen(false);
    };
    const PICK_EVENTS = ['pointerdown', 'mousedown', 'click', 'contextmenu'] as const;
    const togglePicking = (value: boolean) => {
      for(const type of PICK_EVENTS) {
        if(value) document.addEventListener(type, onPick, {capture: true});
        else document.removeEventListener(type, onPick, {capture: true});
      }
      if(value) document.addEventListener('keydown', onPickKey, {capture: true});
      else document.removeEventListener('keydown', onPickKey, {capture: true});
      document.body.classList.toggle(styles.picking, value);
    };
    const setPickingAndListen = (value: boolean) => {
      if(value === picking()) return;
      togglePicking(value);
      setPicking(value);
    };

    const [streaming, setStreaming] = createSignal<{stop: () => void}>();
    const stopStream = () => streaming()?.stop();
    const stream = () => {
      stopStream();
      const chat = getChat();
      const [target] = ensureTargets();
      const author = target && (target.original ?? getTargetMessage(target));
      if(!chat || !author) return;

      const mids = getBubbles(chat).map((bubble) => +(bubble.dataset.mid ?? NaN)).filter(Number.isFinite);
      const tempId = +(Math.max(0, ...mids) + 0.0099).toFixed(4);
      const date = Math.floor(Date.now() / 1000);
      const draft = {
        key: 'bubble-sandbox',
        peerId: chat.peerId,
        threadId: chat.threadId || 0,
        authorId: author.fromId,
        randomId: '0',
        tempId,
        revision: 0,
        date,
        updatedAt: Date.now(),
        expiresAt: Infinity,
        content: {kind: 'text', text: {_: 'textWithEntities', text: '', entities: []}},
        canStop: false,
        keepOnStop: false
      } as StreamedMessageDraft;

      let length = 0;
      const send = (initial: boolean) => {
        const message: Message.message = {
          _: 'message',
          id: tempId,
          mid: tempId,
          peerId: chat.peerId,
          peer_id: author.peer_id,
          from_id: author.from_id,
          fromId: author.fromId,
          pFlags: {currentlyTyping: true},
          date,
          message: STREAM_TEXT.slice(0, length),
          entities: []
        };
        mirrorMessage({storageKey: chat.messagesStorageKey, mid: tempId}, message);
        rootScope.dispatchEventSingle('streamed_message_update', {draft, message, initial});
      };

      length = STREAM_PIECE;
      send(true);
      const interval = window.setInterval(() => {
        if(length >= STREAM_TEXT.length) {
          window.clearInterval(interval);
          return;
        }

        length += STREAM_PIECE;
        send(false);
      }, STREAM_EVERY);
      setStreaming({
        stop: () => {
          window.clearInterval(interval);
          setStreaming(undefined);
          rootScope.dispatchEventSingle('streamed_message_remove', {draft, reason: 'cancelled'});
        }
      });
    };

    let autoTimeout: number | undefined;
    const runAuto = () => {
      shuffle();
      autoTimeout = window.setTimeout(runAuto, AUTO_CHANGE / speed() + AUTO_PAUSE);
    };
    const toggleAuto = (value = !auto()) => {
      clearTimeout(autoTimeout);
      setAuto(value);
      if(value) runAuto();
    };

    const changeSpeed = (rate: number) => {
      setSpeed(rate);
      setAnimationSpeed(rate);
      store({speed: rate});
    };

    const setEditedAsTime = (value: boolean) => {
      setAppStateSilent('appConfig', {...unwrap(appState.appConfig), message_primary_edited_date: value || undefined});
      apply(state(), {force: true, keepHistory: true});
    };

    const sandboxSkeleton = new ChatLoadingSkeleton(
      hotReloadGuard.appImManager.appChatBackground
    );
    const [skeletonMode, setSkeletonMode] = createSignal<SkeletonMode>('off');
    const [skeletonVariant, setSkeletonVariant] = createSignal<SkeletonVariantChoice>('auto');
    const [skeletonStyle, setSkeletonStyle] = createSignal<SkeletonStyleChoice>('auto');
    const [transitioning, setTransitioning] = createSignal(false);
    let lastOverlayMode: 'overlay' | 'above' = 'overlay';
    let transitionTimer: number | undefined;
    let hiddenElements: Array<{element: HTMLElement, prevInert: boolean}> = [];
    let forcedBgTarget: {element: HTMLElement, prevBackground: string} | undefined;
    const SKELETON_OBSERVER_KEY = Symbol('bubbleSandboxSkeleton');
    let lockedScrollTarget: {element: HTMLElement, prevOverflowY: string} | undefined;
    let frozenObserver: Chat['bubbles']['observer'] | undefined;
    let clippedScrollable: {element: HTMLElement, prevClipPath: string, prevInert: boolean} | undefined;
    let topPreviewHost: HTMLDivElement | undefined;
    let topPreviewAnchor: HTMLDivElement | undefined;
    let skeletonChat: Chat | undefined;
    let aboveAnchor: HTMLElement | undefined;
    let aboveHasRoom = true;

    const restoreHiddenElements = () => {
      for(const {element, prevInert} of hiddenElements) {
        element.classList.remove(styles.skeletonHidden);
        element.inert = prevInert;
      }
      hiddenElements = [];
      if(lockedScrollTarget) {
        lockedScrollTarget.element.style.overflowY = lockedScrollTarget.prevOverflowY;
        lockedScrollTarget = undefined;
      }
      if(frozenObserver) {
        frozenObserver.toggleObservingNew(false, SKELETON_OBSERVER_KEY);
        frozenObserver = undefined;
      }
      aboveAnchor = undefined;
      aboveHasRoom = true;
    };

    const hideElement = (element: HTMLElement) => {
      hiddenElements.push({element, prevInert: element.inert});
      element.classList.add(styles.skeletonHidden);
      element.inert = true;
    };

    const hideOverlayContent = (bubbles: Chat['bubbles']) => {
      hideElement(bubbles.scrollable.container);
      for(const placeholder of Array.from(bubbles.container.querySelectorAll<HTMLElement>(':scope > .bubble'))) {
        hideElement(placeholder);
      }
      if(bubbles.observer && !frozenObserver) {
        bubbles.observer.toggleObservingNew(true, SKELETON_OBSERVER_KEY);
        frozenObserver = bubbles.observer;
      }
    };

    const teardownTopPreview = () => {
      sandboxSkeleton.hideTopPagination(false);
      topPreviewHost?.remove();
      if(clippedScrollable) {
        clippedScrollable.element.style.clipPath = clippedScrollable.prevClipPath;
        clippedScrollable.element.inert = clippedScrollable.prevInert;
        clippedScrollable = undefined;
      }
    };

    const syncForcedBackground = (chat: Chat | undefined, enable: boolean) => {
      const target = enable && chat && !chat.isBubbleless ? chat.bubbles.container : undefined;
      if(forcedBgTarget && forcedBgTarget.element !== target) {
        forcedBgTarget.element.style.background = forcedBgTarget.prevBackground;
        forcedBgTarget = undefined;
      }
      if(target && !forcedBgTarget) {
        forcedBgTarget = {element: target, prevBackground: target.style.background};
        target.style.background = 'var(--bubbleless-page-color)';
      }
    };

    const resolveSkeletonOptions = (chat: Chat): ChatSkeletonOptions => {
      const styleChoice = skeletonStyle();
      const bubblelessOverride = styleChoice === 'auto' ? undefined : styleChoice === 'bubbleless';
      const base = chat.bubbles.getLoadingSkeletonOptions(bubblelessOverride);
      const variantChoice = skeletonVariant();
      if(variantChoice === 'auto') {
        return base;
      }

      return {
        variant: variantChoice,
        hasAvatar: variantChoice === 'group' || (base.bubbleless && variantChoice === 'dm'),
        bubbleless: base.bubbleless
      };
    };

    const cancelSkeletonTransition = () => {
      clearTimeout(transitionTimer);
      transitionTimer = undefined;
      setTransitioning(false);
    };

    const stopSkeleton = (animate = true) => {
      cancelSkeletonTransition();
      skeletonChat = undefined;
      restoreHiddenElements();
      syncForcedBackground(undefined, false);
      sandboxSkeleton.hide(animate);
      teardownTopPreview();
      setSkeletonMode('off');
    };

    const hideGroupOrBubble = (element: HTMLElement) => {
      hideElement(element);
      // OutgoingGradientUnion only observes class mutations on `.bubble.is-out` parts, not outer groups.
      if(!element.classList.contains('bubble')) {
        for(const outBubble of Array.from(element.querySelectorAll<HTMLElement>('.bubble.is-out'))) {
          hideElement(outBubble);
        }
      }
    };

    const hideAboveAnchor = (chat: Chat, anchor: HTMLElement) => {
      const dateGroup = anchor.closest<HTMLElement>('.bubbles-date-group');
      if(!dateGroup) return;

      for(const group of Array.from(chat.bubbles.chatInner.children)) {
        if(group === dateGroup) break;
        if(group instanceof HTMLElement && group.classList.contains('bubbles-date-group')) {
          hideGroupOrBubble(group);
        }
      }

      const groupChild = anchor.closest<HTMLElement>('.bubbles-group') || anchor;
      for(const child of Array.from(dateGroup.children)) {
        if(child === groupChild) break;
        if(child instanceof HTMLElement) hideGroupOrBubble(child);
      }

      if(groupChild !== anchor) {
        for(const child of Array.from(groupChild.children)) {
          if(child === anchor) break;
          if(child instanceof HTMLElement && child.classList.contains('bubble')) {
            hideElement(child);
          }
        }
      }
    };

    const applySkeleton = (mode: SkeletonMode = 'off', opts?: SkeletonOverride) => {
      if(opts?.variant) setSkeletonVariant(opts.variant);
      if(opts?.style) setSkeletonStyle(opts.style);

      if(mode === 'off') {
        stopSkeleton(true);
        setReport('Skeleton off');
        return;
      }

      cancelSkeletonTransition();
      if(mode === 'overlay' || mode === 'above') {
        lastOverlayMode = mode;
      }

      const chat = getChat();
      if(!chat?.bubbles?.scrollable?.container) {
        stopSkeleton(false);
        setReport('Open a chat first');
        return;
      }

      const prevMode = skeletonMode();
      const sameMode = prevMode === mode && skeletonChat === chat;
      const options = resolveSkeletonOptions(chat);
      const {bubbles} = chat;
      const {scrollable} = bubbles;

      if(!sameMode) {
        restoreHiddenElements();
        if(mode !== 'top') {
          teardownTopPreview();
        } else {
          sandboxSkeleton.hide(false);
        }
      }

      skeletonChat = chat;
      setSkeletonMode(mode);
      syncForcedBackground(chat, options.bubbleless);

      const suffix = `${options.variant}${options.bubbleless ? ', bubbleless' : ''}`;
      if(mode === 'overlay') {
        if(!sameMode) {
          hideOverlayContent(bubbles);
        }
        sandboxSkeleton.show(
          bubbles.container,
          scrollable.container,
          {
            ...options,
            getTopPadding: () => chat.chatPaddingTop[0]() + SKELETON_OVERLAY_PADDING,
            getBottomPadding: () => chat.chatPaddingBottom[0]() + SKELETON_OVERLAY_PADDING
          },
          scrollable.container
        );
        setReport(`Skeleton: overlay (${suffix})`);
      } else if(mode === 'above') {
        if(!sameMode) {
          aboveAnchor = getVisibleBubbles(chat).pop();
          if(aboveAnchor) {
            aboveHasRoom = measureAboveAnchorBottomPadding(
              bubbles.container,
              aboveAnchor,
              chat.chatPaddingTop[0](),
              chat.chatPaddingBottom[0]()
            ) >= 0;
            hideAboveAnchor(chat, aboveAnchor);
            lockedScrollTarget = {
              element: scrollable.container,
              prevOverflowY: scrollable.container.style.overflowY
            };
            scrollable.container.style.overflowY = 'hidden';
            const thumbContainer = scrollable.container.querySelector<HTMLElement>(':scope > .scrollable-thumb-container');
            if(thumbContainer) {
              hideElement(thumbContainer);
            }
          } else {
            hideOverlayContent(bubbles);
          }
        }

        const anchor = aboveAnchor;
        sandboxSkeleton.show(
          bubbles.container,
          scrollable.container,
          {
            ...options,
            getTopPadding: () => chat.chatPaddingTop[0]() + SKELETON_OVERLAY_PADDING,
            getBottomPadding: () => {
              if(!anchor?.isConnected) {
                return chat.chatPaddingBottom[0]() + SKELETON_OVERLAY_PADDING;
              }
              const next = measureAboveAnchorBottomPadding(
                bubbles.container,
                anchor,
                chat.chatPaddingTop[0](),
                chat.chatPaddingBottom[0]()
              );
              return next < 0 ? bubbles.container.clientHeight : next;
            }
          },
          scrollable.container
        );
        setReport(
          !anchor ?
            `Skeleton: no visible bubble — showing overlay (${suffix})` :
            aboveHasRoom ?
              `Skeleton: above #${anchor.dataset.mid} (${suffix})` :
              'Skeleton: last bubble fills viewport'
        );
      } else {
        // Preview top pagination in an isolated host + clip-path instead of scrolling live history
        // so IntersectionObserver never counts unseen views or saves a fake reading position.
        if(!topPreviewHost || !topPreviewAnchor) {
          topPreviewHost = document.createElement('div');
          topPreviewHost.className = styles.topPreviewHost;
          topPreviewAnchor = document.createElement('div');
          topPreviewHost.append(topPreviewAnchor);
        }
        const topPadding = Math.round(chat.chatPaddingTop[0]());
        topPreviewAnchor.style.height = topPadding + 'px';
        if(topPreviewHost.parentElement !== bubbles.container) {
          bubbles.container.insertBefore(topPreviewHost, scrollable.container);
        }

        if(!clippedScrollable || clippedScrollable.element !== scrollable.container) {
          if(clippedScrollable) {
            clippedScrollable.element.style.clipPath = clippedScrollable.prevClipPath;
            clippedScrollable.element.inert = clippedScrollable.prevInert;
          }
          clippedScrollable = {
            element: scrollable.container,
            prevClipPath: scrollable.container.style.clipPath,
            prevInert: scrollable.container.inert
          };
        }
        const topHeight = getTopPaginationHeight(options.variant, options.bubbleless);
        scrollable.container.style.clipPath = `inset(${topPadding + topHeight}px 0 0 0)`;
        scrollable.container.inert = true;

        sandboxSkeleton.showTopPagination(
          {container: topPreviewHost} as unknown as Scrollable,
          topPreviewAnchor,
          options,
          scrollable.container,
          false
        );
        setReport(`Skeleton: top pagination (${suffix})`);
      }
    };

    const revealSkeleton = () => {
      const mode = skeletonMode();
      const chat = skeletonChat;
      if(mode === 'off' || !chat) {
        cancelSkeletonTransition();
        return;
      }

      if(mode === 'top') {
        stopSkeleton(true);
        setReport('Skeleton: top pagination cleared');
        return;
      }

      const isAboveWithAnchor = mode === 'above' && !!aboveAnchor?.isConnected;
      const anchor = isAboveWithAnchor ? aboveAnchor : getVisibleBubbles(chat).pop();
      const anchorFullMid = anchor?.isConnected ? getBubbleFullMid(anchor) : undefined;
      // Arm `zoom-fade` before unhiding so bubbles never flash at full opacity for a frame.
      chat.bubbles.playLadderAppearance(anchorFullMid, isAboveWithAnchor);
      stopSkeleton(true);
      setReport(`Skeleton: revealed (${mode})`);
    };

    const playSkeletonTransition = (mode?: Exclude<SkeletonMode, 'off'>) => {
      if(transitioning()) {
        stopSkeleton(true);
        setReport('Skeleton transition cancelled');
        return;
      }

      if(!mode && skeletonMode() !== 'off') {
        revealSkeleton();
        return;
      }

      const targetMode = mode || lastOverlayMode;
      applySkeleton(targetMode);
      if(skeletonMode() === 'off') {
        return;
      }

      setTransitioning(true);
      transitionTimer = window.setTimeout(() => {
        transitionTimer = undefined;
        setTransitioning(false);
        revealSkeleton();
      }, SKELETON_TRANSITION_HOLD);
    };

    createEffect(on(I18n.isRTL, () => sandboxSkeleton.updateLayout(), {defer: true}));

    // Restore the fixtures before the old chat stops handling its message events.
    const onPeerChanging = () => {
      toggleAuto(false);
      stopStream();
      stopSkeleton(false);
      putBack();
      known.clear();
      setSelected([]);
      setPrevious(undefined);
      setState(ORIGINAL_STATE);
      setReport('');
    };
    const appImManager = hotReloadGuard.appImManager;
    appImManager.addEventListener('peer_changing', onPeerChanging);

    const element = document.createElement('div');
    document.body.append(element);

    const Choice = <T, >(props: {
      label: string,
      values: T[],
      value: T,
      name: (value: T) => string,
      onChange: (value: T) => void,
      dir?: 'ltr'
    }) => (
      <div class={styles.setting} role="group" aria-label={props.label}>
        <span class={styles.settingLabel}>{props.label}</span>
        <For each={props.values}>
          {(value) => (
            <button
              class={styles.option}
              dir={props.dir}
              aria-pressed={props.value === value}
              onClick={() => props.onChange(value)}
            >
              {props.name(value)}
            </button>
          )}
        </For>
      </div>
    );

    const dispose = render(() => (
      <div
        class={classNames(styles.panel, collapsed() && styles.collapsed)}
        role="complementary"
        aria-label="Bubble sandbox"
        // the app's shortcuts are on the body: a key pressed here (Space on a button repeats its click) stays here
        on:keydown={(e) => e.stopPropagation()}
      >
        <div class={styles.header}>
          <button
            class={styles.title}
            aria-expanded={!collapsed()}
            onClick={() => {
              setCollapsed((value) => !value);
              store({collapsed: collapsed()});
            }}
          >
            {collapsed() ? '▸' : '▾'} Bubble states
          </button>
          <button class={styles.close} title="Close and put the bubbles back" aria-label="Close" onClick={() => close?.()}>
            ×
          </button>
        </div>

        <Show when={!collapsed()}>
          <div class={styles.target}>
            <span class={styles.targetName}>{describeTargets()}</span>
            <button
              class={styles.option}
              aria-pressed={picking()}
              title="Click a bubble to pick it; Shift+click adds one or drops it; Escape stops"
              onClick={() => setPickingAndListen(!picking())}
            >
              Pick
            </button>
            <button
              class={styles.option}
              title="Every bubble with a message in view"
              onClick={() => select(getVisibleBubbles(getChat()))}
            >
              In view
            </button>
          </div>

          <For each={dimensions}>
            {(dimension) => (
              <div class={styles.dimension} role="group" aria-label={dimension.label}>
                <label class={styles.dimensionLabel} title="Taken by Shuffle and Auto">
                  <input
                    type="checkbox"
                    checked={shuffled().includes(dimension.id)}
                    onChange={(e) => {
                      const ids = shuffled().filter((id) => id !== dimension.id);
                      if(e.currentTarget.checked) ids.push(dimension.id);
                      setShuffled(ids);
                      store({shuffled: ids});
                    }}
                  />
                  {dimension.label}
                </label>
                <div class={styles.options}>
                  <For each={dimension.options}>
                    {(option) => (
                      <button
                        class={styles.option}
                        aria-pressed={getOption(dimension, state()[dimension.id]) === option}
                        disabled={(() => {
                          const ctx = context();
                          return !!ctx && option.isDisabled?.(ctx);
                        })()}
                        onClick={() => setOption(dimension.id, option.id)}
                      >
                        {option.label}
                      </button>
                    )}
                  </For>
                </div>
                <Show when={dimension.id === 'text'}>
                  <textarea
                    class={styles.customText}
                    dir="auto"
                    rows={2}
                    placeholder="Own text, with **markdown**; Ctrl+Enter shows it"
                    value={customText()}
                    onInput={(e) => {
                      setCustomText(e.currentTarget.value);
                      store({customText: e.currentTarget.value});
                    }}
                    on:keydown={(e) => {
                      if(e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        apply({...state(), text: 'custom'}, {force: state().text === 'custom'});
                      }
                    }}
                  />
                </Show>
              </div>
            )}
          </For>

          <div class={styles.actions}>
            <button class={styles.action} onClick={shuffle} title="Another state of what is ticked">
              Shuffle
            </button>
            <button class={styles.action} disabled={!previous()} onClick={back} title="The state before this one">
              Back
            </button>
            <button
              class={styles.action}
              aria-pressed={auto()}
              title="Shuffle again and again"
              onClick={() => toggleAuto()}
            >
              Auto
            </button>
            <button class={styles.action} onClick={restore} title="The bubbles as they are">
              Restore
            </button>
          </div>
          <div class={styles.actions}>
            <button
              class={styles.action}
              aria-pressed={!!streaming()}
              title="A bot's answer coming in pieces at the end of the chat, from the author of the bubble picked; again: it goes"
              onClick={() => streaming() ? stopStream() : stream()}
            >
              Stream
            </button>
          </div>
          <div class={styles.report} aria-live="polite">{report()}</div>

          <div class={styles.section}>
            <Choice
              label="Skeleton"
              values={SKELETON_MODES}
              value={skeletonMode()}
              name={(mode) => SKELETON_MODE_LABELS[mode]}
              onChange={(mode) => applySkeleton(mode)}
            />
            <Show when={skeletonMode() !== 'off'}>
              <Choice
                label="Variant"
                values={SKELETON_VARIANTS}
                value={skeletonVariant()}
                name={(variant) => SKELETON_VARIANT_LABELS[variant]}
                onChange={(variant) => applySkeleton(skeletonMode(), {variant})}
              />
              <Choice
                label="Style"
                values={SKELETON_STYLES}
                value={skeletonStyle()}
                name={(style) => SKELETON_STYLE_LABELS[style]}
                onChange={(style) => applySkeleton(skeletonMode(), {style})}
              />
            </Show>
            <div class={styles.actions}>
              <button
                class={styles.action}
                aria-pressed={transitioning()}
                title="Show the skeleton briefly, then fade it out while the real bubbles enter with the opening ladder"
                onClick={() => playSkeletonTransition()}
              >
                {skeletonMode() !== 'off' && !transitioning() ? 'Reveal' : 'Transition'}
              </button>
            </div>
          </div>

          <Choice
            label="Level"
            values={LEVELS}
            value={liteMode.getAnimationLevel()}
            name={(level) => ['Off', 'Reduced', 'Full'][level]}
            onChange={(level) => liteMode.setAnimationLevel(level)}
          />
          <Choice label="Speed" values={SPEEDS} value={speed()} name={(rate) => `${rate}×`} onChange={changeSpeed} dir="ltr" />
          <Choice
            label="Direction"
            values={[false, true]}
            value={I18n.isRTL()}
            name={(rtl) => rtl ? 'RTL' : 'LTR'}
            onChange={(rtl) => I18n.forceRTL(rtl)}
          />
          <Choice
            label="Edited as"
            values={[false, true]}
            value={!!useAppConfig()?.message_primary_edited_date}
            name={(asTime) => asTime ? 'Time' : 'Label'}
            onChange={setEditedAsTime}
          />

          <div class={styles.note}>
            Nothing reaches Telegram: the bubbles change in this tab only. A click on a bubble itself does the real thing.
          </div>
        </Show>
      </div>
    ), element);

    selectDefault();

    const forget = import.meta.hot && hotReopen(import.meta.hot, () => close?.(), element);
    close = () => {
      forget?.();
      close = undefined;
      toggleAuto(false);
      stopStream();
      stopSkeleton(false);
      sandboxSkeleton.destroy();
      setPickingAndListen(false);
      appImManager.removeEventListener('peer_changing', onPeerChanging);
      const editedAsChanged = !!useAppConfig()?.message_primary_edited_date !== initialEditedAsTime;
      if(editedAsChanged) {
        setAppStateSilent('appConfig', {
          ...unwrap(appState.appConfig),
          message_primary_edited_date: initialEditedAsTime || undefined
        });
      }

      putBack(editedAsChanged);
      setAnimationSpeed(1);
      if(liteMode.getAnimationLevel() !== initialLevel) liteMode.setAnimationLevel(initialLevel);
      if(I18n.getIsRTL() !== initialRTL) I18n.forceRTL(Modes.rtl || undefined);
      dispose();
      disposeRoot();
      element.remove();
      delete (window as any).bubbleSandbox;
    };

    (window as any).bubbleSandbox = {
      state,
      report,
      bubbles: () => selectedTargets().map((target) => getChat()?.bubbles.getBubble(target.peerId, target.mid)),
      apply: (patch: Partial<SandboxState>) => apply({...state(), ...patch}),
      shuffle,
      back,
      restore,
      stream: (stop?: boolean) => stop ? stopStream() : stream(),
      skeleton: applySkeleton,
      skeletonTransition: (mode?: Exclude<SkeletonMode, 'off'>) => playSkeletonTransition(mode),
      select: (bubbles: HTMLElement[], add?: boolean) => select(bubbles, add),
      close: () => close?.()
    };
  });
}

// The console's way in, from the latest code: `src/index.ts` only loads the module, which puts its opener there. It
// exports nothing on purpose: it takes its own hot updates, and what it exported its importers would hold in the first
// evaluation's version (`hotRegistry.keepExports`), so an edit would reload the page. Edited, it takes no reload:
// the panel, if it is open, opens again on the new code, its bubbles put back first as on closing.
if(import.meta.hot) import.meta.hot.accept();
(window as any).showBubbleSandbox = showBubbleSandbox;
