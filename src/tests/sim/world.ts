import type {Chat, ChatAdminRights, ChatBannedRights, Dialog, DraftMessage, ForumTopic, InputPeer, Message, MessageEntity, MessageMedia, MessageReplyHeader, Peer, PeerNotifySettings, Update, User} from '@layer';
import {TOPIC_COLORS} from '../../lib/appManagers/constants.ts';
import lastItem from '../../helpers/array/lastItem.ts';

/*
 * What Telegram's servers know: accounts, chats, messages and the journals of their changes. Pure and deterministic - no
 * clock and no randomness of its own, no I/O - so the same steps always make the same world. The API on top is server.ts.
 */

/** A private chat is named by the other user, `u7`; a basic group is `g7`; a channel or a supergroup is `c7` */
export type PeerKey = `u${number}` | `g${number}` | `c${number}`;

export class SimError extends Error {
  public code: number;
  public type: string;

  // no parameter properties in this folder: bare Node only strips types
  constructor(code: number, type: string) {
    super(`${code} ${type}`);
    this.code = code;
    this.type = type;
  }
}

/** What all copies of a message share: an edit changes it once for everybody */
export type Content = {
  uid: number,
  fromId: number,
  /** a channel's post is signed by the channel */
  post?: boolean,
  date: number,
  editDate?: number,
  text: string,
  entities?: MessageEntity[],
  media?: MessageMedia,
  action?: any,
  fwdFrom?: any,
  groupedId?: string,
  silent?: boolean,
  noforwards?: boolean,
  invertMedia?: boolean,
  replyMarkup?: any,
  viaBotId?: number,
  /** fields of the layer's message the model does not reason about, set by the methods/ of a feature */
  extra?: {[field: string]: any},
  mentions: Set<number>,
  views?: number,
  /** as its author's client has named it */
  randomId?: string | number
};

export type Copy = {
  id: number,
  peer: PeerKey,
  content: Content,
  replyTo?: {id: number, topId?: number, forumTopic?: boolean, quote?: {text: string, entities?: MessageEntity[], offset?: number}},
  topicId?: number,
  pinned?: boolean,
  fromScheduled?: boolean,
  /** whose mention of theirs is still unread */
  unreadMentions: Set<number>
};

/** One change of a counted state. Rendered when it is given out, as the server gives a message's present state and not its past ones */
export type JournalEntry = {
  pts: number,
  count: number,
  date: number,
  render: (viewerId: number) => Update | undefined
};

export type DialogState = {
  peer: PeerKey,
  readInboxMaxId: number,
  /** private chats and basic groups: what the others have read of mine */
  readOutboxMaxId: number,
  pinnedOrder?: number,
  unreadMark?: boolean,
  folderId: number,
  draft?: DraftMessage.draftMessage,
  topicDrafts: Map<number, DraftMessage.draftMessage>,
  notify: PeerNotifySettings,
  /** a cleared chat stays in the list with no message, a deleted one leaves it */
  listed: boolean,
  topicRead: Map<number, number>,
  /** what the others have read of mine, by the topic */
  topicReadOutbox: Map<number, number>,
  /** a supergroup's messages up to this one are deleted for this account alone */
  availableMinId?: number,
  viewAsMessages?: boolean
};

export type Account = {
  id: number,
  firstName: string,
  lastName?: string,
  username?: string,
  phone?: string,
  about?: string,
  premium?: boolean,
  bot?: boolean,
  verified?: boolean,
  color?: number,
  contacts: Set<number>,
  lastSeen?: number,
  online?: boolean,
  messages: Map<number, Copy>,
  nextId: number,
  pts: number,
  qts: number,
  journal: JournalEntry[],
  /** updates without a pts: only their date tells whether a client has missed them */
  uncounted: {date: number, render: () => Update | undefined}[],
  dialogs: Map<PeerKey, DialogState>,
  scheduled: Map<PeerKey, Copy[]>,
  password?: string
};

export type Topic = {
  id: number, title: string, iconColor: number, iconEmojiId?: string, date: number, fromId: number,
  closed?: boolean, pinned?: boolean, hidden?: boolean
};

export type Member = {
  inviterId: number, date: number, admin?: boolean, rank?: string,
  /** an admin without them has the usual ones */
  rights?: ChatAdminRights,
  /** the creator, unless set */
  promotedBy?: number
};

/** Of a member who may not do everything, or of who was removed: `view_messages` is among the rights then */
export type Ban = {rights: ChatBannedRights, kickedBy: number, date: number};

export type Group = {
  id: number,
  title: string,
  creatorId: number,
  date: number,
  version: number,
  members: Map<number, Member>,
  defaultBanned?: ChatBannedRights,
  /** the supergroup it has become */
  migratedTo?: number
};

export type Channel = {
  id: number,
  title: string,
  about: string,
  username?: string,
  broadcast: boolean,
  forum?: boolean,
  signatures?: boolean,
  noforwards?: boolean,
  creatorId: number,
  date: number,
  members: Map<number, Member>,
  defaultBanned?: ChatBannedRights,
  banned?: Map<number, Ban>,
  /** when each has sent their last message since it was turned on */
  slowmode?: {seconds: number, sent: Map<number, number>},
  /** the last message of the old group as each of its members counts them */
  migratedFrom?: {chatId: number, maxIds: Map<number, number>},
  messages: Map<number, Copy>,
  nextId: number,
  pts: number,
  journal: JournalEntry[],
  topics: Map<number, Topic>,
  /** a topic is named by its root message, which goes with it: a reply to one of these is no reply to a deleted message */
  deletedTopics?: Set<number>
};

