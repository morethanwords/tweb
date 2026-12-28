import {describe, expect, it} from 'vitest';
import {SimServer, keyOfName, scenarioIds, toPeer, type Scenario} from './sim/index.ts';
import {limitedAccounts} from './sim/methods/sendRights.ts';
import {writeResult} from './sim/mtproto/tl.ts';
import {call, inputPeerOf} from './sim/testing.ts';

const START = 1_800_000_000;
const HOUR = 3600;
const FOREVER = 0x7fffffff;

const scenario: Scenario = {
  users: {ann: {contacts: ['bob']}, bob: {username: 'bob_b'}, cat: {username: 'cat_c'}, dan: {}, eve: {}},
  groups: {trip: {creator: 'ann', members: ['bob', 'cat']}},
  channels: {
    club: {creator: 'ann', members: ['bob', 'cat', 'dan']},
    open: {creator: 'ann', username: 'open_club', members: ['bob']},
    news: {creator: 'ann', members: ['bob'], broadcast: true}
  }
};

function box() {
  let time = START;
  const ids = scenarioIds(scenario);
  const server = new SimServer({now: () => time * 1000, scenario});
  const {world} = server;
  const keyOf = (name: string) => keyOfName(scenario, ids, name);
  const as = (viewer: string) => {
    const session = server.connect(ids[viewer]);
    const hash = (name: string) => world.accessHash(ids[viewer], keyOf(name));
    const user = (name: string) => ({_: 'inputUser', user_id: ids[name], access_hash: hash(name)});
    const userPeer = (name: string) => ({...user(name), _: 'inputPeerUser'});
    const channel = (name: string) => ({_: 'inputChannel', channel_id: ids[name], access_hash: hash(name)});
    const peer = (name: string) => inputPeerOf(server, ids[viewer], keyOf(name));
    return {
      session, user, channel, peer,
      call: (method: string, params?: any) => call(session, method, params),
      /** What a session of this account other than the calling one is pushed */
      listen: () => {
        const got: any[] = [];
        server.connect(ids[viewer]).onUpdates = (updates: any) => {
          writeResult(updates, 'Updates');
          got.push(updates);
        };
        return {all: () => got, updates: () => got.flatMap(({updates}) => updates), chat: (name: string) => got.flatMap(({chats}) => chats).filter(({id}) => id === ids[name]).pop()};
      },
      say: (name: string, message = 'hi', more = {}) =>
        call(session, 'messages.sendMessage', {peer: peer(name), message, random_id: server.randomLong(), ...more}),
      ban: (name: string, target: string, flags: string[], until_date = 0) =>
        call(session, 'channels.editBanned', {channel: channel(name), participant: userPeer(target), banned_rights: banned(flags, until_date)}),
      promote: (name: string, target: string, flags: string[], rank?: string) =>
        call(session, 'channels.editAdmin', {channel: channel(name), user_id: user(target), admin_rights: {_: 'chatAdminRights', pFlags: toFlags(flags)}, rank}),
      restrictAll: (name: string, flags: string[], until_date = 0) =>
        call(session, 'messages.editChatDefaultBannedRights', {peer: peer(name), banned_rights: banned(flags, until_date)}),
      members: (name: string, filter: string, q?: string) =>
        call(session, 'channels.getParticipants', {channel: channel(name), filter: {_: filter, q}, offset: 0, limit: 50, hash: '0'}),
      member: (name: string, target: string) =>
        call(session, 'channels.getParticipant', {channel: channel(name), participant: userPeer(target)}).participant,
      full: (name: string) => call(session, 'channels.getFullChannel', {channel: channel(name)})
    };
  };
  return {server, world, ids, keyOf, as, wait: (seconds: number) => time += seconds};
}

const toFlags = (flags: string[]) => Object.fromEntries(flags.map((flag) => [flag, true]));
const banned = (flags: string[], until_date: number) => ({_: 'chatBannedRights', pFlags: toFlags(flags), until_date});
const chatOf = (answer: any, id: number) => answer.chats.find((chat: any) => chat.id === id);

