import type {Chat, Message, Peer, Update, Updates, User} from '@layer';
import {World, raise, peerNumber, isChannelKey, isGroupKey, isUserKey, type Channel, type Copy, type PeerKey} from './world.ts';
import {fillWorld, type Scenario} from './scenario.ts';

export type Params = {[name: string]: any};
export type MethodContext = {
  server: SimServer,
  world: World,
  session: SimSession,
  userId: number,
  /** the updates this call has made for its own account so far: its session gets them in the answer (`answerUpdates`) and not as a push */
  own: Update[]
};
export type Method = (context: MethodContext, params: Params) => any;

const registry = new Map<string, {run: Method, isPublic: boolean}>();

/** Methods of a signed-in account. A later definition of the same name wins, so a test may replace one */
export function defineMethods(methods: {[name: string]: Method}) {
  for(const name in methods) registry.set(name, {run: methods[name], isPublic: false});
}

/** Methods that answer before the sign-in as well: `context.userId` is 0 then */
export function definePublicMethods(methods: {[name: string]: Method}) {
  for(const name in methods) registry.set(name, {run: methods[name], isPublic: true});
}

const setups: ((server: SimServer) => void)[] = [];

/** What a feature does to every server made after: hooks of its own on the world */
export function onServer(setup: (server: SimServer) => void) {
  setups.push(setup);
}

export type SimServerOptions = {
  /** milliseconds */
  now: () => number,
  /** two servers with the same seed, scenario and calls answer the same */
  seed?: number,
  scenario?: Scenario,
  /** journal entries given at once by getDifference and getChannelDifference: a gap longer than ten such is "too long" for a channel */
  differenceLimit?: number,
  /** private text messages go as updateShortMessage, the way the real one sends them */
  shortUpdates?: boolean
};

export class SimServer {
  public world: World;
  public sessions = new Set<SimSession>();
  /** Methods asked for that nothing answers, for the author of a test to see what is left to simulate */
  public missing = new Map<string, number>();
  public differenceLimit: number;
  public shortUpdates: boolean;
  /** What methods/ of a feature keep beside the world, by the feature's name */
  public store = new Map<string, any>();
  private seed: number;
  private due: {date: number, run: () => void}[] = [];

  constructor(options: SimServerOptions) {
    this.world = new World(options.now);
    this.seed = options.seed ?? 1;
    this.differenceLimit = options.differenceLimit ?? 100;
    this.shortUpdates = options.shortUpdates ?? true;
    this.world.onPush = this.route;
    setups.forEach((setup) => setup(this));
    if(options.scenario) fillWorld(this.world, options.scenario);
  }

  /** mulberry32, in [0, 1) */
  public random() {
    this.seed = this.seed + 0x6D2B79F5 | 0;
    let t = Math.imul(this.seed ^ this.seed >>> 15, 1 | this.seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }

  public randomLong() {
    return (BigInt(Math.floor(this.random() * 0x7fffffff)) * BigInt(0x100000000) + BigInt(Math.floor(this.random() * 0x100000000))).toString();
  }

  public randomBytes(length: number) {
    return Uint8Array.from({length}, () => Math.floor(this.random() * 256));
  }

  public feature<T>(name: string, make: () => T): T {
    if(!this.store.has(name)) this.store.set(name, make());
    return this.store.get(name);
  }

  /** A new authorization: signed in at once, or with no user until auth.signIn */
  public connect(userId = 0): SimSession {
    const session = new SimSession(this, userId);
    this.sessions.add(session);
    return session;
  }

  /** Something the server does on its own later (a scheduled message): done by the first `tick` past the date */
  public schedule(date: number, run: () => void) {
    this.due.push({date, run});
  }

  /** Called before every method; whoever owns the clock calls it as well when nothing is asked */
  public tick() {
    const {date} = this.world;
    const ready = this.due.filter((item) => item.date <= date).sort((a, b) => a.date - b.date);
    if(!ready.length) return;
    this.due = this.due.filter((item) => item.date > date);
    ready.forEach(({run}) => run());
  }

  private route = (userId: number, update: Update, by: unknown) => {
    for(const session of this.sessions) {
      if(session.userId === userId && session !== by) session.deliver([update]);
    }
  };
}

export class SimSession {
  /** What the server pushes. Unset, the session is away: it misses the update and catches up with updates.getDifference */
  public onUpdates?: (updates: Updates) => void;

  public server: SimServer;
  public userId: number;

  constructor(server: SimServer, userId: number) {
    this.server = server;
    this.userId = userId;
  }

  /** Throws a SimError as the server would answer an rpc_error. The answer is a copy: nothing done to it reaches the world */
  public invoke(name: string, params: Params = {}): any {
    const {server} = this;
    server.tick();
    const method = registry.get(name);
    if(!method) {
      server.missing.set(name, (server.missing.get(name) ?? 0) + 1);
      return raise(400, 'METHOD_NOT_SIMULATED');
    }

    if(!this.userId && !method.isPublic) return raise(401, 'AUTH_KEY_UNREGISTERED');
    return clone(server.world.act(this, this.userId, (own) => method.run({server, world: server.world, session: this, userId: this.userId, own}, params)));
  }

  public deliver(updates: Update[]) {
    if(!this.onUpdates) return;
    const short = updates.length === 1 && this.server.shortUpdates && toShort(updates[0]);
    this.onUpdates(clone(short || packUpdates(this.server.world, this.userId, updates)));
  }