export type NewMessage = {
  fromId: number,
  peer: PeerKey,
  text?: string,
  entities?: MessageEntity[],
  media?: MessageMedia,
  action?: any,
  replyToId?: number,
  topicId?: number,
  quote?: Copy['replyTo'] extends infer R ? R extends {quote?: infer Q} ? Q : never : never,
  fwdFrom?: any,
  groupedId?: string,
  silent?: boolean,
  noforwards?: boolean,
  invertMedia?: boolean,
  replyMarkup?: any,
  viaBotId?: number,
  extra?: Content['extra'],
  randomId?: Content['randomId'],
  fromScheduled?: boolean,
  /** only the scenarios give one: a message sent now has the present time */
  date?: number
};

export const GENERAL_TOPIC_ID = 1;

export const peerNumber = (key: PeerKey) => +key.slice(1);
export const isUserKey = (key: PeerKey): key is `u${number}` => key[0] === 'u';
export const isGroupKey = (key: PeerKey): key is `g${number}` => key[0] === 'g';
export const isChannelKey = (key: PeerKey): key is `c${number}` => key[0] === 'c';

export function toPeer(key: PeerKey): Peer {
  const id = peerNumber(key);
  return isUserKey(key) ? {_: 'peerUser', user_id: id} :
    isGroupKey(key) ? {_: 'peerChat', chat_id: id} :
    {_: 'peerChannel', channel_id: id};
}


export class World {
  public now: () => number;
  public accounts = new Map<number, Account>();
  public groups = new Map<number, Group>();
  public channels = new Map<number, Channel>();
  /** Where a pushed update goes. `by` is the session whose own call made it: it has the answer instead */
  public onPush: (userId: number, update: Update, by: unknown) => void = () => {};

  private nextUid = 1;
  private nextPin = 1;
  private actor: unknown;

  constructor(now: () => number) {
    this.now = now;
  }

  /** Runs a change on behalf of a session: the updates it makes for the same account are collected in `own`, and pushed to its other sessions alone */
  public act<T>(session: unknown, userId: number, change: (own: Update[]) => T): T {
    const {actor, onPush} = this;
    const own: Update[] = [];
    this.actor = session;
    this.onPush = (target, update, by) => {
      if(target === userId) own.push(update);
      onPush(target, update, by);
    };
    try {
      return change(own);
    } finally {
      this.actor = actor;
      this.onPush = onPush;
    }
  }

  public get date() {
    return Math.floor(this.now() / 1000);
  }

  // * accounts and chats

  public account(id: number): Account {
    return this.accounts.get(id) ?? raise(400, 'USER_ID_INVALID');
  }

  public group(id: number): Group {
    return this.groups.get(id) ?? raise(400, 'CHAT_ID_INVALID');
  }

  public channel(id: number): Channel {
    return this.channels.get(id) ?? raise(400, 'CHANNEL_INVALID');
  }

  public addAccount(options: Partial<Account> & {id: number, firstName: string}): Account {
    const account: Account = {
      contacts: new Set(), messages: new Map(), nextId: 1, pts: 1, qts: 0, journal: [], uncounted: [],
      dialogs: new Map(), scheduled: new Map(), ...options
    };
    this.accounts.set(account.id, account);
    return account;
  }

  public addGroup(options: {id: number, title: string, creatorId: number, memberIds?: number[], date?: number}): Group {
    const date = options.date ?? this.date;
    const group: Group = {
      id: options.id, title: options.title, creatorId: options.creatorId, date, version: 1,
      members: new Map([options.creatorId, ...(options.memberIds ?? [])].map((id) => [id, {inviterId: options.creatorId, date}]))
    };
    this.groups.set(group.id, group);
    return group;
  }

  public addChannel(options: Partial<Channel> & {id: number, title: string, creatorId: number, memberIds?: number[]}): Channel {
    const {memberIds, ...rest} = options;
    const date = options.date ?? this.date;
    const channel: Channel = {
      about: '', broadcast: false, messages: new Map(), nextId: 1, pts: 1, journal: [], topics: new Map(), ...rest, date,
      members: new Map([options.creatorId, ...(memberIds ?? [])].map((id) => [id, {inviterId: options.creatorId, date}]))
    };
    if(channel.forum) {
      addGeneralTopic(channel);
    }
    this.channels.set(channel.id, channel);
    for(const id of channel.members.keys()) this.dialog(id, `c${channel.id}`).listed = true;
    return channel;
  }

  public membersOf(peer: PeerKey): number[] {
    return isGroupKey(peer) ? [...this.group(peerNumber(peer)).members.keys()] :
      isChannelKey(peer) ? [...this.channel(peerNumber(peer)).members.keys()] :
      [peerNumber(peer)];
  }

  public isAdmin(userId: number, peer: PeerKey) {
    const chat = isGroupKey(peer) ? this.group(peerNumber(peer)) : isChannelKey(peer) ? this.channel(peerNumber(peer)) : undefined;
    return !!chat && (chat.creatorId === userId || !!chat.members.get(userId)?.admin);
  }

  /** An admin has what they were given; any member of a group has the rest of `MEMBER_RIGHTS` until it is taken away from them or from all */
  public hasRight(userId: number, peer: PeerKey, right: keyof ChatAdminRights['pFlags']) {
    const id = peerNumber(peer), channel = isChannelKey(peer) ? this.channel(id) : undefined;
    const chat = channel ?? this.group(id);
    const member = chat.members.get(userId);
    if(chat.creatorId === userId) return true;
    if(!member) return false;
    if(member.admin) return !!(member.rights ?? ADMIN_RIGHTS).pFlags[right];
    if(!isMemberRight(right) || channel?.broadcast) return false;
    return ![chat.defaultBanned, channel && this.banOf(channel, userId)?.rights].some((rights) => rights?.pFlags[right]);
  }

  /** While it lasts */
  public banOf(channel: Channel, userId: number): Ban | undefined {
    const ban = channel.banned?.get(userId);
    return ban && ban.rights.until_date > this.date ? ban : undefined;
  }

