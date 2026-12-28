import type {DialogFilter, DraftMessage, Update} from '@layer';
import {
  copyIn, isChannelKey, isGroupKey, isUserKey, peerNumber, raise, toPeer, type Copy, type DialogState, type PeerKey, type World
} from '../world.ts';
import {readableChannel, readablePeer, defineMethods, packUpdates, renderMessages, withPeers, answerUpdates, type MethodContext, type Params} from '../server.ts';
import {topicsOf} from './messages.ts';
import {readReactionsOf} from './reactions.ts';
import {stateOf} from './updates.ts';
import {limitOf} from './boot.ts';

const MAX_DIALOGS_LIMIT = 100;
const ARCHIVE_ID = 1;
const DEFAULT_FILTER_ID = 0;

// * the list

type Row = {dialog: DialogState, top?: Copy};
type Position = {date: number, id: number, peer?: PeerKey};

/** Drafts do not move a chat here: a client pages by the date of the top message, so the server's own order cannot depend on anything else */
function positionOf(world: World, {dialog, top}: Row): Position {
  const {peer} = dialog;
  return {date: top?.content.date ?? (isChannelKey(peer) ? world.channel(peerNumber(peer)).date : 0), id: top?.id ?? 0, peer};
}

/** Negative when `a` comes first. Total, as equal dates and ids are common among chats that count their messages apart */
function comparePositions(a: Position, b: Position) {
  return b.date - a.date || b.id - a.id || (a.peer && b.peer ? a.peer < b.peer ? -1 : +(a.peer > b.peer) : 0);
}

function listRows(world: World, userId: number, folderId?: number) {
  // a private chat or a group whose messages are all deleted has nothing to stand in the list with
  const rows = world.listDialogs(userId, folderId).filter(({dialog, top}) => top || isChannelKey(dialog.peer));
  return {
    pinned: rows.filter(({dialog}) => dialog.pinnedOrder),
    others: rows.filter(({dialog}) => !dialog.pinnedOrder).sort((a, b) => comparePositions(positionOf(world, a), positionOf(world, b)))
  };
}

function renderRows(context: MethodContext, peers: PeerKey[]) {
  const {world, userId} = context;
  const tops = peers.map((peer) => world.topMessage(userId, peer));
  return {
    dialogs: peers.map((peer) => world.renderDialog(userId, peer)),
    messages: renderMessages(context, tops.flatMap((copy) => copy ?? [])),
    topics: peers.flatMap((peer, idx) => isChannelKey(peer) && tops[idx] ? topicsOf(world, userId, peer, [tops[idx]]) : [])
  };
}

function answerPeerDialogs(context: MethodContext, peers: PeerKey[]) {
  const {world, userId} = context;
  return withPeers(context, {_: 'messages.peerDialogs', ...renderRows(context, peers), state: stateOf(world, world.account(userId))});
}

function getDialogs(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const {pinned, others} = listRows(world, userId, params.folder_id);
  const {offset_date: date, offset_id: id, offset_peer: offsetPeer} = params;
  const limit = Math.min(params.limit, MAX_DIALOGS_LIMIT);
  const isFirst = !date && !id;
  const offset: Position = {date, id, peer: !offsetPeer || offsetPeer._ === 'inputPeerEmpty' ? undefined : world.resolve(userId, offsetPeer)};
  const rest = isFirst ? others : others.filter((row) => comparePositions(positionOf(world, row), offset) > 0);
  const page = rest.slice(0, limit);
  // on top of the limit: were they counted in it, a page of nothing but pinned ones would leave no place to go on from
  const given = isFirst && !params.exclude_pinned ? [...pinned, ...page] : page;
  const count = others.length + (params.exclude_pinned ? 0 : pinned.length);
  const rows = renderRows(context, given.map(({dialog}) => dialog.peer));
  return withPeers(context, given.length === count ? {_: 'messages.dialogs', ...rows} : {_: 'messages.dialogsSlice', count, ...rows});
}

function readDialogPeer(context: MethodContext, input: any): PeerKey {
  return input?._ === 'inputDialogPeer' ? readablePeer(context, input.peer) : raise(400, 'PEER_ID_INVALID');
}

// * reading