describe('a ban', () => {
  it('takes the chat from the one removed and tells the rest who did it', () => {
    const {ids, world, as, keyOf} = box();
    const ann = as('ann'), bob = as('bob'), bobSees = bob.listen(), catSees = as('cat').listen(), annsPhone = ann.listen();
    const answer = ann.ban('club', 'bob', ['view_messages']);
    const service = {_: 'updateNewChannelMessage', message: {action: {_: 'messageActionChatDeleteUser', user_id: ids.bob}, from_id: toPeer(keyOf('ann'))}};
    expect(answer.updates).toMatchObject([service]);
    expect(annsPhone.updates()).toMatchObject([service]);
    expect(catSees.updates()).toMatchObject([service]);

    expect(bobSees.updates()).toEqual([{_: 'updateChannel', channel_id: ids.club}]);
    expect(bobSees.chat('club')).toEqual({
      _: 'channelForbidden', pFlags: {megagroup: true}, id: ids.club, title: 'Club', access_hash: world.accessHash(ids.bob, keyOf('club'))
    });
    for(const ask of [
      () => bob.say('club'),
      () => bob.full('club'),
      () => bob.call('messages.getHistory', {peer: bob.peer('club'), limit: 10}),
      () => bob.call('channels.joinChannel', {channel: bob.channel('club')}),
      () => bob.call('channels.leaveChannel', {channel: bob.channel('club')})
    ]) expect(ask).toThrow('CHANNEL_PRIVATE');
  });

  it('closes a public group too, to who has been in it and to who has not', () => {
    const {as} = box();
    const ann = as('ann');
    ann.ban('open', 'bob', ['view_messages']);
    ann.ban('open', 'cat', ['view_messages']);
    for(const name of ['bob', 'cat']) {
      const user = as(name);
      expect(() => user.call('messages.getHistory', {peer: user.peer('open'), limit: 10})).toThrow('CHANNEL_PRIVATE');
      expect(() => user.call('channels.joinChannel', {channel: user.channel('open')})).toThrow('CHANNEL_PRIVATE');
    }
    expect(ann.members('open', 'channelParticipantsKicked').count).toBe(2);
  });

  it('is over at its date, the one removed being no member still', () => {
    const {ids, as, wait} = box();
    const ann = as('ann'), bob = as('bob'), bobSees = bob.listen();
    ann.ban('open', 'bob', ['view_messages'], START + HOUR);
    expect(bobSees.chat('open')).toMatchObject({_: 'channelForbidden', until_date: START + HOUR});
    wait(HOUR);
    expect(ann.members('open', 'channelParticipantsKicked').count).toBe(0);
    expect(() => ann.member('open', 'bob')).toThrow('USER_NOT_PARTICIPANT');
    const joined = bob.call('channels.joinChannel', {channel: bob.channel('open')});
    expect(chatOf(joined.updates, ids.open)).toMatchObject({_: 'channel', pFlags: {megagroup: true}});
  });

  // the API's: less than 30 seconds or more than 366 days from now is forever
  it.each([[0, FOREVER], [START + 20, FOREVER], [START + 367 * 24 * HOUR, FOREVER], [START + 24 * HOUR, START + 24 * HOUR]])('until %i lasts until %i', (until, expected) => {
    const {as} = box();
    const ann = as('ann');
    ann.ban('club', 'bob', ['send_media'], until);
    expect(ann.member('club', 'bob').banned_rights.until_date).toBe(expected);
  });

  it('is lifted without bringing the member back, and by an admin who invites them', () => {
    const {as} = box();
    const ann = as('ann'), cat = as('cat');
    ann.ban('club', 'bob', ['view_messages']);
    expect(ann.ban('club', 'bob', []).updates).toEqual([]);
    expect(() => ann.member('club', 'bob')).toThrow('USER_NOT_PARTICIPANT');

    ann.ban('club', 'bob', ['view_messages']);
    const invite = (who: typeof ann) => who.call('channels.inviteToChannel', {channel: who.channel('club'), users: [who.user('bob')]});
    expect(() => invite(cat)).toThrow('USER_KICKED');
    invite(ann);
    expect(ann.member('club', 'bob')._).toBe('channelParticipant');
    as('bob').say('club');
  });

  it('is for admins with the right to it, and not of the creator or another\'s admin', () => {
    const {as} = box();
    const ann = as('ann'), bob = as('bob'), cat = as('cat');
    expect(() => bob.ban('club', 'cat', ['view_messages'])).toThrow('CHAT_ADMIN_REQUIRED');
    ann.promote('club', 'bob', ['pin_messages']);
    expect(() => bob.ban('club', 'dan', ['view_messages'])).toThrow('CHAT_ADMIN_REQUIRED');
    ann.promote('club', 'bob', ['ban_users', 'add_admins']);
    ann.promote('club', 'cat', ['ban_users']);
    expect(() => bob.ban('club', 'cat', ['view_messages'])).toThrow('USER_ADMIN_INVALID');
    expect(() => bob.ban('club', 'ann', ['view_messages'])).toThrow('USER_ADMIN_INVALID');
    bob.ban('club', 'dan', ['view_messages']);
    ann.ban('club', 'cat', ['view_messages']);
    expect(() => cat.say('club')).toThrow('CHANNEL_PRIVATE');
  });

  it('of a channel\'s reader is written of nowhere', () => {
    const {ids, as} = box();
    const bobSees = as('bob').listen();
    expect(as('ann').ban('news', 'bob', ['view_messages']).updates).toEqual([]);
    expect(bobSees.chat('news')).toMatchObject({_: 'channelForbidden', pFlags: {broadcast: true}, id: ids.news});
  });
});

