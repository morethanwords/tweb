import {beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import ListenerSetter from '@helpers/listenerSetter';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import '@helpers/peerIdPolyfill';
import rootScope from '@lib/rootScope';
import {ChatType} from '@components/chat/chatType';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({showDeleteMessagesPopup: vi.fn()}));

vi.mock('@components/popups/deleteMessages', () => ({default: mocks.showDeleteMessagesPopup}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

const MY_ID = 7 as PeerId;
const PROFILE_PEER_ID = -100 as PeerId;
const MIGRATED_FROM_PEER_ID = -50 as PeerId;

let SearchSelection: typeof import('@components/chat/selection').SearchSelection;

beforeAll(async() => {
  stubBrowserGlobals();
  ({SearchSelection} = await import('@components/chat/selection'));
});

// * A profile's Saved tab lists Saved Messages from it: Delete sent their ids to the profile's chat, deleting whatever
// * carried them there
describe('SearchSelection: Delete deletes in the chat the selected messages are in', () => {
  beforeEach(() => {
    mocks.showDeleteMessagesPopup.mockReset();
    rootScope.myId = MY_ID;
  });

  async function select(selected: [PeerId, number][]) {
    const searchSuper = {
      showSender: false,
      container: document.createElement('div'),
      tabsContainer: document.createElement('div'),
      navScrollableContainer: document.createElement('div'),
      searchContext: {peerId: PROFILE_PEER_ID}
    };
    const managers = {
      appMessagesManager: {
        cantForwardDeleteMids: vi.fn().mockResolvedValue({cantForward: false, cantDelete: false})
      }
    };
    const selection = new SearchSelection(searchSuper as any, managers as any, new ListenerSetter());
    selected.forEach(([peerId, mid]) => selection.toggleMid(peerId, mid));
    selection.toggleSelection(false, true);
    await vi.waitFor(() => expect(selection.selectionDeleteBtn).toBeTruthy());
    return selection;
  }

  it.each([
    ['Saved tab: Saved Messages', [[MY_ID, 5], [MY_ID, 3]], MY_ID, [3, 5]],
    ['other tabs: the profile\'s chat', [[PROFILE_PEER_ID, 9]], PROFILE_PEER_ID, [9]],
    ['a supergroup\'s and its old group\'s messages: the supergroup', [[PROFILE_PEER_ID, 9], [MIGRATED_FROM_PEER_ID, 4]], PROFILE_PEER_ID, [4, 9]]
  ] as [string, [PeerId, number][], PeerId, number[]][])('%s', async(_, selected, peerId, mids) => {
    const selection = await select(selected);
    simulateClickEvent(selection.selectionDeleteBtn);

    expect(mocks.showDeleteMessagesPopup).toHaveBeenCalledOnce();
    expect(mocks.showDeleteMessagesPopup.mock.calls[0].slice(0, 3)).toEqual([peerId, mids, ChatType.Chat]);
  });

  it('offers no Delete for Saved Messages and the profile\'s chat picked together', async() => {
    // A selection outlives switching tabs
    const selection = await select([[MY_ID, 5], [PROFILE_PEER_ID, 9]]);
    await vi.waitFor(() => expect(selection.selectionDeleteBtn.classList.contains('hide')).toBe(true));

    simulateClickEvent(selection.selectionDeleteBtn);
    expect(mocks.showDeleteMessagesPopup).not.toHaveBeenCalled();
  });
});