  public isKicked(channel: Channel, userId: number) {
    return !!this.banOf(channel, userId)?.rights.pFlags.view_messages;
  }

  public assertMember(userId: number, peer: PeerKey) {
    if(isGroupKey(peer) && !this.group(peerNumber(peer)).members.has(userId)) raise(400, 'PEER_ID_INVALID');
    if(isChannelKey(peer)) {
      const channel = this.channel(peerNumber(peer));
      if(!channel.members.has(userId) && !channel.username || this.isKicked(channel, userId)) raise(400, 'CHANNEL_PRIVATE');
    }
    if(isUserKey(peer)) this.account(peerNumber(peer));
  }

  // * messages

  /** The messages of a chat as this account has them, oldest first */
  public history(userId: number, peer: PeerKey): Copy[] {
    const copies = isChannelKey(peer) ?
      [...this.channel(peerNumber(peer)).messages.values()].filter(({id}) => id > (this.dialog(userId, peer).availableMinId ?? 0)) :
      [...this.account(userId).messages.values()].filter((copy) => copy.peer === peer);
    return copies.sort((a, b) => a.id - b.id);
  }

  public find(userId: number, peer: PeerKey | undefined, id: number): Copy | undefined {
    if(peer && isChannelKey(peer)) return id > (this.dialog(userId, peer).availableMinId ?? 0) ? this.channel(peerNumber(peer)).messages.get(id) : undefined;
    const copy = this.account(userId).messages.get(id);
    return !peer || copy?.peer === peer ? copy : undefined;
  }

  /** Every account's copy of a message sent to a private chat or a basic group */
  private copiesOf(content: Content): {account: Account, copy: Copy}[] {
    return [...this.accounts.values()].flatMap((account) => {
      const copy = copyIn(account, content);
      return copy ? [{account, copy}] : [];
    });
  }

  /** The same without who has left the group: they keep the messages and are told nothing more of them */
  public toldOf(content: Content) {
    return this.copiesOf(content).filter(({account: {id}, copy: {peer}}) => !isGroupKey(peer) || this.group(peerNumber(peer)).members.has(id));
  }

  /** Refuses who may only read there */
  public assertCanChange(userId: number, peer: PeerKey) {
    this.assertMember(userId, peer);
    if(isGroupKey(peer) && this.group(peerNumber(peer)).migratedTo) raise(400, 'PEER_ID_INVALID');
    if(!isChannelKey(peer)) return;
    const channel = this.channel(peerNumber(peer));
    // a public one is open to read, not to write in
    if(!channel.members.has(userId) || channel.broadcast && !this.isAdmin(userId, peer)) raise(403, 'CHAT_WRITE_FORBIDDEN');
  }

  /** Refuses what the server would not send, now or later; gives the topic it goes to */
  public assertCanWrite({fromId, peer, topicId, replyToId, action}: Pick<NewMessage, 'fromId' | 'peer' | 'topicId' | 'replyToId' | 'action'>) {
    // the last message of a basic group is the one about its move
    if(action?._ !== 'messageActionChatMigrateTo') this.assertCanChange(fromId, peer);
    if(!isChannelKey(peer)) return;
    const channel = this.channel(peerNumber(peer)), isAdmin = this.isAdmin(fromId, peer);
    if(channel.broadcast && !action && !this.hasRight(fromId, peer, 'post_messages')) raise(403, 'CHAT_WRITE_FORBIDDEN');
    if(!channel.forum) return;
    topicId ??= (replyToId === undefined ? undefined : this.find(fromId, peer, replyToId)?.topicId) ?? GENERAL_TOPIC_ID;
    const topic = channel.topics.get(topicId);
    if(!action && !topic) raise(400, 'TOPIC_DELETED');
    // its author and who manages the topics write in a closed one too
    const isManaged = topic?.fromId === fromId || isAdmin && this.hasRight(fromId, peer, 'manage_topics');
    if(!action && topic!.closed && !isManaged) raise(400, 'TOPIC_CLOSED');
    return topicId;
  }

