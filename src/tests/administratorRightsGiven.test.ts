// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {ChatAdminRights} from '@layer';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {makeSupergroup} from '@/tests/helpers/supergroup';

vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: vi.fn(), isForum: () => false}}));

let ChatAdministratorRights: typeof import('@components/sidebarRight/tabs/groupPermissions/sharedPermissions')['ChatAdministratorRights'];
// * the module's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  ({ChatAdministratorRights} = await import('@components/sidebarRight/tabs/groupPermissions/sharedPermissions'));
}, 60_000);

function openForNewAdmin(options: Parameters<typeof makeSupergroup>[0]) {
  const chat = makeSupergroup(options);
  return new ChatAdministratorRights({
    chatId: chat.id as ChatId,
    chat,
    canEdit: true,
    listenerSetter: new ListenerSetter(),
    appendTo: document.createElement('div')
  });
}

const given = (rights: ChatAdminRights) => Object.keys(rights.pFlags);

describe('the rights offered to a new admin of a group that forbids nothing', () => {
  test('are only those the admin giving them has', () => {
    const form = openForNewAdmin({admin: {add_admins: true, invite_users: true}});
    const flags = given(form.takeOut());
    expect(flags).toContain('invite_users');
    expect(flags).not.toContain('pin_messages');
    expect(flags).not.toContain('change_info');
    expect(form.fields.find(({flags}) => flags[0] === 'pin_messages')?.restrictionText).toBe('EditCantEditPermissions');
  });

  test('are any for the owner', () => {
    expect(given(openForNewAdmin({creator: true}).takeOut())).toEqual(expect.arrayContaining(['pin_messages', 'change_info', 'invite_users']));
  });
});
