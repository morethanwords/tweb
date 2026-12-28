import type {Update} from '@layer';
import {
  GENERAL_TOPIC_ID, isChannelKey, isGroupKey, isUserKey, makeReply, peerNumber, raise, SimError, toPeer, type Copy, type NewMessage, type PeerKey, type World
} from '../world.ts';
import {copyPoll, startPoll, toMessageMedia} from '../media.ts';
import {answerUpdates, defineMethods, readablePeer, renderMessages, withPeers, type MethodContext, type Params} from '../server.ts';

import {assertCanSend} from './sendRights.ts';

export const MAX_TEXT_LENGTH = 4096;
const MAX_HISTORY_LIMIT = 100;

// * giving messages out

/** The window the API's offset_id / add_offset / limit describe, over a list sorted newest first. `position` is the anchor's own, counted from 1 at the newest: 16 when 15 are newer than `offset_id`. None without an anchor */
function sliceHistory(copies: Copy[], params: Params): {given: Copy[], position?: number} {
  const newestFirst = [...copies].reverse();
  const limit = Math.min(params.limit || 0, MAX_HISTORY_LIMIT);
  const {offset_id: offsetId = 0, offset_date: offsetDate = 0, add_offset: addOffset = 0, max_id: maxId = 0, min_id: minId = 0} = params;
  let from = 0;
  if(offsetId) from = countWhile(newestFirst, ({id}) => id >= offsetId);
  else if(offsetDate) from = countWhile(newestFirst, ({content}) => content.date >= offsetDate);
  const start = from + addOffset;
  const given = newestFirst.slice(Math.max(0, start), Math.max(0, start + limit))
  .filter(({id}) => (!maxId || id < maxId) && (!minId || id > minId));
  return {given, position: offsetId || offsetDate ? from : undefined};
}

function countWhile<T>(list: T[], check: (item: T) => boolean) {
  const index = list.findIndex((item) => !check(item));
  return index === -1 ? list.length : index;
}

export function answerHistory(context: MethodContext, peer: PeerKey, all: Copy[], params: Params) {
  const {world, userId} = context;
  const {given, position} = sliceHistory(all, params);
  const messages = renderMessages(context, given);
  const topics = isChannelKey(peer) ? topicsOf(world, userId, peer, given) : [];
  if(isChannelKey(peer)) {
    return withPeers(context, {
      _: 'messages.channelMessages', pFlags: {}, pts: world.channel(peerNumber(peer)).pts, count: all.length, offset_id_offset: position, messages, topics
    });
  }

  if(given.length === all.length) return withPeers(context, {_: 'messages.messages', messages, topics});
  return withPeers(context, {
    _: 'messages.messagesSlice', pFlags: {}, count: all.length, offset_id_offset: position, messages, topics
  });
}

export function topicsOf(world: World, userId: number, peer: PeerKey, copies: Copy[]) {
  const channel = world.channel(peerNumber(peer));
  return [...new Set(copies.map(({topicId}) => topicId))]
  .flatMap((id) => id === undefined ? [] : channel.topics.get(id) ?? [])
  .map((topic) => world.renderTopic(userId, channel, topic));
}

function getHistory(context: MethodContext, params: Params, filter?: (copy: Copy) => boolean) {
  const peer = readablePeer(context, params.peer);
  const history = context.world.history(context.userId, peer);
  const all = filter ? history.filter(filter) : history;
  return answerHistory(context, peer, all, params);
}

function getByIds(context: MethodContext, peer: PeerKey | undefined, inputs: any[]) {
  const {world, userId} = context;
  const messages = inputs.map((input) => {
    let copy = world.find(userId, peer, input.id);
    if(input._ === 'inputMessagePinned') copy = peer && world.history(userId, peer).filter(({pinned}) => pinned).pop();
    if(input._ === 'inputMessageReplyTo') copy = copy?.replyTo && world.find(userId, peer, copy.replyTo.id);
    return copy ? world.renderMessage(userId, copy) : {_: 'messageEmpty', pFlags: {}, id: input.id ?? 0};
  });
  return withPeers(context, peer ?
    {_: 'messages.channelMessages', pFlags: {}, pts: world.channel(peerNumber(peer)).pts, count: messages.length, messages, topics: []} :
    {_: 'messages.messages', messages, topics: []});
}

