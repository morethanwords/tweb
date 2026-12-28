import type {Chat, ChatAdminRights, ChatBannedRights} from '@layer';
import {FOREVER, isChannelKey, isGroupKey, isUserKey, peerNumber, raise, toPeer, type Channel, type PeerKey, type World} from '../world.ts';
import {answerUpdates, defineMethods, readableChannel, withPeers, type MethodContext, type Params} from '../server.ts';
import {addMembers, assertAdmin, assertRight, keyOf, readGroup, removeMember, tellChannel} from './chats.ts';
import {resolveUser} from './users.ts';

type AdminRight = keyof ChatAdminRights['pFlags'];
export type BannedRight = keyof ChatBannedRights['pFlags'];

const DAY = 86400;
/** A ban shorter or longer than these is for good */
const MIN_BAN_TIME = 30, MAX_BAN_TIME = 366 * DAY;
const SLOWMODE_SECONDS = [0, 5, 10, 30, 60, 300, 900, 3600];
const MAX_RANK_LENGTH = 16;
const MAX_PARTICIPANTS_LIMIT = 200;

const flagsOf = <T extends string>(rights: {pFlags: {[right in T]?: true}}) => (Object.keys(rights.pFlags) as T[]).filter((right) => rights.pFlags[right]);

function isSame(a: ChatBannedRights | undefined, b: ChatBannedRights) {
  return (a ? flagsOf<BannedRight>(a) : []).sort().join() === flagsOf<BannedRight>(b).sort().join();
}

// * who is who

/** An admin is changed by the creator and by the one who has made them an admin */
function canEditAdmin(world: World, channel: Channel, userId: number, id: number) {
  return userId === channel.creatorId ||
    channel.members.get(id)?.promotedBy === userId && world.hasRight(userId, keyOf(channel), 'add_admins');
}

function renderMember({world, userId}: MethodContext, channel: Channel, id: number) {
  const ban = world.banOf(channel, id), member = channel.members.get(id);
  if(ban) {
    return {
      _: 'channelParticipantBanned', pFlags: member ? {} : {left: true}, peer: toPeer(`u${id}`), kicked_by: ban.kickedBy, date: ban.date,
      banned_rights: ban.rights, rank: member?.rank
    };
  }

  const {inviterId, date, admin, rank, promotedBy} = member!;
  const rights = () => (world.renderChat(id, keyOf(channel)) as Chat.channel).admin_rights;
  if(id === channel.creatorId) return {_: 'channelParticipantCreator', pFlags: {}, user_id: id, admin_rights: rights(), rank};
  const isSelf = id === userId;
  if(admin) {
    return {
      _: 'channelParticipantAdmin', pFlags: {...(canEditAdmin(world, channel, userId, id) && {can_edit: true}), ...(isSelf && {self: true})}, user_id: id,
      inviter_id: isSelf ? inviterId : undefined, promoted_by: promotedBy ?? channel.creatorId, date, admin_rights: rights(), rank
    };
  }
  return isSelf ?
    {_: 'channelParticipantSelf', pFlags: {}, user_id: id, inviter_id: inviterId, date, rank} :
    {_: 'channelParticipant', pFlags: {}, user_id: id, date, rank};
}

