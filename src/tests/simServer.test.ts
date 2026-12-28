import {describe, expect, it} from 'vitest';
import lastItem from '@helpers/array/lastItem';
import {SimServer, keyOfName, scenarioIds, toPeer, type PeerKey, type Scenario, type SimSession} from './sim/index.ts';
import {peerKeyOf} from './sim/server.ts';
import {writeResult} from './sim/mtproto/tl.ts';
import {call, inputPeerOf} from './sim/testing.ts';

const START = 1_800_000_000;

function box(scenario: Scenario, options: {differenceLimit?: number} = {}) {
  let time = START;
  const ids = scenarioIds(scenario);
  const server = new SimServer({now: () => time * 1000, scenario, ...options});
  const keyOf = (name: string) => keyOfName(scenario, ids, name);
  const inputPeer = (viewer: string, name: string) => inputPeerOf(server, ids[viewer], keyOf(name));
  return {
    server, ids, keyOf, inputPeer, wait: (seconds: number) => time += seconds,
    inputUser: (viewer: string, name: string) => ({_: 'inputUser', user_id: ids[name], access_hash: server.world.accessHash(ids[viewer], keyOf(name))}),
    inputChannel: (viewer: string, name: string) => ({...inputPeer(viewer, name), _: 'inputChannel'}),
    dialogPeer: (viewer: string, name: string) => ({_: 'inputDialogPeer', peer: inputPeer(viewer, name)}),
    say: (session: SimSession, viewer: string, name: string, message: string, more = {}) =>
      call(session, 'messages.sendMessage', {peer: inputPeer(viewer, name), message, random_id: server.randomLong(), ...more}),
    dialog: (viewer: string, name: string) => {
      const result = call(server.connect(ids[viewer]), 'messages.getPeerDialogs', {peers: [{_: 'inputDialogPeer', peer: inputPeer(viewer, name)}]});
      return result.dialogs[0];
    }
  };
}

const FIRST_PAGE = {offset_date: 0, offset_id: 0, offset_peer: {_: 'inputPeerEmpty'}, limit: 20, hash: '0'};
const flatten = (updates: any): any[] => {
  writeResult(updates, 'Updates');
  return updates.updates ?? [updates];
};

const people: Scenario['users'] = {
  ann: {phone: '9996610001', username: 'ann_a', contacts: ['bob']}, bob: {phone: '9996610002', username: 'bob_b'}, cat: {username: 'cat_c'}
};

describe('a page of the history', () => {
  // Telegram's own: add_offset moves the page off the anchor to the newer ones, offset_id_offset is the anchor's place counted from 1 at the newest
  it.each([
    ['the newest', {limit: 3}, [50, 49, 48], undefined],
    ['older than the anchor', {offset_id: 35, limit: 3}, [34, 33, 32], 16],
    ['around the anchor', {offset_id: 35, add_offset: -3, limit: 5}, [37, 36, 35, 34, 33], 16],
    ['the anchor alone', {offset_id: 50, add_offset: -1, limit: 1}, [50], 1],
    ['newer than there are', {offset_id: 49, add_offset: -5, limit: 6}, [50, 49, 48], 2],
    ['past the oldest', {offset_id: 1, limit: 20}, [], 50],
    ['between two ids', {max_id: 12, min_id: 9, offset_id: 20, limit: 20}, [11, 10], 31]
  ])('%s', (_, params, ids, position) => {
    const {server, ids: {ann}, inputPeer} = box({
      users: people, messages: Array.from({length: 50}, (_, idx) => ({from: 'ann', to: 'bob', text: `${idx + 1}`}))
    });
    const page = call(server.connect(ann), 'messages.getHistory', {peer: inputPeer('ann', 'bob'), ...params});
    expect(page.messages.map(({id}: any) => id)).toEqual(ids);
    expect(page).toMatchObject({count: 50});
    expect(page.offset_id_offset).toBe(position);
  });
});

describe('sending', () => {
  it('takes a random_id once, and not for a message it has refused', () => {
    const {server, ids, inputPeer} = box({users: people, channels: {news: {creator: 'bob', members: ['ann'], broadcast: true}}});
    const ann = server.connect(ids.ann);
    const send = (name: string, random_id: string) => () => call(ann, 'messages.sendMessage', {peer: inputPeer('ann', name), message: 'hi', random_id});
    expect(send('news', '1')).toThrow('CHAT_WRITE_FORBIDDEN');
    expect(send('news', '1')).toThrow('CHAT_WRITE_FORBIDDEN');
    send('bob', '2')();
    expect(send('bob', '2')).toThrow('RANDOM_ID_DUPLICATE');
  });
});

