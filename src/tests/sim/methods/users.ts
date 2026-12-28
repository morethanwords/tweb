import type {PeerNotifySettings, PeerSettings, Update} from '@layer';
import {
  findByPhone, isChannelKey, isUserKey, peerNumber, raise, toPeer, type Account, type PeerKey, type World
} from '../world.ts';
import {answerUpdates, collectPeers, defineMethods, withPeers, type MethodContext, type Params, type SimServer} from '../server.ts';
import {limitOf} from './boot.ts';

const USERNAME = /^(?=.{5,32}$)[a-z](?:_?[a-z0-9])+$/i;
const MAX_NAME_LENGTH = 64;

/** The next free id; `first` when there are none yet */
export function newId(taken: Map<number, unknown>, first: number) {
  return Math.max(first - 1, ...taken.keys()) + 1;
}

export function resolveUser({world, userId}: MethodContext, input: any): number {
  const peer = world.resolve(userId, input);
  return isUserKey(peer) ? peerNumber(peer) : raise(400, 'USER_ID_INVALID');
}

export const PHOTO_EMPTY = {_: 'photoEmpty', id: 0};

export function lastPinned(world: World, userId: number, peer: PeerKey) {
  return world.history(userId, peer).filter(({pinned}) => pinned).pop()?.id;
}

// * who is told

/** Those in whose list or contacts the user is */
function acquaintancesOf(world: World, userId: number) {
  return [...world.accounts.values()].filter(({id, contacts, dialogs}) =>
    id !== userId && (contacts.has(userId) || dialogs.get(`u${userId}`)?.listed)).map(({id}) => id);
}

function tellNames(world: World, account: Account) {
  const update: Update = {
    _: 'updateUserName', user_id: account.id, first_name: account.firstName, last_name: account.lastName ?? '',
    usernames: account.username ? [{_: 'username', pFlags: {editable: true, active: true}, username: account.username}] : []
  };
  for(const id of [account.id, ...acquaintancesOf(world, account.id)]) world.tell(id, update);
}

function peerSettings(world: World, viewerId: number, id: number): PeerSettings {
  const viewer = world.account(viewerId), peer: PeerKey = `u${id}`;
  const isStranger = id !== viewerId && !viewer.contacts.has(id) && !world.account(id).bot;
  // the bar over a chat is for a stranger who has written first
  const pFlags: PeerSettings['pFlags'] = {};
  if(isStranger && world.history(viewerId, peer).some(({content}) => content.fromId === id)) {
    pFlags.report_spam = pFlags.add_contact = pFlags.block_contact = true;
  }
  return {_: 'peerSettings', pFlags};
}

// * usernames

function findByUsername(world: World, username: string): PeerKey | undefined {
  const wanted = username.toLowerCase();
  const isNamed = (item: {username?: string}) => item.username?.toLowerCase() === wanted;
  const account = [...world.accounts.values()].find(isNamed);
  if(account) return `u${account.id}`;
  const channel = [...world.channels.values()].find(isNamed);
  return channel && `c${channel.id}`;
}

function assertUsername(username: string) {
  if(!USERNAME.test(username)) raise(400, 'USERNAME_INVALID');
}

function search(context: MethodContext, params: Params) {
  const {world, userId} = context;
  const query = params.q.trim().replace(/^@/, '').toLowerCase();
  if(!query) raise(400, 'SEARCH_QUERY_EMPTY');

  const matches = (texts: (string | undefined)[]) => texts.some((text) => text?.toLowerCase().split(/\s+/).some((word) => word.startsWith(query)));
  type Candidate = {peer: PeerKey, title: string, username?: string, bot?: boolean};
  const candidates = ([
    ...[...world.accounts.values()].map(({id, firstName, lastName, username, bot}) => ({peer: `u${id}` as PeerKey, title: `${firstName} ${lastName ?? ''}`, username, bot})),
    ...[...world.groups.values()].map(({id, title}) => ({peer: `g${id}` as PeerKey, title})),
    ...[...world.channels.values()].map(({id, title, username}) => ({peer: `c${id}` as PeerKey, title, username}))
  ] as Candidate[]).filter(({peer, bot}) => {
    if(params.bots) return bot;
    return !params.broadcasts || isChannelKey(peer) && world.channel(peerNumber(peer)).broadcast;
  });

  const {contacts} = world.account(userId);
  const known = new Set([...world.listDialogs(userId).map(({dialog}) => dialog.peer), ...[...contacts].map((id): PeerKey => `u${id}`)]);
  const mine = candidates.filter(({peer, title, username}) => known.has(peer) && matches([title, username]));
  // a stranger is found by the username alone
  const others = candidates.filter(({peer, username}) => !known.has(peer) && matches([username]));
  const peersOf = (list: typeof candidates) => list.slice(0, params.limit).map(({peer}) => toPeer(peer));
  return withPeers(context, {_: 'contacts.found', my_results: peersOf(mine), results: peersOf(others)});
}

