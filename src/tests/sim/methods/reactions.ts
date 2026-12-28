import type {ChatReactions, MessagePeerReaction, MessageReactions, Reaction, ReactionCount, Update} from '@layer';
import {isChannelKey, isGroupKey, isUserKey, peerNumber, raise, toPeer, type Content, type Copy, type PeerKey, type World} from '../world.ts';
import {answerUpdates, defineMethods, onServer, packUpdates, pageByOrder, readablePeer, withPeers, type MethodContext, type SimServer} from '../server.ts';
import {APP_CONFIG, limitOf} from './boot.ts';
import {assertAdmin, assertRight} from './chats.ts';
import {answerHistory} from './messages.ts';

const MAX_UNIQUE_REACTIONS = APP_CONFIG.reactions_uniq_max;
const MAX_RECENT_REACTIONS = 3;
const MAX_LIST_LIMIT = 100;

type Given = {
  /** grows with every reaction of the server: the later, the bigger */
  order: number,
  userId: number,
  reaction: Reaction,
  date: number,
  big?: boolean,
  /** the author of the message has not seen it */
  unread?: boolean
};

type ChatSettings = {available: ChatReactions, limit?: number, paid?: boolean};

type ReactionsState = {
  /** of one message, whoever's copy of it, in the order they were put */
  given: WeakMap<Content, Given[]>,
  settings: Map<PeerKey, ChatSettings>,
  nextOrder: number
};

export const reactionKey = (reaction: Reaction) =>
  reaction._ === 'reactionEmoji' ? reaction.emoticon : reaction._ === 'reactionCustomEmoji' ? `custom/${reaction.document_id}` : reaction._;

/** Reactions of a server. Making them has everything the world renders - messages, rows of the list, topics - carry them */
function reactionsOf(server: SimServer): ReactionsState {
  return server.feature('reactions', () => {
    const {world} = server;
    const state: ReactionsState = {given: new WeakMap(), settings: new Map(), nextOrder: 1};
    const {renderMessage, renderDialog, renderTopic} = world;
    world.renderMessage = (viewerId, copy) => {
      const message = renderMessage.call(world, viewerId, copy);
      return message._ === 'message' && state.given.get(copy.content)?.length ? {...message, reactions: renderReactions(world, state, viewerId, copy)} : message;
    };
    world.renderDialog = (userId, peer) => ({
      ...renderDialog.call(world, userId, peer), unread_reactions_count: unreadReactions(world, state, userId, peer).length
    });
    world.renderTopic = (userId, channel, topic) => ({
      ...renderTopic.call(world, userId, channel, topic), unread_reactions_count: unreadReactions(world, state, userId, `c${channel.id}`, topic.id).length
    });
    return state;
  });
}

function settingsOf(server: SimServer, peer: PeerKey): ChatSettings {
  return reactionsOf(server).settings.get(peer) ?? {available: {_: 'chatReactionsAll', pFlags: {}}};
}

/** The fields of a chat's full info */
export function renderChatReactions(server: SimServer, peer: PeerKey) {
  const {available, limit} = settingsOf(server, peer);
  return {available_reactions: available, reactions_limit: limit};
}

export const isPaidReactionOn = (server: SimServer, peer: PeerKey) => !!settingsOf(server, peer).paid;

const isBroadcast = (world: World, peer: PeerKey) => isChannelKey(peer) && world.channel(peerNumber(peer)).broadcast;

function renderPeerReaction(viewerId: number, {content}: Copy, {userId, reaction, date, big, unread}: Given): MessagePeerReaction {
  const pFlags: MessagePeerReaction['pFlags'] = {};
  if(big) pFlags.big = true;
  if(unread && content.fromId === viewerId) pFlags.unread = true;
  if(userId === viewerId) pFlags.my = true;
  return {_: 'messagePeerReaction', pFlags, peer_id: toPeer(`u${userId}`), date, reaction};
}

function renderReactions(world: World, state: ReactionsState, viewerId: number, copy: Copy): MessageReactions {
  const given = state.given.get(copy.content) ?? [];
  const results = new Map<string, ReactionCount>();
  let chosen = 0;
  for(const {userId, reaction} of given) {
    const key = reactionKey(reaction);
    let result = results.get(key);
    if(!result) results.set(key, result = {_: 'reactionCount', reaction, count: 0});
    ++result.count;
    if(userId === viewerId) result.chosen_order = chosen++;
  }

  const pFlags: MessageReactions['pFlags'] = {};
  const isListed = !isBroadcast(world, copy.peer);
  if(isListed) pFlags.can_see_list = true;
  if(copy.peer === `u${viewerId}`) pFlags.reactions_as_tags = true;
  return {
    _: 'messageReactions', pFlags, results: [...results.values()].sort((a, b) => b.count - a.count),
    // who has reacted to a channel's post is told to nobody
    recent_reactions: isListed && given.length ?
      given.slice(-MAX_RECENT_REACTIONS).reverse().map((item) => renderPeerReaction(viewerId, copy, item)) :
      undefined
  };
}

const isUnread = (state: ReactionsState, userId: number, {content}: Copy) =>
  content.fromId === userId && !!state.given.get(content)?.some(({unread}) => unread);