describe('rules of sending and reading', () => {
  const later = (server: SimServer, viewer: number) => call(server.connect(viewer), 'updates.getState').date;

  it('sends a scheduled message at the time it was put off to, and drops one that cannot be sent', () => {
    const {server, ids, inputPeer, say, wait} = box({users: people, groups: {trip: {creator: 'bob', members: ['ann']}}});
    const ann = server.connect(ids.ann), date = later(server, ids.ann);
    const texts = () => call(ann, 'messages.getHistory', {peer: inputPeer('ann', 'bob'), limit: 10}).messages.map(({message}: any) => message);
    const told: any[] = [];
    server.connect(ids.ann).onUpdates = (updates) => told.push(...flatten(updates));
    say(ann, 'ann', 'trip', 'too late', {schedule_date: date + 100});
    say(ann, 'ann', 'bob', 'in time', {schedule_date: date + 100});
    say(ann, 'ann', 'bob', 'put off', {schedule_date: date + 100});
    const [{id}] = call(ann, 'messages.getScheduledHistory', {peer: inputPeer('ann', 'bob'), hash: '0'}).messages.filter(({message}: any) => message === 'put off');
    call(ann, 'messages.editMessage', {peer: inputPeer('ann', 'bob'), id, schedule_date: date + 1000});
    call(ann, 'messages.deleteChatUser', {chat_id: ids.trip, user_id: {_: 'inputUserSelf'}});
    wait(101);
    expect(texts()).toEqual(['in time']);
    expect(told).toContainEqual({_: 'updateDeleteScheduledMessages', peer: toPeer(`g${ids.trip}`), messages: [1]});
    wait(900);
    expect(texts()).toEqual(['put off', 'in time']);
  });

  it('refuses to schedule what could not be sent, and keeps what cannot be sent now', () => {
    const {server, ids, say, inputPeer} = box({users: people, channels: {
      news: {creator: 'ann', members: ['bob'], broadcast: true}, club: {creator: 'ann', members: ['bob'], forum: true, topics: {cats: {}}}
    }});
    const bob = server.connect(ids.bob), schedule_date = later(server, ids.bob) + 100;
    expect(() => say(bob, 'bob', 'news', 'hi', {schedule_date})).toThrow('CHAT_WRITE_FORBIDDEN');
    const channel = server.world.channel(ids.club), top_msg_id = [...channel.topics.keys()].find((id) => id !== 1)!;
    const reply_to = {_: 'inputReplyToMessage', reply_to_msg_id: top_msg_id, top_msg_id};
    say(bob, 'bob', 'club', 'hi', {schedule_date, reply_to});
    const scheduled = () => call(bob, 'messages.getScheduledHistory', {peer: inputPeer('bob', 'club'), hash: '0'}).messages;
    expect(scheduled()).toMatchObject([{reply_to: {reply_to_msg_id: top_msg_id, pFlags: {forum_topic: true}}}]);
    channel.topics.get(top_msg_id)!.closed = true;
    expect(() => call(bob, 'messages.sendScheduledMessages', {peer: inputPeer('bob', 'club'), id: [scheduled()[0].id]})).toThrow('TOPIC_CLOSED');
    expect(scheduled()).toHaveLength(1);
    call(server.connect(ids.ann), 'messages.deleteTopicHistory', {peer: inputPeer('ann', 'club'), top_msg_id});
    expect(() => say(bob, 'bob', 'club', 'hi', {reply_to: {_: 'inputReplyToMessage', reply_to_msg_id: top_msg_id}})).toThrow('TOPIC_DELETED');
  });

  it('lets the author of a closed topic write in it', () => {
    const {server, ids, say, inputPeer} = box({users: people, channels: {club: {creator: 'ann', members: ['bob', 'cat'], forum: true}}});
    const bob = server.connect(ids.bob), peer = inputPeer('bob', 'club');
    const {updates} = call(bob, 'messages.createForumTopic', {peer, title: 'Mine', random_id: '1'});
    const topicId = updates.find(({_}: any) => _ === 'updateMessageID').id;
    call(bob, 'messages.editForumTopic', {peer, topic_id: topicId, closed: true});
    const reply_to = {_: 'inputReplyToMessage', reply_to_msg_id: topicId, top_msg_id: topicId};
    say(bob, 'bob', 'club', 'still here', {reply_to});
    expect(() => say(server.connect(ids.cat), 'cat', 'club', 'and me', {reply_to})).toThrow('TOPIC_CLOSED');
  });

  it('clears the history of a group one has left for all their sessions', () => {
    const {server, ids, inputPeer} = box({
      users: people, groups: {trip: {creator: 'ann', members: ['bob']}}, messages: [{from: 'ann', to: 'trip', text: 'one'}, {from: 'ann', to: 'trip', text: 'two'}]
    });
    const bob = server.connect(ids.bob), got: any[] = [];
    call(bob, 'messages.deleteChatUser', {chat_id: ids.trip, user_id: {_: 'inputUserSelf'}});
    server.connect(ids.bob).onUpdates = (updates) => got.push(...flatten(updates));
    call(bob, 'messages.deleteHistory', {just_clear: true, peer: inputPeer('bob', 'trip'), max_id: 0});
    expect(got.map(({_}) => _).sort()).toEqual(['updateDeleteMessages', 'updateEditMessage']);
  });

  it('takes a scenario with what was written before a topic was closed', () => {
    const {server, ids, say, inputPeer} = box({
      users: people, channels: {club: {creator: 'ann', members: ['bob'], forum: true, topics: {cats: {closed: true}}}},
      messages: [{from: 'bob', to: 'club', topic: 'cats', text: 'before'}]
    });
    const bob = server.connect(ids.bob), {topicId} = lastItem(server.world.history(ids.bob, `c${ids.club}`))!;
    const reply_to = {_: 'inputReplyToMessage', reply_to_msg_id: topicId, top_msg_id: topicId};
    expect(call(bob, 'messages.getHistory', {peer: inputPeer('bob', 'club'), limit: 1}).messages).toMatchObject([{message: 'before'}]);
    expect(() => say(bob, 'bob', 'club', 'after', {reply_to})).toThrow('TOPIC_CLOSED');
  });

  it('names the sender\'s own id in the answer to a message sent to a group', () => {
    const {server, ids, keyOf, say} = box({
      users: people, groups: {trip: {creator: 'bob', members: ['ann', 'cat']}}, messages: [{from: 'cat', to: 'ann', text: 'moves the ids of ann on'}]
    });
    const {id} = flatten(say(server.connect(ids.ann), 'ann', 'trip', 'mine')).find((update) => update._ === 'updateMessageID')!;
    expect(server.world.find(ids.ann, keyOf('trip'), id)?.content.text).toBe('mine');
  });

  it('counts no plain message of a topic as a mention of who has started it', () => {
    const {server, ids, keyOf, say} = box({users: people, channels: {camp: {creator: 'bob', members: ['ann'], forum: true, topics: {food: {title: 'Food'}}}}});
    const {world} = server, topic = [...world.channel(ids.camp).topics.values()].find(({title}) => title === 'Food')!;
    say(server.connect(ids.ann), 'ann', 'camp', 'plain', {reply_to: {_: 'inputReplyToMessage', reply_to_msg_id: topic.id}});
    const plain = world.topMessage(ids.ann, keyOf('camp'))!;
    expect([plain.topicId, plain.content.mentions.size]).toEqual([topic.id, 0]);
    say(server.connect(ids.bob), 'bob', 'camp', 'mine', {reply_to: {_: 'inputReplyToMessage', reply_to_msg_id: topic.id}});
    say(server.connect(ids.ann), 'ann', 'camp', 'an answer', {reply_to: {_: 'inputReplyToMessage', reply_to_msg_id: world.topMessage(ids.bob, keyOf('camp'))!.id, top_msg_id: topic.id}});
    expect([...world.topMessage(ids.ann, keyOf('camp'))!.content.mentions]).toEqual([ids.bob]);
  });

  it('tells one who has cleared a channel nothing more of what was there', () => {
    const {server, ids, keyOf, say, inputChannel} = box({users: people, channels: {club: {creator: 'bob', members: ['ann']}}});
    const {pts} = server.world.channel(ids.club), ann = server.connect(ids.ann), bob = server.connect(ids.bob);
    say(bob, 'bob', 'club', 'old');
    const {id} = server.world.topMessage(ids.bob, keyOf('club'))!;
    call(ann, 'channels.deleteHistory', {channel: inputChannel('ann', 'club'), max_id: id});
    const got: any[] = [];
    ann.onUpdates = (updates) => got.push(...flatten(updates));
    call(bob, 'messages.editMessage', {peer: {...inputChannel('bob', 'club'), _: 'inputPeerChannel'}, id, message: 'edited'});
    expect(got.filter(({_}) => _ === 'updateEditChannelMessage')).toEqual([]);
    const difference = call(ann, 'updates.getChannelDifference', {channel: inputChannel('ann', 'club'), filter: {_: 'channelMessagesFilterEmpty'}, pts, limit: 100});
    expect([difference.new_messages ?? [], (difference.other_updates ?? []).filter(({_}: any) => _ === 'updateEditChannelMessage')]).toEqual([[], []]);
  });

  it('does nothing of a batch with a random_id used twice, now or scheduled', () => {
    const {server, ids, inputPeer, say} = box({users: people});
    const ann = server.connect(ids.ann), peer = inputPeer('ann', 'bob');
    say(ann, 'ann', 'bob', 'one');
    const [{id}] = server.world.history(ids.ann, `u${ids.bob}`);
    for(const more of [{}, {schedule_date: START + 1000}]) {
      expect(() => call(ann, 'messages.forwardMessages', {from_peer: peer, to_peer: peer, id: [id, id], random_id: ['7', '7'], ...more})).toThrow('RANDOM_ID_DUPLICATE');
    }
    expect(server.world.history(ids.ann, `u${ids.bob}`)).toHaveLength(1);
    expect(call(ann, 'messages.getScheduledHistory', {peer, hash: '0'}).messages).toEqual([]);
  });

  it('clears the draft of what is scheduled, and leaves it as it was when a correction is refused', () => {
    const {server, ids, inputPeer, say} = box({users: people});
    const ann = server.connect(ids.ann), peer = inputPeer('ann', 'bob');
    call(ann, 'messages.saveDraft', {peer, message: 'later'});
    say(ann, 'ann', 'bob', 'later', {schedule_date: START + 1000, clear_draft: true});
    expect(server.world.dialog(ids.ann, `u${ids.bob}`).draft).toBeUndefined();
    const scheduled = () => call(ann, 'messages.getScheduledHistory', {peer, hash: '0'}).messages[0];
    const {id} = scheduled();
    expect(() => call(ann, 'messages.editMessage', {
      peer, id, message: 'other', schedule_date: START + 5000, media: {_: 'inputMediaPhoto', id: {_: 'inputPhoto', id: '1', access_hash: '1', file_reference: new Uint8Array()}}
    })).toThrow();
    expect(scheduled()).toMatchObject({message: 'later', date: START + 1000});
  });

  it('gives no two people of a scenario one id', () => {
    expect(() => scenarioIds({users: {ann: {id: 1002}, bob: {}}})).toThrow('have one id');
  });

  it('lets nobody edit or pin in a group they have left', () => {
    const {server, ids, say, inputPeer} = box({users: people, groups: {trip: {creator: 'bob', members: ['ann', 'cat']}}});
    const ann = server.connect(ids.ann), peer = inputPeer('ann', 'trip');
    say(ann, 'ann', 'trip', 'hi');
    const {id} = lastItem(server.world.history(ids.ann, `g${ids.trip}`))!;
    call(ann, 'messages.deleteChatUser', {chat_id: ids.trip, user_id: {_: 'inputUserSelf'}});
    expect(() => call(ann, 'messages.editMessage', {peer, id, message: 'edited'})).toThrow('PEER_ID_INVALID');
    expect(() => call(ann, 'messages.updatePinnedMessage', {peer, id})).toThrow('PEER_ID_INVALID');
    expect(server.world.history(ids.cat, `g${ids.trip}`).some(({content, pinned}) => content.text === 'edited' || pinned)).toBe(false);
  });

  it('never counts one\'s own post as unread', () => {
    const {server, ids, say, dialog} = box({users: people, channels: {news: {creator: 'ann', members: ['bob'], broadcast: true}}});
    say(server.connect(ids.ann), 'ann', 'news', 'mine');
    expect(dialog('ann', 'news').unread_count).toBe(0);
    expect(dialog('bob', 'news').unread_count).toBeGreaterThan(0);
  });

  it('refuses a message from who is not in a public group', () => {
    const {server, ids, say} = box({users: people, channels: {club: {creator: 'ann', username: 'the_club'}}});
    expect(() => say(server.connect(ids.bob), 'bob', 'club', 'hi')).toThrow('CHAT_WRITE_FORBIDDEN');
  });

  it('tells the author of the last message they still have that it was read', () => {
    const {server, ids, inputPeer, say, dialog} = box({users: people});
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob);
    say(bob, 'bob', 'ann', 'kept');
    say(bob, 'bob', 'ann', 'deleted');
    call(bob, 'messages.deleteMessages', {id: [2]});
    call(ann, 'messages.readHistory', {peer: inputPeer('ann', 'bob'), max_id: 0});
    expect(dialog('bob', 'ann').read_outbox_max_id).toBe(1);
  });

  it('lets only an admin delete another\'s message for a whole group', () => {
    const {server, ids, say} = box({users: people, groups: {trip: {creator: 'bob', members: ['ann', 'cat']}}});
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob);
    say(server.connect(ids.cat), 'cat', 'trip', 'hi');
    const idFor = (name: string) => lastItem(server.world.history(ids[name], `g${ids.trip}`))!.id;
    expect(() => call(ann, 'messages.deleteMessages', {id: [idFor('ann')], revoke: true})).toThrow('MESSAGE_DELETE_FORBIDDEN');
    call(bob, 'messages.deleteMessages', {id: [idFor('bob')], revoke: true});
    expect(server.world.history(ids.cat, `g${ids.trip}`).some(({content}) => content.text === 'hi')).toBe(false);
  });

  it('names the message of one\'s own by its random_id, for who has lost the answer', () => {
    const {server, ids, say, inputPeer} = box({users: people, channels: {club: {creator: 'ann', members: ['bob']}}, messages: [{from: 'bob', to: 'ann', text: 'hi'}]});
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob), {pts, date} = call(ann, 'updates.getState');
    say(ann, 'ann', 'bob', 'mine', {random_id: '77'});
    say(bob, 'bob', 'ann', 'theirs', {random_id: '78'});
    say(ann, 'ann', 'club', 'mine', {random_id: '79'});
    const named = ({new_messages, other_updates}: any) => other_updates.filter(({_}: any) => _ === 'updateMessageID')
    .map(({id, random_id}: any) => [random_id, new_messages.find((message: any) => message.id === id).message]);
    expect(named(call(ann, 'updates.getDifference', {pts, date, qts: 0}))).toEqual([['77', 'mine']]);
    const channel = {...inputPeer('ann', 'club'), _: 'inputChannel'};
    expect(named(call(ann, 'updates.getChannelDifference', {channel, filter: {_: 'channelMessagesFilterEmpty'}, pts: 1, limit: 100}))).toEqual([['79', 'mine']]);
  });

  it('does not bring back the pin of a chat archived since', () => {
    const {server, ids, dialogPeer, inputPeer} = box({users: people, messages: [{from: 'bob', to: 'ann', text: 'hi'}]});
    const ann = server.connect(ids.ann), {pts, date} = call(ann, 'updates.getState');
    call(ann, 'messages.toggleDialogPin', {peer: dialogPeer('ann', 'bob'), pinned: true});
    call(ann, 'folders.editPeerFolders', {folder_peers: [{_: 'inputFolderPeer', peer: inputPeer('ann', 'bob'), folder_id: 1}]});
    const pins = call(ann, 'updates.getDifference', {pts, date, qts: 0}).other_updates.filter(({_}: any) => /Pinned/.test(_));
    expect(lastItem(pins)).toEqual({_: 'updatePinnedDialogs', order: []});
  });
});

