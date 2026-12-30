// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {ChannelParticipant, Chat} from '@layer';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {bannedRights} from '@/tests/helpers/bannedRights';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const OPEN_ID = 9 as ChatId;
const OTHER_ID = 10 as ChatId;
const FORMER_ID = 5 as ChatId;
const MEMBER_ID = 7 as UserId;

const {apiManagerProxy, boostsSection} = vi.hoisted(() => ({
  apiManagerProxy: {getChat: vi.fn(), isForum: () => false},
  boostsSection: {change: undefined as unknown as (boosts?: number) => void}
}));
vi.mock('@lib/apiManagerProxy', () => ({default: apiManagerProxy}));
vi.mock('@components/sidebarRight/tabs/groupPermissions/chargeForMessasgesSection', () => ({
  default: () => ({element: document.createElement('div'), dispose: () => {}, promise: Promise.resolve()})
}));
vi.mock('@components/sidebarRight/tabs/groupPermissions/doNotRestrictBoostersSection', () => ({
  default: ({onChange}: {onChange: typeof boostsSection.change}) => {
    boostsSection.change = onChange;
    return {element: document.createElement('div'), dispose: () => {}};
  }
}));
vi.mock('@components/confirmationPopup', () => ({default: async() => {}}));

let GroupPermissions: typeof import('@components/sidebarRight/tabs/groupPermissions/groupPermissions')['default'];
let renderSolidJSTab: typeof import('@components/solidJsTabs/scaffoldSolidJSTab')['renderSolidJSTab'];
let rootScope: typeof import('@lib/rootScope')['default'];
// * the tab's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  GroupPermissions = (await import('@components/sidebarRight/tabs/groupPermissions/groupPermissions')).default;
  ({renderSolidJSTab} = await import('@components/solidJsTabs/scaffoldSolidJSTab'));
  rootScope = (await import('@lib/rootScope')).default;
  (await import('@lib/solidjs/hotReloadGuardProvider')).registerHotReloadGuard({
    appDialogsManager: {
      createChatList: () => document.createElement('ul'),
      addDialogNew: ({peerId, container}: {peerId: PeerId, container: HTMLElement}) => {
        const listEl = document.createElement('li');
        listEl.dataset.peerId = '' + peerId;
        container.append(listEl);
        return {dom: {listEl, lastMessageSpan: document.createElement('span')}};
      }
    }
  } as any);
}, 60_000);

const restricted: ChannelParticipant.channelParticipantBanned = {
  _: 'channelParticipantBanned',
  pFlags: {},
  peer: {_: 'peerUser', user_id: MEMBER_ID},
  kicked_by: 1,
  date: 0,
  banned_rights: bannedRights({send_polls: true})
};

async function open(chat: Partial<Chat.chat | Chat.channel> & {id: ChatId}, appChatsManager: Record<string, unknown> = {}) {
  const opened = {title: 'Group', default_banned_rights: bannedRights({}), ...chat} as Chat.chat;
  apiManagerProxy.getChat.mockReturnValue(opened);
  const content = document.body.appendChild(document.createElement('div'));
  const tab: any = {
    payload: {chatId: chat.id},
    managers: {
      apiManager: {getConfig: async() => ({chat_size_max: 200, megagroup_size_max: 200000})},
      appChatsManager: {getChat: async() => opened, isChannel: async() => opened._ !== 'chat', ...appChatsManager},
      appProfileManager: {
        getChatFull: async() => ({_: 'channelFull', id: chat.id, pFlags: {}}),
        getChannelParticipants: async() => ({participants: [], count: 0})
      }
    },
    container: document.createElement('div'),
    header: document.createElement('div'),
    content,
    scrollable: {checkForTriggers: () => {}},
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    slider: {},
    close: vi.fn()
  };

  const rendered = renderSolidJSTab(GroupPermissions, tab, content);
  onTestFinished(() => {
    rendered.dispose();
    tab.listenerSetter.removeAll();
    content.remove();
  });
  await rendered.ready;

  return {
    opened,
    tab,
    content,
    restrictIn: (channel_id: ChatId) => rootScope.dispatchEventSingle('chat_participant', {
      _: 'updateChannelParticipant',
      pFlags: {},
      channel_id,
      user_id: MEMBER_ID,
      actor_id: 1,
      date: 0,
      qts: 0,
      new_participant: restricted
    }),
    rows: () => content.querySelectorAll('li').length
  };
}

test('the permissions of a group list who is restricted in it, not in another one', async() => {
  const {restrictIn, rows} = await open({_: 'channel', id: OPEN_ID, pFlags: {megagroup: true, creator: true}});
  restrictIn(OTHER_ID);
  expect(rows()).toBe(0);
  restrictIn(OPEN_ID);
  expect(rows()).toBe(1);
});

test('a group that has become a supergroup while open takes the restrictions of that one', async() => {
  const {opened, restrictIn, rows} = await open({_: 'chat', id: FORMER_ID, pFlags: {creator: true}});
  opened.pFlags.deactivated = true;
  opened.migrated_to = {_: 'inputChannel', channel_id: OPEN_ID, access_hash: '1'};
  restrictIn(OPEN_ID);
  expect(rows()).toBe(1);
});

test('what was saved before a refusal is saved again when it is put back', async() => {
  const toggleSlowMode = vi.fn(async() => {});
  const setBoostsToUnblockRestrictions = vi.fn(async() => {
    throw {type: 'CHAT_ADMIN_REQUIRED'};
  });
  const {tab, content} = await open(
    {_: 'channel', id: OPEN_ID, pFlags: {megagroup: true, creator: true}},
    {toggleSlowMode, setBoostsToUnblockRestrictions}
  );
  // * closed with changes and told to save them
  const save = async() => {
    await vi.waitFor(() => expect(tab.header.lastElementChild.classList.contains('appear-zoom--active')).toBe(true));
    return tab.isConfirmationNeededOnClose();
  };
  const setSlowMode = (idx: number) => {
    const input = content.querySelector<HTMLInputElement>('.range-steps-selector input')!;
    input.value = '' + idx;
    input.dispatchEvent(new Event('input', {bubbles: true}));
  };

  setSlowMode(2);
  boostsSection.change(1);
  await expect(save()).rejects.toThrow();
  expect(setBoostsToUnblockRestrictions).toHaveBeenCalledOnce();
  expect(toggleSlowMode).toHaveBeenLastCalledWith(OPEN_ID, 10);
  expect(tab.close).not.toHaveBeenCalled();

  setSlowMode(0);
  boostsSection.change(undefined);
  await save();
  expect(toggleSlowMode).toHaveBeenLastCalledWith(OPEN_ID, 0);
  // * the slider that asked closes it
  expect(tab.close).not.toHaveBeenCalled();
});
