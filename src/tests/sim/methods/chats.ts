import type {ChatAdminRights, Update} from '@layer';
import {
  addGeneralTopic, GENERAL_TOPIC_ID, isChannelKey, peerNumber, raise, toPeer, type Channel, type Group, type PeerKey, type Topic, type World
} from '../world.ts';
import {readableChannel, answerUpdates, collectPeers, defineMethods, renderMessages, withPeers, type MethodContext, type Params} from '../server.ts';
import {createTopic} from '../scenario.ts';
import {checkRandomId} from './messages.ts';
import {isPaidReactionOn, renderChatReactions} from './reactions.ts';
import {PHOTO_EMPTY, lastPinned, newId, notifySettingsOf, resolveUser} from './users.ts';

const FIRST_NEW_GROUP_ID = 2001;
export const FIRST_NEW_CHANNEL_ID = 3001;
const MAX_TITLE_LENGTH = 128, MAX_ABOUT_LENGTH = 255;
const MAX_TOPICS_LIMIT = 100;

function readTitle(title: string) {
  if(!title.trim()) raise(400, 'CHAT_TITLE_EMPTY');
  return title.trim().slice(0, MAX_TITLE_LENGTH);
}

export function assertAdmin(world: World, userId: number, peer: PeerKey) {
  if(!world.isAdmin(userId, peer)) raise(400, 'CHAT_ADMIN_REQUIRED');
}

export function assertRight(world: World, userId: number, peer: PeerKey, right: keyof ChatAdminRights['pFlags']) {
  if(!world.hasRight(userId, peer, right)) raise(400, 'CHAT_ADMIN_REQUIRED');
}

const invited = (context: MethodContext) => ({_: 'messages.invitedUsers', updates: answerUpdates(context), missing_invitees: [] as any[]});

// * basic groups

export function readGroup({world, userId}: MethodContext, id: number | string): Group {
  const group = world.group(+id);
  if(!group.members.has(userId) || group.migratedTo) raise(400, 'PEER_ID_INVALID');
  return group;
}

function renderParticipants({id, creatorId, members, version}: Group) {
  return {
    _: 'chatParticipants' as const, chat_id: id, version,
    participants: [...members].map(([userId, {inviterId, date, admin, rank}]) => userId === creatorId ?
      {_: 'chatParticipantCreator' as const, pFlags: {}, user_id: userId, rank} :
      {_: admin ? 'chatParticipantAdmin' as const : 'chatParticipant' as const, pFlags: {}, user_id: userId, inviter_id: inviterId, date, rank})
  };
}

function tellParticipants(world: World, group: Group) {
  const participants = renderParticipants(group);
  for(const id of group.members.keys()) world.tell(id, {_: 'updateChatParticipants', participants} as Update);
}

// * channels and supergroups

export const keyOf = ({id}: Channel): PeerKey => `c${id}`;

export function tellChannel(world: World, channel: Channel, ids: Iterable<number> = channel.members.keys()) {
  for(const id of ids) world.tell(id, {_: 'updateChannel', channel_id: channel.id});
}

export function addMembers(world: World, channel: Channel, ids: number[], inviterId: number) {
  const peer = keyOf(channel);
  const kicked = ids.filter((id) => world.isKicked(channel, id));
  if(kicked.length && !world.hasRight(inviterId, peer, 'ban_users')) raise(400, 'USER_KICKED');
  kicked.forEach((id) => channel.banned!.delete(id));
  for(const id of ids) {
    channel.members.set(id, {inviterId, date: world.date});
    const dialog = world.dialog(id, peer);
    dialog.listed = true;
    // what was written before one came is not unread
    dialog.readInboxMaxId = Math.max(dialog.readInboxMaxId, channel.nextId - 1);
  }
  tellChannel(world, channel, ids);
  if(!channel.broadcast) world.send({fromId: inviterId, peer, action: {_: 'messageActionChatAddUser', users: ids}});
}