describe('reading', () => {
  it('counts the unread of a private chat and tells the author how far the other has read', () => {
    const {server, ids, inputPeer, say, dialog} = box({users: people});
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob);
    const annSees: any[] = [], bobTablet = server.connect(ids.bob), tabletSees: any[] = [];
    ann.onUpdates = (updates) => annSees.push(...flatten(updates));
    ['one', 'two', 'three'].forEach((text) => say(ann, 'ann', 'bob', text));
    expect(dialog('bob', 'ann')).toMatchObject({unread_count: 3, read_inbox_max_id: 0, top_message: 3});
    expect(dialog('ann', 'bob')).toMatchObject({unread_count: 0, read_outbox_max_id: 0, top_message: 3});

    bobTablet.onUpdates = (updates) => tabletSees.push(...flatten(updates));
    // 3 messages have moved the counter from 1 to 4, reading is one more event
    expect(call(bob, 'messages.readHistory', {peer: inputPeer('bob', 'ann'), max_id: 2})).toEqual({_: 'messages.affectedMessages', pts: 5, pts_count: 1});
    expect(dialog('bob', 'ann')).toMatchObject({unread_count: 1, read_inbox_max_id: 2});
    expect(dialog('ann', 'bob').read_outbox_max_id).toBe(2);
    expect(annSees).toEqual([{_: 'updateReadHistoryOutbox', peer: toPeer(`u${ids.bob}`), max_id: 2, pts: 5, pts_count: 1}]);
    expect(tabletSees).toEqual([{_: 'updateReadHistoryInbox', peer: toPeer(`u${ids.ann}`), max_id: 2, still_unread_count: 1, pts: 5, pts_count: 1}]);

    // reading again what is read changes nothing
    expect(call(bob, 'messages.readHistory', {peer: inputPeer('bob', 'ann'), max_id: 1})).toMatchObject({pts: 5, pts_count: 0});
  });

  it('keeps the unread of a group for each member, and a mention until it is seen itself', () => {
    const {server, ids, inputPeer, say, dialog} = box({users: people, groups: {team: {creator: 'ann', members: ['bob', 'cat']}}});
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob);
    say(ann, 'ann', 'team', 'hello');
    say(ann, 'ann', 'team', 'look here, @bob_b');
    expect(dialog('bob', 'team')).toMatchObject({unread_count: 2, unread_mentions_count: 1});
    expect(dialog('cat', 'team')).toMatchObject({unread_count: 2, unread_mentions_count: 0});

    call(bob, 'messages.readHistory', {peer: inputPeer('bob', 'team'), max_id: 0});
    expect(dialog('bob', 'team')).toMatchObject({unread_count: 0, unread_mentions_count: 1});
    expect(dialog('cat', 'team').unread_count).toBe(2);
    expect(dialog('ann', 'team').read_outbox_max_id).toBe(2);

    const {pts} = call(bob, 'updates.getState');
    expect(call(bob, 'messages.readMessageContents', {id: [1, 2]})).toEqual({_: 'messages.affectedMessages', pts: pts + 1, pts_count: 1});
    expect(dialog('bob', 'team').unread_mentions_count).toBe(0);
    expect(call(bob, 'messages.readMentions', {peer: inputPeer('bob', 'team')})).toMatchObject({pts_count: 0, offset: 0});
  });

  it('gives no receipts in a broadcast channel and gives them in a supergroup', () => {
    const {server, ids, inputChannel, say, dialog} = box({
      users: people, channels: {news: {creator: 'ann', members: ['bob'], broadcast: true}, club: {creator: 'ann', members: ['bob'], username: 'club_c'}}
    });
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob);
    say(ann, 'ann', 'news', 'post');
    say(ann, 'ann', 'club', 'talk');
    // the message about the channel's creation is a message as well
    expect(dialog('bob', 'news').unread_count).toBe(2);
    expect(dialog('bob', 'club').unread_count).toBe(2);
    const {pts} = call(bob, 'updates.getState');
    expect(call(bob, 'channels.readHistory', {channel: inputChannel('bob', 'news'), max_id: 2})).toBe(true);
    call(bob, 'channels.readHistory', {channel: inputChannel('bob', 'club'), max_id: 2});
    expect(dialog('bob', 'news')).toMatchObject({unread_count: 0, read_inbox_max_id: 2});
    expect(dialog('ann', 'news').read_outbox_max_id).toBe(0);
    expect(dialog('ann', 'club').read_outbox_max_id).toBe(2);
    // the account's own counter knows nothing of the channels
    expect(call(bob, 'updates.getState').pts).toBe(pts);
  });
});