const FILTERS: {[filter: string]: (copy: Copy, userId: number) => boolean} = {
  inputMessagesFilterEmpty: () => true,
  inputMessagesFilterPinned: ({pinned}) => !!pinned,
  inputMessagesFilterMyMentions: ({content}, userId) => content.mentions.has(userId),
  inputMessagesFilterUrl: ({content}) => !!content.entities?.some(({_}) => _ === 'messageEntityUrl' || _ === 'messageEntityTextUrl'),
  inputMessagesFilterPhotos: ({content}) => content.media?._ === 'messageMediaPhoto',
  inputMessagesFilterVideo: ({content}) => hasAttribute(content.media, 'documentAttributeVideo'),
  inputMessagesFilterPhotoVideo: (copy, userId) => FILTERS.inputMessagesFilterPhotos(copy, userId) || FILTERS.inputMessagesFilterVideo(copy, userId),
  inputMessagesFilterDocument: ({content}) => content.media?._ === 'messageMediaDocument' &&
    !['documentAttributeVideo', 'documentAttributeAudio', 'documentAttributeSticker', 'documentAttributeAnimated'].some((name) => hasAttribute(content.media, name)),
  inputMessagesFilterMusic: ({content}) => hasAttribute(content.media, 'documentAttributeAudio', ({pFlags}) => !pFlags.voice),
  inputMessagesFilterVoice: ({content}) => hasAttribute(content.media, 'documentAttributeAudio', ({pFlags}) => !!pFlags.voice),
  inputMessagesFilterGif: ({content}) => hasAttribute(content.media, 'documentAttributeAnimated')
};
FILTERS.inputMessagesFilterRoundVoice = (copy, userId) => FILTERS.inputMessagesFilterVoice(copy, userId) ||
  hasAttribute(copy.content.media, 'documentAttributeVideo', ({pFlags}) => !!pFlags.round_message);

function hasAttribute(media: any, name: string, check: (attribute: any) => boolean = () => true) {
  return media?._ === 'messageMediaDocument' && !!media.document?.attributes?.some((attribute: any) => attribute._ === name && check(attribute));
}

function searchCheck(context: MethodContext, params: Params) {
  const check = FILTERS[params.filter?._ ?? 'inputMessagesFilterEmpty'];
  const query = (params.q ?? '').toLowerCase();
  const fromId = params.from_id && peerNumber(context.world.resolve(context.userId, params.from_id));
  return (copy: Copy) => {
    const {text, date, action} = copy.content;
    return !!check?.(copy, context.userId) &&
      (!query || !action && text.toLowerCase().includes(query)) &&
      (!fromId || copy.content.fromId === fromId) &&
      (!params.top_msg_id || copy.topicId === params.top_msg_id) &&
      (!params.min_date || date > params.min_date) && (!params.max_date || date < params.max_date);
  };
}

// * sending

type Sent = {copy: Copy, randomId: string | number};

/** A random_id once used is refused: a request sent again after a lost answer must not make a second message. One refused for another reason has used none: call what is returned once it is done */
export function checkRandomId({server, userId}: MethodContext, randomId: string | number) {
  const used = server.feature('randomIds', () => new Set<string>());
  const key = `${userId}/${randomId}`;
  if(used.has(key)) raise(500, 'RANDOM_ID_DUPLICATE');
  return () => used.add(key);
}

export function readReply(context: MethodContext, peer: PeerKey, params: Params): Pick<NewMessage, 'replyToId' | 'topicId' | 'quote'> {
  const {world, userId} = context;
  const reply = params.reply_to;
  const topicId = reply?.top_msg_id ?? params.top_msg_id;
  if(reply?._ !== 'inputReplyToMessage') return {topicId};
  const replied = world.find(userId, peer, reply.reply_to_msg_id);
  const channel = isChannelKey(peer) ? world.channel(peerNumber(peer)) : undefined;
  return {
    // a reply to what is deleted is sent as a plain message
    replyToId: replied?.id,
    topicId: topicId ?? (channel?.topics.has(reply.reply_to_msg_id) || channel?.deletedTopics?.has(reply.reply_to_msg_id) ? reply.reply_to_msg_id : undefined),
    quote: reply.quote_text === undefined ? undefined : {text: reply.quote_text, entities: reply.quote_entities, offset: reply.quote_offset}
  };
}