function clearUnreadMark(world: World, userId: number, peer: PeerKey) {
  if(world.dialog(userId, peer).unreadMark) setUnreadMark(world, userId, peer, false);
}

function setUnreadMark(world: World, userId: number, peer: PeerKey, unread: boolean) {
  world.dialog(userId, peer).unreadMark = unread || undefined;
  world.tell(userId, {_: 'updateDialogUnreadMark', pFlags: unread ? {unread: true} : {}, peer: {_: 'dialogPeer', peer: toPeer(peer)}});
}

/** Gives back what to answer: only private chats and groups count it in the account's own pts */
function readContents(context: MethodContext, copies: Copy[], channelId?: number, topicId?: number) {
  const {world, userId} = context;
  const account = world.account(userId);
  const read = copies.filter((copy) => [copy.unreadMentions.delete(userId), readReactionsOf(context, copy)].some(Boolean));
  const messages = read.map(({id}) => id);
  if(!messages.length) return {pts: account.pts, pts_count: 0};
  if(channelId !== undefined) {
    world.tell(userId, {_: 'updateChannelReadMessagesContents', pFlags: {}, channel_id: channelId, top_msg_id: topicId, messages} as Update);
    return {pts: account.pts, pts_count: 0};
  }

  const {date} = world;
  world.changeAccount(account, messages.length, (pts) => ({
    _: 'updateReadMessagesContents', messages, pts, pts_count: messages.length, date
  }));
  return {pts: account.pts, pts_count: messages.length};
}

// * deleting

/** A chat with no messages left is not in the list any more, nor pinned there */
function unlistEmpty(world: World, userId: number, peer: PeerKey) {
  if(world.topMessage(userId, peer)) return;
  const dialog = world.dialog(userId, peer);
  if(dialog.pinnedOrder) world.pinDialog(userId, peer, false);
  dialog.listed = false;
}

function deleteHistory(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const peer = world.resolve(userId, params.peer);
  if(isChannelKey(peer)) raise(400, 'PEER_ID_INVALID');
  const account = world.account(userId);
  const copies = world.history(userId, peer).filter(({id, content: {date}}) =>
    (!params.max_id || id <= params.max_id) && (!params.min_date || date >= params.min_date) && (!params.max_date || date <= params.max_date));
  if(!copies.length) return {_: 'messages.affectedHistory', pts: account.pts, pts_count: 0, offset: 0};

  const revoke = !!params.revoke && (isUserKey(peer) || world.hasRight(userId, peer, 'delete_messages'));
  const others = revoke ? (isUserKey(peer) ? [peerNumber(peer)] : world.membersOf(peer)).filter((id) => id !== userId) : [];
  const top = world.topMessage(userId, peer)!;
  const kept = params.just_clear && copies.includes(top) ? top : undefined;
  const {pts} = account;
  if(kept) {
    // the top message stays as "history cleared" for the one who cleared and holds the chat's place in the list; it is apart from the others' copies since
    deleteOthersCopies(world, others, kept);
    kept.content = {uid: kept.content.uid, fromId: userId, date: kept.content.date, text: '', action: {_: 'messageActionHistoryClear'}, mentions: new Set()};
    kept.replyTo = kept.pinned = undefined;
    kept.unreadMentions.clear();
    // not World.changed: it tells nothing to who has left the group, and this is their own copy
    world.changeAccount(account, 1, (pts) => account.messages.get(kept.id) === kept ?
      {_: 'updateEditMessage', message: world.renderMessage(userId, kept), pts, pts_count: 1} : undefined);
  }

  world.delete(userId, undefined, copies.flatMap((copy) => copy === kept ? [] : copy.id), revoke);
  unlistEmpty(world, userId, peer);
  for(const id of others) unlistEmpty(world, id, isUserKey(peer) ? `u${userId}` : peer);
  return {_: 'messages.affectedHistory', pts: account.pts, pts_count: account.pts - pts, offset: 0};
}

function deleteOthersCopies(world: World, others: number[], {content}: Copy) {
  for(const id of others) {
    const copy = copyIn(world.account(id), content);
    if(copy) world.delete(id, undefined, [copy.id], false);
  }
}

// * drafts