  /** Sends it; the sender's own copy is given back */
  public send(message: NewMessage): Copy {
    const {fromId, peer} = message;
    const topicId = this.assertCanWrite(message);

    const content: Content = {
      uid: this.nextUid++,
      randomId: message.randomId,
      fromId,
      date: message.date ?? this.date,
      text: message.text ?? '',
      entities: message.entities?.length ? message.entities : undefined,
      media: message.media,
      action: message.action,
      fwdFrom: message.fwdFrom,
      groupedId: message.groupedId,
      silent: message.silent,
      noforwards: message.noforwards,
      invertMedia: message.invertMedia,
      replyMarkup: message.replyMarkup,
      viaBotId: message.viaBotId,
      extra: message.extra,
      mentions: new Set()
    };

    const replied = message.replyToId === undefined ? undefined : this.find(fromId, peer, message.replyToId);
    // a plain message of a topic is sent as a reply to the topic's first one
    const isToTopic = !!replied && isChannelKey(peer) && this.channel(peerNumber(peer)).topics.has(replied.id);
    for(const id of this.membersOf(peer)) {
      if(id === fromId) continue;
      const {username} = this.account(id);
      const isNamed = !!username && new RegExp(`@${username}(?!\\w)`, 'i').test(content.text) ||
        !!content.entities?.some((entity) => entity._ === 'messageEntityMentionName' && +entity.user_id === id);
      if(!isUserKey(peer) && (isNamed || !isToTopic && replied?.content.fromId === id)) content.mentions.add(id);
    }

    if(isChannelKey(peer)) {
      const channel = this.channel(peerNumber(peer));
      if(channel.broadcast) {
        content.post = true;
        content.views = 1;
      }

      const id = channel.nextId++;
      const copy: Copy = {
        id, peer, content, topicId, fromScheduled: message.fromScheduled, unreadMentions: new Set(content.mentions),
        replyTo: makeReply(replied?.id, topicId, message.quote)
      };
      channel.messages.set(id, copy);
      if(!message.action) channel.slowmode?.sent.set(fromId, content.date);
      this.dialog(fromId, peer).listed = true;
      this.changeChannel(channel, 1, (viewerId, pts) => this.find(viewerId, peer, id) === copy ?
        {_: 'updateNewChannelMessage', message: this.renderMessage(viewerId, copy), pts, pts_count: 1} : undefined);
      return copy;
    }

    const isSelf = peer === `u${fromId}`;
    const readers = isUserKey(peer) ? isSelf ? [fromId] : [fromId, peerNumber(peer)] : this.membersOf(peer);
    const copies = readers.map((userId) => {
      const account = this.account(userId);
      const ownPeer = isUserKey(peer) && userId !== fromId ? `u${fromId}` as PeerKey : peer;
      const ownReplied = replied && copyIn(account, replied.content);
      const copy: Copy = {
        id: account.nextId++, peer: ownPeer, content, fromScheduled: message.fromScheduled && userId === fromId || undefined,
        unreadMentions: new Set(content.mentions.has(userId) ? [userId] : []),
        replyTo: makeReply(ownReplied?.id, undefined, message.quote)
      };
      account.messages.set(copy.id, copy);
      this.dialog(userId, ownPeer).listed = true;
      return {account, copy};
    });

    for(const {account, copy} of copies) {
      this.changeAccount(account, 1, (pts) => account.messages.get(copy.id) === copy ?
        {_: 'updateNewMessage', message: this.renderMessage(account.id, copy), pts, pts_count: 1} : undefined);
    }

    // in a group every member has a message under an id of their own: the answer to the sender names the sender's
    return (copies.find(({account}) => account.id === fromId) ?? copies[0]).copy;
  }

  public edit(userId: number, copy: Copy, change: Partial<Pick<Content, 'text' | 'entities' | 'media' | 'replyMarkup' | 'invertMedia' | 'extra'>>) {
    Object.assign(copy.content, change);
    if(!copy.content.entities?.length) copy.content.entities = undefined;
    copy.content.editDate = this.date;
    this.changed(copy);
  }

  /** Tells everybody who has the message that something in it is different now */
  public changed(copy: Copy) {
    if(isChannelKey(copy.peer)) {
      const channel = this.channel(peerNumber(copy.peer));
      this.changeChannel(channel, 1, (viewerId, pts) => this.find(viewerId, copy.peer, copy.id) === copy ?
        {_: 'updateEditChannelMessage', message: this.renderMessage(viewerId, copy), pts, pts_count: 1} : undefined);
      return;
    }

    for(const {account, copy: own} of this.toldOf(copy.content)) {
      this.changeAccount(account, 1, (pts) => account.messages.get(own.id) === own ?
        {_: 'updateEditMessage', message: this.renderMessage(account.id, own), pts, pts_count: 1} : undefined);
    }
  }

  /** Gives back what the caller's own counter became */
  public delete(userId: number, peer: PeerKey | undefined, ids: number[], revoke: boolean): {pts: number, pts_count: number} {
    if(peer && isChannelKey(peer)) {
      const channel = this.channel(peerNumber(peer));
      const deleted = ids.filter((id) => channel.messages.delete(id));
      if(!deleted.length) return {pts: channel.pts, pts_count: 0};
      this.changeChannel(channel, deleted.length, (_, pts) => ({
        _: 'updateDeleteChannelMessages', channel_id: channel.id, messages: deleted, pts, pts_count: deleted.length
      }));
      return {pts: channel.pts, pts_count: deleted.length};
    }

    const account = this.account(userId);
    const copies = ids.flatMap((id) => account.messages.get(id) ?? []);
    const byAccount = new Map<Account, number[]>([[account, copies.map(({id}) => id)]]);
    if(revoke) {
      for(const {account: other, copy} of copies.flatMap(({content}) => this.copiesOf(content))) {
        if(other !== account) byAccount.set(other, [...(byAccount.get(other) ?? []), copy.id]);
      }
    }

    for(const [holder, messages] of byAccount) {
      if(!messages.length) continue;
      messages.forEach((id) => holder.messages.delete(id));
      this.changeAccount(holder, messages.length, (pts) => ({_: 'updateDeleteMessages', messages, pts, pts_count: messages.length}));
    }

    return {pts: account.pts, pts_count: copies.length};
  }

  public pin(userId: number, copy: Copy, pinned: boolean, oneSide?: boolean) {
    if(!!copy.pinned === pinned) return;
    if(isChannelKey(copy.peer)) {
      copy.pinned = pinned;
      const channel = this.channel(peerNumber(copy.peer));
      this.changeChannel(channel, 1, (_, pts) => ({
        _: 'updatePinnedChannelMessages', pFlags: pinned ? {pinned: true} : {}, channel_id: channel.id, messages: [copy.id], pts, pts_count: 1
      }));
      return;
    }

    for(const {account, copy: own} of this.toldOf(copy.content)) {
      if(oneSide && account.id !== userId) continue;
      own.pinned = pinned;
      this.changeAccount(account, 1, (pts) => ({
        _: 'updatePinnedMessages', pFlags: pinned ? {pinned: true} : {}, peer: toPeer(own.peer), messages: [own.id], pts, pts_count: 1
      }));
    }
  }

  // * reading