export function removeMember(world: World, channel: Channel, id: number) {
  channel.members.delete(id);
  Object.assign(world.dialog(id, keyOf(channel)), {listed: false, pinnedOrder: undefined, folderId: 0});
  tellChannel(world, channel, [id]);
}

function getFullChannel(context: MethodContext, params: Params) {
  const {world, server, userId} = context;
  const channel = readableChannel(context, params.channel);
  const peer = keyOf(channel);
  const isAdmin = world.isAdmin(userId, peer), isCreator = channel.creatorId === userId;
  const dialog = world.dialog(userId, peer);
  const members = [...channel.members.keys()];
  const pFlags: {[flag: string]: true} = {};
  const bans = [...(channel.banned?.keys() ?? [])].filter((id) => world.banOf(channel, id));
  const kickedCount = bans.filter((id) => world.isKicked(channel, id)).length;
  const {slowmode, migratedFrom} = channel;
  const nextSendDate = slowmode && !isAdmin ? (slowmode.sent.get(userId) ?? 0) + slowmode.seconds : 0;
  // who was not in the old group is not told of it
  const migratedMaxId = migratedFrom?.maxIds.get(userId);
  if(!channel.broadcast || isAdmin) pFlags.can_view_participants = true;
  if(isCreator) pFlags.can_set_username = pFlags.can_delete_channel = true;
  if(isPaidReactionOn(server, peer)) pFlags.paid_reactions_available = true;
  if(dialog.viewAsMessages) pFlags.view_forum_as_messages = true;
  if(world.account(userId).scheduled.get(peer)?.length) pFlags.has_scheduled = true;
  return {
    _: 'messages.chatFull',
    full_chat: {
      _: 'channelFull', pFlags, id: channel.id, about: channel.about, participants_count: members.length,
      admins_count: isAdmin ? members.filter((id) => world.isAdmin(id, peer)).length : undefined, online_count: channel.broadcast ? undefined :
        members.filter((id) => world.account(id).online).length,
      read_inbox_max_id: dialog.readInboxMaxId, read_outbox_max_id: dialog.readOutboxMaxId, unread_count: world.unread(userId, peer).length,
      chat_photo: PHOTO_EMPTY, notify_settings: dialog.notify, bot_info: [], pinned_msg_id: lastPinned(world, userId, peer),
      available_min_id: dialog.availableMinId, folder_id: dialog.folderId || undefined, pts: channel.pts, ...renderChatReactions(server, peer),
      kicked_count: isAdmin ? kickedCount : undefined, banned_count: isAdmin ? bans.length - kickedCount : undefined,
      slowmode_seconds: slowmode?.seconds, slowmode_next_send_date: nextSendDate > world.date ? nextSendDate : undefined,
      migrated_from_chat_id: migratedMaxId && migratedFrom!.chatId, migrated_from_max_id: migratedMaxId
    },
    ...collectPeers(world, userId, [toPeer(peer), ...(migratedMaxId ? [toPeer(`g${migratedFrom!.chatId}`)] : [])])
  };
}

// * forum topics

function readForum(context: MethodContext, input: any): Channel {
  const channel = readableChannel(context, input);
  if(!channel.forum) raise(400, 'CHANNEL_FORUM_MISSING');
  return channel;
}

const topicOf = (channel: Channel, id: number): Topic => channel.topics.get(id) ?? raise(400, 'TOPIC_ID_INVALID');

/** Any member may make topics; only an admin changes another's */
function assertManagesTopics({world, userId}: MethodContext, channel: Channel) {
  assertAdmin(world, userId, keyOf(channel));
  assertRight(world, userId, keyOf(channel), 'manage_topics');
}

function assertCanManage(context: MethodContext, channel: Channel, topic: Topic) {
  if(topic.id === GENERAL_TOPIC_ID || topic.fromId !== context.userId) assertManagesTopics(context, channel);
}

