import {beforeEach, describe, expect, it} from 'vitest';
import lastItem from '@helpers/array/lastItem';
import {SimServer, keyOfName, scenarioIds, type Scenario, type SimSession} from './sim/index.ts';
import {getMethodType, writeResult} from './sim/mtproto/tl.ts';
import {call as callOf, inputPeerOf} from './sim/testing.ts';

const START = 1_800_000_000;
const scenario: Scenario = {
  users: {ann: {}, bob: {}, cat: {}, dan: {premium: true}},
  groups: {trip: {creator: 'ann', members: ['bob', 'cat', 'dan']}},
  channels: {
    club: {creator: 'ann', members: ['bob', 'cat', 'dan']}, news: {creator: 'ann', members: ['bob', 'cat'], broadcast: true},
    forum: {creator: 'ann', members: ['bob'], forum: true, topics: {one: {}, two: {}}}
  },
  messages: [
    {from: 'ann', to: 'bob', text: 'to bob'}, {from: 'ann', to: 'trip', text: 'to trip'}, {from: 'ann', to: 'club', text: 'to club'},
    {from: 'ann', to: 'news', text: 'to news'}, {from: 'ann', to: 'ann', text: 'to self'}, {from: 'dan', to: 'dan', text: 'to self'},
    {from: 'ann', to: 'forum', topic: 'one', text: 'in one'}, {from: 'ann', to: 'forum', topic: 'two', text: 'in two'}
  ]
};
const ids = scenarioIds(scenario);
type Name = 'ann' | 'bob' | 'cat' | 'dan';

let server: SimServer, time: number, sessions: {[name in Name]: SimSession}, pushed: {[name: string]: any[]};

beforeEach(() => {
  time = START;
  server = new SimServer({now: () => time * 1000, scenario});
  pushed = {};
  const connect = (name: string) => {
    const session = server.connect(ids[name]);
    pushed[name] = [];
    session.onUpdates = (updates: any) => {
      writeResult(updates, 'Updates');
      pushed[name].push(...updates.updates ?? [updates]);
    };
    return session;
  };
  sessions = {ann: connect('ann'), bob: connect('bob'), cat: connect('cat'), dan: connect('dan')};
});

const keyOf = (name: string) => keyOfName(scenario, ids, name);
const inputPeer = (viewer: string, name: string) => inputPeerOf(server, ids[viewer], keyOf(name));

const call = (viewer: Name, method: string, chat: string, params: any = {}, session = sessions[viewer]) =>
  callOf(session, method, {peer: inputPeer(viewer, chat), ...params});

const lastId = (viewer: string, chat: string) => lastItem(server.world.history(ids[viewer], keyOf(chat)))!.id;
const emoji = (emoticon: string) => ({_: 'reactionEmoji', emoticon});
const react = (viewer: Name, chat: string, ...emoticons: string[]) =>
  call(viewer, 'messages.sendReaction', chat, {msg_id: lastId(viewer, chat), reaction: emoticons.map(emoji)});
const message = (viewer: Name, chat: string) => call(viewer, 'messages.getHistory', chat, {limit: 1}).messages[0];
const counts = (reactions: any) => reactions.results.map(({reaction, count, chosen_order}: any) => [reaction.emoticon, count, chosen_order]);
const dialog = (viewer: Name, chat: string) =>
  call(viewer, 'messages.getPeerDialogs', chat, {peers: [{_: 'inputDialogPeer', peer: inputPeer(viewer, chat)}]}).dialogs[0];
const updatesOf = (list: any[], type: string) => list.filter(({_}) => _ === type);

const text = (text: string) => ({_: 'textWithEntities', text, entities: [] as any[]});
const bytes = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
const inputPoll = (pFlags: any = {}, more: any = {}, media: any = {}) => ({
  _: 'inputMediaPoll', poll: {
    _: 'poll', id: '0', hash: '0', pFlags: {creator: true, ...pFlags}, question: text('Where to?'),
    answers: ['Rome', 'Oslo', 'Bern'].map((name, idx) => ({_: 'pollAnswer', text: text(name), option: bytes(String(idx))})), ...more
  }, ...media
});
const sendPoll = (chat: string, ...args: Parameters<typeof inputPoll>) => {
  call('ann', 'messages.sendMedia', chat, {media: inputPoll(...args), message: '', random_id: server.randomLong()});
  return message('ann', chat).media.poll;
};

