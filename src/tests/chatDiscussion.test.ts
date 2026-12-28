// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {toastNew} from '@/tests/mocks/toastSpy';
import type {ChatAdminRights, ChatFull} from '@layer';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import pause from '@helpers/schedulers/pause';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {makeSupergroup} from '@/tests/helpers/supergroup';

const CHANNEL_ID = 100 as ChatId;
const GROUP_ID = 200 as ChatId;

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/confirmationPopup', () => ({default: async() => {}}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));

let ChatDiscussion: typeof import('@components/sidebarRight/tabs/chatDiscussion')['default'];
let renderSolidJSTab: typeof import('@components/solidJsTabs/scaffoldSolidJSTab')['renderSolidJSTab'];
let simulateClickEvent: typeof import('@helpers/dom/clickEvent')['simulateClickEvent'];
// the tab's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  ChatDiscussion = (await import('@components/sidebarRight/tabs/chatDiscussion')).default;
  ({renderSolidJSTab} = await import('@components/solidJsTabs/scaffoldSolidJSTab'));
  ({simulateClickEvent} = await import('@helpers/dom/clickEvent'));
  (await import('@lib/solidjs/hotReloadGuardProvider')).registerHotReloadGuard({
    lottieLoader: {
      loadAnimationFromURLManually: async() => async() => ({}),
      waitForFirstFrame: async() => {}
    },
    appDialogsManager: {
      createChatList: () => document.createElement('ul'),
      addDialogNew: ({peerId, container}: {peerId: PeerId, container: HTMLElement}) => {
        const row = container.appendChild(document.createElement('a'));
        row.classList.add('chatlist-chat');
        row.dataset.peerId = '' + peerId;
        return {dom: {lastMessageSpan: document.createElement('span')}};
      }
    }
  } as any);
}, 60_000);

let dispose: VoidFunction;
afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  toastNew.mockClear();
});

/** The screen of the channel, not linked to the group yet, or of the group linked to the channel */
async function open(of: 'channel' | 'group', admin: ChatAdminRights['pFlags']) {
  const isBroadcast = of === 'channel';
  const channel = {...makeSupergroup(isBroadcast ? {admin} : {}), id: CHANNEL_ID, pFlags: {broadcast: true}};
  const group = {...makeSupergroup(isBroadcast ? {} : {admin, defaultBanned: {pin_messages: true}}), id: GROUP_ID};
  const setDiscussionGroup = vi.fn(async(_id: ChatId, _groupId: ChatId) => {});
  const content = document.body.appendChild(document.createElement('div'));
  const tab = {
    payload: isBroadcast ? {chatId: CHANNEL_ID, linkedChatId: 0} : {chatId: GROUP_ID, linkedChatId: CHANNEL_ID},
    managers: {
      appChatsManager: {
        getGroupsForDiscussion: async() => [group],
        isBroadcast: async() => isBroadcast,
        getChat: async(id: ChatId) => id === CHANNEL_ID ? channel : group,
        isPublic: async() => false,
        setDiscussionGroup
      },
      appPeersManager: {isForum: async() => false},
      appProfileManager: {getChatFull: async() => ({_: 'channelFull', pFlags: {}}) as ChatFull.channelFull}
    },
    container: document.createElement('div'),
    title: document.createElement('div'),
    content,
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    close: vi.fn()
  };

  const rendered = renderSolidJSTab(ChatDiscussion, tab as any, content);
  dispose = rendered.dispose;
  await rendered.ready;

  const unlinkButton = content.querySelector<HTMLElement>('.danger')!;
  return {
    setDiscussionGroup,
    close: tab.close,
    canUnlink: () => !unlinkButton.closest('.hide'),
    unlink: () => unlinkButton.click(),
    pickGroup: async() => {
      simulateClickEvent(content.querySelector<HTMLElement>(`[data-peer-id="${GROUP_ID.toPeerId(true)}"]`)!);
      await pause(0);
    }
  };
}

describe('unlinking a group from its channel', () => {
  test('is asked in the group\'s own name and closes the screen', async() => {
    const screen = await open('group', {pin_messages: true});
    expect(screen.canUnlink()).toBe(true);
    screen.unlink();
    await vi.waitFor(() => expect(screen.close).toHaveBeenCalled());
    expect(screen.setDiscussionGroup).toHaveBeenCalledExactlyOnceWith(0, GROUP_ID);
    expect(toastNew).not.toHaveBeenCalled();
  });

  test('says so and stays on the screen when it is refused', async() => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const screen = await open('group', {pin_messages: true});
    screen.setDiscussionGroup.mockRejectedValue({type: 'CHAT_ADMIN_REQUIRED', code: 400});
    screen.unlink();
    await vi.waitFor(() => expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'}));
    await pause(0);
    expect(screen.close).not.toHaveBeenCalled();
  });

  test('is not offered to an admin who may not pin', async() => {
    const screen = await open('group', {ban_users: true});
    expect(screen.canUnlink()).toBe(false);
  });
});

describe('linking a group to a channel', () => {
  test('is for an admin who may change the channel\'s info', async() => {
    const screen = await open('channel', {change_info: true});
    await screen.pickGroup();
    expect(screen.setDiscussionGroup).toHaveBeenCalledExactlyOnceWith(CHANNEL_ID, GROUP_ID);
  });

  test('is not for one who may not', async() => {
    const screen = await open('channel', {post_messages: true});
    await screen.pickGroup();
    expect(screen.setDiscussionGroup).not.toHaveBeenCalled();
  });
});