  public close() {
    this.onUpdates = undefined;
    this.server.sessions.delete(this);
  }
}

function clone<T>(value: T): T {
  if(value instanceof Uint8Array) return value.slice() as any;
  if(Array.isArray(value)) return value.map(clone) as any;
  if(!value || typeof(value) !== 'object') return value;
  const result: any = {};
  for(const key in value) if(value[key] !== undefined) result[key] = clone(value[key]);
  return result;
}

export const peerKeyOf = (peer: Peer): PeerKey => peer._ === 'peerUser' ? `u${+peer.user_id}` : peer._ === 'peerChat' ? `g${+peer.chat_id}` : `c${+peer.channel_id}`;

/** Every user and chat an answer mentions, wherever in it the peer sits */
export function collectPeers(world: World, viewerId: number, value: unknown): {users: User[], chats: Chat[]} {
  const keys = new Set<PeerKey>();
  const visit = (value: any) => {
    if(!value || typeof(value) !== 'object' || value instanceof Uint8Array) return;
    if(Array.isArray(value)) return value.forEach(visit);
    if(value._ === 'peerUser' || value._ === 'peerChat' || value._ === 'peerChannel') return void keys.add(peerKeyOf(value));
    if(value.user_id !== undefined) keys.add(`u${+value.user_id}`);
    if(value._ === 'storyViews') value.recent_viewers?.forEach((id: number) => keys.add(`u${+id}`));
    if(value._ === 'privacyValueAllowUsers' || value._ === 'privacyValueDisallowUsers') value.users.forEach((id: number) => keys.add(`u${+id}`));
    if(value.channel_id !== undefined) keys.add(`c${+value.channel_id}`);
    if(value.chat_id !== undefined) keys.add(`g${+value.chat_id}`);
    for(const id of [value.via_bot_id, value.inviter_id, value.promoted_by, value.kicked_by]) if(id !== undefined) keys.add(`u${+id}`);
    if(value._ === 'messageActionChatCreate' || value._ === 'messageActionChatAddUser') value.users.forEach((id: number) => keys.add(`u${+id}`));
    Object.values(value).forEach(visit);
  };
  visit(value);

  const users: User[] = [], chats: Chat[] = [];
  for(const key of keys) {
    if(isUserKey(key)) {
      if(world.accounts.has(peerNumber(key))) users.push(world.renderUser(viewerId, peerNumber(key)));
    } else if((key[0] === 'g' ? world.groups : world.channels).has(peerNumber(key))) chats.push(world.renderChat(viewerId, key));
  }
  return {users, chats};
}

export function packUpdates(world: World, viewerId: number, updates: Update[]): Updates.updates {
  return {_: 'updates', updates, ...collectPeers(world, viewerId, updates), date: world.date, seq: 0};
}

/** The answer of a method that gives back Updates */
export function answerUpdates({world, userId, own}: MethodContext, first: Update[] = []) {
  return packUpdates(world, userId, [...first, ...own]);
}

/** The messages.Messages-like answers: what is given, and everybody named there */
export function withPeers<T extends object>(context: MethodContext, value: T): T & {users: User[], chats: Chat[]} {
  return {...value, ...collectPeers(context.world, context.userId, value)};
}

export function renderMessages({world, userId}: MethodContext, copies: Copy[]): Message[] {
  return copies.map((copy) => world.renderMessage(userId, copy));
}

function toShort(update: Update): Updates | undefined {
  if(update._ !== 'updateNewMessage') return;
  const message = update.message;
  if(message._ !== 'message' || message.media || message.reply_markup || message.grouped_id || message.fwd_from || message.via_bot_id || message.effect) return;
  const {silent, mentioned, media_unread, out} = message.pFlags;
  const common = {
    pFlags: {...(silent && {silent}), ...(mentioned && {mentioned}), ...(media_unread && {media_unread}), ...(out && {out})}, id: message.id, message: message.message,
    pts: update.pts, pts_count: update.pts_count, date: message.date, reply_to: message.reply_to, entities: message.entities
  };
  const flagged = Object.keys(message.pFlags).length !== Object.keys(common.pFlags).length;
  if(flagged || message.saved_peer_id) return;
  if(message.peer_id._ === 'peerUser') return {_: 'updateShortMessage', user_id: message.peer_id.user_id, ...common} as Updates;
  if(message.peer_id._ === 'peerChat' && message.from_id?._ === 'peerUser') {
    return {_: 'updateShortChatMessage', from_id: message.from_id.user_id, chat_id: message.peer_id.chat_id, ...common} as Updates;
  }
}

/** A chat this account may read */
export function readablePeer({world, userId}: MethodContext, input: any): PeerKey {
  const peer = world.resolve(userId, input);
  // who has left a group still has its messages
  if(!isGroupKey(peer)) world.assertMember(userId, peer);
  return peer;
}

export function readableChannel(context: MethodContext, input: any): Channel {
  const peer = readablePeer(context, input);
  return isChannelKey(peer) ? context.world.channel(peerNumber(peer)) : raise(400, 'CHANNEL_INVALID');
}

/** A page of a list sorted from the biggest `order`. The place is named by an item and not by a number: new ones do not move it */
export function pageByOrder<T extends {order: number}>(all: T[], {offset, limit}: Params, maxLimit: number) {
  const rest = offset ? all.filter(({order}) => order < +offset) : all;
  const page = rest.slice(0, Math.min(limit, maxLimit));
  return {page, next_offset: page.length && page.length < rest.length ? String(page[page.length - 1].order) : undefined};
}
