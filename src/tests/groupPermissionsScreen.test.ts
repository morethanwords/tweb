// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {toastNew} from '@/tests/mocks/toastSpy';
import type {ChannelParticipant, Chat, ChatParticipant} from '@layer';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import pause from '@helpers/schedulers/pause';
import {bannedRights} from '@/tests/helpers/bannedRights';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';

const GROUP_ID = 5 as ChatId;
const SUPERGROUP_ID = 9 as ChatId;
const MY_ID = 1 as UserId;
const MEMBER_ID = 7 as UserId;

const {apiManagerProxy, showPickUserPopup, confirmationPopup, openUserPermissionsTab} = vi.hoisted(() => ({
  apiManagerProxy: {getChat: vi.fn(), isForum: () => false},
  showPickUserPopup: vi.fn(),
  confirmationPopup: vi.fn(),
  openUserPermissionsTab: vi.fn()
}));
vi.mock('@lib/apiManagerProxy', () => ({default: apiManagerProxy}));
vi.mock('@components/popups/pickUser', () => ({default: showPickUserPopup}));
vi.mock('@components/confirmationPopup', () => ({default: confirmationPopup}));

let GroupPermissions: typeof import('@components/sidebarRight/tabs/groupPermissions/groupPermissions')['default'];
let renderSolidJSTab: typeof import('@components/solidJsTabs/scaffoldSolidJSTab')['renderSolidJSTab'];
let simulateClickEvent: typeof import('@helpers/dom/clickEvent')['simulateClickEvent'];
let rootScope: typeof import('@lib/rootScope')['default'];
// the tab's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  GroupPermissions = (await import('@components/sidebarRight/tabs/groupPermissions/groupPermissions')).default;
  ({renderSolidJSTab} = await import('@components/solidJsTabs/scaffoldSolidJSTab'));
  ({simulateClickEvent} = await import('@helpers/dom/clickEvent'));
  rootScope = (await import('@lib/rootScope')).default;
  rootScope.myId = MY_ID.toPeerId(false);
  (await import('@lib/solidjs/hotReloadGuardProvider')).registerHotReloadGuard({
    tabs: {openUserPermissionsTab},
    appDialogsManager: {
      createChatList: () => document.createElement('ul'),
      addDialogNew: ({peerId, container, append}: {peerId: PeerId, container: HTMLElement, append: boolean}) => {
        const listEl = document.createElement('li');
        listEl.dataset.peerId = '' + peerId;
        container[append ? 'append' : 'prepend'](listEl);
        return {dom: {listEl, lastMessageSpan: document.createElement('span')}};
      }
    }
  } as any);
}, 60_000);

const restricted: ChannelParticipant.channelParticipantBanned = {
  _: 'channelParticipantBanned',
  pFlags: {},
  peer: {_: 'peerUser', user_id: MEMBER_ID},
  kicked_by: MY_ID,
  date: 0,
  banned_rights: bannedRights({send_polls: true})
};

