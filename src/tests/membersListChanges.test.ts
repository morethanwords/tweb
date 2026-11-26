import {describe, expect, it} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {ChannelParticipant, ChatParticipant, ChatParticipants, Update} from '@layer';
import {getChannelMembersListChange, getChatMembersListChange} from '@components/membersListChanges';
import {makeBannedParticipant} from '@/tests/helpers/participants';
import {bannedRights} from '@/tests/helpers/bannedRights';

// The profile's list of a group's members follows the group's changes while it is open.
// - Removing a member from it (its menu's "Remove from group", or the member's permissions) hands it the member as a
//   banned participant who has left: the row went and was drawn again at once, so the removed member stayed listed.
// - A basic group's full chat names every member; each of its updates (a member added, an admin named) drew every
//   member again and counted each one as a new one, so the header's "N members" grew by the whole group every time.

const CHAT_ID = 5;
const USER_ID = 7;
const PEER_ID = USER_ID.toPeerId(false);
const USER_PEER = {_: 'peerUser', user_id: USER_ID} as const;

const member: ChannelParticipant.channelParticipant = {_: 'channelParticipant', user_id: USER_ID, date: 1};
const removed = makeBannedParticipant(PEER_ID);
const restricted: ChannelParticipant.channelParticipantBanned = {
  ...removed,
  pFlags: {},
  banned_rights: bannedRights({send_media: true})
};
const left: ChannelParticipant.channelParticipantLeft = {_: 'channelParticipantLeft', peer: USER_PEER};

const update = (
  prev: ChannelParticipant | PeerId | undefined,
  next: ChannelParticipant | undefined
): Update.updateChannelParticipant => ({
  _: 'updateChannelParticipant',
  pFlags: {},
  channel_id: CHAT_ID,
  date: 1,
  actor_id: 1,
  user_id: USER_ID,
  prev_participant: prev as ChannelParticipant,
  new_participant: next,
  qts: 0
});

const drawn = (...peerIds: PeerId[]) => (peerId: PeerId) => peerIds.includes(peerId);

describe('a supergroup\'s list of members', () => {
  it('lets a member removed from it go for good', () => {
    // * the members list's menu names the member by id only
    expect(getChannelMembersListChange(update(PEER_ID, removed), drawn(PEER_ID))).toEqual({peerId: PEER_ID, remove: true, draw: undefined});
    expect(getChannelMembersListChange(update(member, removed), drawn(PEER_ID))).toEqual({peerId: PEER_ID, remove: true, draw: undefined});
  });

  it('lets a member who left go', () => {
    expect(getChannelMembersListChange(update(member, left), drawn(PEER_ID)).draw).toBeUndefined();
    expect(getChannelMembersListChange(update(member, undefined), drawn(PEER_ID))).toEqual({peerId: PEER_ID, remove: true, draw: undefined});
  });

  it('draws a restricted member again, as they are', () => {
    expect(getChannelMembersListChange(update(member, restricted), drawn(PEER_ID))).toEqual({peerId: PEER_ID, remove: true, draw: restricted});
  });

  it('draws one who has just come in, and leaves one further down to their page', () => {
    expect(getChannelMembersListChange(update(undefined, member), drawn())).toEqual({peerId: PEER_ID, remove: false, draw: member});
    expect(getChannelMembersListChange(update(member, restricted), drawn())).toEqual({peerId: PEER_ID, remove: false, draw: undefined});
  });

  it('draws one back who was removed or had left', () => {
    expect(getChannelMembersListChange(update(removed, member), drawn())).toEqual({peerId: PEER_ID, remove: false, draw: member});
    expect(getChannelMembersListChange(update(left, member), drawn())).toEqual({peerId: PEER_ID, remove: false, draw: member});
  });

  it('counts out a member not drawn yet who was removed', () => {
    expect(getChannelMembersListChange(update(member, removed), drawn())).toEqual({peerId: PEER_ID, remove: true, draw: undefined});
  });
});

describe('a basic group\'s list of members', () => {
  const participant = (userId: number): ChatParticipant.chatParticipant => ({_: 'chatParticipant', user_id: userId, inviter_id: 1, date: 1});
  const participants = (...userIds: number[]): ChatParticipants.chatParticipants => ({
    _: 'chatParticipants',
    chat_id: CHAT_ID,
    version: 1,
    participants: userIds.map(participant)
  });

  const drawnPeerIds = [7, 8].map((userId) => userId.toPeerId(false));

  it('counts the members the group has, not one more for each row drawn again', () => {
    const change = getChatMembersListChange(participants(7, 8, 9), drawnPeerIds);
    expect(change.count).toBe(3);
    expect(change.draw.map((participant) => participant.user_id)).toEqual([7, 8, 9]);
    expect(change.remove).toEqual([]);
  });

  it('drops whoever is no longer among them', () => {
    const change = getChatMembersListChange(participants(7), drawnPeerIds);
    expect(change.remove).toEqual([(8).toPeerId(false)]);
    expect(change.count).toBe(1);
  });

  it('changes nothing when the members are not given to me', () => {
    expect(getChatMembersListChange({_: 'chatParticipantsForbidden', chat_id: CHAT_ID}, [PEER_ID])).toBeUndefined();
  });
});