/** The pinned ones as they stand; those a scenario has pinned have no order of their own and go last */
function pinnedOf({server}: MethodContext, channel: Channel): number[] {
  const orders = server.feature('pinnedTopics', () => new Map<number, number[]>());
  const pinned = [...channel.topics.values()].filter(({pinned}) => pinned).map(({id}) => id);
  const order = (orders.get(channel.id) ?? []).filter((id) => pinned.includes(id));
  orders.set(channel.id, [...order, ...pinned.filter((id) => !order.includes(id))]);
  return orders.get(channel.id)!;
}

function setPinned(context: MethodContext, channel: Channel, order: number[]) {
  for(const topic of channel.topics.values()) topic.pinned = order.includes(topic.id) || undefined;
  context.server.feature('pinnedTopics', () => new Map<number, number[]>()).set(channel.id, order);
}

function renderTopics(context: MethodContext, channel: Channel, topics: Topic[]) {
  const {world, userId, server} = context;
  return {
    topics: topics.map((topic) => ({
      ...world.renderTopic(userId, channel, topic),
      notify_settings: notifySettingsOf(server).get(`${userId}/${keyOf(channel)}/${topic.id}`) ?? {_: 'peerNotifySettings'}
    })),
    messages: renderMessages(context, topics.flatMap(({id}) => world.topMessage(userId, keyOf(channel), id) ?? [])),
    pts: channel.pts
  };
}

function getForumTopics(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const channel = readForum(context, params.peer);
  const query = params.q?.trim().toLowerCase();
  const matching = [...channel.topics.values()].filter(({title, iconEmojiId, closed}) =>
    (!query || title.toLowerCase().includes(query)) &&
    (params.icon_emoji_id === undefined || String(iconEmojiId) === String(params.icon_emoji_id)) &&
    (params.closed === undefined || !!closed === params.closed));

  const positions = new Map(matching.map((topic) => {
    const top = world.topMessage(userId, keyOf(channel), topic.id);
    return [topic, {date: top?.content.date ?? topic.date, id: top?.id ?? 0}];
  }));
  const order = pinnedOf(context, channel);
  const pinned = matching.filter(({pinned}) => pinned).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const others = matching.filter(({pinned}) => !pinned).sort((a, b) => {
    const left = positions.get(a)!, right = positions.get(b)!;
    return right.date - left.date || right.id - left.id;
  });

  const {offset_date: date, offset_id: id, offset_topic: offsetTopic} = params;
  const isFirst = !date && !id && !offsetTopic;
  const rest = isFirst ? others : others.filter((topic) => {
    const position = positions.get(topic)!;
    // a topic with no message is named by its id alone, the date and the message being those of the one before it
    return topic.id !== offsetTopic && (position.date < date || position.date === date && position.id < id);
  });
  // the pinned ones on top of the limit, as in the list of chats
  const given = [...(isFirst ? pinned : []), ...rest.slice(0, Math.min(params.limit, MAX_TOPICS_LIMIT))];
  return withPeers(context, {_: 'messages.forumTopics', pFlags: {}, count: matching.length, ...renderTopics(context, channel, given)});
}

function createForumTopic(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const channel = readForum(context, params.peer);
  if(!channel.members.has(userId)) raise(400, 'CHANNEL_PRIVATE');
  assertRight(world, userId, keyOf(channel), 'manage_topics');
  if(!params.title.trim()) raise(400, 'TOPIC_TITLE_EMPTY');
  checkRandomId(context, params.random_id)();
  const {id} = createTopic(world, {channelId: channel.id, userId, title: params.title, iconColor: params.icon_color, iconEmojiId: params.icon_emoji_id});
  return answerUpdates(context, [{_: 'updateMessageID', id, random_id: params.random_id}]);
}

