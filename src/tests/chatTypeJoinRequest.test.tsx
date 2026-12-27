// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {toastNew} from '@/tests/mocks/toastSpy';
import type {Chat, ChatFull, Username} from '@layer';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import pause from '@helpers/schedulers/pause';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import simulateEvent from '@helpers/dom/dispatchEvent';
import rootScope from '@lib/rootScope';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const {mirroredChats, apiManagerProxy} = vi.hoisted(() => {
  const mirroredChats = {} as Record<string, Chat>;
  return {mirroredChats, apiManagerProxy: {getChat: (id: ChatId) => mirroredChats[id]}};
});
vi.mock('@lib/apiManagerProxy', () => ({default: apiManagerProxy}));

let ChatType: typeof import('@components/sidebarRight/tabs/chatType')['default'];
let renderSolidJSTab: typeof import('@components/solidJsTabs/scaffoldSolidJSTab')['renderSolidJSTab'];
// * the tab's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  ChatType = (await import('@components/sidebarRight/tabs/chatType')).default;
  ({renderSolidJSTab} = await import('@components/solidJsTabs/scaffoldSolidJSTab'));
  (await import('@lib/solidjs/hotReloadGuardProvider')).registerHotReloadGuard({apiManagerProxy} as any);
}, 60_000);

let dispose: VoidFunction;
afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  toastNew.mockClear();
});

const CHAT_ID = 300 as ChatId;

async function open(chat: Partial<Chat.channel>) {
  mirroredChats[CHAT_ID] = {
    _: 'channel',
    id: CHAT_ID,
    access_hash: '1',
    title: 'Group',
    date: 0,
    ...chat,
    pFlags: {megagroup: true, creator: true, ...chat.pFlags}
  } as Chat.channel;

  const chatFull = {
    _: 'channelFull',
    id: CHAT_ID,
    pFlags: {},
    about: '',
    exported_invite: {_: 'chatInviteExported', pFlags: {permanent: true}, link: 'https://t.me/+link', admin_id: 1, date: 0}
  } as ChatFull.channelFull;

  const appChatsManager = {
    isBroadcast: async() => false,
    toggleJoinRequest: vi.fn(),
    toggleJoinToSend: vi.fn(),
    checkUsername: vi.fn(async() => true),
    migrateChat: vi.fn(async(id: ChatId) => id),
    // * the refreshed chat is announced before the request is answered
    updateUsername: vi.fn(async(_: ChatId, username: string) => {
      updateChat({username});
      return true;
    }),
    makeChannelPrivate: vi.fn(async() => true)
  };

  const appProfileManager = {
    getCachedFullChat: async() => chatFull,
    toggleNoForwards: vi.fn()
  };

  const content = document.body.appendChild(document.createElement('div'));
  const tab = {
    payload: {chatId: CHAT_ID, chatFull},
    managers: {appChatsManager, appProfileManager},
    container: document.createElement('div'),
    title: document.createElement('div'),
    content,
    scrollable: content.appendChild(document.createElement('div')),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    close: vi.fn()
  };

  const rendered = renderSolidJSTab(ChatType, tab as any, document.createElement('div'));
  dispose = rendered.dispose;
  await rendered.ready;

  // * no language pack here: a row's title is its key
  const findRow = (title: string) => Array.from(content.querySelectorAll('.row'))
  .find((row) => row.querySelector('.row-title')?.textContent === title)!;
  const getSwitch = (title: string) => findRow(title).querySelector<HTMLInputElement>('input[type=checkbox]')!;
  const saveButton = content.querySelector<HTMLElement>('.btn-corner')!;
  const canSave = () => saveButton.classList.contains('is-visible');

  return {
    approvalShown: !findRow('ChannelSettingsJoinRequest').closest('.hide'),
    approvalOn: getSwitch('ChannelSettingsJoinRequest').checked,
    saveShown: canSave(),
    canSave,
    save: async() => {
      simulateClickEvent(saveButton);
      await vi.waitFor(() => expect(tab.close).toHaveBeenCalled());
    },
    choose: (type: 'private' | 'public') => content.querySelector<HTMLInputElement>(`input[type=radio][value=${type}]`)!.click(),
    typeLink: (username: string) => {
      const input = content.querySelector<HTMLInputElement>('input[name=group-public-link]')!;
      input.value = 't.me/' + username;
      simulateEvent(input, 'input');
    },
    getSwitch,
    appChatsManager,
    appProfileManager
  };
}

function updateChat(changes: Partial<Chat.channel>) {
  const chat = mirroredChats[CHAT_ID] as Chat.channel;
  mirroredChats[CHAT_ID] = {...chat, ...changes, pFlags: {...chat.pFlags, ...changes.pFlags}};
  rootScope.dispatchEventSingle('chat_update', CHAT_ID);
}

const ownUsername: Username = {_: 'username', pFlags: {editable: true, active: true}, username: 'mygroup'};
const giftUsername: Username = {_: 'username', pFlags: {active: true}, username: 'gift'};