describe('a restriction', () => {
  it('leaves the member in the group with what is allowed', () => {
    const {ids, as} = box();
    const ann = as('ann'), bob = as('bob'), bobSees = bob.listen();
    ann.ban('club', 'bob', ['send_plain']);
    expect(bobSees.updates()).toEqual([{_: 'updateChannel', channel_id: ids.club}]);
    expect(bobSees.chat('club')).toMatchObject({_: 'channel', banned_rights: banned(['send_plain'], FOREVER)});
    expect(() => bob.say('club')).toThrow('CHAT_SEND_PLAIN_FORBIDDEN');

    ann.ban('club', 'bob', ['send_messages']);
    expect(() => bob.say('club')).toThrow('CHAT_WRITE_FORBIDDEN');
    ann.ban('club', 'bob', []);
    bob.say('club');
    expect(bobSees.chat('club').banned_rights).toBeUndefined();
  });

  it('is not got rid of by leaving and coming back', () => {
    const {as} = box();
    const ann = as('ann'), bob = as('bob');
    ann.ban('open', 'bob', ['send_messages']);
    bob.call('channels.leaveChannel', {channel: bob.channel('open')});
    expect(ann.member('open', 'bob')).toMatchObject({_: 'channelParticipantBanned', pFlags: {left: true}});
    bob.call('channels.joinChannel', {channel: bob.channel('open')});
    expect(ann.member('open', 'bob')).toMatchObject({_: 'channelParticipantBanned', pFlags: {}});
    expect(() => bob.say('open')).toThrow('CHAT_WRITE_FORBIDDEN');
  });

  it('is listed apart from the removed ones, to admins alone', () => {
    const {ids, as, keyOf} = box();
    const ann = as('ann');
    ann.ban('club', 'bob', ['send_media']);
    ann.ban('club', 'cat', ['view_messages']);
    const restricted = ann.members('club', 'channelParticipantsBanned', '');
    expect(restricted).toMatchObject({count: 1, participants: [{_: 'channelParticipantBanned', peer: toPeer(keyOf('bob')), kicked_by: ids.ann, pFlags: {}}]});
    expect(ann.members('club', 'channelParticipantsKicked', '')).toMatchObject({count: 1, participants: [{peer: toPeer(keyOf('cat')), pFlags: {left: true}}]});
    expect(restricted.users.map(({id}: any) => id).sort()).toEqual([ids.ann, ids.bob]);
    expect(ann.members('club', 'channelParticipantsKicked', 'bo').count).toBe(0);
    expect(ann.members('club', 'channelParticipantsRecent').count).toBe(3);
    expect(ann.members('club', 'channelParticipantsSearch', 'da').participants).toMatchObject([{user_id: ids.dan}]);
    expect(ann.full('club').full_chat).toMatchObject({kicked_count: 1, banned_count: 1, participants_count: 3});
    expect(() => as('dan').members('club', 'channelParticipantsKicked', '')).toThrow('CHAT_ADMIN_REQUIRED');
  });

  it('of everybody holds the members and not the admins', () => {
    const {as, keyOf} = box();
    const ann = as('ann'), bob = as('bob'), cat = as('cat'), catSees = cat.listen(), annsPhone = ann.listen();
    ann.promote('club', 'bob', ['pin_messages']);
    const update = {_: 'updateChatDefaultBannedRights', peer: toPeer(keyOf('club')), default_banned_rights: banned(['send_messages'], 0), version: 0};
    expect(ann.restrictAll('club', ['send_messages']).updates).toEqual([update]);
    expect(catSees.updates()).toEqual([update]);
    expect(annsPhone.updates()).toEqual([update]);
    expect(catSees.chat('club').default_banned_rights).toEqual(banned(['send_messages'], 0));
    expect(() => cat.say('club')).toThrow('CHAT_WRITE_FORBIDDEN');
    bob.say('club');

    expect(() => ann.restrictAll('club', ['send_messages'])).toThrow('CHAT_NOT_MODIFIED');
    expect(() => ann.restrictAll('club', ['view_messages'])).toThrow('BANNED_RIGHTS_INVALID');
    expect(() => ann.restrictAll('club', ['send_media'], START + HOUR)).toThrow('UNTIL_DATE_INVALID');
    expect(() => cat.restrictAll('club', [])).toThrow('CHAT_ADMIN_REQUIRED');
  });

  it('of everybody in a basic group moves its version', () => {
    const {as} = box();
    const ann = as('ann'), bob = as('bob'), bobSees = bob.listen();
    ann.restrictAll('trip', ['send_plain']);
    const [{version}] = bobSees.updates();
    expect(bobSees.chat('trip').version).toBe(version);
    ann.restrictAll('trip', ['send_plain', 'send_photos']);
    expect(bobSees.updates()[1].version).toBe(version + 1);
    expect(() => bob.say('trip')).toThrow('CHAT_SEND_PLAIN_FORBIDDEN');
    ann.say('trip');
  });

  it('for spam closes public groups alone', () => {
    const {server, ids, as} = box();
    const bob = as('bob');
    limitedAccounts(server).add(ids.bob);
    expect(() => bob.say('open')).toThrow('USER_BANNED_IN_CHANNEL');
    bob.say('club');
  });
});