function editForumTopic(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const channel = readForum(context, params.peer);
  const topic = topicOf(channel, params.topic_id);
  assertCanManage(context, channel, topic);
  if(params.title !== undefined && !params.title.trim()) raise(400, 'TOPIC_TITLE_EMPTY');
  if(params.hidden !== undefined && topic.id !== GENERAL_TOPIC_ID) raise(400, 'TOPIC_ID_INVALID');

  const action: Params = {_: 'messageActionTopicEdit', pFlags: {}};
  if(params.title !== undefined && params.title !== topic.title) action.title = topic.title = params.title;
  if(params.icon_emoji_id !== undefined && String(params.icon_emoji_id) !== String(topic.iconEmojiId ?? 0)) {
    action.icon_emoji_id = params.icon_emoji_id;
    // zero takes the icon away
    topic.iconEmojiId = +params.icon_emoji_id ? params.icon_emoji_id : undefined;
  }
  if(params.closed !== undefined && params.closed !== !!topic.closed) action.closed = topic.closed = params.closed;
  if(params.hidden !== undefined && params.hidden !== !!topic.hidden) action.hidden = topic.hidden = params.hidden;
  if(Object.keys(action).length === 2) raise(400, 'TOPIC_NOT_MODIFIED');
  world.send({fromId: userId, peer: keyOf(channel), topicId: topic.id, action});
  return answerUpdates(context);
}