function readDraft({world}: MethodContext, params: Params, topicId?: number): DraftMessage.draftMessage | undefined {
  const replyId = params.reply_to?.reply_to_msg_id;
  // a topic is named by a reply to its root, which is not a reply yet
  const isReply = params.reply_to && (params.reply_to._ !== 'inputReplyToMessage' || !!replyId && replyId !== topicId);
  if(!params.message && !isReply && !params.media) return;
  const pFlags: DraftMessage.draftMessage['pFlags'] = {};
  if(params.no_webpage) pFlags.no_webpage = true;
  if(params.invert_media) pFlags.invert_media = true;
  return {
    _: 'draftMessage', pFlags, message: params.message, entities: params.entities?.length ? params.entities : undefined, reply_to: params.reply_to,
    media: params.media, effect: params.effect, date: world.date
  };
}

function listDrafts(world: World, userId: number) {
  return [...world.account(userId).dialogs.values()].flatMap(({peer, draft, topicDrafts}) => [
    ...(draft ? [{peer, draft, topicId: undefined}] : []),
    ...[...topicDrafts].map(([topicId, draft]) => ({peer, draft, topicId}))
  ]);
}

// * folders

/** In the order of the tabs, the default one among them */
function filtersOf({server, userId}: MethodContext): DialogFilter[] {
  const all = server.feature('dialogFilters', () => new Map<number, DialogFilter[]>());
  if(!all.has(userId)) all.set(userId, [{_: 'dialogFilterDefault'}]);
  return all.get(userId)!;
}

const filterId = (filter: DialogFilter) => filter._ === 'dialogFilterDefault' ? DEFAULT_FILTER_ID : filter.id;

function assertFilter({world, userId}: MethodContext, filter: any) {
  if(!filter.title?.text?.trim()) raise(400, 'FILTER_TITLE_EMPTY');
  const lists: any[][] = [filter.pinned_peers, filter.include_peers, filter.exclude_peers ?? []];
  lists.flat().forEach((input) => world.resolve(userId, input));
  const takesKinds = ['contacts', 'non_contacts', 'groups', 'broadcasts', 'bots'].some((kind) => filter.pFlags?.[kind]);
  if(!takesKinds && !filter.pinned_peers.length && !filter.include_peers.length) raise(400, 'FILTER_INCLUDE_EMPTY');
}

const suggested = (text: string, description: string, pFlags: DialogFilter.dialogFilter['pFlags']) => ({
  _: 'dialogFilterSuggested', description,
  filter: {_: 'dialogFilter', pFlags, id: 0, title: {_: 'textWithEntities', text, entities: []}, pinned_peers: [], include_peers: [], exclude_peers: []}
});