// * notifications

const DEFAULT_SOUND = {_: 'notificationSoundDefault'} as const;
const SCOPE_DEFAULTS: PeerNotifySettings = {
  _: 'peerNotifySettings', show_previews: true, silent: false, mute_until: 0, ios_sound: DEFAULT_SOUND, android_sound: DEFAULT_SOUND, other_sound: DEFAULT_SOUND
};
const SCOPES: {[input: string]: 'notifyUsers' | 'notifyChats' | 'notifyBroadcasts'} = {
  inputNotifyUsers: 'notifyUsers', inputNotifyChats: 'notifyChats', inputNotifyBroadcasts: 'notifyBroadcasts'
};

/** The settings of the kinds of chats and of the forum topics, which the world does not keep: by `<user>/notifyUsers` or `<user>/c1/2` */
export function notifySettingsOf(server: SimServer) {
  return server.feature('notifySettings', () => new Map<string, PeerNotifySettings>());
}

function readNotifyPeer({world, userId}: MethodContext, input: any) {
  if(SCOPES[input._]) return {key: `${userId}/${SCOPES[input._]}`, output: {_: SCOPES[input._]}, defaults: SCOPE_DEFAULTS};
  if(input._ !== 'inputNotifyPeer' && input._ !== 'inputNotifyForumTopic') return raise(400, 'PEER_ID_INVALID');
  const peer = world.resolve(userId, input.peer);
  world.assertMember(userId, peer);
  const defaults: PeerNotifySettings = {_: 'peerNotifySettings'};
  return input._ === 'inputNotifyPeer' ?
    {peer, output: {_: 'notifyPeer' as const, peer: toPeer(peer)}, defaults} :
    {key: `${userId}/${peer}/${input.top_msg_id}`, output: {_: 'notifyForumTopic' as const, peer: toPeer(peer), top_msg_id: input.top_msg_id as number}, defaults};
}

function readNotifySettings({sound, stories_sound: storiesSound, ...rest}: Params): PeerNotifySettings {
  return {
    ...rest, _: 'peerNotifySettings',
    ...(sound && {ios_sound: sound, android_sound: sound, other_sound: sound}),
    ...(storiesSound && {stories_ios_sound: storiesSound, stories_android_sound: storiesSound, stories_other_sound: storiesSound})
  };
}

