// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {Chat, ChatAdminRights} from '@layer';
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

function openForNewAdmin(
  options: Parameters<typeof makeSupergroup>[0],
  chat: Chat.chat | Chat.channel = makeSupergroup(options),
  existing?: ChatAdminRights
) {
  return new ChatAdministratorRights({
    rights: existing,
    chatId: chat.id as ChatId,
    chat,
    canEdit: true,
    listenerSetter: new ListenerSetter(),
    appendTo: document.body
  });
}

afterEach(() => document.body.replaceChildren());

const STORY_RIGHTS = ['post_stories', 'edit_stories', 'delete_stories'];
const given = (rights: ChatAdminRights) => Object.keys(rights.pFlags);

test.each([
  [{invite_users: true}, 'GroupAddMembers'],
  [{}, 'EditAdminAddUsersViaLink']
] as const)('names the invitation right according to the group restrictions %o', (defaultBanned, title) => {
  const form = openForNewAdmin({creator: true, defaultBanned});
  expect(form.fields.find(({flags}) => flags[0] === 'invite_users')?.text).toBe(title);
  expect(form.takeOut().pFlags.invite_users).toBe(true);
});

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

describe('the rights to stories in a group', () => {
  const shown = (form: ReturnType<typeof openForNewAdmin>) => form.fields.map(({flags}) => flags[0]).filter((flag) => STORY_RIGHTS.includes(flag));

  test('are in the form, and offered to a new admin by who has them', () => {
    const form = openForNewAdmin({creator: true});
    expect(shown(form)).toEqual(STORY_RIGHTS);
    expect(given(form.takeOut())).toEqual(expect.arrayContaining(STORY_RIGHTS));
  });

  test('can be taken away', () => {
    const form = openForNewAdmin({creator: true}, undefined, {_: 'chatAdminRights', pFlags: {post_stories: true, delete_stories: true}});
    form.fields.find(({flags}) => flags[0] === 'post_stories')!.checkboxField!.checked = false;
    const flags = given(form.takeOut());
    expect(flags).toContain('delete_stories');
    expect(flags).not.toContain('post_stories');
  });

  test('are given with the switch of them all, except by an admin who has none', () => {
    const switchAll = (form: ReturnType<typeof openForNewAdmin>) => {
      form.fields.find(({text}) => text === 'AdminRights.ManageStories')!.checkboxField!.label.querySelector<HTMLElement>('.checkbox-toggle')!.click();
      return given(form.takeOut()).filter((flag) => STORY_RIGHTS.includes(flag));
    };

    const none: ChatAdminRights = {_: 'chatAdminRights', pFlags: {}};
    expect(switchAll(openForNewAdmin({creator: true}, undefined, none))).toEqual(STORY_RIGHTS);
    expect(switchAll(openForNewAdmin({admin: {add_admins: true}}))).toEqual([]);
  });

  test('an admin with all of them is left as they were when nothing is changed', () => {
    const rights: ChatAdminRights = {_: 'chatAdminRights', pFlags: {other: true, post_stories: true, edit_stories: true, delete_stories: true}};
    expect(openForNewAdmin({creator: true}, undefined, rights).takeOut()).toEqual(rights);
  });

  test('are not in the form of a basic group', () => {
    expect(shown(openForNewAdmin({}, {...makeSupergroup({creator: true}), _: 'chat', pFlags: {creator: true}} as Chat.chat))).toEqual([]);
  });
});
