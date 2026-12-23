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
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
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