describe('an admin', () => {
  it('has the rights given, by who may give them', () => {
    const {ids, as} = box();
    const ann = as('ann'), bob = as('bob'), cat = as('cat'), bobSees = bob.listen();
    expect(() => bob.promote('club', 'cat', ['pin_messages'])).toThrow('CHAT_ADMIN_REQUIRED');
    ann.promote('club', 'bob', ['ban_users', 'add_admins', 'invite_users'], 'boss');
    expect(bobSees.updates()).toEqual([{_: 'updateChannel', channel_id: ids.club}]);
    expect(bobSees.chat('club').admin_rights.pFlags).toEqual({ban_users: true, add_admins: true, invite_users: true});

    expect(() => bob.promote('club', 'cat', ['delete_messages'])).toThrow('RIGHT_FORBIDDEN');
    expect(() => bob.promote('club', 'ann', ['ban_users'])).toThrow('USER_CREATOR');
    bob.promote('club', 'cat', ['ban_users']);
    ann.promote('club', 'dan', ['ban_users']);
    expect(() => bob.promote('club', 'dan', [])).toThrow('CHAT_ADMIN_REQUIRED');

    expect(bob.member('club', 'cat')).toMatchObject({_: 'channelParticipantAdmin', promoted_by: ids.bob, pFlags: {can_edit: true}});
    expect(bob.member('club', 'dan')).toMatchObject({promoted_by: ids.ann, pFlags: {}});
    expect(cat.member('club', 'bob')).toMatchObject({promoted_by: ids.ann, rank: 'boss', pFlags: {}});
    const admins = cat.members('club', 'channelParticipantsAdmins').participants;
    expect(admins.map(({user_id: id}: any) => id).sort()).toEqual([ids.ann, ids.bob, ids.cat, ids.dan]);
  });

  it('is a member again with no rights, and is not restricted any more once made one', () => {
    const {ids, as} = box();
    const ann = as('ann'), bob = as('bob');
    ann.ban('club', 'bob', ['send_messages']);
    ann.promote('club', 'bob', ['pin_messages']);
    bob.say('club');
    ann.promote('club', 'bob', []);
    expect(ann.member('club', 'bob')).toMatchObject({_: 'channelParticipant', user_id: ids.bob});
    bob.say('club');
  });

  it('is invited when they are not in the group', () => {
    const {ids, as} = box();
    const ann = as('ann'), eveSees = as('eve').listen();
    ann.promote('club', 'bob', ['add_admins', 'pin_messages']);
    expect(() => as('bob').promote('club', 'eve', ['pin_messages'])).toThrow('CHAT_ADMIN_INVITE_REQUIRED');
    ann.promote('club', 'eve', ['pin_messages']);
    expect(eveSees.chat('club')).toMatchObject({_: 'channel', admin_rights: {pFlags: {pin_messages: true}}});
    expect(ann.member('club', 'eve')).toMatchObject({_: 'channelParticipantAdmin', user_id: ids.eve});
  });

  it('of a basic group is made by its creator', () => {
    const {ids, as} = box();
    const ann = as('ann'), bob = as('bob'), bobSees = bob.listen();
    const make = (who: typeof ann, target: string, is_admin: boolean) => who.call('messages.editChatAdmin', {chat_id: ids.trip, user_id: who.user(target), is_admin});
    expect(() => make(bob, 'cat', true)).toThrow('CHAT_ADMIN_REQUIRED');
    expect(() => make(ann, 'dan', true)).toThrow('USER_NOT_PARTICIPANT');
    expect(make(ann, 'bob', true)).toBe(true);
    expect(bobSees.updates()).toMatchObject([{_: 'updateChatParticipantAdmin', chat_id: ids.trip, user_id: ids.bob, is_admin: true}]);
    expect(bobSees.chat('trip').admin_rights).toBeDefined();
    make(ann, 'bob', false);
    expect(bobSees.chat('trip').admin_rights).toBeUndefined();
    const {participants} = ann.call('messages.getFullChat', {chat_id: ids.trip}).full_chat.participants;
    expect(participants.map(({_}: any) => _)).toEqual(['chatParticipantCreator', 'chatParticipant', 'chatParticipant']);
  });
});