defineMethods({
  'messages.getDialogs': getDialogs,

  'messages.getPinnedDialogs': (context, params) =>
    answerPeerDialogs(context, listRows(context.world, context.userId, params.folder_id).pinned.map(({dialog}) => dialog.peer)),

  'messages.getPeerDialogs': (context, params) =>
    answerPeerDialogs(context, [...new Set<PeerKey>(params.peers.map((input: any) => readDialogPeer(context, input)))]),

  'messages.readHistory': ({world, userId}, params) => {
    const peer = world.resolve(userId, params.peer);
    if(isChannelKey(peer)) raise(400, 'PEER_ID_INVALID');
    clearUnreadMark(world, userId, peer);
    return {_: 'messages.affectedMessages', ...world.read(userId, peer, params.max_id)};
  },

  'channels.readHistory': (context, params) => {
    const {world, userId} = context;
    const {id: channelId} = readableChannel(context, params.channel);
    const peer: PeerKey = `c${channelId}`;
    clearUnreadMark(world, userId, peer);
    world.readChannel(userId, channelId, params.max_id);
    return true;
  },

  'messages.readDiscussion': (context, params) => {
    const {world, userId} = context;
    const channel = readableChannel(context, params.peer);
    const peer: PeerKey = `c${channel.id}`;
    if(!channel.topics.has(params.msg_id)) raise(400, 'MSG_ID_INVALID');
    world.readTopic(userId, channel.id, params.msg_id, Math.min(params.read_max_id, channel.nextId - 1));
    return true;
  },

  'messages.readMentions': (context, params) => {
    const {world, userId} = context;
    const peer = world.resolve(userId, params.peer);
    world.assertMember(userId, peer);
    const copies = world.unreadMentions(userId, peer, params.top_msg_id);
    return {
      _: 'messages.affectedHistory', offset: 0,
      ...readContents(context, copies, isChannelKey(peer) ? peerNumber(peer) : undefined, params.top_msg_id)
    };
  },

  'messages.readMessageContents': (context, params) => {
    const copies = (params.id as number[]).flatMap((id) => context.world.find(context.userId, undefined, id) ?? []);
    return {_: 'messages.affectedMessages', ...readContents(context, copies)};
  },

  'channels.readMessageContents': (context, params) => {
    const {world, userId} = context;
    const {id: channelId} = readableChannel(context, params.channel);
    const peer: PeerKey = `c${channelId}`;
    readContents(context, (params.id as number[]).flatMap((id) => world.find(userId, peer, id) ?? []), channelId);
    return true;
  },

  'messages.markDialogUnread': (context, params) => {
    const {world, userId} = context;
    const peer = readDialogPeer(context, params.peer);
    if(!!world.dialog(userId, peer).unreadMark !== !!params.unread) setUnreadMark(world, userId, peer, !!params.unread);
    return true;
  },

  'messages.toggleDialogPin': (context, params) => {
    const {world, userId} = context;
    const peer = readDialogPeer(context, params.peer);
    const {pinnedOrder, folderId} = world.dialog(userId, peer);
    if(!!pinnedOrder === !!params.pinned) return true;
    const limit = limitOf(world.account(userId), folderId === ARCHIVE_ID ? 'dialogs_folder_pinned_limit' : 'dialogs_pinned_limit');
    if(params.pinned && listRows(world, userId, folderId).pinned.length >= limit) raise(400, 'PINNED_DIALOGS_TOO_MUCH');
    world.pinDialog(userId, peer, !!params.pinned);
    return true;
  },

  'messages.reorderPinnedDialogs': (context, params) => {
    const {world, userId} = context;
    const peers = (params.order as any[]).map((input) => readDialogPeer(context, input));
    const order = [...new Set(peers)].filter((peer) => world.dialog(userId, peer).folderId === params.folder_id);
    world.reorderPinned(userId, params.folder_id, order, params.force);
    return true;
  },

  'folders.editPeerFolders': (context, params) => {
    const {world, userId} = context;
    const moved = (params.folder_peers as any[]).flatMap(({peer: input, folder_id: folderId}) => {
      if(folderId !== 0 && folderId !== ARCHIVE_ID) raise(400, 'FOLDER_ID_INVALID');
      const peer = world.resolve(userId, input);
      const dialog = world.dialog(userId, peer);
      return dialog.listed && dialog.folderId !== folderId ? [{dialog, folderId}] : [];
    });
    if(!moved.length) return answerUpdates(context);

    for(const {dialog, folderId} of moved) world.moveToFolder(userId, dialog.peer, folderId);

    const folderPeers = moved.map(({dialog, folderId}) => ({_: 'folderPeer' as const, peer: toPeer(dialog.peer), folder_id: folderId}));
    world.changeAccount(world.account(userId), folderPeers.length, (pts) => ({
      _: 'updateFolderPeers', folder_peers: folderPeers, pts, pts_count: folderPeers.length
    }));
    return answerUpdates(context);
  },

  'messages.saveDraft': (context, params) => {
    const {world, userId} = context;
    const peer = world.resolve(userId, params.peer);
    world.assertMember(userId, peer);
    const reply = params.reply_to;
    const topics = isChannelKey(peer) ? world.channel(peerNumber(peer)).topics : undefined;
    const topicId = reply?.top_msg_id ?? (topics?.has(reply?.reply_to_msg_id) ? reply.reply_to_msg_id : undefined);
    world.saveDraft(userId, peer, readDraft(context, params, topicId), topicId);
    return true;
  },

  'messages.getAllDrafts': ({world, userId}) => packUpdates(world, userId, listDrafts(world, userId).map(({peer, draft, topicId}) => ({
    _: 'updateDraftMessage', peer: toPeer(peer), top_msg_id: topicId, draft
  }))),

  'messages.clearAllDrafts': ({world, userId}) => {
    listDrafts(world, userId).forEach(({peer, topicId}) => world.saveDraft(userId, peer, undefined, topicId));
    return true;
  },

  'messages.deleteHistory': deleteHistory,

  'channels.deleteHistory': (context, params) => {
    const {world, userId} = context;
    const channel = readableChannel(context, params.channel);
    const peer: PeerKey = `c${channel.id}`;
    const maxId = Math.min(params.max_id || Infinity, channel.nextId - 1);
    if(params.for_everyone) {
      if(!world.hasRight(userId, peer, 'delete_messages')) raise(400, 'CHAT_ADMIN_REQUIRED');
      // the message about the channel's creation is never deleted
      const ids = [...channel.messages.values()].flatMap(({id, content}) => id <= maxId && content.action?._ !== 'messageActionChannelCreate' ? id : []);
      world.delete(userId, peer, ids, true);
      return answerUpdates(context);
    }

    const dialog = world.dialog(userId, peer);
    if(maxId > (dialog.availableMinId ?? 0)) {
      dialog.availableMinId = maxId;
      world.readChannel(userId, channel.id, maxId);
      world.tell(userId, {_: 'updateChannelAvailableMessages', channel_id: channel.id, available_min_id: maxId});
    }
    return answerUpdates(context);
  },

  'messages.setTyping': ({world, userId}, {peer: input, top_msg_id: topicId, action}) => {
    const peer = world.resolve(userId, input);
    world.assertMember(userId, peer);
    if(isChannelKey(peer) && world.channel(peerNumber(peer)).broadcast) raise(403, 'CHAT_WRITE_FORBIDDEN');
    const id = peerNumber(peer), from = toPeer(`u${userId}`);
    const update: Update = isUserKey(peer) ? {_: 'updateUserTyping', user_id: userId, top_msg_id: topicId, action} :
      isGroupKey(peer) ? {_: 'updateChatUserTyping', chat_id: id, from_id: from, action} :
      {_: 'updateChannelUserTyping', channel_id: id, top_msg_id: topicId, from_id: from, action};
    world.membersOf(peer).forEach((member) => member !== userId && world.push(member, update));
    return true;
  },

  'messages.getDialogFilters': (context) => ({_: 'messages.dialogFilters', pFlags: {}, filters: filtersOf(context)}),

  'messages.updateDialogFilter': (context, {id, filter}) => {
    const {world, userId} = context;
    const filters = filtersOf(context);
    const index = filters.findIndex((filter) => filterId(filter) === id);
    if(id < 2 || id > 255) raise(400, 'FILTER_ID_INVALID');
    if(filter) {
      assertFilter(context, filter);
      const limit = limitOf(world.account(userId), 'dialog_filters_limit');
      if(index === -1 && filters.length - 1 >= limit) raise(400, 'DIALOG_FILTERS_TOO_MUCH');
      filters.splice(index === -1 ? filters.length : index, 1, {...filter, id});
    } else {
      if(index === -1) return true;
      filters.splice(index, 1);
    }
    world.tell(userId, {_: 'updateDialogFilter', pFlags: {}, id, filter: filter && {...filter, id}} as Update);
    return true;
  },

  'messages.updateDialogFiltersOrder': (context, params) => {
    const filters = filtersOf(context);
    const order = params.order as number[];
    // who names no default one has it first, as it always was
    const places = order.includes(DEFAULT_FILTER_ID) ? order : [DEFAULT_FILTER_ID, ...order];
    const placeOf = (filter: DialogFilter) => places.includes(filterId(filter)) ? places.indexOf(filterId(filter)) : places.length;
    filters.sort((a, b) => placeOf(a) - placeOf(b));
    context.world.tell(context.userId, {_: 'updateDialogFilterOrder', order});
    return true;
  },

  'messages.getSuggestedDialogFilters': (context) => filtersOf(context).length > 1 ? [] : [
    suggested('Unread', 'New messages from all chats.', {contacts: true, non_contacts: true, groups: true, broadcasts: true, bots: true, exclude_read: true}),
    suggested('Personal', 'Only messages from personal chats.', {contacts: true, non_contacts: true})
  ]
});