  /** Private chats and basic groups. Gives back the caller's counter, as `messages.readHistory` does */
  public read(userId: number, peer: PeerKey, maxId: number): {pts: number, pts_count: number} {
    const account = this.account(userId);
    const history = this.history(userId, peer);
    const lastId = lastItem(history)?.id ?? 0;
    const dialog = this.dialog(userId, peer);
    const readTo = Math.min(maxId || lastId, lastId);
    if(readTo <= dialog.readInboxMaxId) return {pts: account.pts, pts_count: 0};

    const newlyRead = history.filter((copy) => copy.id > dialog.readInboxMaxId && copy.id <= readTo && copy.content.fromId !== userId);
    dialog.readInboxMaxId = readTo;
    this.changeAccount(account, 1, (pts) => ({
      _: 'updateReadHistoryInbox', peer: toPeer(peer), max_id: readTo, still_unread_count: this.unread(userId, peer).length, pts, pts_count: 1
    }));

    const authors = new Map<number, Copy>();
    for(const {content} of newlyRead) {
      // the author may have deleted it for themselves
      const copy = copyIn(this.account(content.fromId), content);
      if(copy) authors.set(content.fromId, copy);
    }

    for(const [authorId, copy] of authors) {
      const theirs = this.dialog(authorId, copy.peer);
      if(theirs.readOutboxMaxId >= copy.id) continue;
      theirs.readOutboxMaxId = copy.id;
      this.changeAccount(this.account(authorId), 1, (pts) => ({
        _: 'updateReadHistoryOutbox', peer: toPeer(copy.peer), max_id: copy.id, pts, pts_count: 1
      }));
    }

    return {pts: account.pts, pts_count: 1};
  }

  public readChannel(userId: number, channelId: number, maxId: number) {
    const channel = this.channel(channelId), peer: PeerKey = `c${channelId}`;
    const dialog = this.dialog(userId, peer);
    const lastId = channel.nextId - 1;
    const readTo = Math.min(maxId || lastId, lastId);
    if(readTo <= dialog.readInboxMaxId) return false;

    const authors = new Map<number, number>();
    for(const {id, content} of channel.messages.values()) {
      if(id > dialog.readInboxMaxId && id <= readTo && content.fromId !== userId) authors.set(content.fromId, Math.max(id, authors.get(content.fromId) ?? 0));
    }

    dialog.readInboxMaxId = readTo;
    this.tell(userId, {
      _: 'updateReadChannelInbox', channel_id: channelId, max_id: readTo, still_unread_count: this.unread(userId, peer).length, pts: channel.pts
    });

    if(!channel.broadcast) {
      for(const [authorId, id] of authors) {
        const theirs = this.dialog(authorId, peer);
        if(!channel.members.has(authorId) || theirs.readOutboxMaxId >= id) continue;
        theirs.readOutboxMaxId = id;
        this.tell(authorId, {_: 'updateReadChannelOutbox', channel_id: channelId, max_id: id});
      }
    }

    return true;
  }

  public readTopic(userId: number, channelId: number, topicId: number, maxId: number) {
    const peer: PeerKey = `c${channelId}`;
    const dialog = this.dialog(userId, peer);
    if((dialog.topicRead.get(topicId) ?? 0) >= maxId) return false;
    const authors = new Map(this.unread(userId, peer, topicId).filter(({id}) => id <= maxId).map(({id, content}) => [content.fromId, id]));
    dialog.topicRead.set(topicId, maxId);
    this.tell(userId, {_: 'updateReadChannelDiscussionInbox', channel_id: channelId, top_msg_id: topicId, read_max_id: maxId});
    for(const [authorId, id] of authors) {
      const theirs = this.dialog(authorId, peer);
      if(!this.channel(channelId).members.has(authorId) || Math.max(theirs.readOutboxMaxId, theirs.topicReadOutbox.get(topicId) ?? 0) >= id) continue;
      theirs.topicReadOutbox.set(topicId, id);
      this.tell(authorId, {_: 'updateReadChannelDiscussionOutbox', channel_id: channelId, top_msg_id: topicId, read_max_id: id});
    }
    return true;
  }

  public unread(userId: number, peer: PeerKey, topicId?: number): Copy[] {
    if(peer === `u${userId}`) return [];
    const dialog = this.dialog(userId, peer);
    const isForum = isChannelKey(peer) && this.channel(peerNumber(peer)).forum;
    return this.history(userId, peer).filter((copy) => {
      if(copy.content.fromId === userId || topicId !== undefined && copy.topicId !== topicId) return false;
      const readTo = isForum ? Math.max(dialog.readInboxMaxId, dialog.topicRead.get(copy.topicId ?? GENERAL_TOPIC_ID) ?? 0) : dialog.readInboxMaxId;
      return copy.id > readTo;
    });
  }

  public unreadMentions(userId: number, peer: PeerKey, topicId?: number) {
    return this.history(userId, peer).filter((copy) => copy.unreadMentions.has(userId) && (topicId === undefined || copy.topicId === topicId));
  }

  // * the list of chats

  public dialog(userId: number, peer: PeerKey): DialogState {
    const {dialogs} = this.account(userId);
    let dialog = dialogs.get(peer);
    if(!dialog) {
      dialog = {
        peer, readInboxMaxId: 0, readOutboxMaxId: 0, folderId: 0, topicDrafts: new Map(), topicRead: new Map(), topicReadOutbox: new Map(), listed: false,
        notify: {_: 'peerNotifySettings'}
      };
      dialogs.set(peer, dialog);
    }

    return dialog;
  }

  public topMessage(userId: number, peer: PeerKey, topicId?: number): Copy | undefined {
    const history = this.history(userId, peer);
    return lastItem(topicId === undefined ? history : history.filter((copy) => copy.topicId === topicId));
  }