describe('slow mode', () => {
  const toggle = (who: ReturnType<ReturnType<typeof box>['as']>, seconds: number) => who.call('channels.toggleSlowMode', {channel: who.channel('club'), seconds});

  it('makes a member wait and an admin not', () => {
    const {ids, as, wait} = box();
    const ann = as('ann'), bob = as('bob'), bobSees = bob.listen();
    toggle(ann, 60);
    expect(bobSees.updates()).toEqual([{_: 'updateChannel', channel_id: ids.club}]);
    expect(bobSees.chat('club').pFlags.slowmode_enabled).toBe(true);
    bob.say('club', 'one');
    wait(20);
    expect(() => bob.say('club', 'two')).toThrow('SLOWMODE_WAIT_40');
    expect(bob.full('club').full_chat).toMatchObject({slowmode_seconds: 60, slowmode_next_send_date: START + 60});
    as('cat').say('club');
    ann.say('club');
    ann.say('club');
    expect(ann.full('club').full_chat.slowmode_next_send_date).toBeUndefined();
    wait(40);
    bob.say('club', 'two');
    toggle(ann, 0);
    bob.say('club', 'three');
    expect(bob.full('club').full_chat.slowmode_seconds).toBeUndefined();
  });

  it('is of certain lengths, set by who may restrict', () => {
    const {as} = box();
    expect(() => toggle(as('ann'), 61)).toThrow('SECONDS_INVALID');
    expect(() => toggle(as('bob'), 60)).toThrow('CHAT_ADMIN_REQUIRED');
    toggle(as('ann'), 60);
    expect(() => toggle(as('ann'), 60)).toThrow('CHAT_NOT_MODIFIED');
  });

  it('lets no several messages through at once', () => {
    const {server, as} = box();
    const ann = as('ann'), bob = as('bob');
    ann.say('trip', 'a');
    ann.say('trip', 'b');
    toggle(ann, 60);
    const id = bob.call('messages.getHistory', {peer: bob.peer('trip'), limit: 10}).messages.map(({id}: any) => id);
    const forward = (id: number[]) => bob.call('messages.forwardMessages', {
      from_peer: bob.peer('trip'), to_peer: bob.peer('club'), id, random_id: id.map(() => server.randomLong())
    });
    expect(() => forward(id)).toThrow('SLOWMODE_MULTI_MSGS_DISABLED');
    forward(id.slice(0, 1));
  });
});