describe('the list of chats', () => {
  const names = Array.from({length: 23}, (_, idx) => `user${idx}`);
  const crowd: Scenario = {
    users: {ann: {}, ...Object.fromEntries(names.map((name) => [name, {}]))},
    // by threes of the same second, which is where a paging by the date alone loses some
    messages: names.map((name, idx) => ({from: name, to: 'ann', text: `from ${name}`, ago: 1000 - Math.floor(idx / 3) * 10})),
    pinnedDialogs: {ann: ['user4', 'user20', 'user0']}
  };

  /** Pages as the client does: from the last chat of the page that is not pinned */
  function pageThrough(session: SimSession, params: any, between?: () => void) {
    const {server, userId} = session;
    const pages: any[] = [];
    let offset: any = {};
    for(;;) {
      const page = call(session, 'messages.getDialogs', {...FIRST_PAGE, ...params, ...offset});
      if(!page.dialogs.length || pages.length > 30) return pages;
      pages.push(page);
      const last = page.dialogs.filter((dialog: any) => !dialog.pFlags.pinned).pop();
      if(!last || page._ === 'messages.dialogs') return pages;
      const key = peerKeyOf(last.peer);
      const message = page.messages.find((message: any) => message.id === last.top_message && peerKeyOf(message.peer_id) === key);
      offset = {offset_date: message.date, offset_id: message.id, offset_peer: inputPeerOf(server, userId, key)};
      between?.();
    }
  }

  const given = (pages: any[]) => pages.flatMap(({dialogs}) => dialogs.map(({peer}: any) => peerKeyOf(peer)));

  it('gives every chat once, page by page, the pinned ones first', () => {
    const {server, ids, keyOf} = box(crowd);
    const ann = server.connect(ids.ann);
    const pages = pageThrough(ann, {folder_id: 0, limit: 4});
    const all = given(pages);
    expect(all.slice(0, 3)).toEqual(['user4', 'user20', 'user0'].map(keyOf));
    expect([...all].sort()).toEqual(names.map(keyOf).sort());
    expect(pages[0]).toMatchObject({_: 'messages.dialogsSlice', count: 23});
    expect(pages.every(({dialogs, messages, users}) => dialogs.length === messages.length && users.length >= dialogs.length)).toBe(true);

    expect(call(ann, 'messages.getDialogs', {...FIRST_PAGE, folder_id: 0, limit: 100})).toMatchObject({_: 'messages.dialogs'});
    expect(given(pageThrough(ann, {folder_id: 0, limit: 4, exclude_pinned: true}))).toHaveLength(20);
  });

  it('loses none when a message comes between the pages', () => {
    const {server, ids, keyOf, say} = box(crowd);
    const ann = server.connect(ids.ann);
    let count = 0;
    const all = given(pageThrough(ann, {folder_id: 0, limit: 4}, () => {
      if(!count++) say(server.connect(ids.user22), 'user22', 'ann', 'again');
    }));
    expect(new Set(all)).toEqual(new Set(names.map(keyOf)));
  });

  it('keeps the order of the pins, the last pinned first', () => {
    const {server, ids, keyOf, dialogPeer} = box(crowd);
    const ann = server.connect(ids.ann), other = server.connect(ids.ann), sees: any[] = [];
    other.onUpdates = (updates) => sees.push(...flatten(updates));
    const pinned = () => call(ann, 'messages.getPinnedDialogs', {folder_id: 0}).dialogs.map(({peer}: any) => peerKeyOf(peer));
    const keys = (...list: string[]) => list.map(keyOf);

    call(ann, 'messages.toggleDialogPin', {pinned: true, peer: dialogPeer('ann', 'user7')});
    expect(pinned()).toEqual(keys('user7', 'user4', 'user20', 'user0'));
    call(ann, 'messages.toggleDialogPin', {peer: dialogPeer('ann', 'user4')});
    call(ann, 'messages.reorderPinnedDialogs', {force: true, folder_id: 0, order: ['user0', 'user7'].map((name) => dialogPeer('ann', name))});
    expect(pinned()).toEqual(keys('user0', 'user7'));
    expect(sees.map(({_, pFlags}) => [_, !!pFlags?.pinned])).toEqual([['updateDialogPinned', true], ['updateDialogPinned', false], ['updatePinnedDialogs', false]]);

    ['user1', 'user2', 'user3'].forEach((name) => call(ann, 'messages.toggleDialogPin', {pinned: true, peer: dialogPeer('ann', name)}));
    expect(() => call(ann, 'messages.toggleDialogPin', {pinned: true, peer: dialogPeer('ann', 'user5')})).toThrow('PINNED_DIALOGS_TOO_MUCH');
  });

  it('moves chats to the archive by a counted update, their pins left behind', () => {
    const {server, ids, keyOf, inputPeer, dialog} = box(crowd);
    const ann = server.connect(ids.ann);
    const {pts} = call(ann, 'updates.getState');
    const move = (folderId: number, ...list: string[]) => call(ann, 'folders.editPeerFolders', {
      folder_peers: list.map((name) => ({_: 'inputFolderPeer', peer: inputPeer('ann', name), folder_id: folderId}))
    });
    expect(move(1, 'user4', 'user9').updates).toMatchObject([{_: 'updateFolderPeers', pts: pts + 2, pts_count: 2}]);
    const archive = call(ann, 'messages.getDialogs', {...FIRST_PAGE, folder_id: 1});
    expect(archive.dialogs.map(({peer}: any) => peerKeyOf(peer))).toEqual([keyOf('user9'), keyOf('user4')]);
    expect(archive.dialogs.every((dialog: any) => dialog.folder_id === 1 && !dialog.pFlags.pinned)).toBe(true);
    expect(call(ann, 'messages.getDialogs', {...FIRST_PAGE, folder_id: 0, limit: 100}).dialogs).toHaveLength(21);
    move(0, 'user4');
    expect(dialog('ann', 'user4').folder_id).toBeUndefined();
  });

  it('clears a history with the chat kept, deletes it with the chat gone', () => {
    const {server, ids, inputPeer, say, dialog, keyOf} = box({users: people});
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob);
    ['one', 'two', 'three'].forEach((text) => say(bob, 'bob', 'ann', text));
    const list = (session: SimSession) => call(session, 'messages.getDialogs', {...FIRST_PAGE, folder_id: 0}).dialogs.map(({peer}: any) => peerKeyOf(peer));

    // two are deleted and the last one is edited into "history cleared"
    expect(call(ann, 'messages.deleteHistory', {just_clear: true, peer: inputPeer('ann', 'bob'), max_id: 0})).toMatchObject({pts: 7, pts_count: 3, offset: 0});
    expect(call(ann, 'messages.getHistory', {peer: inputPeer('ann', 'bob'), limit: 10}).messages).toMatchObject([{id: 3, action: {_: 'messageActionHistoryClear'}}]);
    expect(dialog('ann', 'bob').unread_count).toBe(0);
    expect(list(ann)).toEqual([keyOf('bob')]);
    expect(call(bob, 'messages.getHistory', {peer: inputPeer('bob', 'ann'), limit: 10}).messages.map(({message}: any) => message)).toEqual(['three', 'two', 'one']);

    say(ann, 'ann', 'bob', 'four');
    call(ann, 'messages.deleteHistory', {revoke: true, peer: inputPeer('ann', 'bob'), max_id: 0});
    expect(list(ann)).toEqual([]);
    // what was cleared on one side alone cannot be taken back from the other any more
    expect(call(bob, 'messages.getHistory', {peer: inputPeer('bob', 'ann'), limit: 10}).messages).toHaveLength(3);
  });

  it('keeps drafts, unread marks and folders, and tells the other devices', () => {
    const {server, ids, inputPeer, dialogPeer, dialog} = box({users: people, messages: [{from: 'bob', to: 'ann', text: 'hi'}]});
    const ann = server.connect(ids.ann), other = server.connect(ids.ann), sees: string[] = [];
    other.onUpdates = (updates) => sees.push(...flatten(updates).map(({_}) => _));
    const peer = inputPeer('ann', 'bob');
    call(ann, 'messages.saveDraft', {peer, message: 'not yet'});
    expect(dialog('ann', 'bob').draft).toMatchObject({_: 'draftMessage', message: 'not yet', date: START});
    expect(call(ann, 'messages.getAllDrafts').updates).toMatchObject([{_: 'updateDraftMessage', draft: {message: 'not yet'}}]);
    call(ann, 'messages.saveDraft', {peer, message: ''});
    expect(dialog('ann', 'bob').draft).toBeUndefined();

    call(ann, 'messages.markDialogUnread', {unread: true, peer: dialogPeer('ann', 'bob')});
    expect(dialog('ann', 'bob').pFlags.unread_mark).toBe(true);
    call(ann, 'messages.readHistory', {peer, max_id: 0});
    expect(dialog('ann', 'bob').pFlags.unread_mark).toBeUndefined();

    const filter = {
      _: 'dialogFilter', pFlags: {}, id: 2, title: {_: 'textWithEntities', text: 'Work', entities: [] as any[]}, pinned_peers: [] as any[], include_peers: [peer], exclude_peers: [] as any[]
    };
    call(ann, 'messages.updateDialogFilter', {id: 2, filter});
    call(ann, 'messages.updateDialogFiltersOrder', {order: [2, 0]});
    expect(call(ann, 'messages.getDialogFilters').filters).toEqual([filter, {_: 'dialogFilterDefault'}]);
    expect(() => call(ann, 'messages.updateDialogFilter', {id: 3, filter: {...filter, include_peers: []}})).toThrow('FILTER_INCLUDE_EMPTY');
    expect(sees).toEqual([
      'updateDraftMessage', 'updateDraftMessage', 'updateDialogUnreadMark', 'updateDialogUnreadMark', 'updateReadHistoryInbox', 'updateDialogFilter',
      'updateDialogFilterOrder'
    ]);
  });
});