describe('reactions', () => {
  it('are added, replaced and removed, and everybody sees which are their own', () => {
    const [update] = react('bob', 'ann', '👍').updates;
    expect(update).toMatchObject({_: 'updateMessageReactions', peer: {_: 'peerUser', user_id: ids.ann}, msg_id: lastId('bob', 'ann')});
    expect(counts(update.reactions)).toEqual([['👍', 1, 0]]);
    expect(update.reactions.recent_reactions).toMatchObject([{pFlags: {my: true}, peer_id: {user_id: ids.bob}, date: START}]);

    const [told] = updatesOf(pushed.ann, 'updateMessageReactions');
    expect(told).toMatchObject({peer: {user_id: ids.bob}, msg_id: lastId('ann', 'bob')});
    expect(counts(told.reactions)).toEqual([['👍', 1, undefined]]);
    expect(told.reactions.recent_reactions[0].pFlags).toEqual({unread: true});

    react('bob', 'ann', '🔥');
    expect(counts(message('ann', 'bob').reactions)).toEqual([['🔥', 1, undefined]]);
    react('bob', 'ann');
    expect(message('ann', 'bob').reactions).toBeUndefined();
    expect(lastItem(updatesOf(pushed.ann, 'updateMessageReactions')).reactions.results).toEqual([]);
    expect(call('ann', 'messages.getMessagesReactions', 'bob', {id: [lastId('ann', 'bob')]}).updates).toEqual([]);
  });

  it('reach the other sessions of who has reacted, and not the one that has the answer', () => {
    const other = server.connect(ids.bob), got: any[] = [];
    other.onUpdates = (updates: any) => got.push(...updates.updates);
    react('bob', 'ann', '👍');
    expect(counts(got[0].reactions)).toEqual([['👍', 1, 0]]);
    expect(pushed.bob).toEqual([]);
  });

  it('are three for Premium and one for everybody else, the newest with the biggest order', () => {
    expect(() => react('bob', 'trip', '👍', '🔥')).toThrow('REACTIONS_TOO_MANY');
    react('dan', 'trip', '👍', '🔥', '🎉');
    expect(counts(message('dan', 'trip').reactions)).toEqual([['👍', 1, 0], ['🔥', 1, 1], ['🎉', 1, 2]]);
    react('dan', 'trip', '🔥', '🎉');
    react('bob', 'trip', '🎉');
    expect(counts(message('dan', 'trip').reactions)).toEqual([['🎉', 2, 1], ['🔥', 1, 0]]);
    expect(counts(message('bob', 'trip').reactions)).toEqual([['🎉', 2, 0], ['🔥', 1, undefined]]);
  });

  it('are refused when they change nothing or are none', () => {
    react('bob', 'ann', '👍');
    expect(() => react('bob', 'ann', '👍')).toThrow('MESSAGE_NOT_MODIFIED');
    expect(() => react('bob', 'ann', '🐁')).toThrow('REACTION_INVALID');
    expect(() => call('bob', 'messages.sendReaction', 'ann', {msg_id: 999, reaction: [emoji('👍')]})).toThrow('MESSAGE_ID_INVALID');
  });

  it('are tags in Saved Messages, for Premium alone', () => {
    expect(() => react('ann', 'ann', '👍')).toThrow('PREMIUM_ACCOUNT_REQUIRED');
    react('dan', 'dan', '👍');
    expect(message('dan', 'dan').reactions.pFlags.reactions_as_tags).toBe(true);
  });

  it('are listed by pages which new ones do not move', () => {
    for(const name of ['ann', 'bob', 'cat'] as const) react(name, 'club', name === 'cat' ? '🔥' : '👍');
    const list = (params: any) => call('ann', 'messages.getMessageReactionsList', 'club', {id: lastId('ann', 'club'), limit: 2, ...params});
    const names = ({reactions}: any) => reactions.map(({peer_id}: any) => peer_id.user_id);
    const first = list({});
    expect([first.count, names(first)]).toEqual([3, [ids.cat, ids.bob]]);
    expect(first.users.map(({id}: any) => id)).toEqual(expect.arrayContaining([ids.cat, ids.bob]));
    react('dan', 'club', '👍');
    const second = list({offset: first.next_offset});
    expect([names(second), second.next_offset]).toEqual([[ids.ann], undefined]);
    expect(names(list({reaction: emoji('🔥')}))).toEqual([ids.cat]);
  });

  it('of a channel\'s post are counted and do not name who has put them', () => {
    react('bob', 'news', '👍');
    const {reactions} = message('ann', 'news');
    expect(counts(reactions)).toEqual([['👍', 1, undefined]]);
    expect(reactions.pFlags.can_see_list).toBeUndefined();
    expect(reactions.recent_reactions).toBeUndefined();
    expect(dialog('ann', 'news').unread_reactions_count).toBe(0);
    expect(() => call('ann', 'messages.getMessageReactionsList', 'news', {id: lastId('ann', 'news'), limit: 10})).toThrow('BROADCAST_FORBIDDEN');
    expect(counts(call('cat', 'messages.getMessagesReactions', 'news', {id: [lastId('cat', 'news')]}).updates[0].reactions)).toEqual([['👍', 1, undefined]]);
  });

  it('are only the ones the chat allows', () => {
    const allow = (viewer: Name, available_reactions: any, more = {}) =>
      call(viewer, 'messages.setChatAvailableReactions', 'club', {available_reactions, ...more});
    const full = (name: string) => call('bob', 'channels.getFullChannel', name, {channel: {...inputPeer('bob', name), _: 'inputChannel'}}).full_chat;
    const some = {_: 'chatReactionsSome', reactions: [emoji('👍'), emoji('🔥')]};
    expect(() => allow('bob', some)).toThrow('CHAT_ADMIN_REQUIRED');
    expect(() => allow('ann', {_: 'chatReactionsSome', reactions: [emoji('🐁')]})).toThrow('REACTION_INVALID');
    allow('ann', some, {reactions_limit: 1});
    expect(full('club')).toMatchObject({available_reactions: some, reactions_limit: 1});
    expect(() => allow('ann', some)).toThrow('CHAT_NOT_MODIFIED');
    expect(() => react('bob', 'club', '🎉')).toThrow('REACTION_INVALID');
    react('bob', 'club', '👍');
    expect(() => react('cat', 'club', '🔥')).toThrow('REACTIONS_TOO_MANY');
    react('cat', 'club', '👍');
    allow('ann', {_: 'chatReactionsNone'});
    expect(() => react('dan', 'club', '👍')).toThrow('REACTION_INVALID');
    react('cat', 'club');
    expect(counts(message('ann', 'club').reactions)).toEqual([['👍', 1, undefined]]);
  });

  it('made by hand are everybody\'s in a chat which has chosen them, and need Premium elsewhere', () => {
    const custom = {_: 'reactionCustomEmoji', document_id: '5'};
    const put = (chat: string) => call('bob', 'messages.sendReaction', chat, {msg_id: lastId('bob', chat), reaction: [custom]});
    const allow = (available_reactions: any) => call('ann', 'messages.setChatAvailableReactions', 'club', {available_reactions});
    allow({_: 'chatReactionsAll', pFlags: {allow_custom: true}});
    expect(() => put('club')).toThrow('PREMIUM_ACCOUNT_REQUIRED');
    allow({_: 'chatReactionsSome', reactions: [custom]});
    put('club');
  });

  it('for Stars are told of in the full chat', () => {
    const flags = () => call('bob', 'channels.getFullChannel', 'news', {channel: {...inputPeer('bob', 'news'), _: 'inputChannel'}}).full_chat.pFlags;
    expect(flags().paid_reactions_available).toBeUndefined();
    call('ann', 'messages.setChatAvailableReactions', 'news', {available_reactions: {_: 'chatReactionsAll', pFlags: {}}, paid_enabled: true});
    expect(flags().paid_reactions_available).toBe(true);
  });

  it('and votes are over for who has left the group', () => {
    const poll = sendPoll('trip');
    const [bobs, cats] = [lastId('bob', 'trip'), lastId('cat', 'trip')];
    call('cat', 'messages.deleteChatUser', 'trip', {chat_id: ids.trip, user_id: {_: 'inputUserSelf'}});
    pushed.cat.length = 0;
    const reaction = [emoji('👍')], options = [poll.answers[0].option];
    expect(() => call('cat', 'messages.sendReaction', 'trip', {msg_id: cats, reaction})).toThrow('PEER_ID_INVALID');
    expect(() => call('cat', 'messages.sendVote', 'trip', {msg_id: cats, options})).toThrow('PEER_ID_INVALID');
    call('bob', 'messages.sendReaction', 'trip', {msg_id: bobs, reaction});
    call('bob', 'messages.sendVote', 'trip', {msg_id: bobs, options});
    expect(pushed.cat).toEqual([]);
  });

  it.each([['ann', 'bob', 'updateReadMessagesContents', 1], ['ann', 'club', 'updateChannelReadMessagesContents', 0]] as const)(
    'are unread for the author until read: %s with %s', (author, chat, type, counted) => {
      const other = server.connect(ids[author]), got: any[] = [];
      other.onUpdates = (updates: any) => got.push(...updates.updates);
      react('bob', chat === 'bob' ? 'ann' : chat, '👍');
      if(chat === 'club') react('cat', chat, '🔥');
      react(author, chat, '🎉');
      // of messages, not of reactions
      expect(dialog(author, chat).unread_reactions_count).toBe(1);
      expect(dialog('bob', chat === 'bob' ? 'ann' : chat).unread_reactions_count).toBe(0);
      const page = {offset_id: 0, add_offset: 0, limit: 10, max_id: 0, min_id: 0};
      expect(call(author, 'messages.getUnreadReactions', chat, page).messages.map(({id}: any) => id)).toEqual([lastId(author, chat)]);

      expect(call(author, 'messages.readReactions', chat)).toMatchObject({pts_count: counted, offset: 0, pts: server.world.account(ids[author]).pts});
      expect(updatesOf(got, type)).toMatchObject([{messages: [lastId(author, chat)]}]);
      expect(dialog(author, chat).unread_reactions_count).toBe(0);
      expect(message(author, chat).reactions.recent_reactions.some(({pFlags}: any) => pFlags.unread)).toBe(false);
      expect(call(author, 'messages.getUnreadReactions', chat, page).messages).toEqual([]);
    }
  );

  it('are read a topic at a time', () => {
    const [one, two] = server.world.history(ids.bob, keyOf('forum')).filter(({content}) => content.text.startsWith('in '));
    for(const {id} of [one, two]) call('bob', 'messages.sendReaction', 'forum', {msg_id: id, reaction: [emoji('👍')]});
    expect(updatesOf(pushed.ann, 'updateMessageReactions').map(({top_msg_id}) => top_msg_id)).toEqual([one.topicId, two.topicId]);
    call('ann', 'messages.readReactions', 'forum', {top_msg_id: one.topicId});
    expect(dialog('ann', 'forum').unread_reactions_count).toBe(1);
    const {topics} = call('ann', 'messages.getForumTopicsByID', 'forum', {topics: [one.topicId, two.topicId]});
    expect(topics.map(({unread_reactions_count}: any) => unread_reactions_count)).toEqual([0, 1]);
  });

  it('missed while away come with the difference', () => {
    const {pts, date, qts} = sessions.ann.invoke('updates.getState');
    sessions.ann.onUpdates = undefined;
    react('bob', 'ann', '👍');
    const difference = sessions.ann.invoke('updates.getDifference', {pts, date, qts});
    writeResult(difference, getMethodType('updates.getDifference')!);
    expect(counts(updatesOf(difference.other_updates, 'updateMessageReactions')[0].reactions)).toEqual([['👍', 1, undefined]]);
  });

  it('read since are not unread again in the difference', () => {
    const {pts, date, qts} = sessions.ann.invoke('updates.getState');
    react('bob', 'ann', '👍');
    time += 5;
    call('ann', 'messages.readReactions', 'bob');
    const {other_updates} = sessions.ann.invoke('updates.getDifference', {pts, date, qts});
    const told = updatesOf(other_updates, 'updateMessageReactions');
    expect(told).toHaveLength(1);
    expect(told[0].reactions.recent_reactions[0].pFlags.unread).toBeUndefined();
  });
});

