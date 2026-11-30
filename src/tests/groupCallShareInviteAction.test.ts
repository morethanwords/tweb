/*
 * "Share Invite Link" in a video chat's settings, by the call's chat — tdesktop's
 * calls_group_settings.cpp: the call's own links only in a public chat whose current call is the
 * one shown; a public supergroup's t.me link otherwise; a basic group's or private supergroup's
 * invite link, made on the click only for someone with the right to make invite links (an admin's
 * `invite_users`, not a member's); nothing in a private channel or a public channel with another call.
 */
import {describe, expect, it} from 'vitest';
import type {Chat, ChatFull} from '@layer';
import {decideGroupCallShareInvite} from '@components/call/shareInviteAction';
import hasRights from '@appManagers/utils/chats/hasRights';

const CALL_ID = '777';
const INVITE = 'https://t.me/+existing';

function channel(kind: 'broadcast' | 'megagroup', username?: string) {
  return {
    _: 'channel',
    id: 5,
    title: 'Chat',
    pFlags: kind === 'broadcast' ? {broadcast: true} : {megagroup: true},
    username,
    usernames: undefined
  } as unknown as Chat;
}

const basicGroup = {_: 'chat', id: 6, title: 'Group', pFlags: {}} as unknown as Chat;

function full(options: {callId?: string, invite?: boolean} = {}) {
  return {
    _: 'channelFull',
    call: options.callId ? {_: 'inputGroupCall', id: options.callId, access_hash: '1'} : undefined,
    exported_invite: options.invite ? {_: 'chatInviteExported', link: INVITE, pFlags: {}} : undefined
  } as unknown as ChatFull;
}

const decide = (chat: Chat, chatFull: ChatFull, canCreateInvite = false) =>
  decideGroupCallShareInvite({chat, chatFull, callId: CALL_ID, canCreateInvite});

describe('decideGroupCallShareInvite', () => {
  it('shares the call\'s own links in a public channel whose current call is this one', () => {
    expect(decide(channel('broadcast', 'news'), full({callId: CALL_ID}))).toEqual({kind: 'call'});
  });

  it('shares the call\'s own links in a public supergroup whose current call is this one', () => {
    expect(decide(channel('megagroup', 'talk'), full({callId: CALL_ID, invite: true}), true)).toEqual({kind: 'call'});
  });

  it('copies a public supergroup\'s t.me link when its current call is another one', () => {
    expect(decide(channel('megagroup', 'talk'), full({callId: '888'}))).toEqual({kind: 'copy', link: 'https://t.me/talk'});
  });

  it('copies a public supergroup\'s t.me link when it has no current call', () => {
    expect(decide(channel('megagroup', 'talk'), full())).toEqual({kind: 'copy', link: 'https://t.me/talk'});
  });

  it('reads the active username of a chat with several', () => {
    const chat = {
      ...channel('megagroup'),
      usernames: [
        {_: 'username', username: 'old', pFlags: {}},
        {_: 'username', username: 'talk', pFlags: {active: true}}
      ]
    } as unknown as Chat;
    expect(decide(chat, full())).toEqual({kind: 'copy', link: 'https://t.me/talk'});
  });

  it('shows nothing in a public channel whose current call is another one', () => {
    expect(decide(channel('broadcast', 'news'), full({callId: '888'}), true)).toBeUndefined();
  });

  it('shows nothing in a private channel, even with its own invite link', () => {
    expect(decide(channel('broadcast'), full({callId: CALL_ID, invite: true}), true)).toBeUndefined();
  });

  it('copies a private supergroup\'s existing invite link, with or without the right to make one', () => {
    expect(decide(channel('megagroup'), full({callId: CALL_ID, invite: true}))).toEqual({kind: 'copy', link: INVITE});
    expect(decide(channel('megagroup'), full({callId: CALL_ID, invite: true}), true)).toEqual({kind: 'copy', link: INVITE});
  });

  it('makes a private supergroup\'s invite link on the click for someone with invite_links', () => {
    expect(decide(channel('megagroup'), full({callId: CALL_ID}), true)).toEqual({kind: 'createInvite'});
  });

  it('shows nothing in a private supergroup without a link to someone who may only add members', () => {
    // * `invite_users` alone (a member's default right) is not `invite_links`: the caller passes false
    expect(decide(channel('megagroup'), full({callId: CALL_ID}), false)).toBeUndefined();
  });

  it('copies a basic group\'s invite link, or makes it for someone who may', () => {
    expect(decide(basicGroup, full({callId: CALL_ID, invite: true}))).toEqual({kind: 'copy', link: INVITE});
    expect(decide(basicGroup, full({callId: CALL_ID}), true)).toEqual({kind: 'createInvite'});
    expect(decide(basicGroup, full({callId: CALL_ID}), false)).toBeUndefined();
  });

  it('waits for the full chat', () => {
    expect(decide(channel('broadcast', 'news'), undefined, true)).toBeUndefined();
  });

  // * the settings popup asks hasRights for `invite_links` — what that means for each kind of member
  it('lets the creator and an admin who invites make the link, not a member who may add people', () => {
    const group = (extra: object) => ({...channel('megagroup'), ...extra}) as Chat.channel;
    expect(hasRights(group({pFlags: {megagroup: true, creator: true}}), 'invite_links')).toBe(true);
    expect(hasRights(group({admin_rights: {_: 'chatAdminRights', pFlags: {invite_users: true}}}), 'invite_links')).toBe(true);
    const member = group({default_banned_rights: {_: 'chatBannedRights', until_date: 0, pFlags: {}}});
    expect(hasRights(member, 'invite_users')).toBe(true);
    expect(hasRights(member, 'invite_links')).toBe(false);
  });
});