describe('a forum', () => {
  const forum: Scenario = {
    users: people,
    channels: {club: {creator: 'ann', members: ['bob'], forum: true, topics: {cats: {}, dogs: {}, birds: {pinned: true}}}},
    messages: [
      {from: 'ann', to: 'club', text: 'miaow', topic: 'cats'}, {from: 'ann', to: 'club', text: 'purr', topic: 'cats'}, {from: 'ann', to: 'club', text: 'woof', topic: 'dogs'}
    ],
    read: {bob: ['club']}
  };

  it('counts each topic apart and the chat as all of them', () => {
    const {server, ids, inputPeer, say, dialog} = box(forum);
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob), peer = inputPeer('bob', 'club');
    const page = {peer, offset_date: 0, offset_id: 0, offset_topic: 0, limit: 10};
    const topics = () => Object.fromEntries(call(bob, 'messages.getForumTopics', page).topics.map((topic: any) => [topic.title, topic]));
    const before = topics();
    expect(Object.keys(before)).toEqual(['Birds', 'Dogs', 'Cats', 'General']);
    expect(before.General.id).toBe(1);

    const reply = (title: string) => ({reply_to: {_: 'inputReplyToMessage', reply_to_msg_id: before[title].id, top_msg_id: before[title].id}});
    ['a', 'b'].forEach((text) => say(ann, 'ann', 'club', text, reply('Cats')));
    say(ann, 'ann', 'club', 'c', reply('Dogs'));
    const after = topics();
    expect([after.Cats.unread_count, after.Dogs.unread_count, after.Birds.unread_count, after.General.unread_count]).toEqual([2, 1, 0, 0]);
    expect(dialog('bob', 'club').unread_count).toBe(3);

    expect(call(bob, 'messages.readDiscussion', {peer, msg_id: after.Cats.id, read_max_id: after.Cats.top_message})).toBe(true);
    expect(topics()).toMatchObject({Cats: {unread_count: 0, read_inbox_max_id: after.Cats.top_message}, Dogs: {unread_count: 1}});
    expect(dialog('bob', 'club').unread_count).toBe(1);
    const annsTopics = call(ann, 'messages.getForumTopics', {...page, peer: inputPeer('ann', 'club')}).topics;
    // how far it was read is known of each topic apart
    expect(annsTopics.find(({title}: any) => title === 'Cats').read_outbox_max_id).toBe(after.Cats.top_message);
    expect(annsTopics.find(({title}: any) => title === 'Dogs').read_outbox_max_id).toBeLessThan(after.Dogs.top_message);
    // the list of chats names the topic its last message is in
    expect(call(bob, 'messages.getDialogs', {...FIRST_PAGE, folder_id: 0}).topics.map(({title}: any) => title)).toEqual(['Dogs']);
  });

  it('keeps a draft in its topic and clears it there with the message sent', () => {
    const {server, ids, inputPeer, say} = box(forum);
    const ann = server.connect(ids.ann), peer = inputPeer('ann', 'club');
    const cats = () => call(ann, 'messages.getForumTopics', {peer, q: 'cats', offset_date: 0, offset_id: 0, offset_topic: 0, limit: 10}).topics[0];
    // the client names the topic by a reply to its root alone
    const reply_to = {_: 'inputReplyToMessage', reply_to_msg_id: cats().id};
    call(ann, 'messages.saveDraft', {peer, message: 'draft', reply_to});
    expect(cats().draft.message).toBe('draft');
    say(ann, 'ann', 'club', 'draft', {reply_to, clear_draft: true});
    expect(cats().draft).toBeUndefined();
  });

  it('pages topics, makes, edits, pins and deletes them', () => {
    const {server, ids, inputPeer, wait} = box(forum);
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob);
    const peer = inputPeer('ann', 'club'), sees: any[] = [];
    bob.onUpdates = (updates) => sees.push(...flatten(updates));
    const made = Array.from({length: 7}, (_, idx) => {
      if(idx % 3 === 0) wait(5);
      return call(ann, 'messages.createForumTopic', {peer, title: `New ${idx}`, random_id: String(idx + 1)}).updates[0].id;
    });
    const seen: number[] = [];
    let offset = {offset_date: 0, offset_id: 0, offset_topic: 0};
    for(let pages = 0; pages < 20; ++pages) {
      const {topics, messages, count} = call(ann, 'messages.getForumTopics', {peer, limit: 2, ...offset});
      expect(count).toBe(11);
      if(!topics.length) break;
      seen.push(...topics.map(({id}: any) => id));
      const last = topics[topics.length - 1];
      offset = {offset_date: messages.find(({id}: any) => id === last.top_message).date, offset_id: last.top_message, offset_topic: last.id};
    }
    expect(seen).toHaveLength(11);
    expect(new Set(seen).size).toBe(11);
    expect(seen.slice(1, 8)).toEqual([...made].reverse());

    const [topicId] = made;
    call(ann, 'messages.editForumTopic', {peer, topic_id: topicId, title: 'Renamed', closed: true});
    expect(sees.pop()).toMatchObject({_: 'updateNewChannelMessage', message: {action: {_: 'messageActionTopicEdit', title: 'Renamed', closed: true}}});
    expect(() => call(bob, 'messages.editForumTopic', {peer: inputPeer('bob', 'club'), topic_id: topicId, title: 'No'})).toThrow('CHAT_ADMIN_REQUIRED');
    call(ann, 'messages.updatePinnedForumTopic', {peer, topic_id: topicId, pinned: true});
    expect(sees.pop()).toMatchObject({_: 'updatePinnedForumTopic', pFlags: {pinned: true}, topic_id: topicId});
    expect(call(ann, 'messages.getForumTopics', {peer, limit: 1, offset_date: 0, offset_id: 0, offset_topic: 0}).topics.slice(0, 2)
    .map(({title}: any) => title)).toEqual(['Renamed', 'Birds']);

    // its root and the message about the edit
    expect(call(ann, 'messages.deleteTopicHistory', {peer, top_msg_id: topicId})).toMatchObject({pts_count: 2, offset: 0});
    expect(call(ann, 'messages.getForumTopicsByID', {peer, topics: [topicId, made[1]]}).topics.map(({_}: any) => _)).toEqual(['forumTopicDeleted', 'forumTopic']);
  });
});