describe('polls', () => {
  const vote = (viewer: Name, chat: string, ...options: string[]) =>
    call(viewer, 'messages.sendVote', chat, {msg_id: lastId(viewer, chat), options: options.map(bytes)});
  const media = (viewer: Name, chat: string) => message(viewer, chat).media;
  const votesOf = (results: any) => results.results?.map(({voters, pFlags}: any) => [voters, !!pFlags.chosen]);

  it('show the counts to who has voted, and to the rest only how many have', () => {
    const {id} = sendPoll('trip', {public_voters: true});
    const answer = vote('bob', 'trip', '1');
    expect(answer.updates).toMatchObject([{_: 'updateMessagePoll', poll_id: id, results: {total_voters: 1}}]);
    expect(votesOf(answer.updates[0].results)).toEqual([[0, false], [1, true], [0, false]]);
    const [told] = updatesOf(pushed.cat, 'updateMessagePoll');
    expect(told.results).toMatchObject({total_voters: 1, recent_voters: [{user_id: ids.bob}]});
    expect(told.results.results).toBeUndefined();
    expect(pushed.bob.some(({_}) => _ === 'updateMessagePoll')).toBe(false);

    vote('cat', 'trip', '1');
    expect(votesOf(media('cat', 'trip').results)).toEqual([[0, false], [2, true], [0, false]]);
    expect(media('dan', 'trip').results).toMatchObject({total_voters: 2, recent_voters: [{user_id: ids.cat}, {user_id: ids.bob}]});
    expect(media('dan', 'trip').results.results).toBeUndefined();
  });

  it('are the creator\'s for one account only', () => {
    sendPoll('trip');
    expect(media('ann', 'trip').poll.pFlags.creator).toBe(true);
    expect(media('bob', 'trip').poll.pFlags.creator).toBeUndefined();
  });

  it('of one answer take one, of several any number', () => {
    sendPoll('trip');
    expect(() => vote('bob', 'trip', '0', '1')).toThrow('OPTIONS_TOO_MUCH');
    expect(() => vote('bob', 'trip', '7')).toThrow('OPTION_INVALID');
    sendPoll('trip', {multiple_choice: true});
    vote('bob', 'trip', '2', '0');
    vote('cat', 'trip', '0');
    expect(media('bob', 'trip').results.total_voters).toBe(2);
    expect(votesOf(media('bob', 'trip').results)).toEqual([[2, true], [0, false], [1, true]]);
  });

  it('let a vote be taken back', () => {
    sendPoll('trip');
    vote('bob', 'trip', '1');
    vote('cat', 'trip', '1');
    const [{results}] = vote('bob', 'trip').updates;
    expect(results.total_voters).toBe(1);
    // without the options a client keeps the choice it knows
    expect(votesOf(results)).toEqual([[0, false], [1, false], [0, false]]);
    vote('bob', 'trip', '2');
    expect(votesOf(media('bob', 'trip').results)).toEqual([[0, false], [1, false], [1, true]]);
  });

  it('with results hidden until the end tell a voter only their own choice', () => {
    sendPoll('trip', {hide_results_until_close: true}, {close_date: START + 100});
    vote('bob', 'trip', '1');
    expect(votesOf(media('bob', 'trip').results)).toEqual([[undefined, false], [undefined, true], [undefined, false]]);
    time += 100;
    expect(() => vote('cat', 'trip', '1')).toThrow('MESSAGE_POLL_CLOSED');
    expect(media('cat', 'trip').poll.pFlags.closed).toBe(true);
    expect(votesOf(media('cat', 'trip').results)).toEqual([[0, false], [1, false], [0, false]]);
  });

  it('that are quizzes tell the right answer and the solution once answered, and are answered once', () => {
    sendPoll('trip', {quiz: true, revoting_disabled: true}, {}, {correct_answers: [2], solution: 'It is Bern', solution_entities: []});
    const correct = (results: any) => results.results?.map(({pFlags}: any) => !!pFlags.correct);
    expect(media('bob', 'trip').results.solution).toBeUndefined();
    const [{results}] = vote('bob', 'trip', '0').updates;
    expect(correct(results)).toEqual([false, false, true]);
    expect(results).toMatchObject({solution: 'It is Bern', solution_entities: []});
    const [told] = updatesOf(pushed.cat, 'updateMessagePoll');
    expect([told.results.results, told.results.solution]).toEqual([undefined, undefined]);
    expect(() => vote('bob', 'trip', '2')).toThrow('REVOTE_NOT_ALLOWED');
    expect(() => vote('bob', 'trip')).toThrow('REVOTE_NOT_ALLOWED');
  });

  it('closed stay closed without the message, and wherever they were forwarded', () => {
    const poll = sendPoll('trip');
    const forward = (more = {}) => call('bob', 'messages.forwardMessages', 'trip', {
      from_peer: inputPeer('bob', 'trip'), to_peer: inputPeer('bob', 'club'), id: [lastId('bob', 'trip')], random_id: [server.randomLong()], ...more
    });
    forward();
    const id = lastId('ann', 'trip');
    call('ann', 'messages.editMessage', 'trip', {id, media: {_: 'inputMediaPoll', poll: {...poll, hash: '0', pFlags: {...poll.pFlags, closed: true}}}});
    expect(updatesOf(pushed.dan, 'updateMessagePoll').pop()).toMatchObject({poll_id: poll.id, poll: {pFlags: {closed: true}}});
    call('ann', 'messages.deleteMessages', 'trip', {id: [id], revoke: true});
    expect(media('cat', 'club').poll.pFlags.closed).toBe(true);
    expect(() => vote('cat', 'club', '0')).toThrow('MESSAGE_POLL_CLOSED');
  });

  it('sent on without the author are polls of their own', () => {
    const {id} = sendPoll('trip', {quiz: true}, {}, {correct_answers: [2], solution: 'It is Bern', solution_entities: []});
    vote('bob', 'trip', '0');
    call('bob', 'messages.forwardMessages', 'trip', {
      from_peer: inputPeer('bob', 'trip'), to_peer: inputPeer('bob', 'club'), id: [lastId('bob', 'trip')], random_id: [server.randomLong()], drop_author: true
    });
    const {poll, results} = media('bob', 'club');
    expect(poll.id).not.toBe(id);
    expect(poll.pFlags.creator).toBe(true);
    expect(results).toMatchObject({total_voters: 0, solution: 'It is Bern'});
  });

  it('with a time to vote have all of it from when they are sent', () => {
    const {close_date} = sendPoll('trip', {}, {close_period: 60});
    expect(close_date).toBe(START + 60);
    call('ann', 'messages.sendMedia', 'club', {
      media: inputPoll({}, {close_period: 60}), message: '', random_id: server.randomLong(), schedule_date: START + 100
    });
    time += 100;
    server.tick();
    expect(media('bob', 'club').poll.close_date).toBe(START + 160);
    // the first one is over, its copy is not
    call('ann', 'messages.forwardMessages', 'trip', {
      from_peer: inputPeer('ann', 'trip'), to_peer: inputPeer('ann', 'club'), id: [lastId('ann', 'trip')], random_id: [server.randomLong()], drop_author: true
    });
    expect(media('bob', 'trip').poll.pFlags.closed).toBe(true);
    vote('bob', 'club', '0');
  });

  it('sent on later with their author keep the time they had', () => {
    sendPoll('trip', {}, {close_period: 60});
    call('ann', 'messages.forwardMessages', 'trip', {
      from_peer: inputPeer('ann', 'trip'), to_peer: inputPeer('ann', 'club'), id: [lastId('ann', 'trip')], random_id: [server.randomLong()], schedule_date: START + 100
    });
    time += 100;
    server.tick();
    expect(media('bob', 'club').poll.close_date).toBe(START + 60);
    expect(() => vote('bob', 'club', '0')).toThrow('MESSAGE_POLL_CLOSED');
  });

  it('scheduled are their author\'s', () => {
    call('ann', 'messages.sendMedia', 'trip', {media: inputPoll(), message: '', random_id: server.randomLong(), schedule_date: START + 100});
    const [{media: {poll}}] = call('ann', 'messages.getScheduledHistory', 'trip', {hash: '0'}).messages;
    expect(poll.pFlags.creator).toBe(true);
  });

  it('are closed by an edit of the message', () => {
    const poll = sendPoll('trip');
    vote('bob', 'trip', '1');
    const close = (viewer: Name) => call(viewer, 'messages.editMessage', 'trip', {
      id: lastId(viewer, 'trip'), media: {_: 'inputMediaPoll', poll: {...poll, hash: '0', pFlags: {...poll.pFlags, closed: true}}}
    });
    expect(() => close('bob')).toThrow('MESSAGE_AUTHOR_REQUIRED');
    close('ann');
    const [{message: edited}] = updatesOf(pushed.cat, 'updateEditMessage');
    expect(edited.media.poll.pFlags.closed).toBe(true);
    expect(votesOf(edited.media.results)).toEqual([[0, false], [1, false], [0, false]]);
    expect(() => vote('cat', 'trip', '1')).toThrow('MESSAGE_POLL_CLOSED');
  });

  it('forwarded are the same poll', () => {
    const {id} = sendPoll('trip');
    call('bob', 'messages.forwardMessages', 'trip', {
      from_peer: inputPeer('bob', 'trip'), to_peer: inputPeer('bob', 'club'), id: [lastId('bob', 'trip')], random_id: [server.randomLong()]
    });
    vote('cat', 'club', '0');
    expect(media('dan', 'trip').results.total_voters).toBe(1);
    expect(media('dan', 'trip').poll.id).toBe(id);
    expect(updatesOf(pushed.dan, 'updateMessagePoll')).toHaveLength(1);
  });

  it('give their results again, with the poll only to who has another version of it', () => {
    const {id, hash} = sendPoll('trip');
    vote('bob', 'trip', '1');
    const results = (poll_hash: any) => call('bob', 'messages.getPollResults', 'trip', {msg_id: lastId('bob', 'trip'), poll_hash}).updates[0];
    expect(results('0')).toMatchObject({_: 'updateMessagePoll', poll_id: id, poll: {id}, results: {total_voters: 1}});
    expect(results(hash).poll).toBeUndefined();
  });

  it('list the votes by pages, to who has voted', () => {
    sendPoll('trip', {public_voters: true, multiple_choice: true});
    const list = (params: any = {}) => call('dan', 'messages.getPollVotes', 'trip', {id: lastId('dan', 'trip'), limit: 2, ...params});
    vote('bob', 'trip', '0');
    expect(() => list()).toThrow('POLL_VOTE_REQUIRED');
    vote('cat', 'trip', '0', '1');
    vote('dan', 'trip', '0');
    const first = list({option: bytes('0')});
    expect(first).toMatchObject({count: 3, votes: [{_: 'messagePeerVoteInputOption'}, {_: 'messagePeerVoteInputOption'}]});
    const second = list({option: bytes('0'), offset: first.next_offset});
    expect(second.next_offset).toBeUndefined();
    const voters = [...first.votes, ...second.votes].map(({peer}: any) => peer.user_id);
    expect(voters.sort()).toEqual([ids.bob, ids.cat, ids.dan]);
    expect(list({option: bytes('1')})).toMatchObject({count: 1, votes: [{peer: {user_id: ids.cat}}]});
    expect(list().votes.find(({peer}: any) => peer.user_id === ids.cat)).toMatchObject({_: 'messagePeerVoteMultiple', options: [bytes('0'), bytes('1')]});
  });

  it('do not name the voters of an anonymous one', () => {
    sendPoll('trip');
    vote('bob', 'trip', '0');
    expect(media('bob', 'trip').results.recent_voters ?? []).toEqual([]);
    expect(() => call('bob', 'messages.getPollVotes', 'trip', {id: lastId('bob', 'trip'), limit: 10})).toThrow();
  });
});