describe('a group\'s type screen', () => {
  test('shows a public group\'s approval of new members on, with nothing to save', async() => {
    const shown = await open({username: 'publicgroup', pFlags: {join_request: true}});
    expect(shown).toMatchObject({approvalShown: true, approvalOn: true, saveShown: false});
    expect(shown.appChatsManager.toggleJoinRequest).not.toHaveBeenCalled();
  });

  test('shows a public group\'s approval off when it is off', async() => {
    const shown = await open({username: 'publicgroup'});
    expect(shown).toMatchObject({approvalShown: true, approvalOn: false, saveShown: false});
  });

  test('can be made private when public by a collectible username only', async() => {
    const shown = await open({usernames: [giftUsername]});
    expect(shown.canSave()).toBe(false);
    shown.choose('private');
    expect(shown.canSave()).toBe(true);
  });

  test('has no approval switch for a private group', async() => {
    const shown = await open({});
    expect(shown).toMatchObject({approvalShown: false, saveShown: false});
  });

  test('leaves the approval of a private group, turned on elsewhere, as it is', async() => {
    const shown = await open({pFlags: {join_request: true}});
    expect(shown).toMatchObject({approvalShown: false, saveShown: false});
  });

  test('saves the approval turned on together with making the group public', async() => {
    const shown = await open({});
    shown.choose('public');
    shown.typeLink('newgroup');
    await vi.waitFor(() => expect(shown.canSave()).toBe(true));
    shown.getSwitch('ChannelSettingsJoinRequest').click();
    await shown.save();
    expect(shown.appChatsManager.updateUsername).toHaveBeenCalledWith(CHAT_ID, 'newgroup');
    expect(shown.appChatsManager.toggleJoinRequest).toHaveBeenCalledExactlyOnceWith(CHAT_ID, true);
  });

  test('does not turn the approval on for a group left private', async() => {
    const shown = await open({});
    shown.choose('public');
    shown.getSwitch('ChannelSettingsJoinRequest').click();
    shown.choose('private');
    await shown.save();
    expect(shown.appChatsManager.toggleJoinRequest).not.toHaveBeenCalled();
  });

  test('keeps the approval just turned on when the chat is updated before it is saved', async() => {
    const shown = await open({username: 'publicgroup'});
    shown.getSwitch('ChannelSettingsJoinRequest').click();
    updateChat({title: 'Renamed'});
    expect(shown.getSwitch('ChannelSettingsJoinRequest').checked).toBe(true);
    await shown.save();
    expect(shown.appChatsManager.toggleJoinRequest).toHaveBeenCalledWith(CHAT_ID, true);
  });

  test('follows the approval another admin turned on when it was not touched here', async() => {
    const shown = await open({username: 'publicgroup'});
    updateChat({pFlags: {join_request: true}});
    expect(shown.getSwitch('ChannelSettingsJoinRequest').checked).toBe(true);
    expect(shown.canSave()).toBe(false);
  });

  test('puts the saving restriction back and says so when the server refuses it', async() => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const shown = await open({username: 'publicgroup'});
    shown.appProfileManager.toggleNoForwards.mockRejectedValue({type: 'CHAT_ADMIN_REQUIRED', code: 400});
    const input = shown.getSwitch('RestrictSavingContent');
    input.click();
    await pause(0);
    expect(shown.appProfileManager.toggleNoForwards).toHaveBeenCalledWith(CHAT_ID.toPeerId(true), true);
    expect(input.checked).toBe(false);
    expect(input.disabled).toBe(false);
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  test('leaves a basic group alone when it is put back to private after a link was typed', async() => {
    const shown = await open({_: 'chat'} as any);
    shown.choose('public');
    shown.typeLink('newgroup');
    await vi.waitFor(() => expect(shown.canSave()).toBe(true));
    shown.choose('private');
    expect(shown.canSave()).toBe(false);
    await shown.save();
    expect(shown.appChatsManager.migrateChat).not.toHaveBeenCalled();
  });

  test('can be put back to private once a collectible username was shown on it', async() => {
    const shown = await open({usernames: [{...giftUsername, pFlags: {}}]});
    shown.choose('public');
    expect(shown.canSave()).toBe(false);
    updateChat({usernames: [giftUsername]});
    shown.choose('private');
    expect(shown.canSave()).toBe(true);
  });

  test('drops the group\'s own link and keeps the collectible one', async() => {
    const shown = await open({usernames: [ownUsername, giftUsername]});
    shown.typeLink('');
    expect(shown.canSave()).toBe(true);
    await shown.save();
    expect(shown.appChatsManager.updateUsername).toHaveBeenCalledExactlyOnceWith(CHAT_ID, '');
    expect(shown.appChatsManager.makeChannelPrivate).not.toHaveBeenCalled();
  });

  test.each([
    ['the only one', [ownUsername]],
    ['the only one shown', [ownUsername, {...giftUsername, pFlags: {}}]]
  ])('does not drop the group\'s own link when it is %s', async(_, usernames) => {
    const shown = await open({usernames});
    shown.typeLink('');
    expect(shown.canSave()).toBe(false);
  });
});