export type Outgoing = Omit<NewMessage, 'fromId' | 'peer'> & {randomId: string | number};

/**
 * Sends what a request asks for - now, or into the chat's scheduled ones - and answers as Telegram does: the ids first, then the messages.
 */
export function sendAll(context: MethodContext, params: Params, outgoing: Outgoing[]) {
  const {world, userId, server} = context;
  const peer = readablePeer(context, params.peer ?? params.to_peer);
  world.assertCanChange(userId, peer);
  outgoing = outgoing.map((message) => ({...message, entities: readEntities(context, message.entities)}));
  if(new Set(outgoing.map(({randomId}) => String(randomId))).size !== outgoing.length) raise(500, 'RANDOM_ID_DUPLICATE');
  const randomIds = outgoing.map(({randomId}) => checkRandomId(context, randomId));
  const isScheduled = params.schedule_date > world.date + 10;
  assertCanSend(context, peer, outgoing, isScheduled);
  if(isScheduled) {
    const answer = scheduleAll(context, peer, params.schedule_date, outgoing);
    randomIds.forEach((use) => use());
    if(params.clear_draft) world.saveDraft(userId, peer, undefined, outgoing[0].topicId);
    return answer;
  }

  const sent: Sent[] = outgoing.map((message) => ({randomId: message.randomId, copy: world.send({...message, fromId: userId, peer})}));
  randomIds.forEach((use) => use());
  if(params.clear_draft) world.saveDraft(userId, peer, undefined, outgoing[0].topicId);

  const [{copy}] = sent;
  const {content} = copy;
  if(server.shortUpdates && sent.length === 1 && isUserKey(peer) && peer !== `u${userId}` && params._isPlain && context.own.length === 1) {
    return {
      _: 'updateShortSentMessage', pFlags: {out: true}, id: copy.id, pts: world.account(userId).pts, pts_count: 1, date: content.date,
      media: content.media, entities: content.entities
    };
  }

  return answerUpdates(context, sent.map(({copy, randomId}): Update => ({_: 'updateMessageID', id: copy.id, random_id: randomId})));
}

function readEntities({world, userId}: MethodContext, entities?: any[]) {
  return entities?.map((entity) => entity._ === 'inputMessageEntityMentionName' ?
    {...entity, _: 'messageEntityMentionName', user_id: peerNumber(world.resolve(userId, entity.user_id))} : entity);
}

function assertText(text: string, canBeEmpty?: boolean) {
  if(!text.trim() && !canBeEmpty) raise(400, 'MESSAGE_EMPTY');
  if(text.length > MAX_TEXT_LENGTH) raise(400, 'MESSAGE_TOO_LONG');
}

export function readOptions(params: Params) {
  return {
    entities: params.entities, silent: params.silent, noforwards: params.noforwards, invertMedia: params.invert_media, replyMarkup: params.reply_markup,
    extra: params.effect ? {effect: params.effect} : undefined
  };
}

// * scheduled ones: ids of their own, a list per chat

function scheduledOf(world: World, userId: number, peer: PeerKey) {
  const {scheduled} = world.account(userId);
  if(!scheduled.has(peer)) scheduled.set(peer, []);
  return scheduled.get(peer)!;
}

const renderScheduled = (world: World, userId: number, copy: Copy) => ({...world.renderMessage(userId, copy), from_scheduled: undefined});

function scheduleAll(context: MethodContext, peer: PeerKey, date: number, outgoing: Outgoing[]) {
  const {world, userId, server} = context;
  const list = scheduledOf(world, userId, peer);
  const nextIds = server.feature('scheduledIds', () => new Map<number, number>());
  const topicIds = outgoing.map(({randomId: _, ...message}) => world.assertCanWrite({...message, fromId: userId, peer}));
  const updates = outgoing.map(({randomId, ...message}, idx): Update => {
    const topicId = topicIds[idx];
    const id = (nextIds.get(userId) ?? 0) + 1;
    nextIds.set(userId, id);
    const copy: Copy = {
      id, peer, unreadMentions: new Set(), topicId, replyTo: makeReply(message.replyToId, topicId, message.quote),
      content: {...message, text: message.text ?? '', uid: -id, fromId: userId, date, mentions: new Set()}
    };
    list.push(copy);
    sendWhenDue(context, copy, date);
    world.tell(userId, {_: 'updateNewScheduledMessage', message: renderScheduled(world, userId, copy)});
    return {_: 'updateMessageID', id, random_id: randomId};
  });
  return answerUpdates(context, updates);
}

