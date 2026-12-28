/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/**
 * Loads the chat bubbles module graph with the app-wide singletons it touches
 * on import stubbed out, so a test can drive `ChatBubbles.prototype` methods
 * on a hand-built harness. Import this helper before anything from that graph:
 * its `vi.mock`s only reach the modules loaded after it.
 */

import type {Mock} from 'vitest';
import {hotReloadGuard, registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {ChatType} from '@components/chat/chatType';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';

const moduleMocks = vi.hoisted(() => {
  const noop = vi.fn();
  return {
    apiManagerProxy: new Proxy({}, {get: () => noop}),
    sidebarLeft: new Proxy({}, {get: () => noop}),
    sidebarRight: new Proxy({}, {get: () => noop}),
    rootScope: {
      myId: 0,
      premium: false,
      managers: new Proxy({}, {get: () => ({})}),
      addEventListener: noop,
      removeEventListener: noop,
      dispatchEvent: noop,
      dispatchEventSingle: noop
    }
  };
});

vi.mock('@lib/apiManagerProxy', () => ({default: moduleMocks.apiManagerProxy}));
vi.mock('@components/sidebarLeft', () => ({default: moduleMocks.sidebarLeft}));
vi.mock('@components/sidebarRight', () => ({default: moduleMocks.sidebarRight}));
vi.mock('@lib/rootScope', () => ({default: moduleMocks.rootScope}));
vi.mock('@stores/contentSettings', () => ({
  default: () => ({
    sensitiveEnabled: () => false,
    sensitiveCanChange: () => false,
    needAgeVerification: () => false,
    ageVerified: () => false,
    ignoredRestrictionReasons: () => new Set<string>()
  })
}));
vi.mock('@stores/stars', () => ({default: () => () => 0}));

// Heavy popups, bubble cards, media wrappers, and Chat subtrees that bubbles.ts / chat.ts
// import at top level but only touch at call time; stubbing them avoids pulling in the whole app.
const {stubDefault, stubClass} = vi.hoisted(() => ({
  stubDefault: () => ({default: vi.fn()}),
  stubClass: () => ({default: class {}})
}));
vi.mock('@components/popups/datePicker', stubDefault);
vi.mock('@components/confirmationPopup', stubDefault);
vi.mock('@components/clearHistory', () => ({clearHistoryDaysWithConfirmation: vi.fn()}));
vi.mock('@components/popups/stickers', stubDefault);
vi.mock('@components/popups/payment', () => ({createPaymentPopup: vi.fn()}));
vi.mock('@components/popups/giftLink', stubDefault);
vi.mock('@components/popups/aboutAd', stubDefault);
vi.mock('@components/popups/contactDetails', stubDefault);
vi.mock('@components/popups/createContact', stubDefault);
vi.mock('@components/popups/newMedia', () => ({getCurrentNewMediaPopup: vi.fn()}));
vi.mock('@components/popups/starGiftInfo', stubDefault);
vi.mock('@components/popups/boost', stubDefault);
vi.mock('@components/wallet/chatCard', stubDefault);
vi.mock('@components/chat/bubbles/starGift', () => ({StarGiftBubble: vi.fn(), UniqueStarGiftWebPageBox: vi.fn()}));
vi.mock('@components/chat/bubbles/premiumGift', () => ({PremiumGiftBubble: vi.fn()}));
vi.mock('@components/chat/bubbles/chatThemeGift', () => ({ChatThemeGiftBubble: vi.fn()}));
vi.mock('@components/chat/bubbles/chatWallPaper', () => ({ChatWallPaperBubble: vi.fn()}));
vi.mock('@components/chat/bubbles/unknownUser', () => ({UnknownUserBubble: vi.fn()}));
vi.mock('@components/chat/bubbles/checklist', () => ({ChecklistBubble: vi.fn()}));
vi.mock('@components/chat/bubbles/suggestBirthday', () => ({SuggestBirthdayBubble: vi.fn()}));
vi.mock('@components/chat/bubbles/starGiftOffer', () => ({showStarGiftOfferButtons: vi.fn(), StarGiftOfferBubble: vi.fn(), StarGiftOfferReplyMarkup: vi.fn()}));
vi.mock('@components/chat/bubbles/noForwardsRequest', () => ({NoForwardsRequestContent: vi.fn(), NoForwardsRequestReplyMarkup: vi.fn()}));
vi.mock('@components/chat/bubbles/communityChanged', () => ({CommunityChangedServiceBubble: vi.fn()}));
vi.mock('@components/chat/giveaway', () => ({default: vi.fn(), getGiftAssetName: vi.fn(), onGiveawayClick: vi.fn()}));
vi.mock('@components/chat/similarChannels', stubClass);
vi.mock('@components/stories/preview', () => ({StoryPreview: class {}, wrapStoryMedia: vi.fn()}));
vi.mock('@components/mediaPeek', () => ({default: vi.fn(), getMediaPeekDocSource: vi.fn(), getMessageMediaPeekSource: vi.fn()}));
vi.mock('@components/mediaPeek/sources', () => ({findRegisteredMediaPeekElement: vi.fn(), getRegisteredMediaPeekSource: vi.fn()}));
vi.mock('@components/chat/bubbleParts/dice', stubDefault);
vi.mock('@components/chat/bubbleParts/botforumNewTopic', stubDefault);
vi.mock('@components/chat/bubbleParts/paidServiceMessage', stubDefault);
vi.mock('@components/chat/bubbleParts/suggestPostServiceMessage', () => ({default: vi.fn(), checkIfNotMePosted: vi.fn()}));
vi.mock('@components/chat/bubbleParts/suggestedPostReplyMarkup', () => ({default: vi.fn(), canHaveSuggestedPostReplyMarkup: vi.fn()}));
vi.mock('@components/chat/bubbleParts/serviceMediaBubble', stubDefault);
vi.mock('@components/chat/bubbleParts/continueLastTopicReplyMarkup', stubDefault);
vi.mock('@components/chat/bubbleParts/unsupportedMessagePlate', stubDefault);
vi.mock('@components/wrappers/album', stubDefault);
vi.mock('@components/wrappers/document', () => ({default: vi.fn(), DOCUMENT_OPENED_EVENT: 'document-opened'}));
vi.mock('@components/wrappers/groupedDocuments', stubDefault);
vi.mock('@components/wrappers/geo', stubDefault);
vi.mock('@components/wrappers/callBubble', stubDefault);
vi.mock('@components/wrappers/messageActionTextNew', stubDefault);
vi.mock('@components/wrappers/messageActionTextNewUnsafe', () => ({wrapTopicIcon: vi.fn()}));
vi.mock('@components/instantView/details', () => ({expandTextMatchDetails: vi.fn()}));
vi.mock('@components/slideshow', () => ({isPagingSlideshowTarget: () => false}));
vi.mock('@components/sparkles', () => ({Sparkles: vi.fn()}));
vi.mock('@components/tooltip', stubDefault);
vi.mock('@components/dotRenderer', stubClass);
vi.mock('@components/chat/contextMenu', stubClass);
vi.mock('@components/chat/input', () => ({default: class {}, CHAT_INPUT_BASE_HEIGHT: 48}));
vi.mock('@components/chat/selection', stubClass);
vi.mock('@components/chat/topbar', stubClass);
vi.mock('@components/chat/search', stubClass);
vi.mock('@components/chat/topbarSearch', stubDefault);
vi.mock('@components/sidebarRight/tabs/sharedMediaTab', stubClass);
vi.mock('@components/chat/gradientRenderer', stubClass);
vi.mock('@components/chat/bubbles/chatBackground', () => ({ChatBackgroundTransition: class {}}));
vi.mock('@components/chat/priceChangedInterceptor', stubClass);
vi.mock('@components/popups/pickUser', () => ({default: vi.fn(), showSharingPickerPopup: vi.fn(), showPickUser3Popup: vi.fn()}));
vi.mock('@components/popups/createPoll/emojiDropdownButton', () => ({default: vi.fn(), createPollEmojiDropdownButton: vi.fn()}));
vi.mock('@components/popups/createPoll/stickersDropdown', () => ({useStickersDropdown: vi.fn()}));
vi.mock('@components/popups/createPoll/mediaAttachment', () => ({default: vi.fn(), PollMediaAttachment: vi.fn()}));
vi.mock('@components/popups/requestPeer', stubDefault);
vi.mock('@components/popups/createBot', stubDefault);
vi.mock('@components/popups/pollLink', () => ({default: vi.fn(), showPollLinkPopup: vi.fn()}));
vi.mock('@components/mediaViewer', () => ({default: class {}, onMediaCaptionClick: vi.fn()}));
vi.mock('@components/mediaViewer/openAt', stubDefault);
vi.mock('@components/popups/forward', stubDefault);
vi.mock('@components/popups/peer', stubDefault);
vi.mock('@components/popups/reportMessages', stubDefault);
vi.mock('@components/popups/deleteMessages', stubDefault);
vi.mock('@components/popups/shareUrl', stubDefault);
vi.mock('@components/emoticonsDropdown', () => ({EmoticonsDropdown: class {}, default: class {}}));

/**
 * Importing the whole bubbles graph costs far more than the default hook
 * budget once the rest of the suite is competing for the same CPU — give the
 * `beforeAll` that calls this one.
 */
export const LOAD_CHAT_BUBBLES_TIMEOUT = 60_000;

export function makeChatLogMock(): any {
  return Object.assign(vi.fn(), {error: vi.fn(), warn: vi.fn(), bindPrefix: () => makeChatLogMock()});
}

export function makeRenderState() {
  return {
    contexts: new Map(),
    changedMids: new Map<number, number>(),
    updateLocalOnEdit: new Map(),
    solidMessageBodies: new Map(),
    pendingSolidMessageBodyLayouts: new Set(),
    laidOutSolidMessageBodies: new WeakSet(),
    messageLinkPolicyStates: new Set(),
    hiddenLinksPendingBubbles: new Set(),
    spoilerOverlayPromises: new WeakMap(),
    bubbleTextHighlights: new WeakMap(),
    unreadOut: new Set(),
    unreaded: new Map(),
    unreadedContent: new Map(),
    viewsMids: new Set(),
    readMetricsBubbles: new Map(),
    extendedMediaMessages: new Set(),
    skippedMids: new Set(),
    sponsoredAfterMids: new Map(),
    webPageClickCallbacks: new Map(),
    needUpdate: [] as any[],
    observer: {observe: vi.fn(), unobserve: vi.fn()},
    sendFlights: {getFlight: (): undefined => undefined},
    getRenderReadMaxId: () => Promise.resolve(Number.MAX_SAFE_INTEGER),
    log: makeChatLogMock()
  };
}

export {makeMessageBubble} from '@/tests/helpers/messageBubble';

export async function loadChatBubbles() {
  stubBrowserGlobals();

  const bubbles = await import('@components/chat/bubbles');
  const bubbleGroups = await import('@components/chat/bubbleGroups');
  return {bubbles, BubbleGroups: bubbleGroups.default};
}

type ChatBubblesClass = typeof import('@components/chat/bubbles').default;

/** The scroll container of a plain chat's bubbles, their own listeners on it, in the page. */
export async function mountChatBubbles(chat: Record<string, any> = {}) {
  const {container} = constructChatBubbles((await loadChatBubbles()).bubbles.default, {
    type: ChatType.Chat,
    peerId: 100,
    container: document.createElement('div'),
    log: makeChatLogMock(),
    ...chat
  }).scrollable;
  document.body.append(container);
  return container;
}

export function anything(): any {
  return new Proxy(function() {}, {
    get: (target, key) => {
      if(key === 'then') return undefined;
      if(key === Symbol.toPrimitive) return () => 0;
      if(key === Symbol.iterator) return function*() {};
      return anything();
    },
    apply: () => anything(),
    construct: () => anything()
  });
}

export function orAnything<T extends object>(target: T): T {
  return new Proxy(target, {get: (target, key, receiver) => key in target ? Reflect.get(target, key, receiver) : anything()});
}

export function constructChatBubbles(ChatBubbles: ChatBubblesClass, chat: Record<string, any>) {
  const managers = new Proxy({}, {get: () => new Proxy({}, {get: () => () => new Promise(() => {})})});
  return new ChatBubbles(orAnything(chat) as any, managers as any);
}

/** Its bubbles with what they do on the app's events */
export function constructListeningChatBubbles(ChatBubbles: ChatBubblesClass, chat: Record<string, any>) {
  const {addEventListener} = moduleMocks.rootScope;
  addEventListener.mockReset();
  const bubbles: any = constructChatBubbles(ChatBubbles, chat);
  bubbles.constructPeerHelpers();
  const listeners: Record<string, (...args: any[]) => any> = {};
  for(const [name, callback] of addEventListener.mock.calls as [string, any][]) {
    listeners[name] = callback;
  }

  return {bubbles, listeners};
}

export function makeRenderMessageHarness(ChatBubbles: ChatBubblesClass, chat: any, fields: Record<string, any> = {}) {
  return Object.assign(Object.create(ChatBubbles.prototype), {chat, ...makeRenderState(), ...fields});
}

export function makeHiddenLinksRefreshHarness(ChatBubbles: ChatBubblesClass, options: {
  message: any,
  bubble: HTMLElement,
  peerSettings: any,
  fields?: Record<string, any>
}) {
  const {message, bubble} = options;
  const safeRenderMessage = vi.fn(() => new Promise(() => {}));
  const harness = Object.assign(Object.create(ChatBubbles.prototype), {
    peerSettings: options.peerSettings,
    bubblesToReplace: new Map(),
    hiddenLinksPendingBubbles: new Set<HTMLElement>(),
    solidMessageBodies: new Map(),
    bubbleGroups: {getItemByBubble: () => ({message})},
    chat: {peerId: message.peerId, getMessageByPeer: () => message},
    getRenderedHistory: () => [makeFullMid(message)],
    getBubble: () => bubble,
    shouldForceHideNonContactLinks: () => false,
    safeRenderMessage,
    ...options.fields
  });
  return {harness, safeRenderMessage: harness.safeRenderMessage as Mock};
}

export function useMockAppMediaViewer() {
  const openMedia = vi.fn();
  const setSearchContext = vi.fn();
  let prevAppMediaViewer: typeof hotReloadGuard.AppMediaViewer;

  beforeAll(() => {
    prevAppMediaViewer = hotReloadGuard.AppMediaViewer;
    registerHotReloadGuard({AppMediaViewer: class {
      setSearchContext = setSearchContext.mockReturnValue(this);
      openMedia = openMedia;
    } as any});
  });

  afterAll(() => {
    hotReloadGuard.AppMediaViewer = prevAppMediaViewer;
  });

  return {openMedia, setSearchContext};
}