describe('a group made a supergroup', () => {
  function migrated() {
    const all = box();
    const ann = all.as('ann'), bob = all.as('bob');
    // the two count their messages apart: bob has one more before the group's
    call(all.server.connect(all.ids.bob), 'messages.sendMessage', {peer: {_: 'inputPeerSelf'}, message: 'note', random_id: '1'});
    ann.say('trip', 'before');
    ann.call('messages.editChatAdmin', {chat_id: all.ids.trip, user_id: ann.user('cat'), is_admin: true});
    ann.restrictAll('trip', ['send_polls']);
    const bobSees = bob.listen();
    const answer = ann.call('messages.migrateChat', {chat_id: all.ids.trip});
    const channelId: number = answer.updates.find(({_}: any) => _ === 'updateChannel').channel_id;
    const inputChannel = (viewer: string) => ({
      _: 'inputChannel', channel_id: channelId, access_hash: all.world.accessHash(all.ids[viewer], `c${channelId}`)
    });
    return {...all, ann, bob, bobSees, answer, channelId, inputChannel};
  }

  it('leaves the old one closed and pointing to the new one', () => {
    const {ids, ann, bob, bobSees, answer, channelId, inputChannel} = migrated();
    for(const [viewer, chats] of [['ann', answer.chats], ['bob', bobSees.all().flatMap(({chats}) => chats)]] as const) {
      const old = chats.filter(({id}: any) => id === ids.trip);
      expect(old.length).toBeGreaterThan(0);
      for(const chat of old) expect(chat).toMatchObject({_: 'chat', pFlags: {deactivated: true}, migrated_to: inputChannel(viewer)});
      expect(chats.find(({id}: any) => id === channelId)).toMatchObject({_: 'channel', pFlags: {megagroup: true}, title: 'Trip', participants_count: 3});
    }
    expect(() => bob.say('trip')).toThrow();
    expect(() => ann.call('messages.migrateChat', {chat_id: ids.trip})).toThrow();
    expect(() => ann.call('messages.addChatUser', {chat_id: ids.trip, user_id: ann.user('dan'), fwd_limit: 0})).toThrow();
  });

  it('says so at the end of the one history and at the start of the other', () => {
    const {ids, bob, bobSees, answer, channelId} = migrated();
    const to = {_: 'messageActionChatMigrateTo', channel_id: channelId}, from = {_: 'messageActionChannelMigrateFrom', title: 'Trip', chat_id: ids.trip};
    for(const updates of [answer.updates, bobSees.updates()]) {
      expect(updates.filter(({message}: any) => message).map(({_, message}: any) => [_, message.action])).toEqual([['updateNewMessage', to], ['updateNewChannelMessage', from]]);
    }
    const {messages} = bob.call('messages.getHistory', {peer: bob.peer('trip'), limit: 10});
    expect(messages.map(({message, action}: any) => message ?? action)).toEqual([to, 'before']);
  });

  it('names the old group to its members, by the ids each of them has', () => {
    const {world, server, ids, ann, bob, channelId, inputChannel} = migrated();
    const full = (viewer: string) => call(server.connect(ids[viewer]), 'channels.getFullChannel', {channel: inputChannel(viewer)});
    for(const [viewer, who] of [['ann', ann], ['bob', bob]] as const) {
      const [{id}] = who.call('messages.getHistory', {peer: who.peer('trip'), limit: 1}).messages;
      const answer = full(viewer);
      expect(answer.full_chat).toMatchObject({migrated_from_chat_id: ids.trip, migrated_from_max_id: id});
      expect(chatOf(answer, ids.trip)).toMatchObject({migrated_to: {channel_id: channelId}});
    }
    expect(full('ann').full_chat.migrated_from_max_id).not.toBe(full('bob').full_chat.migrated_from_max_id);

    call(ann.session, 'channels.inviteToChannel', {channel: inputChannel('ann'), users: [ann.user('dan')]});
    expect(full('dan').full_chat.migrated_from_chat_id).toBeUndefined();
    expect(world.channel(channelId).members.size).toBe(4);
  });

  it('keeps the members, the admins and what is forbidden to all', () => {
    const {server, ids, ann, bobSees, channelId, inputChannel} = migrated();
    const {participants} = call(ann.session, 'channels.getParticipants', {
      channel: inputChannel('ann'), filter: {_: 'channelParticipantsAdmins'}, offset: 0, limit: 10, hash: '0'
    });
    expect(participants.map(({_, user_id: id}: any) => [_, id])).toEqual([['channelParticipantCreator', ids.ann], ['channelParticipantAdmin', ids.cat]]);
    expect(bobSees.all().flatMap(({chats}) => chats).find(({id}: any) => id === channelId).default_banned_rights).toEqual(banned(['send_polls'], 0));
    const {access_hash} = inputChannel('bob');
    call(server.connect(ids.bob), 'messages.sendMessage', {peer: {_: 'inputPeerChannel', channel_id: channelId, access_hash}, message: 'after', random_id: '2'});
  });

  it('is for its creator to do', () => {
    const {ids, as} = box();
    const ann = as('ann');
    ann.call('messages.editChatAdmin', {chat_id: ids.trip, user_id: ann.user('bob'), is_admin: true});
    expect(() => as('bob').call('messages.migrateChat', {chat_id: ids.trip})).toThrow('CHAT_ADMIN_REQUIRED');
  });

  it('reaches who was away by the difference', () => {
    const {server, ids, as} = box();
    const bob = server.connect(ids.bob), {pts, date, qts} = call(bob, 'updates.getState'), ann = as('ann');
    ann.call('messages.migrateChat', {chat_id: ids.trip});
    const difference = call(bob, 'updates.getDifference', {pts, date, qts});
    expect(difference.new_messages).toMatchObject([{action: {_: 'messageActionChatMigrateTo'}}]);
    expect(difference.other_updates.map(({_}: any) => _)).toContain('updateChannel');
    expect(chatOf(difference, ids.trip)).toMatchObject({pFlags: {deactivated: true}});
  });
});