describe('groups and channels', () => {
  it('makes a group, adds and removes a member', () => {
    const {server, ids, inputUser, wait} = box({users: people});
    const ann = server.connect(ids.ann), cat = server.connect(ids.cat), sees: any[] = [];
    const {updates} = call(ann, 'messages.createChat', {title: 'Team', users: [inputUser('ann', 'bob')]});
    expect(updates.updates.map(({_}: any) => _)).toEqual(['updateChatParticipants', 'updateNewMessage']);
    const [{id}] = updates.chats;
    expect(updates.chats[0]).toMatchObject({_: 'chat', title: 'Team', participants_count: 2, pFlags: {creator: true}});

    cat.onUpdates = (updates) => sees.push(...flatten(updates));
    call(ann, 'messages.addChatUser', {chat_id: id, user_id: inputUser('ann', 'cat'), fwd_limit: 0});
    expect(sees).toMatchObject([
      {_: 'updateChatParticipants', participants: {version: 2, participants: {length: 3}}}, {_: 'updateNewMessage', message: {action: {_: 'messageActionChatAddUser', users: [ids.cat]}}}
    ]);
    expect(() => call(cat, 'messages.deleteChatUser', {chat_id: id, user_id: inputUser('cat', 'bob')})).toThrow('CHAT_ADMIN_REQUIRED');
    wait(1);
    call(ann, 'messages.deleteChatUser', {chat_id: id, user_id: inputUser('ann', 'cat')});
    expect(sees.slice(2)).toMatchObject([{_: 'updateNewMessage', message: {action: {_: 'messageActionChatDeleteUser', user_id: ids.cat}}}, {_: 'updateChat', chat_id: id}]);
    call(ann, 'messages.sendMessage', {peer: {_: 'inputPeerChat', chat_id: id}, message: 'without cat', random_id: '1'});
    expect(sees).toHaveLength(4);
    expect(call(ann, 'messages.getFullChat', {chat_id: id}).full_chat.participants).toMatchObject({version: 3, participants: [{user_id: ids.ann}, {user_id: ids.bob}]});
    expect(call(cat, 'messages.getFullChat', {chat_id: id}).full_chat.participants._).toBe('chatParticipantsForbidden');

    // who was removed keeps the chat with what was there, and cannot write
    const peer = {_: 'inputPeerChat', chat_id: id};
    const catsChats = () => call(cat, 'messages.getDialogs', {...FIRST_PAGE, folder_id: 0}).dialogs.map(({peer}: any) => peerKeyOf(peer));
    expect(catsChats()).toEqual([`g${id}`]);
    expect(call(cat, 'messages.getHistory', {peer, limit: 10}).messages).toHaveLength(2);
    expect(() => call(cat, 'messages.sendMessage', {peer, message: 'let me in', random_id: '2'})).toThrow('PEER_ID_INVALID');
    call(cat, 'messages.deleteHistory', {peer, max_id: 0});
    expect(catsChats()).toEqual([]);
  });

  it('lets a public supergroup be joined and left', () => {
    const {server, ids, inputChannel, inputUser, dialog, keyOf} = box({
      users: people, channels: {club: {creator: 'ann', username: 'club_c'}}, messages: [{from: 'ann', to: 'club', text: 'old'}, {from: 'ann', to: 'club', text: 'older'}]
    });
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob), channel = inputChannel('bob', 'club');
    const found = call(bob, 'contacts.resolveUsername', {username: 'Club_C'});
    expect(found).toMatchObject({peer: toPeer(keyOf('club')), chats: [{pFlags: {left: true, megagroup: true}}]});
    const joined = call(bob, 'channels.joinChannel', {channel});
    expect(joined.updates.updates.map(({_}: any) => _)).toEqual(['updateChannel', 'updateNewChannelMessage']);
    expect(joined.updates.chats[0].pFlags.left).toBeUndefined();
    // what was there before is not unread, and the message about the joining is one's own
    expect(dialog('bob', 'club').unread_count).toBe(0);

    const participants = (filter: any) => call(ann, 'channels.getParticipants', {channel: inputChannel('ann', 'club'), filter, offset: 0, limit: 10, hash: '0'});
    expect(participants({_: 'channelParticipantsRecent'}).count).toBe(2);
    expect(participants({_: 'channelParticipantsAdmins'}).participants).toMatchObject([{_: 'channelParticipantCreator', user_id: ids.ann}]);
    expect(participants({_: 'channelParticipantsSearch', q: 'bo'}).participants).toMatchObject([{_: 'channelParticipant', user_id: ids.bob}]);
    const participant = {_: 'inputPeerSelf'};
    expect(call(bob, 'channels.getParticipant', {channel, participant}).participant).toMatchObject({_: 'channelParticipantSelf', inviter_id: ids.bob});
    expect(call(bob, 'channels.getFullChannel', {channel}).full_chat).toMatchObject({participants_count: 2, unread_count: 0});

    call(bob, 'channels.leaveChannel', {channel});
    expect(call(bob, 'messages.getDialogs', {...FIRST_PAGE, folder_id: 0}).dialogs).toEqual([]);
    expect(() => call(bob, 'channels.getParticipant', {channel, participant})).toThrow('USER_NOT_PARTICIPANT');
    call(ann, 'channels.inviteToChannel', {channel: inputChannel('ann', 'club'), users: [inputUser('ann', 'bob')]});
    expect(dialog('bob', 'club').unread_count).toBe(1);
  });

  it('deletes the history of a supergroup for one or for all', () => {
    const {server, ids, inputChannel, inputPeer, say} = box({users: people, channels: {club: {creator: 'ann', members: ['bob']}}});
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob);
    ['one', 'two', 'three'].forEach((text) => say(ann, 'ann', 'club', text));
    const found = (session: SimSession, name: string) => call(session, 'messages.getHistory', {peer: inputPeer(name, 'club'), limit: 10}).messages.map(({id}: any) => id);
    expect(call(bob, 'channels.deleteHistory', {channel: inputChannel('bob', 'club'), max_id: 3}).updates.pop()).toMatchObject({_: 'updateChannelAvailableMessages', available_min_id: 3});
    expect(found(bob, 'bob')).toEqual([4]);
    expect(found(ann, 'ann')).toEqual([4, 3, 2, 1]);
    expect(() => call(bob, 'channels.deleteHistory', {for_everyone: true, channel: inputChannel('bob', 'club'), max_id: 0})).toThrow('CHAT_ADMIN_REQUIRED');
    call(ann, 'channels.deleteHistory', {for_everyone: true, channel: inputChannel('ann', 'club'), max_id: 0});
    // the message about the creation is never deleted
    expect(found(ann, 'ann')).toEqual([1]);
  });

  it('turns a supergroup into a forum: what was there is in the general topic', () => {
    const {server, ids} = box({users: people});
    const ann = server.connect(ids.ann);
    const [chat] = call(ann, 'channels.createChannel', {megagroup: true, title: 'Club', about: ''}).chats;
    const input = {channel_id: chat.id, access_hash: chat.access_hash}, peer = {_: 'inputPeerChannel', ...input};
    call(ann, 'messages.sendMessage', {peer, message: 'before', random_id: '1'});
    const page = {peer, offset_date: 0, offset_id: 0, offset_topic: 0, limit: 10};
    expect(() => call(ann, 'messages.getForumTopics', page)).toThrow('CHANNEL_FORUM_MISSING');
    call(ann, 'channels.toggleForum', {channel: {_: 'inputChannel', ...input}, enabled: true, tabs: false, sidebar: false});
    expect(call(ann, 'messages.getForumTopics', page).topics).toMatchObject([{id: 1, title: 'General', top_message: 2}]);
  });
});

describe('people', () => {
  it('finds them, tells of their names, presence and typing', () => {
    const {server, ids, inputUser, inputPeer} = box({
      users: people, groups: {team: {creator: 'ann', members: ['bob', 'cat']}}, messages: [{from: 'ann', to: 'bob', text: 'hi'}]
    });
    const ann = server.connect(ids.ann), bob = server.connect(ids.bob), cat = server.connect(ids.cat);
    const bobSees: any[] = [], catSees: any[] = [];
    bob.onUpdates = (updates) => bobSees.push(...flatten(updates));
    cat.onUpdates = (updates) => catSees.push(...flatten(updates));
    call(ann, 'account.updateStatus', {offline: false});
    call(ann, 'messages.setTyping', {peer: inputPeer('ann', 'bob'), action: {_: 'sendMessageTypingAction'}});
    call(ann, 'messages.setTyping', {peer: inputPeer('ann', 'team'), action: {_: 'sendMessageTypingAction'}});
    expect(bobSees.map(({_}) => _)).toEqual(['updateUserStatus', 'updateUserTyping', 'updateChatUserTyping']);
    // cat has no chat with ann, only a group in common
    expect(catSees).toMatchObject([{_: 'updateChatUserTyping', from_id: toPeer(`u${ids.ann}`)}]);

    expect(call(ann, 'contacts.getContacts').contacts).toEqual([{_: 'contact', user_id: ids.bob, mutual: false}]);
    call(ann, 'contacts.addContact', {id: inputUser('ann', 'cat'), first_name: 'Cat', last_name: '', phone: ''});
    expect(call(ann, 'users.getUsers', {id: [inputUser('ann', 'cat'), {_: 'inputUserSelf'}]})).toMatchObject([{pFlags: {contact: true}}, {pFlags: {self: true}}]);
    expect(call(ann, 'contacts.deleteContacts', {id: [inputUser('ann', 'cat')]}).users[0].pFlags.contact).toBeUndefined();
    expect(call(ann, 'contacts.search', {q: 'cat', limit: 10})).toMatchObject({my_results: [], results: [toPeer(`u${ids.cat}`)]});
    expect(call(ann, 'contacts.resolvePhone', {phone: '+999 661 0002'}).peer).toEqual(toPeer(`u${ids.bob}`));
    expect(() => call(ann, 'contacts.resolveUsername', {username: 'nobody_here'})).toThrow('USERNAME_NOT_OCCUPIED');
    expect(call(bob, 'users.getFullUser', {id: inputUser('bob', 'ann')})).toMatchObject({
      full_user: {id: ids.ann, common_chats_count: 1, settings: {pFlags: {add_contact: true}}}, users: [{id: ids.ann}]
    });

    expect(call(ann, 'account.checkUsername', {username: 'bob_b'})).toBe(false);
    expect(() => call(ann, 'account.updateUsername', {username: 'BOB_B'})).toThrow('USERNAME_OCCUPIED');
    call(ann, 'account.updateUsername', {username: 'anna_new'});
    expect(bobSees.pop()).toMatchObject({_: 'updateUserName', user_id: ids.ann, usernames: [{username: 'anna_new'}]});
    expect(call(ann, 'account.updateProfile', {first_name: 'Anna', about: 'hello'})).toMatchObject({first_name: 'Anna', username: 'anna_new'});
  });

  it('keeps notification settings of a chat and of a kind of chats', () => {
    const {server, ids, inputPeer, dialog} = box({users: people, messages: [{from: 'bob', to: 'ann', text: 'hi'}]});
    const ann = server.connect(ids.ann);
    const settings = {_: 'inputPeerNotifySettings', mute_until: 2147483647};
    call(ann, 'account.updateNotifySettings', {peer: {_: 'inputNotifyPeer', peer: inputPeer('ann', 'bob')}, settings});
    expect(dialog('ann', 'bob').notify_settings).toEqual({_: 'peerNotifySettings', mute_until: 2147483647});
    expect(call(ann, 'account.getNotifySettings', {peer: {_: 'inputNotifyChats'}})).toMatchObject({mute_until: 0, show_previews: true});
    call(ann, 'account.updateNotifySettings', {peer: {_: 'inputNotifyChats'}, settings});
    expect(call(ann, 'account.getNotifySettings', {peer: {_: 'inputNotifyChats'}}).mute_until).toBe(2147483647);
  });
});

