import '@helpers/peerIdPolyfill';
import type {ChannelParticipant, Chat, ChatParticipant} from '@layer';
import canEditAdmin from '@appManagers/utils/chats/canEditAdmin';
import {makeSupergroup} from '@/tests/helpers/supergroup';

const MY_ID = 1 as UserId;
const OTHER_ID = 99 as UserId;
const myPeerId = MY_ID.toPeerId(false);

const channelAdmin = (promotedBy: UserId, canEdit?: true): ChannelParticipant.channelParticipantAdmin => ({
  _: 'channelParticipantAdmin',
  user_id: 2,
  promoted_by: promotedBy,
  date: 0,
  admin_rights: {_: 'chatAdminRights', pFlags: {}},
  pFlags: {can_edit: canEdit}
});

const chatAdmin = (inviterId: UserId): ChatParticipant.chatParticipantAdmin => ({
  _: 'chatParticipantAdmin',
  user_id: 2,
  inviter_id: inviterId,
  date: 0
});

describe('which admins may be edited', () => {
  test('a supergroup\'s: those the server says, appointed by whomever', () => {
    const chat = makeSupergroup({admin: {add_admins: true}});
    expect(canEditAdmin(chat, channelAdmin(OTHER_ID, true), myPeerId)).toBe(true);
    expect(canEditAdmin(chat, channelAdmin(MY_ID), myPeerId)).toBe(false);
  });

  test('a basic group\'s: only by its owner, whoever has added them', () => {
    const chat = {_: 'chat', id: 5, pFlags: {}} as Chat.chat;
    expect(canEditAdmin(chat, chatAdmin(MY_ID), myPeerId)).toBe(false);
    expect(canEditAdmin({...chat, pFlags: {creator: true}}, chatAdmin(OTHER_ID), myPeerId)).toBe(true);
  });
});