function unreadReactions(world: World, state: ReactionsState, userId: number, peer: PeerKey, topicId?: number) {
  return world.history(userId, peer).filter((copy) => (topicId === undefined || copy.topicId === topicId) && isUnread(state, userId, copy));
}

/** For the methods which read what is in a message: whether there was something to read */
export function readReactionsOf({server, userId}: MethodContext, copy: Copy) {
  const state = reactionsOf(server);
  if(!isUnread(state, userId, copy)) return false;
  state.given.get(copy.content)!.forEach((item) => item.unread = undefined);
  return true;
}

const makeUpdate = (world: World, state: ReactionsState, viewerId: number, copy: Copy): Update => ({
  _: 'updateMessageReactions', peer: toPeer(copy.peer), msg_id: copy.id, top_msg_id: copy.topicId, reactions: renderReactions(world, state, viewerId, copy)
});

function tellReactions(world: World, state: ReactionsState, actorId: number, copy: Copy) {
  const tell = (viewerId: number, theirs: Copy) => world.tell(viewerId, () =>
    world.find(viewerId, theirs.peer, theirs.id) === theirs ? makeUpdate(world, state, viewerId, theirs) : undefined);
  if(isChannelKey(copy.peer)) {
    tell(actorId, copy);
    // a channel's subscribers are told nothing: they ask with messages.getMessagesReactions
    if(isBroadcast(world, copy.peer)) return;
    for(const id of world.membersOf(copy.peer)) if(id !== actorId) tell(id, copy);
    return;
  }

  for(const {account, copy: theirs} of world.toldOf(copy.content)) tell(account.id, theirs);
}

const knownEmoji = ({server, session}: MethodContext): Set<string> => server.feature('reactionEmoji', () =>
  new Set(session.invoke('messages.getAvailableReactions', {hash: 0}).reactions.map(({reaction}: {reaction: string}) => reaction)));

function assertReaction(context: MethodContext, reaction: Reaction) {
  if(reaction._ === 'reactionEmoji' ? !knownEmoji(context).has(reaction.emoticon) : reaction._ !== 'reactionCustomEmoji') raise(400, 'REACTION_INVALID');
}

function isAllowed({available}: ChatSettings, reaction: Reaction) {
  if(available._ === 'chatReactionsNone') return false;
  if(available._ === 'chatReactionsAll') return reaction._ !== 'reactionCustomEmoji' || !!available.pFlags?.allow_custom;
  return available.reactions.some((item) => reactionKey(item) === reactionKey(reaction));
}

function readChatReactions(context: MethodContext, input: ChatReactions): ChatReactions {
  if(input._ === 'chatReactionsNone') return {_: 'chatReactionsNone'};
  if(input._ === 'chatReactionsAll') return {_: 'chatReactionsAll', pFlags: input.pFlags?.allow_custom ? {allow_custom: true} : {}};
  input.reactions.forEach((reaction) => assertReaction(context, reaction));
  return {_: 'chatReactionsSome', reactions: input.reactions.map((reaction) => ({...reaction}))};
}

onServer(reactionsOf);

