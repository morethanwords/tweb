// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {Chat, ChatBannedRights, ChannelParticipant} from '@layer';
import ListenerSetter from '@helpers/listenerSetter';
import {BANNED_RIGHTS_UNTIL_FOREVER} from '@appManagers/constants';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {bannedRights} from '@/tests/helpers/bannedRights';
import {makeSupergroup} from '@/tests/helpers/supergroup';

const mocks = vi.hoisted(() => ({chat: undefined as Chat.channel | undefined, forum: false}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: () => mocks.chat, isForum: () => mocks.forum}}));

let ChatPermissions: typeof import('@components/sidebarRight/tabs/groupPermissions/sharedPermissions')['ChatPermissions'];
// * the module's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  ChatPermissions = (await import('@components/sidebarRight/tabs/groupPermissions/sharedPermissions')).ChatPermissions;
}, 60_000);

afterEach(() => {
  mocks.forum = false;
  document.body.replaceChildren();
});

const UNTIL = 1900000000;
type Flag = keyof ChatBannedRights['pFlags'];
const flagsSet = (flags: Flag[]) => Object.fromEntries(flags.map((flag) => [flag, true]));

function open({defaults = [], member}: {
  defaults?: Flag[],
  member?: Flag[]
}) {
  const chat = mocks.chat = makeSupergroup({admin: {ban_users: true, change_info: true}, defaultBanned: flagsSet(defaults)});

  const participant = member && {
    _: 'channelParticipantBanned',
    pFlags: {},
    peer: {_: 'peerUser', user_id: 7},
    kicked_by: 2,
    date: 0,
    banned_rights: bannedRights(flagsSet(member), UNTIL)
  } as ChannelParticipant.channelParticipantBanned;

  const appendTo = document.body.appendChild(document.createElement('div'));
  const permissions = new ChatPermissions({
    chatId: chat.id as ChatId,
    listenerSetter: new ListenerSetter(),
    appendTo,
    participant,
    forChat: !member
  }, undefined as any);

  return {permissions, appendTo};
}

const flagsOf = (rights: ChatBannedRights) => Object.keys(rights.pFlags).filter((flag) => (rights.pFlags as any)[flag]).sort();

describe('a group\'s permissions, saved', () => {
  test('keep the group\'s restrictions that have no box', () => {
    const {permissions} = open({defaults: ['send_games', 'send_inline', 'send_reactions', 'send_polls']});
    expect(flagsOf(permissions.takeOut())).toEqual(['send_games', 'send_inline', 'send_polls', 'send_reactions']);
  });

  test('keep a member\'s restrictions that have no box, with the time changed', () => {
    const {permissions} = open({member: ['send_games', 'send_inline', 'send_reactions', 'send_plain']});
    permissions.setUntilDate(BANNED_RIGHTS_UNTIL_FOREVER);

    const rights = permissions.takeOut();
    expect(flagsOf(rights)).toEqual(['send_games', 'send_inline', 'send_plain', 'send_reactions']);
    expect(rights.until_date).toBe(BANNED_RIGHTS_UNTIL_FOREVER);
  });

  test('change what a box stands for, and only that', () => {
    const {permissions, appendTo} = open({defaults: ['send_reactions', 'send_polls']});
    const box = (checked: boolean) => Array.from(appendTo.querySelectorAll<HTMLInputElement>('input[type=checkbox]'))
    .find((input) => input.checked === checked);
    const plain = box(true)!;
    plain.checked = false;
    plain.dispatchEvent(new Event('change'));

    expect(flagsOf(permissions.takeOut())).toEqual(expect.arrayContaining(['send_reactions', 'send_plain']));
  });

  test('keep GIFs forbidden when only they were', () => {
    const {permissions} = open({defaults: ['send_gifs']});
    expect(flagsOf(permissions.takeOut())).toEqual(expect.arrayContaining(['send_gifs']));
  });

  test('the media switch changes member permissions without lifting group bans', () => {
    const {permissions, appendTo} = open({defaults: ['send_polls'], member: ['send_photos', 'send_plain', 'embed_links']});
    const toggle = appendTo.querySelector<HTMLInputElement>('.accordion-toggler input')!;

    expect(toggle.checked).toBe(true);
    toggle.click();
    expect(toggle.checked).toBe(false);
    expect(flagsOf(permissions.takeOut())).toEqual(expect.arrayContaining(['send_photos', 'send_videos', 'send_polls', 'embed_links']));

    toggle.click();
    expect(toggle.checked).toBe(true);
    expect(flagsOf(permissions.takeOut())).toEqual(['send_polls']);
    expect(appendTo.querySelector('.accordion-counter')!.textContent).toBe('8/9');
  });

  test('turning off text also clears the media switch if only link previews were enabled', () => {
    const {permissions, appendTo} = open({});
    const toggle = appendTo.querySelector<HTMLInputElement>('.accordion-toggler input')!;
    toggle.click();
    const field = (name: Flag) => permissions.fields.find(({flags}) => flags[0] === name)!.checkboxField!;
    field('embed_links').input.click();
    expect(toggle.checked).toBe(true);
    field('send_plain').input.click();
    expect(toggle.checked).toBe(false);
    expect(appendTo.querySelector('.accordion-counter')!.textContent).toBe('0/9');
  });

  test('never send the old flag that stood for every kind of message', () => {
    const {permissions} = open({defaults: ['send_messages', 'send_plain']});
    expect(flagsOf(permissions.takeOut())).not.toContain('send_messages');
  });
});

test('each thing a member may not do in a group with topics has a text of its own', () => {
  mocks.forum = true;
  const texts = open({}).permissions.fields.map((field) => field.exceptionText);
  expect(texts).toContain('UserRestrictionsNoCreateTopics');
  expect(new Set(texts).size).toBe(texts.length);
});