describe('what a member may do besides writing', () => {
  const members = (as: ReturnType<typeof box>['as'], name: string) => {
    const bob = as('bob'), isGroup = !!scenario.groups![name], {chat_id} = bob.peer(name) as any, channel = isGroup ? undefined : bob.channel(name);
    return {
      pin: (id: number) => bob.call('messages.updatePinnedMessage', {peer: bob.peer(name), id}),
      rename: (title: string) => isGroup ? bob.call('messages.editChatTitle', {chat_id, title}) : bob.call('channels.editTitle', {channel, title}),
      invite: (who: string) => isGroup ? bob.call('messages.addChatUser', {chat_id, user_id: bob.user(who), fwd_limit: 0}) :
        bob.call('channels.inviteToChannel', {channel, users: [bob.user(who)]})
    };
  };
  const top = (answer: any) => answer.updates.find(({_}: any) => _ === 'updateMessageID').id;

  it.each(['trip', 'club'])('is everything until it is forbidden: in %s', (name) => {
    const {as} = box();
    const id = top(as('bob').say(name)), bob = members(as, name);
    bob.pin(id);
    bob.rename('Ours');
    bob.invite('eve');
    as('ann').restrictAll(name, ['pin_messages', 'change_info', 'invite_users']);
    expect(() => bob.pin(id)).toThrow('CHAT_ADMIN_REQUIRED');
    expect(() => bob.rename('Mine')).toThrow('CHAT_ADMIN_REQUIRED');
    expect(() => bob.invite(name === 'trip' ? 'dan' : 'eve')).toThrow('CHAT_ADMIN_REQUIRED');
  });

  it('is for an admin what they were given', () => {
    const {as} = box();
    const ann = as('ann'), id = top(ann.say('club')), post = top(ann.say('news'));
    ann.promote('club', 'bob', ['ban_users']);
    const bob = as('bob'), channel = bob.channel('club'), inClub = members(as, 'club');
    expect(() => inClub.pin(id)).toThrow('CHAT_ADMIN_REQUIRED');
    expect(() => inClub.rename('Mine')).toThrow('CHAT_ADMIN_REQUIRED');
    expect(() => bob.call('channels.deleteMessages', {channel, id: [id]})).toThrow('MESSAGE_DELETE_FORBIDDEN');
    expect(() => bob.call('channels.deleteHistory', {channel, max_id: 0, for_everyone: true})).toThrow('CHAT_ADMIN_REQUIRED');
    ann.promote('news', 'bob', ['invite_users']);
    expect(() => bob.call('messages.editMessage', {peer: bob.peer('news'), id: post, message: 'mine'})).toThrow('MESSAGE_AUTHOR_REQUIRED');
    ann.promote('news', 'bob', ['edit_messages']);
    bob.call('messages.editMessage', {peer: bob.peer('news'), id: post, message: 'mine'});
    // the right to pin in a channel is the one to edit
    bob.call('messages.updatePinnedMessage', {peer: bob.peer('news'), id: post});
    ann.promote('news', 'bob', ['post_messages']);
    expect(() => bob.call('messages.updatePinnedMessage', {peer: bob.peer('news'), id: post, unpin: true})).toThrow('CHAT_ADMIN_REQUIRED');
  });
});