defineMethods({
  'users.getUsers': (context, params) => (params.id as any[]).map((input) => context.world.renderUser(context.userId, resolveUser(context, input))),

  'users.getFullUser': (context, params) => {
    const {world, userId} = context;
    const id = resolveUser(context, params.id);
    const peer: PeerKey = `u${id}`;
    const account = world.account(id), dialog = world.dialog(userId, peer);
    const isCommon = ({members}: {members: Map<number, unknown>}) => members.has(id) && members.has(userId);
    const common = [...world.groups.values(), ...[...world.channels.values()].filter(({broadcast}) => !broadcast)].filter(isCommon);
    const pFlags: {[flag: string]: true} = {can_pin_message: true};
    if(id !== userId && !account.bot) pFlags.phone_calls_available = pFlags.video_calls_available = true;
    if(world.account(userId).scheduled.get(peer)?.length) pFlags.has_scheduled = true;
    return {
      _: 'users.userFull',
      full_user: {
        _: 'userFull', pFlags, id, about: account.about, settings: peerSettings(world, userId, id), notify_settings: dialog.notify,
        pinned_msg_id: lastPinned(world, userId, peer), common_chats_count: id === userId ? 0 : common.length, folder_id: dialog.folderId || undefined,
        bot_info: account.bot ? {_: 'botInfo', pFlags: {}, user_id: id} : undefined
      },
      ...collectPeers(world, userId, toPeer(peer))
    };
  },

  'contacts.getContacts': (context) => {
    const {world, userId} = context;
    const contacts = [...world.account(userId).contacts].map((id) => ({_: 'contact', user_id: id, mutual: world.account(id).contacts.has(userId)}));
    return {_: 'contacts.contacts', contacts, saved_count: 0, users: collectPeers(world, userId, contacts).users};
  },

  'contacts.getBirthdays': () => ({_: 'contacts.contactBirthdays', contacts: [], users: []}),

  'contacts.resolveUsername': (context, params) => {
    const username = params.username.replace(/^@/, '');
    if(!/^\w+$/.test(username)) raise(400, 'USERNAME_INVALID');
    const peer = findByUsername(context.world, username) ?? raise(400, 'USERNAME_NOT_OCCUPIED');
    return withPeers(context, {_: 'contacts.resolvedPeer', peer: toPeer(peer)});
  },

  'contacts.resolvePhone': (context, params) => {
    const account = findByPhone(context.world, params.phone) ?? raise(400, 'PHONE_NOT_OCCUPIED');
    return withPeers(context, {_: 'contacts.resolvedPeer', peer: toPeer(`u${account.id}`)});
  },

  'contacts.search': search,

  'contacts.addContact': (context, params) => {
    const {world, userId} = context;
    const id = resolveUser(context, params.id);
    if(!params.first_name.trim()) raise(400, 'CONTACT_NAME_EMPTY');
    if(id === userId) raise(400, 'CONTACT_ID_INVALID');
    world.account(userId).contacts.add(id);
    world.tell(userId, {_: 'updatePeerSettings', peer: toPeer(`u${id}`), settings: peerSettings(world, userId, id)});
    return answerUpdates(context);
  },

  'contacts.deleteContacts': (context, params) => {
    const {world, userId} = context;
    const {contacts} = world.account(userId);
    for(const input of params.id) {
      const id = resolveUser(context, input);
      if(contacts.delete(id)) world.tell(userId, {_: 'updatePeerSettings', peer: toPeer(`u${id}`), settings: peerSettings(world, userId, id)});
    }
    return answerUpdates(context);
  },

  'contacts.getTopPeers': () => ({_: 'contacts.topPeers', categories: [], chats: [], users: []}),
  'contacts.getBlocked': () => ({_: 'contacts.blocked', blocked: [], chats: [], users: []}),

  'account.updateStatus': ({world, userId}, params) => {
    const account = world.account(userId);
    account.online = !params.offline;
    account.lastSeen = world.date;
    for(const id of acquaintancesOf(world, userId)) {
      const {status} = world.renderUser(id, userId);
      if(status) world.push(id, {_: 'updateUserStatus', user_id: userId, status});
    }
    return true;
  },

  'account.updateProfile': ({world, userId}, params) => {
    const account = world.account(userId);
    const {first_name: firstName = account.firstName, last_name: lastName = account.lastName, about = account.about} = params;
    if(!firstName.trim() || firstName.length > MAX_NAME_LENGTH) raise(400, 'FIRSTNAME_INVALID');
    if((about ?? '').length > limitOf(account, 'about_length_limit')) raise(400, 'ABOUT_TOO_LONG');
    const isRenamed = firstName !== account.firstName || (lastName || undefined) !== account.lastName;
    const isRetold = (about || undefined) !== account.about;
    Object.assign(account, {firstName, lastName: lastName || undefined, about: about || undefined});
    if(isRenamed) tellNames(world, account);
    if(isRetold) world.tell(userId, {_: 'updateUser', user_id: userId});
    return world.renderUser(userId, userId);
  },

  'account.checkUsername': ({world}, params) => {
    assertUsername(params.username);
    return !findByUsername(world, params.username);
  },

  'account.updateUsername': ({world, userId}, {username}) => {
    const account = world.account(userId);
    if(username === (account.username ?? '')) raise(400, 'USERNAME_NOT_MODIFIED');
    if(username) {
      assertUsername(username);
      const owner = findByUsername(world, username);
      if(owner && owner !== `u${userId}`) raise(400, 'USERNAME_OCCUPIED');
    }
    account.username = username || undefined;
    tellNames(world, account);
    return world.renderUser(userId, userId);
  },

  'account.getNotifySettings': (context, params) => {
    const {peer, key, defaults} = readNotifyPeer(context, params.peer);
    return peer ? context.world.dialog(context.userId, peer).notify : notifySettingsOf(context.server).get(key!) ?? defaults;
  },

  'account.updateNotifySettings': (context, params) => {
    const {world, userId, server} = context;
    const {peer, key, output} = readNotifyPeer(context, params.peer);
    const settings = readNotifySettings(params.settings);
    if(peer) world.dialog(userId, peer).notify = settings;
    else notifySettingsOf(server).set(key!, settings);
    world.tell(userId, {_: 'updateNotifySettings', peer: output, notify_settings: settings} as Update);
    return true;
  }
});
