/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {MessagesSponsoredMessages} from '@layer';

export default function makeSponsoredHarness(
  ChatBubbles: {prototype: object},
  peerId: PeerId,
  ads: MessagesSponsoredMessages,
  overrides: Record<string, any> = {}
) {
  return Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {peerId},
    log: {bindPrefix: () => vi.fn()},
    managers: {appMessagesManager: {getSponsoredMessage: vi.fn(async() => ads)}},
    sponsoredMessagesMids: [],
    sponsoredMessages: [],
    sponsoredMessagesAvailable: [],
    sponsoredMessageEvery: 0,
    messagesSinceLastSponsored: 0,
    sponsoredAfterMids: new Map(),
    sponsoredMessagesLoaded: false,
    liveSponsoredMessages: new WeakSet(),
    scrollable: {loadedAll: {bottom: true}},
    getMiddleware: (check?: () => boolean) => () => !check || check(),
    ...overrides
  });
}