describe('signing in', () => {
  const sendCode = (session: SimSession, phone: string) => call(session, 'auth.sendCode', {phone_number: phone, api_id: 1, api_hash: '', settings: {_: 'codeSettings'}});

  it('takes the code, and an unknown number signs up', () => {
    const {server, ids} = box({users: {...people, eve: {phone: '9996610009', password: 'secret'}}});
    const session = server.connect();
    expect(() => call(session, 'messages.getPinnedDialogs', {folder_id: 0})).toThrow('401 AUTH_KEY_UNREGISTERED');
    const sent = sendCode(session, '+999 661 0001');
    expect(sent.type).toEqual({_: 'auth.sentCodeTypeApp', length: 5});
    const params = {phone_number: '+9996610001', phone_code_hash: sent.phone_code_hash};
    expect(() => call(session, 'auth.signIn', {...params, phone_code: '54321'})).toThrow('400 PHONE_CODE_INVALID');
    expect(session.userId).toBe(0);
    expect(call(session, 'auth.signIn', {...params, phone_code: '12345'})).toMatchObject({_: 'auth.authorization', user: {id: ids.ann, pFlags: {self: true}}});
    expect(call(session, 'users.getUsers', {id: [{_: 'inputUserSelf'}]})[0].id).toBe(ids.ann);

    const eve = {phone_number: '9996610009', phone_code_hash: sendCode(server.connect(), '9996610009').phone_code_hash, phone_code: '12345'};
    expect(() => call(server.connect(), 'auth.signIn', eve)).toThrow('401 SESSION_PASSWORD_NEEDED');

    const fresh = server.connect();
    const stranger = {phone_number: '9996610777', phone_code_hash: sendCode(fresh, '9996610777').phone_code_hash};
    expect(call(fresh, 'auth.signIn', {...stranger, phone_code: '12345'})._).toBe('auth.authorizationSignUpRequired');
    expect(call(fresh, 'auth.signUp', {...stranger, first_name: 'Dan', last_name: ''}).user).toMatchObject({first_name: 'Dan', phone: '9996610777'});
    expect(call(fresh, 'messages.getDialogs', {...FIRST_PAGE, folder_id: 0})).toMatchObject({_: 'messages.dialogs', dialogs: []});
  });

  it('signs in by a QR code, takes the authorization to another key, and ends the other sessions', () => {
    const {server, ids} = box({users: people});
    const phone = server.connect(ids.ann), web = server.connect(), pushed: any[] = [];
    web.onUpdates = (updates) => pushed.push(...flatten(updates));
    const ask = {api_id: 1, api_hash: '', except_ids: [] as number[]};
    const {token} = call(web, 'auth.exportLoginToken', ask);
    const accepted = call(phone, 'auth.acceptLoginToken', {token});
    expect(pushed).toEqual([{_: 'updateLoginToken'}]);
    expect(call(web, 'auth.exportLoginToken', ask)).toMatchObject({_: 'auth.loginTokenSuccess', authorization: {user: {id: ids.ann}}});
    expect(web.userId).toBe(ids.ann);

    const media = server.connect();
    const {id, bytes} = call(web, 'auth.exportAuthorization', {dc_id: 4});
    expect(() => call(media, 'auth.importAuthorization', {id: ids.bob, bytes})).toThrow('AUTH_BYTES_INVALID');
    expect(call(media, 'auth.importAuthorization', {id, bytes}).user.id).toBe(ids.ann);

    // another DC of a device is not a device of its own
    const {authorizations} = call(phone, 'account.getAuthorizations');
    expect(authorizations.map(({hash, pFlags}: any) => [hash, !!pFlags.current])).toEqual([['0', true], [accepted.hash, false]]);
    expect(call(phone, 'account.getPassword').pFlags.has_password).toBeUndefined();
    call(phone, 'auth.resetAuthorizations');
    expect([phone.userId, web.userId, media.userId]).toEqual([ids.ann, 0, 0]);
    call(phone, 'auth.logOut');
    expect(() => call(phone, 'updates.getState')).toThrow('AUTH_KEY_UNREGISTERED');
  });
});

/** A client in small: a list of chats loaded once and then kept by the updates alone */
class Replica {
  public pts = 0;
  public channelPts = new Map<number, number>();
  public messages = new Map<string, any>();
  public chats = new Map<PeerKey, any>();
  public pinned = new Map<number, PeerKey[]>();
  private known = new Map<number, any>();
  private date = 0;
  private session: SimSession;

  constructor(session: SimSession) {
    this.session = session;
    const {pts, date} = call(session, 'updates.getState');
    Object.assign(this, {pts, date});
    for(const folderId of [0, 1]) this.pinned.set(folderId, call(session, 'messages.getPinnedDialogs', {folder_id: folderId}).dialogs.map(({peer}: any) => peerKeyOf(peer)));
    for(const {peer} of call(session, 'messages.getDialogs', {...FIRST_PAGE, limit: 100}).dialogs) this.load(peerKeyOf(peer));
  }

  public goOnline() {
    this.session.onUpdates = (updates) => {
      this.date = this.session.server.world.date;
      this.learn(updates);
      this.apply(updates._ === 'updateShortMessage' || updates._ === 'updateShortChatMessage' ? this.fromShort(updates) : flatten(updates));
    };
  }

  public catchUp() {
    for(;;) {
      const difference = call(this.session, 'updates.getDifference', {pts: this.pts, date: this.date, qts: 0});
      if(difference._ === 'updates.differenceEmpty') return;
      this.learn(difference);
      difference.new_messages.forEach((message: any) => this.save(message));
      this.apply(difference.other_updates, true);
      const state = difference.state ?? difference.intermediate_state;
      this.pts = state.pts;
      if(difference.state) return;
    }
  }

  private learn({chats = []}: any) {
    chats.forEach((chat: any) => this.known.set(chat.id, chat));
  }

  private input(key: PeerKey) {
    return inputPeerOf(this.session.server, this.session.userId, key);
  }

  private load(key: PeerKey) {
    const {dialogs: [dialog]} = call(this.session, 'messages.getPeerDialogs', {peers: [{_: 'inputDialogPeer', peer: this.input(key)}]});
    this.chats.set(key, {
      inbox: dialog.read_inbox_max_id, outbox: dialog.read_outbox_max_id, folder: dialog.folder_id ?? 0, isMarked: !!dialog.pFlags.unread_mark,
      draft: dialog.draft?.message, muted: dialog.notify_settings.mute_until
    });
    if(key[0] === 'c') this.channelPts.set(+key.slice(1), dialog.pts);
    call(this.session, 'messages.getHistory', {peer: this.input(key), limit: 100}).messages.forEach((message: any) => this.save(message));
  }

  private save(message: any) {
    const key = peerKeyOf(message.peer_id);
    if(!this.chats.has(key)) this.chats.set(key, {inbox: 0, outbox: 0, folder: 0, isMarked: false, draft: undefined, muted: undefined});
    this.messages.set(`${key[0] === 'c' ? key : ''}/${message.id}`, message);
  }

  private fromShort(short: any): any[] {
    writeResult(short, 'Updates');
    // the text of a short update is enough to know the message by; the rest of it is asked for, as clients do for what they do not know
    const [message] = call(this.session, 'messages.getMessages', {id: [{_: 'inputMessageID', id: short.id}]}).messages;
    expect(message.message).toBe(short.message);
    return [{_: 'updateNewMessage', message, pts: short.pts, pts_count: short.pts_count}];
  }

  private apply(updates: any[], isDifference?: boolean) {
    for(const update of updates) this.applyOne(update, isDifference);
  }

