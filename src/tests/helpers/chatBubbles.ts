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

import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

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

/** The chat's log, as a hand-built harness of `ChatBubbles` hands it: a call, its levels and its prefixed copies */
export function makeChatLogMock() {
  return Object.assign(vi.fn(), {error: vi.fn(), warn: vi.fn(), bindPrefix: () => vi.fn()});
}

export {makeMessageBubble} from '@/tests/helpers/messageBubble';

export async function loadChatBubbles() {
  stubBrowserGlobals();

  const bubbles = await import('@components/chat/bubbles');
  const bubbleGroups = await import('@components/chat/bubbleGroups');
  return {bubbles, BubbleGroups: bubbleGroups.default};
}
