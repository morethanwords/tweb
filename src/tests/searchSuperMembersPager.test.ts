import {describe, it, expect, vi} from 'vitest';
import noop from '@helpers/noop';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

import '@helpers/peerIdPolyfill';

stubBrowserGlobals();
// * the app's modules ask the server for files while they load
globalThis.fetch = (() => new Promise(() => {})) as any;

const CHAT_ID = 777;
// * the page size of a tab whose list is built already
const PAGE = 200;

async function loadTwoPages(options: {renderedRows: number, offsetBefore: number}) {
  const {default: AppSearchSuper} = await import('@components/appSearchSuper');

  const itemsTab = document.createElement('div');
  const list = document.createElement('ul');
  for(let i = 0; i < options.renderedRows; ++i) list.append(document.createElement('li'));
  itemsTab.append(list);

  const getChannelParticipants = vi.fn();
  const participants = Array.from({length: PAGE}, (_, i) => ({_: 'channelParticipant', user_id: i + 1}));
  const self: any = {
    managers: {
      appChatsManager: {isChannel: async() => true},
      appProfileManager: {
        getChannelParticipants: getChannelParticipants.mockResolvedValue({count: 1000, participants})
      }
    },
    searchContext: {peerId: CHAT_ID.toPeerId(true)},
    // * alive while the page is answered, gone by the time its rows would be drawn: this test asks only where the next page starts
    middleware: {get: () => {
      let calls = 0;
      return () => ++calls === 1;
    }},
    membersList: {},
    loadMutex: Promise.resolve(),
    nextRates: {members: options.offsetBefore},
    loaded: {},
    counters: {},
    setCounter: noop
  };

  const proto = AppSearchSuper.prototype as any;
  await proto.loadMembers.call(self, {mediaTab: {type: 'members', itemsTab}});
  await proto.loadMembers.call(self, {mediaTab: {type: 'members', itemsTab}});
  return getChannelParticipants.mock.calls.map(([{offset}]) => offset);
}

describe('a channel members tab pages by what the server returned', () => {
  it('the next page starts after the participants already received, not after the rows drawn', async() => {
    // * 50 received before, then a page of 200 of which 198 were drawn (two deleted accounts are skipped)
    const offsets = await loadTwoPages({renderedRows: 198, offsetBefore: 50});
    expect(offsets).toEqual([50, 50 + PAGE]);
  }, 120000);
});