let dispose: VoidFunction;
let tab: any;
afterEach(() => {
  dispose?.();
  tab?.listenerSetter.removeAll();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

/** The screen of a basic group, or of a supergroup for one who does not own it: in a basic group only the owner makes exceptions */
async function open(options: {creator?: boolean, participant?: ChatParticipant | ChannelParticipant} = {}) {
  const chat = {
    _: options.creator === false ? 'channel' : 'chat',
    id: GROUP_ID,
    title: 'Group',
    pFlags: {creator: options.creator ?? true},
    default_banned_rights: bannedRights({})
  } as Chat.chat | Chat.channel;
  apiManagerProxy.getChat.mockReturnValue(chat);

  const answer = deferred<any>();
  const editChatDefaultBannedRights = vi.fn(async(_chatId: ChatId, _rights: unknown) => {});
  const getChannelParticipants = vi.fn((_options: {id: ChatId}) => answer.promise);
  const content = document.body.appendChild(document.createElement('div'));
  tab = {
    payload: {chatId: GROUP_ID},
    managers: {
      appChatsManager: {
        editChatDefaultBannedRights,
        getChat: async() => chat,
        isChannel: async() => false
      },
      appProfileManager: {
        getChatFull: async() => ({_: 'chatFull', id: GROUP_ID, pFlags: {}}),
        getParticipant: async() => options.participant,
        getChannelParticipants
      }
    },
    container: document.createElement('div'),
    header: document.body.appendChild(document.createElement('div')),
    content,
    scrollable: {checkForTriggers: () => {}},
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    slider: {},
    close: vi.fn()
  };

  const rendered = renderSolidJSTab(GroupPermissions, tab, content);
  dispose = rendered.dispose;
  await rendered.ready;

  return {
    content,
    editChatDefaultBannedRights,
    getChannelParticipants,
    answerWith: async(participants: ChannelParticipant[]) => {
      answer.resolve({participants, count: participants.length});
      await pause(0);
    }
  };
}

/** The screen of a basic group, which a restriction then turned into a supergroup */
async function openAndMigrate() {
  const screen = await open();
  rootScope.dispatchEventSingle('dialog_migrate', {
    migrateFrom: GROUP_ID.toPeerId(true),
    migrateTo: SUPERGROUP_ID.toPeerId(true)
  });

  return {
    ...screen,
    update: () => rootScope.dispatchEventSingle('chat_participant', {
      _: 'updateChannelParticipant',
      pFlags: {},
      channel_id: SUPERGROUP_ID,
      user_id: MEMBER_ID,
      actor_id: MY_ID,
      date: 0,
      qts: 0,
      new_participant: restricted
    }),
    rows: () => screen.content.querySelectorAll('li').length
  };
}

describe('a group\'s permissions screen, after the group became a supergroup', () => {
  test('saves the permissions of the supergroup and lists its exceptions', async() => {
    const {content, editChatDefaultBannedRights, getChannelParticipants} = await openAndMigrate();
    expect(getChannelParticipants).toHaveBeenCalledWith(expect.objectContaining({id: SUPERGROUP_ID}));

    const box = content.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change'));
    simulateClickEvent(tab.header.querySelector('button'));

    await vi.waitFor(() => expect(editChatDefaultBannedRights).toHaveBeenCalled());
    expect(editChatDefaultBannedRights.mock.calls[0][0]).toBe(SUPERGROUP_ID);
  });

  test.each([
    ['before', async({update, answerWith}: Awaited<ReturnType<typeof openAndMigrate>>) => {
      update();
      await answerWith([restricted]);
    }],
    ['after', async({update, answerWith}: Awaited<ReturnType<typeof openAndMigrate>>) => {
      await answerWith([restricted]);
      update();
    }]
  ])('shows the restricted member once, with the update %s the list', async(_, arrive) => {
    const screen = await openAndMigrate();
    await arrive(screen);
    expect(screen.rows()).toBe(1);
  });
});

describe('an exception added for an admin', () => {
  const admin = (inviter_id: UserId): ChatParticipant.chatParticipantAdmin => ({
    _: 'chatParticipantAdmin',
    user_id: MEMBER_ID,
    inviter_id,
    date: 0
  });

  const pick = async(options: Parameters<typeof open>[0]) => {
    const {content} = await open(options);
    // no language pack here: a row's title is its key
    Array.from(content.querySelectorAll<HTMLElement>('.row'))
    .find((row) => row.querySelector('.row-title')?.textContent === 'ChannelAddException')!
    .click();
    showPickUserPopup.mock.calls[0][0].onSelect([{peerId: MEMBER_ID.toPeerId(false)}]);
  };

  test('is asked about first, for they stop being one', async() => {
    const participant = admin(MY_ID);
    const answer = deferred();
    confirmationPopup.mockReturnValue(answer.promise);
    await pick({participant});

    await vi.waitFor(() => expect(confirmationPopup).toHaveBeenCalledOnce());
    expect(openUserPermissionsTab).not.toHaveBeenCalled();

    answer.resolve();
    await vi.waitFor(() => expect(openUserPermissionsTab).toHaveBeenCalledExactlyOnceWith(tab.slider, GROUP_ID, participant));
  });

  test('is dropped when the question is declined', async() => {
    confirmationPopup.mockRejectedValue(undefined);
    await pick({participant: admin(MY_ID)});
    await vi.waitFor(() => expect(confirmationPopup).toHaveBeenCalledOnce());
    await pause(0);
    expect(openUserPermissionsTab).not.toHaveBeenCalled();
  });

  test('is asked about for one promoted by an admin of mine, whom the server lets me edit', async() => {
    await pick({creator: false, participant: {
      _: 'channelParticipantAdmin',
      pFlags: {can_edit: true},
      user_id: MEMBER_ID,
      promoted_by: 2 as UserId,
      date: 0,
      admin_rights: {_: 'chatAdminRights', pFlags: {}}
    }});
    await vi.waitFor(() => expect(confirmationPopup).toHaveBeenCalledOnce());
    expect(toastNew).not.toHaveBeenCalled();
  });

  test.each<[string, ChatParticipant]>([
    ['the owner', {_: 'chatParticipantCreator', user_id: MEMBER_ID}],
    ['another admin\'s admin', admin(2 as UserId)]
  ])('is refused for %s', async(_, participant) => {
    await pick({creator: false, participant});
    await vi.waitFor(() => expect(toastNew).toHaveBeenCalledWith({langPackKey: 'AddBannedErrorAdmin'}));
    expect(confirmationPopup).not.toHaveBeenCalled();
    expect(openUserPermissionsTab).not.toHaveBeenCalled();
  });
});