  private applyOne(update: any, isDifference?: boolean) {
    const {_, channel_id: channelId} = update;
    if(update.pts_count !== undefined && !isDifference) {
      const known = channelId ?? update.message?.peer_id?.channel_id;
      if(known === undefined) this.pts = this.count(this.pts, update, _);
      else if(update.pts > (this.channelPts.get(known) ?? 0)) this.channelPts.set(known, this.count(this.channelPts.get(known)!, update, _));
      else return;
    }

    const chat = (peer: any) => this.chats.get(peerKeyOf(peer));
    const channelKey: PeerKey = `c${channelId}`;
    switch(_) {
      case 'updateNewMessage':
      case 'updateNewChannelMessage':
      case 'updateEditMessage':
      case 'updateEditChannelMessage': return this.save(update.message);
      case 'updateDeleteMessages': return update.messages.forEach((id: number) => this.messages.delete(`/${id}`));
      case 'updateDeleteChannelMessages': return update.messages.forEach((id: number) => this.messages.delete(`${channelKey}/${id}`));
      case 'updateReadHistoryInbox': return void (chat(update.peer).inbox = update.max_id);
      case 'updateReadHistoryOutbox': return void (chat(update.peer).outbox = update.max_id);
      case 'updateReadChannelInbox': return void (this.chats.get(channelKey).inbox = update.max_id);
      case 'updateReadChannelOutbox': return void (this.chats.get(channelKey).outbox = update.max_id);
      case 'updateReadMessagesContents': return update.messages.forEach((id: number) => delete this.messages.get(`/${id}`).pFlags.media_unread);
      case 'updateDialogUnreadMark': return void (chat(update.peer.peer).isMarked = !!update.pFlags.unread);
      case 'updateDraftMessage': return void (chat(update.peer).draft = update.draft.message);
      case 'updateNotifySettings': return void (chat(update.peer.peer).muted = update.notify_settings.mute_until);
      case 'updateDialogPinned': {
        const key = peerKeyOf(update.peer.peer), folderId = update.folder_id ?? 0;
        const rest = this.pinned.get(folderId)!.filter((other) => other !== key);
        return void this.pinned.set(folderId, update.pFlags.pinned ? [key, ...rest] : rest);
      }
      case 'updatePinnedDialogs': return void this.pinned.set(update.folder_id ?? 0, update.order.map(({peer}: any) => peerKeyOf(peer)));
      case 'updatePinnedMessages':
      case 'updatePinnedChannelMessages': return update.messages.forEach((id: number) => {
        const message = this.messages.get(`${channelId === undefined ? '' : channelKey}/${id}`);
        if(update.pFlags.pinned) message.pFlags.pinned = true;
        else delete message.pFlags.pinned;
      });
      case 'updateFolderPeers': return update.folder_peers.forEach(({peer, folder_id: folderId}: any) => {
        const key = peerKeyOf(peer);
        for(const [folder, list] of this.pinned) this.pinned.set(folder, list.filter((other) => other !== key));
        this.chats.get(key).folder = folderId;
      });
      case 'updateChannel': {
        // a private channel one has left cannot be asked for: that it is left is said beside the update
        if(this.known.get(channelId).pFlags.left) {
          this.chats.delete(channelKey);
          for(const id of this.messages.keys()) if(id.startsWith(channelKey)) this.messages.delete(id);
        } else if(!this.chats.has(channelKey)) this.load(channelKey);
        return;
      }
      case 'updateChannelTooLong': {
        for(;;) {
          const difference = call(this.session, 'updates.getChannelDifference', {
            channel: {...this.input(channelKey), _: 'inputChannel'}, filter: {_: 'channelMessagesFilterEmpty'}, pts: this.channelPts.get(channelId), limit: 100
          });
          this.channelPts.set(channelId, difference.pts);
          difference.new_messages?.forEach((message: any) => this.save(message));
          this.apply(difference.other_updates ?? [], true);
          if(difference.pFlags.final) return;
        }
      }
      case 'updateChatParticipants': return;
      // about the client's own sending
      case 'updateMessageID': break;
      default: throw new Error(`The replica does not know ${_}`);
    }
  }

  /** A counted update must follow the one before it with nothing between */
  private count(pts: number, update: any, name: string) {
    expect([name, update.pts - update.pts_count]).toEqual([name, pts]);
    return update.pts;
  }

  public snapshot() {
    const sorted = (map: Map<any, any>) => [...map].sort(([a], [b]) => a < b ? -1 : 1);
    return {pts: this.pts, channelPts: sorted(this.channelPts).filter(([id]) => this.chats.has(`c${id}`)), messages: sorted(this.messages), chats: sorted(this.chats), pinned: sorted(this.pinned)};
  }
}

describe('catching up', () => {
  // a difference of four events makes a client that was away take it in slices
  for(const differenceLimit of [100, 4]) it(`gives who was away what who was online has, ${differenceLimit} events at once`, () => {
    const {server, ids, inputPeer, inputChannel, dialogPeer, say, wait} = box({
      users: people, groups: {team: {creator: 'ann', members: ['bob', 'cat']}},
      channels: {club: {creator: 'bob', members: ['ann']}, news: {creator: 'bob', members: ['ann'], broadcast: true}, open: {creator: 'bob', username: 'open_o'}},
      messages: [
        {from: 'bob', to: 'ann', text: 'one'}, {from: 'cat', to: 'ann', text: 'two'}, {from: 'ann', to: 'team', text: 'three'}, {from: 'bob', to: 'club', text: 'four'},
        {from: 'bob', to: 'open', text: 'five'}
      ],
      pinnedDialogs: {ann: ['team']}
    }, {differenceLimit});
    const online = new Replica(server.connect(ids.ann)), away = new Replica(server.connect(ids.ann));
    online.goOnline();
    expect(online.snapshot()).toEqual(away.snapshot());

    const ann = server.connect(ids.ann), bob = server.connect(ids.bob);
    const steps: (() => any)[] = [
      () => say(bob, 'bob', 'ann', 'hello'),
      () => say(ann, 'ann', 'bob', 'hello yourself'),
      () => call(ann, 'messages.readHistory', {peer: inputPeer('ann', 'bob'), max_id: 0}),
      () => call(bob, 'messages.readHistory', {peer: inputPeer('bob', 'ann'), max_id: 0}),
      () => say(bob, 'bob', 'team', 'see @ann_a'),
      () => say(bob, 'bob', 'team', 'a slip'),
      () => {
        const [slip] = call(bob, 'messages.getHistory', {peer: inputPeer('bob', 'team'), limit: 1}).messages;
        call(bob, 'messages.editMessage', {peer: inputPeer('bob', 'team'), id: slip.id, message: 'a slip, edited'});
        call(bob, 'messages.deleteMessages', {revoke: true, id: [slip.id]});
      },
      () => call(ann, 'messages.readMentions', {peer: inputPeer('ann', 'team')}),
      () => ['p', 'q', 'r', 's', 't', 'u'].forEach((text) => say(bob, 'bob', 'club', text)),
      () => call(ann, 'channels.readHistory', {channel: inputChannel('ann', 'club'), max_id: 4}),
      () => say(ann, 'ann', 'club', 'mine'),
      () => call(bob, 'channels.readHistory', {channel: inputChannel('bob', 'club'), max_id: 0}),
      () => call(bob, 'messages.updatePinnedMessage', {peer: inputPeer('bob', 'club'), id: 2}),
      () => call(bob, 'channels.deleteMessages', {channel: inputChannel('bob', 'club'), id: [3, 4]}),
      () => call(ann, 'messages.toggleDialogPin', {pinned: true, peer: dialogPeer('ann', 'bob')}),
      () => call(ann, 'messages.saveDraft', {peer: inputPeer('ann', 'cat'), message: 'thinking'}),
      () => call(ann, 'messages.markDialogUnread', {unread: true, peer: dialogPeer('ann', 'cat')}),
      () => call(ann, 'folders.editPeerFolders', {folder_peers: [{_: 'inputFolderPeer', peer: inputPeer('ann', 'team'), folder_id: 1}]}),
      () => call(ann, 'account.updateNotifySettings', {peer: {_: 'inputNotifyPeer', peer: inputPeer('ann', 'team')}, settings: {_: 'inputPeerNotifySettings', mute_until: 5}}),
      () => call(ann, 'channels.joinChannel', {channel: inputChannel('ann', 'open')}),
      () => say(bob, 'bob', 'open', 'welcome'),
      () => call(ann, 'channels.leaveChannel', {channel: inputChannel('ann', 'news')}),
      () => call(ann, 'messages.deleteHistory', {just_clear: true, peer: inputPeer('ann', 'bob'), max_id: 0})
    ];
    steps.forEach((step) => {
      wait(1);
      step();
    });

    expect(online.chats.get(`u${ids.cat}`)).toMatchObject({draft: 'thinking', isMarked: true});
    expect(online.pinned.get(0)).toEqual([`u${ids.bob}`]);
    away.catchUp();
    expect(away.snapshot()).toEqual(online.snapshot());
    // and what a client that starts only now is given
    expect(new Replica(server.connect(ids.ann)).snapshot()).toEqual(online.snapshot());
  });
});