describe('a scheduled message', () => {
  const later = {schedule_date: START + 100};

  it('is not sent by who may not write any more', () => {
    const {as, server, wait, world, ids} = box();
    const bob = as('bob'), {updates} = bob.listen();
    bob.say('club', 'late', later);
    as('ann').ban('club', 'bob', ['send_messages']);
    const scheduled = () => bob.call('messages.getScheduledHistory', {peer: bob.peer('club'), hash: '0'}).messages;
    const [{id}] = scheduled();
    expect(() => bob.call('messages.sendScheduledMessages', {peer: bob.peer('club'), id: [id]})).toThrow('CHAT_WRITE_FORBIDDEN');
    expect(scheduled()).toHaveLength(1);
    wait(100);
    server.tick();
    expect(scheduled()).toEqual([]);
    expect(updates().find(({_}: any) => _ === 'updateDeleteScheduledMessages')).toMatchObject({messages: [id]});
    expect(world.history(ids.ann, `c${ids.club}`).some(({content}) => content.text === 'late')).toBe(false);
  });

  it('does not go to a group which is a supergroup now, nor is anything else changed there', () => {
    const {as, server, wait, world, ids} = box();
    const bob = as('bob'), id = bob.say('trip').updates.find(({_}: any) => _ === 'updateMessageID').id;
    bob.say('trip', 'late', later);
    as('ann').call('messages.migrateChat', {chat_id: ids.trip});
    wait(100);
    server.tick();
    expect(() => bob.call('messages.updatePinnedMessage', {peer: bob.peer('trip'), id})).toThrow('PEER_ID_INVALID');
    expect(() => bob.call('messages.editMessage', {peer: bob.peer('trip'), id, message: 'edited'})).toThrow('PEER_ID_INVALID');
    expect(world.topMessage(ids.bob, `g${ids.trip}`)!.content.action._).toBe('messageActionChatMigrateTo');
  });
});

it('who was removed from a basic group is not told of what is edited and pinned there', () => {
  const {as, ids} = box();
  const ann = as('ann'), bob = as('bob');
  const id = ann.say('trip').updates.find(({_}: any) => _ === 'updateMessageID').id;
  ann.call('messages.deleteChatUser', {chat_id: ids.trip, user_id: ann.user('bob')});
  const {all} = bob.listen();
  ann.call('messages.editMessage', {peer: ann.peer('trip'), id, message: 'secret'});
  ann.call('messages.updatePinnedMessage', {peer: ann.peer('trip'), id});
  expect(all()).toEqual([]);
});