defineMethods({
  'messages.createChat': (context, params) => {
    const {world, userId} = context;
    const title = readTitle(params.title);
    const users = [...new Set((params.users as any[]).map((input) => resolveUser(context, input)))].filter((id) => id !== userId);
    const group = world.addGroup({id: newId(world.groups, FIRST_NEW_GROUP_ID), title, creatorId: userId, memberIds: users});
    tellParticipants(world, group);
    world.send({fromId: userId, peer: `g${group.id}`, action: {_: 'messageActionChatCreate', title, users}});
    return invited(context);
  },

  'messages.getChats': ({world, userId}, params) => ({
    _: 'messages.chats', chats: (params.id as (number | string)[]).map((id) => world.renderChat(userId, `g${world.group(+id).id}`))
  }),

  'messages.getFullChat': (context, params) => {
    const {world, server, userId} = context;
    const group = world.group(+params.chat_id);
    const peer: PeerKey = `g${group.id}`;
    const dialog = world.dialog(userId, peer);
    const isMember = group.members.has(userId);
    const participants = isMember ? renderParticipants(group) : {_: 'chatParticipantsForbidden', pFlags: {}, chat_id: group.id};
    const pFlags: {[flag: string]: true} = {};
    if(world.account(userId).scheduled.get(peer)?.length) pFlags.has_scheduled = true;
    return {
      _: 'messages.chatFull',
      full_chat: {
        _: 'chatFull', pFlags, id: group.id, about: '', participants, notify_settings: dialog.notify, bot_info: [],
        pinned_msg_id: lastPinned(world, userId, peer), folder_id: dialog.folderId || undefined, ...renderChatReactions(server, peer)
      },
      ...collectPeers(world, userId, [toPeer(peer), participants])
    };
  },

  'messages.addChatUser': (context, params) => {
    const {world, userId} = context;
    const group = readGroup(context, params.chat_id);
    assertRight(world, userId, `g${group.id}`, 'invite_users');
    const id = resolveUser(context, params.user_id);
    if(group.members.has(id)) raise(400, 'USER_ALREADY_PARTICIPANT');
    group.members.set(id, {inviterId: userId, date: world.date});
    ++group.version;
    tellParticipants(world, group);
    world.send({fromId: userId, peer: `g${group.id}`, action: {_: 'messageActionChatAddUser', users: [id]}});
    return invited(context);
  },

  'messages.deleteChatUser': (context, params) => {
    const {world, userId} = context;
    const group = readGroup(context, params.chat_id);
    const id = resolveUser(context, params.user_id);
    const peer: PeerKey = `g${group.id}`;
    const member = group.members.get(id) ?? raise(400, 'USER_NOT_PARTICIPANT');
    if(id !== userId && (id === group.creatorId || !world.isAdmin(userId, peer) && member.inviterId !== userId)) raise(400, 'CHAT_ADMIN_REQUIRED');
    // the one removed is told as well, so it goes out while they are still there
    world.send({fromId: userId, peer, action: {_: 'messageActionChatDeleteUser', user_id: id}});
    group.members.delete(id);
    ++group.version;
    world.tell(id, {_: 'updateChat', chat_id: group.id});
    tellParticipants(world, group);
    return answerUpdates(context);
  },

  'messages.editChatTitle': (context, params) => {
    const {world, userId} = context;
    const group = readGroup(context, params.chat_id);
    assertRight(world, userId, `g${group.id}`, 'change_info');
    const title = readTitle(params.title);
    if(title === group.title) raise(400, 'CHAT_NOT_MODIFIED');
    group.title = title;
    world.send({fromId: userId, peer: `g${group.id}`, action: {_: 'messageActionChatEditTitle', title}});
    return answerUpdates(context);
  },

  'channels.createChannel': (context, params) => {
    const {world, userId} = context;
    const title = readTitle(params.title);
    if(params.about.length > MAX_ABOUT_LENGTH) raise(400, 'CHAT_ABOUT_TOO_LONG');
    const channel = world.addChannel({
      id: newId(world.channels, FIRST_NEW_CHANNEL_ID), title, about: params.about, creatorId: userId,
      broadcast: !params.megagroup && !params.forum, forum: !!params.forum
    });
    tellChannel(world, channel);
    world.send({fromId: userId, peer: keyOf(channel), action: {_: 'messageActionChannelCreate', title}});
    return answerUpdates(context);
  },

  'channels.getChannels': (context, params) => ({
    _: 'messages.chats', chats: (params.id as any[]).map((input) => context.world.renderChat(context.userId, keyOf(readableChannel(context, input))))
  }),

  'channels.getFullChannel': getFullChannel,

  // like any other: the public ones one is not in
  'channels.getChannelRecommendations': (context, params) => {
    const {world, userId} = context;
    const like = params.channel && readableChannel(context, params.channel);
    return {
      _: 'messages.chats',
      chats: [...world.channels.values()]
      .filter((channel) => channel !== like && channel.broadcast && channel.username && !channel.members.has(userId))
      .map((channel) => world.renderChat(userId, keyOf(channel)))
    };
  },

  'channels.inviteToChannel': (context, params) => {
    const {world, userId} = context;
    const channel = readableChannel(context, params.channel);
    assertRight(world, userId, keyOf(channel), 'invite_users');
    const ids = [...new Set((params.users as any[]).map((input) => resolveUser(context, input)))].filter((id) => !channel.members.has(id));
    if(ids.length) addMembers(world, channel, ids, userId);
    return invited(context);
  },

  'channels.joinChannel': (context, params) => {
    const {world, userId} = context;
    const channel = readableChannel(context, params.channel);
    if(channel.members.has(userId)) raise(400, 'USER_ALREADY_PARTICIPANT');
    addMembers(world, channel, [userId], userId);
    return {_: 'messages.chatInviteJoinResultOk', updates: answerUpdates(context)};
  },

  'channels.leaveChannel': (context, params) => {
    const {world, userId} = context;
    const channel = readableChannel(context, params.channel);
    if(!channel.members.has(userId)) raise(400, 'USER_NOT_PARTICIPANT');
    if(channel.creatorId === userId) raise(400, 'USER_CREATOR');
    removeMember(world, channel, userId);
    return answerUpdates(context);
  },

  'channels.editTitle': (context, params) => {
    const {world, userId} = context;
    const channel = readableChannel(context, params.channel);
    assertRight(world, userId, keyOf(channel), 'change_info');
    const title = readTitle(params.title);
    if(title === channel.title) raise(400, 'CHAT_NOT_MODIFIED');
    channel.title = title;
    tellChannel(world, channel);
    world.send({fromId: userId, peer: keyOf(channel), action: {_: 'messageActionChatEditTitle', title}});
    return answerUpdates(context);
  },

  'channels.toggleForum': (context, params) => {
    const {world, userId} = context;
    const channel = readableChannel(context, params.channel);
    if(channel.creatorId !== userId) raise(400, 'CHAT_ADMIN_REQUIRED');
    if(channel.broadcast) raise(400, 'CHANNEL_INVALID');
    if(!!channel.forum === params.enabled) raise(400, 'CHAT_NOT_MODIFIED');
    channel.forum = params.enabled;
    if(channel.forum) {
      if(!channel.topics.has(GENERAL_TOPIC_ID)) addGeneralTopic(channel);
      // all that was written before there were topics is in the general one
      for(const copy of channel.messages.values()) copy.topicId ??= GENERAL_TOPIC_ID;
    }
    tellChannel(world, channel);
    return answerUpdates(context);
  },

  'messages.getForumTopics': getForumTopics,

  'messages.getForumTopicsByID': (context, params) => {
    const channel = readForum(context, params.peer);
    const ids = params.topics as number[];
    const {topics, ...rest} = renderTopics(context, channel, ids.flatMap((id) => channel.topics.get(id) ?? []));
    const byId = new Map(topics.map((topic) => [topic.id, topic]));
    return withPeers(context, {
      _: 'messages.forumTopics', pFlags: {}, count: ids.length, ...rest, topics: ids.map((id) => byId.get(id) ?? {_: 'forumTopicDeleted', id})
    });
  },

  'messages.createForumTopic': createForumTopic,
  'messages.editForumTopic': editForumTopic,

  'messages.updatePinnedForumTopic': (context, params) => {
    const {world, userId} = context;
    const channel = readForum(context, params.peer);
    const topic = topicOf(channel, params.topic_id);
    assertManagesTopics(context, channel);
    if(!!topic.pinned === params.pinned) return answerUpdates(context);
    const others = pinnedOf(context, channel).filter((id) => id !== topic.id);
    setPinned(context, channel, params.pinned ? [topic.id, ...others] : others);
    for(const id of channel.members.keys()) {
      world.tell(id, {_: 'updatePinnedForumTopic', pFlags: params.pinned ? {pinned: true} : {}, peer: toPeer(keyOf(channel)), topic_id: topic.id});
    }
    return answerUpdates(context);
  },

  'messages.reorderPinnedForumTopics': (context, params) => {
    const {world, userId} = context;
    const channel = readForum(context, params.peer);
    assertManagesTopics(context, channel);
    const order = [...new Set(params.order as number[])].filter((id) => topicOf(channel, id));
    setPinned(context, channel, [...order, ...(params.force ? [] : pinnedOf(context, channel).filter((id) => !order.includes(id)))]);
    for(const id of channel.members.keys()) {
      world.tell(id, {_: 'updatePinnedForumTopics', pFlags: {}, peer: toPeer(keyOf(channel)), order: pinnedOf(context, channel)} as Update);
    }
    return answerUpdates(context);
  },

  'messages.deleteTopicHistory': (context, params) => {
    const {world, userId} = context;
    const channel = readForum(context, params.peer);
    const topic = topicOf(channel, params.top_msg_id);
    if(topic.id === GENERAL_TOPIC_ID) raise(400, 'TOPIC_ID_INVALID');
    assertCanManage(context, channel, topic);
    const ids = world.history(userId, keyOf(channel)).filter(({topicId}) => topicId === topic.id).map(({id}) => id);
    channel.topics.delete(topic.id);
    (channel.deletedTopics ??= new Set()).add(topic.id);
    return {_: 'messages.affectedHistory', ...world.delete(userId, keyOf(channel), ids, true), offset: 0};
  }
});