  /** In the order of the list: the pinned ones as they were put, then the newest first */
  public listDialogs(userId: number, folderId?: number): {dialog: DialogState, top?: Copy}[] {
    const list = [...this.account(userId).dialogs.values()]
    .filter((dialog) => dialog.listed && (folderId === undefined || dialog.folderId === folderId))
    // a group one has left stays, with what was written before, until its history is deleted
    .filter(({peer}) => !isChannelKey(peer) || this.channel(peerNumber(peer)).members.has(userId))
    .map((dialog) => ({dialog, top: this.topMessage(userId, dialog.peer)}));
    const date = ({dialog, top}: typeof list[number]) => Math.max(top?.content.date ?? 0, dialog.draft?.date ?? 0) ||
      (isChannelKey(dialog.peer) ? this.channel(peerNumber(dialog.peer)).date : 0);
    return list.sort((a, b) =>
      (b.dialog.pinnedOrder ?? 0) - (a.dialog.pinnedOrder ?? 0) || date(b) - date(a) || (b.top?.id ?? 0) - (a.top?.id ?? 0));
  }

  public pinDialog(userId: number, peer: PeerKey, pinned: boolean) {
    const dialog = this.dialog(userId, peer);
    dialog.pinnedOrder = pinned ? this.nextPin++ : undefined;
    this.tell(userId, {
      _: 'updateDialogPinned', pFlags: pinned ? {pinned: true} : {}, folder_id: dialog.folderId || undefined, peer: {_: 'dialogPeer', peer: toPeer(peer)}
    });
  }

  public reorderPinned(userId: number, folderId: number, order: PeerKey[], force?: boolean) {
    const pinned = this.listDialogs(userId, folderId).flatMap(({dialog}) => dialog.pinnedOrder ? [dialog.peer] : []);
    const next = [...order, ...(force ? [] : pinned.filter((peer) => !order.includes(peer)))];
    for(const {dialog} of this.listDialogs(userId, folderId)) dialog.pinnedOrder = undefined;
    [...next].reverse().forEach((peer) => this.dialog(userId, peer).pinnedOrder = this.nextPin++);
    this.tell(userId, this.pinnedUpdate(userId, folderId));
  }

  private pinnedUpdate(userId: number, folderId: number): Update {
    const pinned = this.listDialogs(userId, folderId).flatMap(({dialog}) => dialog.pinnedOrder ? [dialog] : []);
    return {
      _: 'updatePinnedDialogs', folder_id: folderId || undefined,
      order: pinned.sort((a, b) => b.pinnedOrder! - a.pinnedOrder!).map(({peer}) => ({_: 'dialogPeer', peer: toPeer(peer)}))
    };
  }

  /** A pin belongs to the folder it was made in: moved to another, the chat loses it */
  public moveToFolder(userId: number, peer: PeerKey, folderId: number) {
    const dialog = this.dialog(userId, peer), {folderId: previous, pinnedOrder} = dialog;
    dialog.folderId = folderId;
    dialog.pinnedOrder = undefined;
    // whoever was away gets the updates without a pts after the ones with it: the old pin would come after the move that has undone it
    if(pinnedOrder) this.account(userId).uncounted.push({date: this.date, render: () => this.pinnedUpdate(userId, previous)});
  }

  public saveDraft(userId: number, peer: PeerKey, draft: DraftMessage.draftMessage | undefined, topicId?: number) {
    const dialog = this.dialog(userId, peer);
    const previous = topicId === undefined ? dialog.draft : dialog.topicDrafts.get(topicId);
    if(!draft && !previous) return;
    if(topicId === undefined) dialog.draft = draft;
    else if(draft) dialog.topicDrafts.set(topicId, draft);
    else dialog.topicDrafts.delete(topicId);
    this.tell(userId, {
      _: 'updateDraftMessage', peer: toPeer(peer), top_msg_id: topicId, draft: draft ?? {_: 'draftMessageEmpty', date: this.date}
    });
  }

  // * the journals

  public changeAccount(account: Account, count: number, render: (pts: number) => Update | undefined) {
    const pts = account.pts += count;
    const entry: JournalEntry = {pts, count, date: this.date, render: () => render(pts)};
    account.journal.push(entry);
    this.push(account.id, entry.render(account.id));
  }

  public changeChannel(channel: Channel, count: number, render: (viewerId: number, pts: number) => Update | undefined) {
    const pts = channel.pts += count;
    const entry: JournalEntry = {pts, count, date: this.date, render: (viewerId) => render(viewerId, pts)};
    channel.journal.push(entry);
    for(const userId of channel.members.keys()) this.push(userId, entry.render(userId));
  }

  /** An update without a pts, kept by its date for the ones who are away */
  public tell(userId: number, update: Update | (() => Update | undefined)) {
    const render = typeof(update) === 'function' ? update : () => update;
    this.account(userId).uncounted.push({date: this.date, render});
    this.push(userId, render());
  }

  /** One nobody gets later: typing, presence */
  public push(userId: number, update: Update | undefined) {
    if(update) this.onPush(userId, update, this.actor);
  }

  // * as one account sees it

  public accessHash(viewerId: number, key: PeerKey) {
    let hash = BigInt('0xcbf29ce484222325');
    for(const char of `${viewerId}/${key}`) hash = BigInt.asUintN(64, (hash ^ BigInt(char.charCodeAt(0))) * BigInt('0x100000001b3'));
    // an API long is signed; never a zero, which is "no hash"
    return BigInt.asIntN(64, hash | BigInt(1) << BigInt(60)).toString();
  }

