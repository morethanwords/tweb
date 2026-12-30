// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appSearchSuperUi';
import {describe, it, expect, vi} from 'vitest';
import noop from '@helpers/noop';
import '@helpers/peerIdPolyfill';

const stub = vi.hoisted(() => () => ({default: {}}));
const {getCachedFullPeer, getChat} = vi.hoisted(() => ({getCachedFullPeer: vi.fn(), getChat: vi.fn()}));
vi.mock('@components/searchGroup', () => ({}));
vi.mock('@components/lazyLoadQueue', stub);
vi.mock('@components/searchWebPageRow', () => ({}));
vi.mock('@components/wrappers/webPageDescription', stub);
vi.mock('@components/wrappers/webPageTitle', stub);
vi.mock('@components/wrappers/sentTime', stub);
vi.mock('@lib/richTextProcessor/wrapRichText', stub);
vi.mock('@stores/fullPeers', () => ({getCachedFullPeer}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat}}));
vi.mock('@lib/rootScope', () => ({default: {addEventListener: () => {}}}));
vi.mock('@lib/langPack', () => ({default: {}, i18n: noop, join: noop}));

import AppSearchSuper from '@components/appSearchSuper';

const CHAT_ID = 777;
const PAGE = 200;

function membersTab(count: number, options?: {renderedRows: number, offsetBefore: number}) {
  const itemsTab = document.createElement('div');
  if(options) {
    const list = document.createElement('ul');
    for(let i = 0; i < options.renderedRows; ++i) list.append(document.createElement('li'));
    itemsTab.append(list);
  }

  const getChannelParticipants = vi.fn(async({limit}: {limit: number, offset?: number}) => ({
    count,
    participants: Array.from({length: Math.min(count, limit)}, (_, i) => ({_: 'channelParticipant', user_id: i + 1}))
  }));
  const onLengthChange = vi.fn();
  const self = Object.assign(Object.create(AppSearchSuper.prototype), {
    managers: {
      appChatsManager: {isChannel: async() => true},
      appProfileManager: {getChannelParticipants}
    },
    searchContext: {peerId: CHAT_ID.toPeerId(true)},
    middleware: {get: () => {
      let calls = 0;
      return () => ++calls === 1;
    }},
    membersList: options && {},
    loadMutex: Promise.resolve(),
    nextRates: {members: options?.offsetBefore},
    loaded: {},
    counters: {},
    onLengthChange
  });
  const load = () => self.loadMembers({mediaTab: {type: 'members', itemsTab}});
  return {self, getChannelParticipants, onLengthChange, load};
}

describe('a channel members tab pages by what the server returned', () => {
  it('the next page starts after the participants already received, not after the rows drawn', async() => {
    const {getChannelParticipants, load} = membersTab(1000, {renderedRows: 198, offsetBefore: 50});
    await load();
    await load();
    const offsets = getChannelParticipants.mock.calls.map(([{offset}]) => offset);
    expect(offsets).toEqual([50, 50 + PAGE]);
  });

  it('keeps a participant update when the next page arrives', async() => {
    const {self, load} = membersTab(1000, {renderedRows: 50, offsetBefore: 50});
    self.setCounter('members', 2501);
    await load();
    expect(self.counters.members).toBe(2501);
  });

  it.each([
    {pFlags: {participants_hidden: true}, available: 3},
    {pFlags: {can_view_participants: true}, available: 1000}
  ])('shows the group total when Recent.count is $available', async({pFlags, available}) => {
    getCachedFullPeer.mockReturnValueOnce({_: 'channelFull', pFlags, participants_count: 2500});
    const {load, onLengthChange} = membersTab(available);
    await load();
    expect(onLengthChange).toHaveBeenCalledWith('members', 2500);
  });

  it('uses the channel total when the full profile lacks it', async() => {
    getChat.mockReturnValueOnce({_: 'channel', participants_count: 2500});
    const {load, onLengthChange} = membersTab(3);
    await load();
    expect(onLengthChange).toHaveBeenCalledWith('members', 2500);
  });

  it('falls back to the available count when neither total is known', async() => {
    const {load, onLengthChange} = membersTab(42);
    await load();
    expect(onLengthChange).toHaveBeenCalledWith('members', 42);
  });
});

it('the groups in common are as many as the profile says, not as the first page has', async() => {
  getCachedFullPeer.mockReturnValueOnce({_: 'userFull', common_chats_count: 67});
  const onLengthChange = vi.fn();
  const self = Object.assign(Object.create(AppSearchSuper.prototype), {
    managers: {appUsersManager: {getCommonChats: async(_userId: UserId, limit: number) => ({_: 'messages.chats', chats: Array.from({length: limit}, (_, i) => ({id: 100 - i}))})}},
    searchContext: {peerId: CHAT_ID.toPeerId()},
    middleware: {get: () => {
      let calls = 0;
      return () => ++calls === 1;
    }},
    loadMutex: Promise.resolve(),
    nextRates: {},
    loaded: {},
    counters: {},
    onLengthChange
  });
  await self.loadMembers({mediaTab: {type: 'groups', itemsTab: document.createElement('div')}});
  expect(onLengthChange).toHaveBeenCalledWith('groups', 67);
});