function sendWhenDue(context: MethodContext, {id, peer, content}: Copy, date: number) {
  const {server, world, userId} = context;
  server.schedule(date, () => {
    // put off since
    if(content.date > world.date) return;
    try {
      sendScheduled(context, peer, [id]);
    } catch(err) {
      // nobody is there to be told: the author has left the chat or may not write any more, or its topic is closed
      if(!(err instanceof SimError)) throw err;
      takeScheduled(world, userId, peer, [id]);
      world.tell(userId, {_: 'updateDeleteScheduledMessages', peer: toPeer(peer), messages: [id]});
    }
  });
}

/** What cannot be sent stays scheduled */
function sendScheduled(context: MethodContext, peer: PeerKey, ids: number[]) {
  const {world, userId} = context;
  const ready = scheduledOf(world, userId, peer).filter(({id}) => ids.includes(id));
  if(!ready.length) return;
  ready.forEach(({topicId, content: {action}}) => world.assertCanWrite({fromId: userId, peer, topicId, action}));
  assertCanSend(context, peer, ready.map(({content}) => content), true);
  takeScheduled(world, userId, peer, ids);
  const sent = ready.map(({content: {uid, date, mentions, fromId, ...content}, topicId}) => {
    // one sent on with its author is the same poll, with the time it has had
    const media = content.fwdFrom ? content.media : startPoll(world, content.media);
    return world.send({...content, media, fromId: userId, peer, topicId, fromScheduled: true});
  });
  world.tell(userId, {_: 'updateDeleteScheduledMessages', peer: toPeer(peer), messages: ready.map(({id}) => id), sent_messages: sent.map(({id}) => id)});
}

function takeScheduled(world: World, userId: number, peer: PeerKey, ids: number[]) {
  const list = scheduledOf(world, userId, peer);
  const taken = list.filter(({id}) => ids.includes(id));
  world.account(userId).scheduled.set(peer, list.filter(({id}) => !ids.includes(id)));
  return taken;
}