function getMembers(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const channel = readableChannel(context, params.channel), peer = keyOf(channel);
  const {_: kind, q = ''} = params.filter;
  const query = q.trim().toLowerCase();
  const isNamed = (id: number) => {
    const {firstName, lastName, username} = world.account(id);
    return [firstName, lastName, username].some((text) => text?.toLowerCase().startsWith(query));
  };
  const checks: {[filter: string]: (id: number) => boolean} = {
    channelParticipantsRecent: () => true,
    channelParticipantsAdmins: (id) => world.isAdmin(id, peer),
    channelParticipantsBots: (id) => !!world.account(id).bot,
    channelParticipantsSearch: isNamed,
    channelParticipantsMentions: isNamed,
    channelParticipantsContacts: (id) => world.account(userId).contacts.has(id) && isNamed(id),
    channelParticipantsKicked: (id) => world.isKicked(channel, id) && isNamed(id),
    channelParticipantsBanned: (id) => !!world.banOf(channel, id) && !world.isKicked(channel, id) && isNamed(id)
  };
  const isOfBans = kind === 'channelParticipantsKicked' || kind === 'channelParticipantsBanned';
  if(isOfBans || channel.broadcast) assertAdmin(world, userId, peer);
  const list: Iterable<[number, {date: number}]> = isOfBans ? channel.banned ?? [] : channel.members;
  const all = [...list].filter(([id]) => checks[kind]?.(id)).sort(([, a], [, b]) => b.date - a.date);
  const page = all.slice(params.offset, params.offset + Math.min(params.limit, MAX_PARTICIPANTS_LIMIT));
  return withPeers(context, {_: 'channels.channelParticipants', count: all.length, participants: page.map(([id]) => renderMember(context, channel, id))});
}

function getMember(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const channel = readableChannel(context, params.channel);
  const id = resolveUser(context, params.participant);
  if(channel.broadcast && id !== userId) assertAdmin(world, userId, keyOf(channel));
  if(!channel.members.has(id) && !world.banOf(channel, id)) raise(400, 'USER_NOT_PARTICIPANT');
  return withPeers(context, {_: 'channels.channelParticipant', participant: renderMember(context, channel, id)});
}

// * admins

function assertRank(rank: string) {
  if(rank.length > MAX_RANK_LENGTH) raise(400, 'ADMIN_RANK_INVALID');
  if(/\p{Extended_Pictographic}/u.test(rank)) raise(400, 'ADMIN_RANK_EMOJI_NOT_ALLOWED');
}

function editAdmin(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const channel = readableChannel(context, params.channel), peer = keyOf(channel);
  const id = resolveUser(context, params.user_id);
  const rights: ChatAdminRights = params.admin_rights;
  const granted = flagsOf<AdminRight>(rights);
  // anybody may give up being an admin
  if(id !== userId || granted.length) assertRight(world, userId, peer, 'add_admins');
  if(id === channel.creatorId && id !== userId) raise(400, 'USER_CREATOR');
  if(params.rank) assertRank(params.rank);
  if(id !== userId && world.isAdmin(id, peer) && !canEditAdmin(world, channel, userId, id)) raise(400, 'CHAT_ADMIN_REQUIRED');
  if(granted.some((right) => !world.hasRight(userId, peer, right))) raise(403, 'RIGHT_FORBIDDEN');

  if(!channel.members.has(id)) {
    if(!granted.length) raise(400, 'USER_NOT_PARTICIPANT');
    if(!world.hasRight(userId, peer, 'invite_users')) raise(403, 'CHAT_ADMIN_INVITE_REQUIRED');
    addMembers(world, channel, [id], userId);
  }

  const member = channel.members.get(id)!;
  if(params.rank !== undefined) member.rank = params.rank || undefined;
  if(id === channel.creatorId) member.rights = rights;
  else if(granted.length) {
    Object.assign(member, {admin: true, rights, promotedBy: member.admin ? member.promotedBy : userId});
    // nobody is an admin and restricted at once
    channel.banned?.delete(id);
  } else Object.assign(member, {admin: undefined, rights: undefined, promotedBy: undefined});

  // the others are told nothing: the list of the admins is asked for
  tellChannel(world, channel, [id]);
  return answerUpdates(context);
}

// * restrictions