  public renderUser(viewerId: number, id: number): User.user {
    const account = this.account(id), viewer = this.account(viewerId);
    const pFlags: User.user['pFlags'] = {};
    if(viewerId === id) pFlags.self = true;
    if(viewer.contacts.has(id)) pFlags.contact = true;
    if(pFlags.contact && account.contacts.has(viewerId)) pFlags.mutual_contact = true;
    if(account.bot) pFlags.bot = true;
    if(account.premium) pFlags.premium = true;
    if(account.verified) pFlags.verified = true;
    return {
      _: 'user', pFlags, id, access_hash: this.accessHash(viewerId, `u${id}`), first_name: account.firstName, last_name: account.lastName,
      username: account.username, phone: viewerId === id || pFlags.contact ? account.phone : undefined,
      bot_info_version: account.bot ? 1 : undefined,
      color: account.color === undefined ? undefined : {_: 'peerColor', color: account.color},
      status: account.bot ? undefined : account.online ? {_: 'userStatusOnline', expires: this.date + 300} :
        account.lastSeen ? {_: 'userStatusOffline', was_online: account.lastSeen} : {_: 'userStatusRecently', pFlags: {}}
    };
  }

  public renderChat(viewerId: number, key: PeerKey): Chat {
    const id = peerNumber(key);
    if(isGroupKey(key)) {
      const group = this.group(id);
      const pFlags: Chat.chat['pFlags'] = {};
      if(group.creatorId === viewerId) pFlags.creator = true;
      if(!group.members.has(viewerId)) pFlags.left = true;
      if(group.migratedTo) pFlags.deactivated = true;
      return {
        _: 'chat', pFlags, id, title: group.title, photo: {_: 'chatPhotoEmpty'}, participants_count: group.migratedTo ? 0 : group.members.size,
        date: group.date, version: group.version, default_banned_rights: group.defaultBanned ?? NO_BANS,
        migrated_to: group.migratedTo ? {_: 'inputChannel', channel_id: group.migratedTo, access_hash: this.accessHash(viewerId, `c${group.migratedTo}`)} : undefined,
        admin_rights: group.members.get(viewerId)?.admin ? ADMIN_RIGHTS : undefined
      };
    }

    const channel = this.channel(id);
    const ban = this.banOf(channel, viewerId);
    if(ban?.rights.pFlags.view_messages) {
      return {
        _: 'channelForbidden', pFlags: channel.broadcast ? {broadcast: true} : {megagroup: true}, id, access_hash: this.accessHash(viewerId, key),
        title: channel.title, until_date: ban.rights.until_date === FOREVER ? undefined : ban.rights.until_date
      };
    }

    const pFlags: Chat.channel['pFlags'] = {};
    if(channel.creatorId === viewerId) pFlags.creator = true;
    if(!channel.members.has(viewerId)) pFlags.left = true;
    if(channel.broadcast) pFlags.broadcast = true;
    else pFlags.megagroup = true;
    if(channel.forum) pFlags.forum = true;
    if(channel.signatures) pFlags.signatures = true;
    if(channel.noforwards) pFlags.noforwards = true;
    if(channel.slowmode) pFlags.slowmode_enabled = true;
    return {
      _: 'channel', pFlags, id, access_hash: this.accessHash(viewerId, key), title: channel.title, username: channel.username,
      photo: {_: 'chatPhotoEmpty'}, date: channel.members.get(viewerId)?.date ?? channel.date, participants_count: channel.members.size,
      admin_rights: this.isAdmin(viewerId, key) ? channel.members.get(viewerId)?.rights ?? ADMIN_RIGHTS : undefined, banned_rights: ban?.rights,
      default_banned_rights: channel.broadcast ? undefined : channel.defaultBanned ?? NO_BANS
    };
  }

  public renderMessage(viewerId: number, copy: Copy): Message.message | Message.messageService {
    const {content, peer} = copy;
    const pFlags: {[flag: string]: true} = {};
    // what one wrote to oneself is not outgoing, unless it is a forward
    if(content.fromId === viewerId && peer !== `u${viewerId}`) pFlags.out = true;
    if(content.mentions.has(viewerId)) pFlags.mentioned = true;
    if(copy.unreadMentions.has(viewerId)) pFlags.media_unread = true;
    if(content.silent) pFlags.silent = true;
    if(content.post) pFlags.post = true;

    const signed = !content.post && !(isUserKey(peer) && content.fromId === peerNumber(peer) && viewerId !== content.fromId);
    const common = {
      id: copy.id,
      from_id: signed ? toPeer(`u${content.fromId}`) : undefined,
      peer_id: toPeer(peer),
      saved_peer_id: peer === `u${viewerId}` ? content.fwdFrom?.saved_from_peer ?? toPeer(peer) : undefined,
      reply_to: copy.replyTo && renderReply(copy.replyTo),
      date: content.date
    };

    if(content.action) {
      return {_: 'messageService', pFlags, ...common, action: content.action};
    }

    if(copy.pinned) pFlags.pinned = true;
    if(content.noforwards) pFlags.noforwards = true;
    if(content.invertMedia) pFlags.invert_media = true;
    if(copy.fromScheduled) pFlags.from_scheduled = true;
    return {
      _: 'message', pFlags, ...common, message: content.text, entities: content.entities, media: content.media, fwd_from: content.fwdFrom,
      grouped_id: content.groupedId, edit_date: content.editDate, reply_markup: content.replyMarkup, via_bot_id: content.viaBotId,
      views: content.views, forwards: content.views === undefined ? undefined : 0,
      ...content.extra
    } as Message.message;
  }

  public renderDialog(userId: number, peer: PeerKey): Dialog.dialog {
    const dialog = this.dialog(userId, peer);
    const pFlags: Dialog.dialog['pFlags'] = {};
    if(dialog.pinnedOrder) pFlags.pinned = true;
    if(dialog.unreadMark) pFlags.unread_mark = true;
    if(dialog.viewAsMessages) pFlags.view_forum_as_messages = true;
    return {
      _: 'dialog', pFlags, peer: toPeer(peer), top_message: this.topMessage(userId, peer)?.id ?? 0,
      read_inbox_max_id: dialog.readInboxMaxId, read_outbox_max_id: dialog.readOutboxMaxId,
      unread_count: this.unread(userId, peer).length, unread_mentions_count: this.unreadMentions(userId, peer).length,
      unread_reactions_count: 0, unread_poll_votes_count: 0, notify_settings: dialog.notify,
      pts: isChannelKey(peer) ? this.channel(peerNumber(peer)).pts : undefined,
      draft: dialog.draft, folder_id: (dialog.folderId || undefined) as 1 | undefined
    };
  }