defineMethods({
  'messages.getHistory': (context, params) => getHistory(context, params),
  'messages.getReplies': (context, params) => getHistory(context, params, ({topicId}) => (topicId ?? GENERAL_TOPIC_ID) === params.msg_id),
  'messages.search': (context, params) => getHistory(context, params, searchCheck(context, params)),
  'messages.getUnreadMentions': (context, params) => getHistory(context, params, (copy) =>
    copy.unreadMentions.has(context.userId) && (!params.top_msg_id || copy.topicId === params.top_msg_id)),
  'messages.getMessages': (context, params) => getByIds(context, undefined, params.id),
  'channels.getMessages': (context, params) => getByIds(context, readablePeer(context, params.channel), params.id),

  'messages.searchGlobal': (context, params) => {
    const {world, userId} = context;
    const check = searchCheck(context, params);
    const all = world.listDialogs(userId)
    .reduce<Copy[]>((copies, {dialog}) => copies.concat(world.history(userId, dialog.peer).filter(check)), [])
    .sort((a, b) => b.content.date - a.content.date || b.content.uid - a.content.uid);
    const from = params.offset_id ? all.findIndex(({id, peer}) => id === params.offset_id && peer === world.resolve(userId, params.offset_peer)) + 1 : 0;
    const given = all.slice(from, from + params.limit);
    return withPeers(context, {
      _: 'messages.messagesSlice', pFlags: {}, count: all.length, next_rate: given.length ? given[given.length - 1].content.date : undefined,
      messages: renderMessages(context, given), topics: []
    });
  },

  'messages.getSearchCounters': (context, params) => {
    const peer = readablePeer(context, params.peer);
    const history = context.world.history(context.userId, peer);
    return params.filters.map((filter: any) => ({
      _: 'messages.searchCounter', pFlags: {}, filter, count: history.filter(searchCheck(context, {...params, filter})).length
    }));
  },

  'messages.sendMessage': (context, params) => {
    assertText(params.message);
    const peer = context.world.resolve(context.userId, params.peer);
    return sendAll(context, {...params, _isPlain: true}, [{
      ...readReply(context, peer, params), ...readOptions(params), randomId: params.random_id, text: params.message
    }]);
  },

  'messages.forwardMessages': (context, params) => {
    const {world, userId} = context;
    const from = readablePeer(context, params.from_peer), to = world.resolve(userId, params.to_peer);
    // what is not there any more is left out without a word, the rest goes (tdlib: 'Message was not forwarded')
    const copies = (params.id as number[]).map((id, idx) => ({source: world.find(userId, from, id), randomId: params.random_id[idx]}))
    .filter(({source}) => source && !source.content.action);
    if(!copies.length) raise(400, 'MESSAGE_ID_INVALID');
    if(isChannelKey(from) && world.channel(peerNumber(from)).noforwards || copies.some(({source}) => source!.content.noforwards)) raise(400, 'CHAT_FORWARDS_RESTRICTED');
    const albums = new Map<string, string>();
    return sendAll(context, {...params, peer: params.to_peer}, copies.map(({source, randomId}) => {
      const {id, content} = source!;
      const {groupedId} = content;
      if(groupedId && !albums.has(groupedId)) albums.set(groupedId, context.server.randomLong());
      return {
        ...readReply(context, to, params), randomId, text: params.drop_media_captions && content.media ? '' : content.text,
        entities: params.drop_media_captions && content.media ? undefined : content.entities, media: params.drop_author ? copyPoll(context, content.media) : content.media, silent: params.silent,
        noforwards: params.noforwards, invertMedia: content.invertMedia, groupedId: groupedId && albums.get(groupedId),
        fwdFrom: params.drop_author ? undefined : forwardHeader(source!, from, to === `u${userId}` ? id : undefined)
      };
    }));
  },

  'messages.editMessage': (context, params) => {
    const {world, userId} = context;
    const peer = readablePeer(context, params.peer);
    if(params.schedule_date) {
      const copy = scheduledOf(world, userId, peer).find(({id}) => id === params.id) ?? raise(400, 'MESSAGE_ID_INVALID');
      // refused, it leaves the message as it was
      const text = params.message !== undefined && {text: params.message, entities: readEntities(context, params.entities)};
      const media = params.media && {media: toMessageMedia(context, params.media, copy.content.media)};
      Object.assign(copy.content, {date: params.schedule_date}, text, media);
      sendWhenDue(context, copy, params.schedule_date);
      world.tell(userId, {_: 'updateNewScheduledMessage', message: renderScheduled(world, userId, copy)});
      return answerUpdates(context);
    }

    const copy = world.find(userId, peer, params.id) ?? raise(400, 'MESSAGE_ID_INVALID');
    const {content} = copy;
    world.assertCanChange(userId, peer);
    if(content.action || content.fwdFrom || content.fromId !== userId && !(content.post && world.hasRight(userId, peer, 'edit_messages'))) raise(403, 'MESSAGE_AUTHOR_REQUIRED');
    const text = params.message ?? content.text;
    assertText(text, !!content.media);
    if(params.media?._ === 'inputMediaEmpty') raise(400, 'MEDIA_EMPTY');
    const media = params.media && toMessageMedia(context, params.media, content.media);
    const entities = readEntities(context, params.entities);
    const dropsPage = params.no_webpage && content.media?._ === 'messageMediaWebPage';
    const isSame = text === content.text && JSON.stringify(entities ?? []) === JSON.stringify(content.entities ?? []) && !media && !dropsPage;
    if(isSame && params.reply_markup === undefined) raise(400, 'MESSAGE_NOT_MODIFIED');
    world.edit(userId, copy, {
      text, entities, ...(media ? {media} : dropsPage && {media: undefined}), ...(params.reply_markup && {replyMarkup: params.reply_markup}),
      invertMedia: params.invert_media
    });
    return answerUpdates(context);
  },

  'messages.deleteMessages': ({world, userId}, params) => {
    // in a basic group only its admins delete another's message for everybody
    const isForbidden = params.revoke && (params.id as number[]).some((id) => {
      const copy = world.find(userId, undefined, id);
      return copy && isGroupKey(copy.peer) && copy.content.fromId !== userId && !world.hasRight(userId, copy.peer, 'delete_messages');
    });
    if(isForbidden) raise(403, 'MESSAGE_DELETE_FORBIDDEN');
    return {_: 'messages.affectedMessages', ...world.delete(userId, undefined, params.id, !!params.revoke)};
  },

  'channels.deleteMessages': (context, params) => {
    const {world, userId} = context;
    const peer = readablePeer(context, params.channel);
    const canDelete = world.hasRight(userId, peer, 'delete_messages');
    if((params.id as number[]).some((id) => world.find(userId, peer, id)?.content.fromId !== userId && world.find(userId, peer, id) && !canDelete)) {
      raise(403, 'MESSAGE_DELETE_FORBIDDEN');
    }
    return {_: 'messages.affectedMessages', ...world.delete(userId, peer, params.id, true)};
  },

  'messages.updatePinnedMessage': (context, params) => {
    const {world, userId} = context;
    const peer = readablePeer(context, params.peer);
    world.assertCanChange(userId, peer);
    const isBroadcast = isChannelKey(peer) && world.channel(peerNumber(peer)).broadcast;
    // a channel has no right of its own for it
    if(!isUserKey(peer) && !world.hasRight(userId, peer, isBroadcast ? 'edit_messages' : 'pin_messages')) raise(400, 'CHAT_ADMIN_REQUIRED');
    const copy = world.find(userId, peer, params.id) ?? raise(400, 'MESSAGE_ID_INVALID');
    if(!!copy.pinned === !params.unpin) raise(400, 'CHAT_NOT_MODIFIED');
    world.pin(userId, copy, !params.unpin, params.pm_oneside);
    if(!params.unpin && !params.pm_oneside && !isBroadcast) {
      world.send({fromId: userId, peer, action: {_: 'messageActionPinMessage'}, replyToId: copy.id, topicId: copy.topicId, silent: params.silent});
    }
    return answerUpdates(context);
  },

  'messages.getScheduledHistory': (context, params) => {
    const {world, userId} = context;
    const list = scheduledOf(world, userId, readablePeer(context, params.peer));
    const messages = [...list].sort((a, b) => b.content.date - a.content.date || b.id - a.id).map((copy) => renderScheduled(world, userId, copy));
    return withPeers(context, {_: 'messages.messages', messages, topics: []});
  },

  'messages.getScheduledMessages': (context, params) => {
    const {world, userId} = context;
    const messages = scheduledOf(world, userId, readablePeer(context, params.peer)).filter(({id}) => params.id.includes(id))
    .map((copy) => renderScheduled(world, userId, copy));
    return withPeers(context, {_: 'messages.messages', messages, topics: []});
  },

  'messages.sendScheduledMessages': (context, params) => {
    sendScheduled(context, readablePeer(context, params.peer), params.id);
    return answerUpdates(context);
  },

  'messages.deleteScheduledMessages': (context, params) => {
    const {world, userId} = context;
    const peer = readablePeer(context, params.peer);
    const messages = takeScheduled(world, userId, peer, params.id).map(({id}) => id);
    if(messages.length) world.tell(userId, {_: 'updateDeleteScheduledMessages', peer: toPeer(peer), messages});
    return answerUpdates(context);
  }
});

function forwardHeader({id, content, peer}: Copy, from: PeerKey, savedFromId?: number) {
  // a forward of a forward keeps naming the first author
  const saved = savedFromId === undefined ? {} : {saved_from_peer: toPeer(from), saved_from_msg_id: id};
  if(content.fwdFrom) return {...content.fwdFrom, saved_from_peer: undefined, saved_from_msg_id: undefined, ...saved};
  return {
    _: 'messageFwdHeader', pFlags: {}, from_id: content.post ? toPeer(peer) : toPeer(`u${content.fromId}`), date: content.date,
    channel_post: content.post ? id : undefined, ...saved
  };
}