function editBanned(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const channel = readableChannel(context, params.channel), peer = keyOf(channel);
  assertRight(world, userId, peer, 'ban_users');
  const participant = world.resolve(userId, params.participant);
  if(!isUserKey(participant)) return raise(400, 'PARTICIPANT_ID_INVALID');
  const id = peerNumber(participant);
  const isAdmin = world.isAdmin(id, peer);
  if(id === userId || id === channel.creatorId || isAdmin && !canEditAdmin(world, channel, userId, id)) raise(400, 'USER_ADMIN_INVALID');

  const {pFlags, until_date: until} = params.banned_rights as ChatBannedRights;
  const member = channel.members.get(id);
  if(flagsOf<BannedRight>(params.banned_rights).length) {
    const isForGood = until < world.date + MIN_BAN_TIME || until > world.date + MAX_BAN_TIME;
    channel.banned ??= new Map();
    channel.banned.set(id, {
      kickedBy: userId, date: world.date, rights: {_: 'chatBannedRights', pFlags: {...pFlags}, until_date: isForGood ? FOREVER : until}
    });
    if(member) Object.assign(member, {admin: undefined, rights: undefined, promotedBy: undefined});
  } else if(!channel.banned?.delete(id)) return answerUpdates(context);

  if(pFlags.view_messages && member) {
    removeMember(world, channel, id);
    if(!channel.broadcast) world.send({fromId: userId, peer, action: {_: 'messageActionChatDeleteUser', user_id: id}});
  } else if(world.account(id).dialogs.has(peer)) tellChannel(world, channel, [id]);
  return answerUpdates(context);
}

function editDefaultBannedRights(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const peer = world.resolve(userId, params.peer);
  const chat = isGroupKey(peer) ? readGroup(context, peerNumber(peer)) :
    isChannelKey(peer) ? readableChannel(context, {...params.peer, _: 'inputChannel'}) : raise(400, 'PEER_ID_INVALID');
  if('broadcast' in chat && chat.broadcast) raise(400, 'PEER_ID_INVALID');
  assertRight(world, userId, peer, 'ban_users');
  const rights: ChatBannedRights = params.banned_rights;
  if(rights.pFlags.view_messages) raise(400, 'BANNED_RIGHTS_INVALID');
  if(rights.until_date && rights.until_date !== FOREVER) raise(400, 'UNTIL_DATE_INVALID');
  if(isSame(chat.defaultBanned, rights)) raise(400, 'CHAT_NOT_MODIFIED');

  chat.defaultBanned = {_: 'chatBannedRights', pFlags: {...rights.pFlags}, until_date: 0};
  // only a basic group counts its changes
  const version = 'version' in chat ? ++chat.version : 0;
  for(const id of chat.members.keys()) {
    world.tell(id, {_: 'updateChatDefaultBannedRights', peer: toPeer(peer), default_banned_rights: chat.defaultBanned, version});
  }
  return answerUpdates(context);
}

defineMethods({
  'channels.getParticipants': getMembers,
  'channels.getParticipant': getMember,
  'channels.editAdmin': editAdmin,
  'channels.editBanned': editBanned,
  'messages.editChatDefaultBannedRights': editDefaultBannedRights,

  'messages.editChatAdmin': (context, params) => {
    const {world, userId} = context;
    const group = readGroup(context, params.chat_id);
    if(group.creatorId !== userId) raise(400, 'CHAT_ADMIN_REQUIRED');
    const id = resolveUser(context, params.user_id);
    const member = group.members.get(id) ?? raise(400, 'USER_NOT_PARTICIPANT');
    if(id === group.creatorId) raise(400, 'USER_ID_INVALID');
    if(!!member.admin === params.is_admin) return true;
    member.admin = params.is_admin || undefined;
    ++group.version;
    for(const memberId of group.members.keys()) {
      world.tell(memberId, {_: 'updateChatParticipantAdmin', chat_id: group.id, user_id: id, is_admin: params.is_admin, version: group.version});
    }
    return true;
  },

  'channels.toggleSlowMode': (context, params) => {
    const {world, userId} = context;
    const channel = readableChannel(context, params.channel);
    if(channel.broadcast) raise(400, 'CHANNEL_INVALID');
    assertRight(world, userId, keyOf(channel), 'ban_users');
    const {seconds} = params;
    if(!SLOWMODE_SECONDS.includes(seconds)) raise(400, 'SECONDS_INVALID');
    if((channel.slowmode?.seconds ?? 0) === seconds) raise(400, 'CHAT_NOT_MODIFIED');
    channel.slowmode = seconds ? {seconds, sent: channel.slowmode?.sent ?? new Map()} : undefined;
    tellChannel(world, channel);
    return answerUpdates(context);
  }
});