  public renderTopic(userId: number, channel: Channel, topic: Topic): ForumTopic.forumTopic {
    const peer: PeerKey = `c${channel.id}`;
    const dialog = this.dialog(userId, peer);
    const pFlags: ForumTopic.forumTopic['pFlags'] = {};
    if(topic.fromId === userId) pFlags.my = true;
    if(topic.closed) pFlags.closed = true;
    if(topic.pinned) pFlags.pinned = true;
    if(topic.hidden) pFlags.hidden = true;
    return {
      _: 'forumTopic', pFlags, id: topic.id, date: topic.date, peer: toPeer(peer), title: topic.title, icon_color: topic.iconColor,
      icon_emoji_id: topic.iconEmojiId, top_message: this.topMessage(userId, peer, topic.id)?.id ?? 0,
      read_inbox_max_id: Math.max(dialog.readInboxMaxId, dialog.topicRead.get(topic.id) ?? 0),
      read_outbox_max_id: Math.max(dialog.readOutboxMaxId, dialog.topicReadOutbox.get(topic.id) ?? 0),
      unread_count: this.unread(userId, peer, topic.id).length, unread_mentions_count: this.unreadMentions(userId, peer, topic.id).length,
      unread_reactions_count: 0, unread_poll_votes_count: 0, from_id: toPeer(`u${topic.fromId}`),
      notify_settings: {_: 'peerNotifySettings'}, draft: dialog.topicDrafts.get(topic.id)
    };
  }

  /** The chat an API request names, its access hash checked the way the server does */
  public resolve(viewerId: number, input: InputPeer | any): PeerKey {
    const checked = (key: PeerKey) => {
      const isKnown = key === `u${viewerId}` || String(input.access_hash) === this.accessHash(viewerId, key);
      return isKnown ? key : raise(400, isUserKey(key) ? 'PEER_ID_INVALID' : 'CHANNEL_INVALID');
    };

    switch(input?._) {
      case 'inputPeerSelf':
      case 'inputUserSelf': return `u${viewerId}`;
      case 'inputPeerUser':
      case 'inputUser': return checked(`u${this.account(+input.user_id).id}`);
      case 'inputPeerChat': return `g${this.group(+input.chat_id).id}`;
      case 'inputPeerChannel':
      case 'inputChannel': return checked(`c${this.channel(+input.channel_id).id}`);
      default: return raise(400, 'PEER_ID_INVALID');
    }
  }
}

export function raise(code: number, type: string): never {
  throw new SimError(code, type);
}

/** The `until_date` of what has no end */
export const FOREVER = 0x7fffffff;
const NO_BANS: ChatBannedRights = {_: 'chatBannedRights', pFlags: {}, until_date: 0};

const MEMBER_RIGHTS = ['pin_messages', 'change_info', 'invite_users', 'manage_topics'] as const;
const isMemberRight = (right: string): right is typeof MEMBER_RIGHTS[number] => (MEMBER_RIGHTS as readonly string[]).includes(right);

const ADMIN_RIGHTS: any = {
  _: 'chatAdminRights',
  pFlags: Object.fromEntries(['change_info', 'post_messages', 'edit_messages', 'delete_messages', 'ban_users', 'invite_users', 'pin_messages',
    'manage_call', 'other', 'manage_topics', 'post_stories', 'edit_stories', 'delete_stories'].map((right) => [right, true]))
};

export function addGeneralTopic({topics, date, creatorId}: Channel) {
  topics.set(GENERAL_TOPIC_ID, {id: GENERAL_TOPIC_ID, title: 'General', iconColor: TOPIC_COLORS[0], date, fromId: creatorId});
}

export const newestFirst = (a: Copy, b: Copy) => b.content.date - a.content.date || b.id - a.id;

/** This account's own copy of a message of a private chat or a basic group */
export const copyIn = (account: Account, content: Content) => [...account.messages.values()].find((copy) => copy.content === content);

export const digits = (phone: string) => phone.replace(/\D/g, '');

export function findByPhone(world: World, phone: string): Account | undefined {
  const wanted = digits(phone);
  return [...world.accounts.values()].find((account) => account.phone && digits(account.phone) === wanted);
}

export function makeReply(id: number | undefined, topicId: number | undefined, quote: any): Copy['replyTo'] {
  const isTopic = topicId !== undefined && topicId !== GENERAL_TOPIC_ID;
  if(id === undefined && !isTopic) return;
  // the first message of a topic is its root: writing into a topic without a reply is a reply to the root
  return id === undefined || id === topicId ? {id: topicId ?? id!, forumTopic: isTopic || undefined, quote} :
    {id, topId: isTopic ? topicId : undefined, forumTopic: isTopic || undefined, quote};
}

function renderReply(reply: NonNullable<Copy['replyTo']>): MessageReplyHeader.messageReplyHeader {
  const pFlags: MessageReplyHeader.messageReplyHeader['pFlags'] = {};
  if(reply.forumTopic) pFlags.forum_topic = true;
  if(reply.quote) pFlags.quote = true;
  return {
    _: 'messageReplyHeader', pFlags, reply_to_msg_id: reply.id, reply_to_top_id: reply.topId,
    quote_text: reply.quote?.text, quote_entities: reply.quote?.entities, quote_offset: reply.quote?.offset
  };
}
