// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  chat: undefined as any,
  full: undefined as any,
  tabs: {AppChatMembersTab: class {}}
}));

vi.mock('@environment/userAgent', async(importOriginal) => ({
  ...await importOriginal<typeof import('@environment/userAgent')>(),
  IS_MOBILE: false,
  IS_MOBILE_SAFARI: false
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: () => mocks.chat}}));
vi.mock('@stores/fullPeers', () => ({getCachedFullPeer: () => mocks.full}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {tabs: mocks.tabs}}));

import searchMembersButton from '@components/sidebarRight/tabs/searchMembersButton';

const CHAT_ID = 42 as ChatId;

function setup({canViewMembers = true, hidden = false}: {canViewMembers?: boolean, hidden?: boolean} = {}) {
  mocks.full = {_: 'channelFull', pFlags: hidden ? {participants_hidden: true} : {}};
  const container = document.createElement('div');
  const input = document.createElement('input');
  input.classList.add('selector-search-input');
  container.append(input);
  document.body.append(container);

  const membersTab = {container, shown: Promise.resolve(), open: vi.fn().mockResolvedValue(undefined)};
  const slider = {createTab: vi.fn(() => membersTab)};
  const button = searchMembersButton({
    peerId: CHAT_ID.toPeerId(true),
    slider,
    middlewareHelper: {get: () => () => true},
    searchSuper: {canViewMembers: () => Promise.resolve(canViewMembers)}
  } as any);

  return {button, input, membersTab, slider};
}

beforeEach(() => {
  document.body.replaceChildren();
  mocks.chat = {_: 'channel', id: CHAT_ID, pFlags: {megagroup: true}};
});

describe('Search Members in the profile of a group', () => {
  it('is there for a member who is not an admin', async() => {
    expect(await setup().button.verify!()).toBe(true);
  });

  it('does not wait for what the profile has not loaded', async() => {
    const {button} = setup();
    mocks.full = undefined;
    expect(await button.verify!()).toBe(true);
  });

  it('is not there where the members cannot be viewed', async() => {
    expect(await setup({canViewMembers: false}).button.verify!()).toBe(false);
  });

  it('is there for admins only once the members are hidden', async() => {
    const {button} = setup({hidden: true});
    expect(await button.verify!()).toBe(false);

    mocks.chat.admin_rights = {_: 'chatAdminRights', pFlags: {delete_messages: true}};
    expect(await button.verify!()).toBe(true);
  });

  it('opens the list of members of this group with its search field focused', async() => {
    const {button, input, membersTab, slider} = setup();
    await button.onClick!(new MouseEvent('click'));

    expect(slider.createTab).toHaveBeenCalledExactlyOnceWith(mocks.tabs.AppChatMembersTab);
    expect(membersTab.open).toHaveBeenCalledExactlyOnceWith(CHAT_ID);
    await vi.waitFor(() => expect(document.activeElement).toBe(input));
  });
});