defineMethods({
  'messages.sendReaction': (context, params) => {
    const {world, server, userId} = context;
    const state = reactionsOf(server);
    const peer = readablePeer(context, params.peer);
    world.assertMember(userId, peer);
    const copy = world.find(userId, peer, params.msg_id);
    if(!copy || copy.content.action) return raise(400, 'MESSAGE_ID_INVALID');

    const wanted = ((params.reaction ?? []) as Reaction[]).filter(({_}) => _ !== 'reactionEmpty');
    const keys = wanted.map(reactionKey);
    wanted.forEach((reaction) => assertReaction(context, reaction));
    if(new Set(keys).size !== keys.length) raise(400, 'REACTION_INVALID');

    const given = state.given.get(copy.content) ?? [];
    const mine = given.filter((item) => item.userId === userId), others = given.filter((item) => item.userId !== userId);
    const mineKeys = mine.map(({reaction}) => reactionKey(reaction));
    if(keys.length === mineKeys.length && keys.every((key, idx) => key === mineKeys[idx])) raise(400, 'MESSAGE_NOT_MODIFIED');

    const account = world.account(userId);
    const isSaved = peer === `u${userId}`;
    const added = wanted.filter((reaction) => !mineKeys.includes(reactionKey(reaction)));
    const settings = settingsOf(server, peer);
    // the ones a chat has chosen are for everybody
    const isPremiumOnly = isSaved || settings.available._ !== 'chatReactionsSome' && added.some(({_}) => _ === 'reactionCustomEmoji');
    if(added.length && !account.premium && isPremiumOnly) raise(403, 'PREMIUM_ACCOUNT_REQUIRED');
    if(!isUserKey(peer) && added.some((reaction) => !isAllowed(settings, reaction))) raise(400, 'REACTION_INVALID');
    if(keys.length > limitOf(account, 'reactions_user_max')) raise(400, 'REACTIONS_TOO_MANY');
    const otherKeys = new Set(others.map(({reaction}) => reactionKey(reaction)));
    const isNewKind = added.some((reaction) => !otherKeys.has(reactionKey(reaction)));
    if(isNewKind && new Set([...otherKeys, ...keys]).size > (settings.limit ?? MAX_UNIQUE_REACTIONS)) raise(400, 'REACTIONS_TOO_MANY');

    const isTold = copy.content.fromId !== userId && !isBroadcast(world, peer);
    const next = wanted.map((reaction): Given => {
      const kept = mine.find((item) => reactionKey(item.reaction) === reactionKey(reaction));
      return kept ?? {
        order: 0, userId, reaction: {...reaction}, date: world.date, big: params.big || undefined, unread: isTold || undefined
      };
    });
    // moved among one's own, a reaction kept is as new as the ones around it
    let last = 0;
    for(const item of next) {
      if(item.order <= last) item.order = state.nextOrder++;
      last = item.order;
    }

    state.given.set(copy.content, [...others, ...next].sort((a, b) => a.order - b.order));
    tellReactions(world, state, userId, copy);
    return answerUpdates(context);
  },

  'messages.getMessagesReactions': (context, params) => {
    const {world, server, userId} = context;
    const state = reactionsOf(server);
    const peer = readablePeer(context, params.peer);
    return packUpdates(world, userId, (params.id as number[]).flatMap((id) => {
      const copy = world.find(userId, peer, id);
      return copy && state.given.get(copy.content)?.length ? [makeUpdate(world, state, userId, copy)] : [];
    }));
  },

  'messages.getMessageReactionsList': (context, params) => {
    const {world, server, userId} = context;
    const state = reactionsOf(server);
    const peer = readablePeer(context, params.peer);
    const copy = world.find(userId, peer, params.id) ?? raise(400, 'MSG_ID_INVALID');
    if(isBroadcast(world, peer)) raise(403, 'BROADCAST_FORBIDDEN');
    const wanted = params.reaction && reactionKey(params.reaction);
    const all = (state.given.get(copy.content) ?? []).filter(({reaction}) => !wanted || reactionKey(reaction) === wanted).reverse();
    const {page, next_offset} = pageByOrder(all, params, MAX_LIST_LIMIT);
    return withPeers(context, {
      _: 'messages.messageReactionsList', count: all.length, reactions: page.map((item) => renderPeerReaction(userId, copy, item)), next_offset
    });
  },

  'messages.setChatAvailableReactions': (context, params) => {
    const {world, server, userId} = context;
    const state = reactionsOf(server);
    const peer = readablePeer(context, params.peer);
    if(isUserKey(peer)) raise(400, 'PEER_ID_INVALID');
    assertAdmin(world, userId, peer);
    assertRight(world, userId, peer, 'change_info');
    const limit = params.reactions_limit;
    if(limit !== undefined && !(limit >= 1 && limit <= MAX_UNIQUE_REACTIONS)) raise(400, 'REACTIONS_COUNT_INVALID');

    const previous = settingsOf(server, peer);
    const next: ChatSettings = {
      available: readChatReactions(context, params.available_reactions), limit: limit ?? previous.limit, paid: params.paid_enabled ?? previous.paid
    };
    const describe = ({available, limit, paid}: ChatSettings) => JSON.stringify([
      available._, available._ === 'chatReactionsAll' && !!available.pFlags?.allow_custom,
      available._ === 'chatReactionsSome' && available.reactions.map(reactionKey), limit ?? MAX_UNIQUE_REACTIONS, !!paid
    ]);
    if(describe(next) === describe(previous)) raise(400, 'CHAT_NOT_MODIFIED');
    state.settings.set(peer, next);
    for(const id of world.membersOf(peer)) {
      world.tell(id, isGroupKey(peer) ? {_: 'updateChat', chat_id: peerNumber(peer)} : {_: 'updateChannel', channel_id: peerNumber(peer)});
    }
    return answerUpdates(context);
  },

  'messages.getUnreadReactions': (context, params) => {
    const {world, server, userId} = context;
    const state = reactionsOf(server);
    const peer = readablePeer(context, params.peer);
    return answerHistory(context, peer, unreadReactions(world, state, userId, peer, params.top_msg_id), params);
  },

  'messages.readReactions': (context, params) => {
    const {world, server, userId} = context;
    const state = reactionsOf(server);
    const peer = readablePeer(context, params.peer);
    const account = world.account(userId);
    const messages = unreadReactions(world, state, userId, peer, params.top_msg_id).map((copy) => {
      readReactionsOf(context, copy);
      return copy.id;
    });
    const counted = isChannelKey(peer) ? 0 : messages.length;
    if(counted) {
      const {date} = world;
      world.changeAccount(account, counted, (pts) => ({_: 'updateReadMessagesContents', messages, pts, pts_count: counted, date}));
    } else if(messages.length) {
      world.tell(userId, {
        _: 'updateChannelReadMessagesContents', pFlags: {}, channel_id: peerNumber(peer), top_msg_id: params.top_msg_id, messages
      } as Update);
    }

    return {_: 'messages.affectedHistory', pts: account.pts, pts_count: counted, offset: 0};
  }
});
