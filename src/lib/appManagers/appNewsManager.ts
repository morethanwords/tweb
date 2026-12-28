import type {Chat, FeedForYouFeed, FeedInterestCategories, FeedItem, FeedPosition, InputFeedEvent, Message, MessagesSponsoredMessages, Update, User} from '@layer';
import {AppManager} from '@appManagers/manager';
import AppStorage from '@lib/storage';
import {AccountDatabase, getDatabaseState} from '@config/databases/state';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {FullMid, makeFullMid, splitFullMid} from '@appManagers/utils/messages/fullMid';
import noop from '@helpers/noop';
import withTimeout from '@helpers/schedulers/withTimeout';
import {randomLong} from '@helpers/random';
import chunk from '@helpers/array/chunk';
import deepEqual from '@helpers/object/deepEqual';
import getNewsAlbumKey from '@appManagers/utils/messages/getNewsAlbumKey';
import groupNewsItems, {NewsGrouping, setNewsGroup} from '@appManagers/utils/news/groupNewsItems';
import {getFloodWaitTime} from '@appManagers/utils/getFloodWaitTime';
import {oneHourInSeconds} from '@lib/constants';

export type NewsFeedPosition = FeedPosition.feedPosition;

export type NewsForYouEntry = {messages: Message.message[]} | {interests: true};

export type NewsInterests = Omit<FeedInterestCategories.feedInterestCategories, '_'>;

export type NewsPostOrigin = {id?: string | number, rank: number};

export type NewsForYouBatch = {
  entries: NewsForYouEntry[],
  origins?: Record<FullMid, NewsPostOrigin>,
  ofDismissed?: FullMid[],
  recommendationId?: string | number,
  given: FullMid[],
  dates: Record<string, number>
};

export type NewsFeedEvent = Omit<InputFeedEvent.inputFeedEvent, '_' | 'peer' | 'msg_id' | 'flags' | 'event_time' | 'random_id'> & {
  peerId: PeerId,
  mid: number
};

/** Filter 0 includes every joined channel, including News-only subscriptions. */
const ADDED_FILTER_ID = 0;
const EVENTS_BATCH = 100;
const EVENTS_DELAY = 1000;
const EVENTS_RETRY_DELAY = 2000;
const EVENTS_MAX_FAILURES = 8;
const EVENTS_REFUSALS = 3;
const EVENTS_MAX_AGE = oneHourInSeconds * 1000;
const getEventsKey = (userId: PeerId) => 'newsEvents:' + userId;
/**
 * Web A can replace the user in an account slot while this worker still has writes pending. Key by user to keep
 * those writes separate.
 */
const getForYouKey = (userId: PeerId) => 'newsForYou2:' + userId;
const getForYouSeenKey = (userId: PeerId) => 'newsForYouSeen:' + userId;
const getFeedItemMessages = (item: FeedItem): Message[] => item._ === 'feedItemMessage' ? [item.message] : item._ === 'feedItemMessageGroup' ? item.messages : [];
const RELOAD_POSTS_CHUNK = 100;
const FOR_YOU_STALE_WAIT = 1500;
/** Match the iOS snapshot limit. */
const FOR_YOU_SNAPSHOT_LIMIT = 300;
// A new album part can move into an older batch. Preserve its original recommendation for attribution.
type ForYouSnapshot = {
  userId: PeerId,
  batches: FeedForYouFeed[],
  stale?: FullMid[],
  dismissed?: FullMid[],
  origins?: Record<FullMid, NewsPostOrigin>
};

type PendingNewsEvent = {
  event: InputFeedEvent.inputFeedEvent,
  at: number,
  held?: boolean,
  refusals?: number
};
type KeptNewsEvents = {userId: PeerId, events: PendingNewsEvent[]};
type KeptForYouSeen = {userId: PeerId, at: number};

// With a passcode the store serializes values as JSON, which doesn't round-trip typed arrays.
const packBytes = (value: any): any => {
  if(ArrayBuffer.isView(value)) return {_bytes: Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))};
  if(Array.isArray(value)) return value.map(packBytes);
  if(value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, packBytes(item)]));
  return value;
};
const unpackBytes = (value: any): any => {
  if(Array.isArray(value)) return value.map(unpackBytes);
  if(!value || typeof value !== 'object') return value;
  if(Array.isArray(value._bytes) && Object.keys(value).length === 1) return new Uint8Array(value._bytes);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unpackBytes(item)]));
};

export default class AppNewsManager extends AppManager {
  private interests: NewsInterests | undefined;

  private savedInterests: {ids: number[]} | undefined;
  private events: PendingNewsEvent[] = [];
  private eventsUser: PeerId | undefined;
  private eventsRead: Promise<void> | undefined;
  private eventsTimeout: number | undefined;
  private holdsTimeout: number | undefined;
  private eventsSending = false;
  private eventsFailures = 0;
  private eventsBatchLimit = EVENTS_BATCH;
  // The server delivers each For you batch only once. Restore the last feed before asking for more.
  private forYouStorage: AppStorage<Record<string, ForYouSnapshot | KeptNewsEvents | KeptForYouSeen>, AccountDatabase> | undefined;
  private forYou: Promise<ForYouSnapshot> | undefined;
  private forYouUser: PeerId | undefined;
  private eventsSent = new Map<string | number, () => void>();
  private asking = 0;
  private editsCount = 0;
  private editsSeen = new Map<FullMid, number>();
  // An edit of an uncached post may exist only in the update.
  private editsTold = new Map<FullMid, Message>();
  private goneMeanwhile = new Set<FullMid>();
  private rereadsCount = 0;

  protected after() {
    // Passcode changes must cover the store even if this session never opens News.
    this.getForYouStorage();
    this.appStateManager.getState().then((state) => {
      this.keepHiddenChannels(state.newsHiddenChannels ?? []);
      this.scheduleEvents(EVENTS_DELAY);
    });
    this.rootScope.addEventListener('chat_update', (chatId) => {
      const chat = this.appChatsManager.getChat(chatId);
      if(chat?._ !== 'channelForbidden' && chat?._ !== 'channel') return;
      const peerId = chatId.toPeerId(true);
      if(chat._ === 'channelForbidden') {
        this.dropForYouChannel(peerId);
        return;
      }

      // Checking restrictions can fetch the account's content settings.
      if(!chat.restriction_reason?.length) return;
      Promise.resolve(this.appPeersManager.isPeerRestricted(peerId)).then((restricted) => restricted && this.dropForYouChannel(peerId), noop);
    });
    this.apiUpdatesManager.addMultipleEventsListeners({
      updateDeleteChannelMessages: (update: Update.updateDeleteChannelMessages) => {
        const channelId = update.channel_id;
        const mids = update.messages.map((id) => this.appMessagesIdsManager.generateMessageId(id, channelId));
        this.dropForYouMessages(channelId.toPeerId(true), new Set(mids));
        this.rootScope.dispatchEvent('news_posts_deleted', {peerId: channelId.toPeerId(true), mids});
      },
      updateChannelReload: (update: Update.updateChannelReload) => {
        if(update.channel_id !== undefined) {
          this.markForYouChannelStale(update.channel_id.toPeerId(true));
        }
      },
      updateEditChannelMessage: (update: Update.updateEditChannelMessage) => {
        const id = this.getChannelMessageId(update.message);
        if(!id) return;
        if(this.asking) this.tellEdit(makeFullMid(id.peerId, id.mid), structuredClone(update.message));
        this.markForYouStale(id.peerId, id.mid);
      },
      updateReadFeed: (update: Update.updateReadFeed) => {
        if(update.filter_id === ADDED_FILTER_ID) {
          this.rootScope.dispatchEvent('news_feed_read', update.max_position);
        }
      }
    });
  }

  public clear = () => {
    this.interests = undefined;
    this.savedInterests = undefined;
    // A gap in updates may hide edits and deletions in any channel.
    if(this.rootScope.myId) this.markForYouChannelStale();
  };

  private getForYouStorage() {
    return this.forYouStorage ??= new AppStorage(getDatabaseState(this.getAccountNumber()), 'messages');
  }

  private readForYou(): Promise<ForYouSnapshot> {
    if(this.forYouUser !== this.rootScope.myId) {
      this.forYouUser = this.rootScope.myId;
      this.forYou = undefined;
    }

    return this.forYou ??= this.getForYouStorage().get(getForYouKey(this.rootScope.myId)).then(
      (snapshot): ForYouSnapshot | undefined => snapshot?.userId === this.rootScope.myId ? unpackBytes(snapshot) as ForYouSnapshot : undefined,
      (): ForYouSnapshot | undefined => undefined
    ).then((snapshot) => snapshot ?? {userId: this.rootScope.myId, batches: []});
  }

  private changeForYou(change: (snapshot: ForYouSnapshot) => ForYouSnapshot | void) {
    this.forYou = this.readForYou().then((snapshot) => {
      if(snapshot.userId !== this.rootScope.myId) snapshot = {userId: this.rootScope.myId, batches: []};
      const changed = change(snapshot);
      if(!changed) return snapshot;
      const present = new Set(changed.batches.flatMap((batch) => this.getForYouMessages(batch)).map((message) => this.getForYouFullMid(message)));
      const next: ForYouSnapshot = {
        ...changed,
        batches: changed.batches.filter((batch) => this.getForYouMessages(batch).length || this.asksInterests(batch)),
        stale: changed.stale?.filter((fullMid) => present.has(fullMid)),
        dismissed: changed.dismissed?.filter((fullMid) => present.has(fullMid)),
        origins: changed.origins && Object.fromEntries(Object.entries(changed.origins).filter(([fullMid]) => present.has(fullMid as FullMid)))
      };
      this.getForYouStorage().set({[getForYouKey(next.userId)]: packBytes(next)});
      return next;
    });
  }

  private asksInterests(batch: FeedForYouFeed) {
    return batch.items.some((item) => item._ === 'feedItemInterestCategories');
  }

  private getForYouMessages(batch: FeedForYouFeed) {
    return batch.items.flatMap(getFeedItemMessages);
  }

  private isPostGone(peerId: PeerId, mid: number) {
    return this.appMessagesManager.isMessageDeleted(peerId, mid) ||
      this.appMessagesManager.isMessageIdUnavailableByChannelCutoff(peerId, mid) ||
      this.goneMeanwhile.has(makeFullMid(peerId, mid));
  }

  private dropForYouWhere(drop: (message: Message) => boolean) {
    this.changeForYou((snapshot) => {
      const batches = this.mapForYouMessages(snapshot.batches, (message) => drop(message) ? undefined : message);
      return batches && {...snapshot, batches};
    });
  }

  private getForYouFullMid(message: Message): FullMid | undefined {
    const id = this.getChannelMessageId(message);
    return id ? makeFullMid(id.peerId, id.mid) : undefined;
  }

  // Leave empty items in place: later items' indices determine their recommendation ranks.
  private mapForYouMessages(batches: FeedForYouFeed[], map: (message: Message) => Message | undefined) {
    let changed = false;
    const next = batches.map((batch) => ({
      ...batch,
      items: batch.items.map((item): FeedItem => {
        if(item._ === 'feedItemInterestCategories') return item;
        const messages = getFeedItemMessages(item);
        const mapped = messages.map(map);
        if(mapped.every((message, idx) => message === messages[idx])) return item;
        changed = true;
        if(item._ === 'feedItemMessage' && mapped[0]) return {...item, message: mapped[0]};
        return {_: 'feedItemMessageGroup', messages: mapped.filter((message): message is Message => !!message)};
      })
    }));
    return changed ? next : undefined;
  }

  private dropForYouChannel(peerId: PeerId) {
    this.dropForYouWhere((message) => this.getChannelMessageId(message)?.peerId === peerId);
  }

  public dropForYouByChannelCutoff(peerId: PeerId, availableMinMid: number) {
    this.rootScope.dispatchEvent('news_channel_cutoff', {peerId, availableMinMid});
    this.dropForYouWhere((message) => {
      const id = this.getChannelMessageId(message);
      return id?.peerId === peerId && id.mid <= availableMinMid;
    });
  }

  private dropForYouMessages(peerId: PeerId, mids: ReadonlySet<number>) {
    this.dropForYouPosts([...mids].map((mid) => makeFullMid(peerId, mid)));
  }

  private replaceForYouMessages(messages: Message[]) {
    const byFullMid = new Map<FullMid, Message>();
    messages.forEach((message) => {
      const fullMid = this.getForYouFullMid(message);
      if(fullMid) byFullMid.set(fullMid, message);
    });
    this.changeForYou((snapshot) => {
      const batches = this.mapForYouMessages(snapshot.batches, (message) => {
        const fullMid = this.getForYouFullMid(message);
        return (fullMid && byFullMid.get(fullMid)) || message;
      });
      const stale = snapshot.stale?.filter((fullMid) => !byFullMid.has(fullMid));
      if(!batches && stale?.length === snapshot.stale?.length) return;
      return {...snapshot, batches: batches ?? snapshot.batches, stale};
    });
  }

  private isKeptForYou(snapshot: ForYouSnapshot, fullMid: FullMid) {
    return snapshot.batches.some((batch) => this.getForYouMessages(batch).some((message) => this.getForYouFullMid(message) === fullMid));
  }

  private whileAsking<T>(ask: (seenBefore: number) => Promise<T>) {
    const seenBefore = this.editsCount;
    ++this.asking;
    return ask(seenBefore).finally(() => {
      if(--this.asking) return;
      this.editsSeen.clear();
      this.editsTold.clear();
      this.goneMeanwhile.clear();
    });
  }

  private tellEdit(fullMid: FullMid, message: Message) {
    this.editsSeen.set(fullMid, ++this.editsCount);
    this.editsTold.set(fullMid, message);
  }

  private editedSince(fullMid: FullMid, seenBefore?: number) {
    return seenBefore !== undefined && (this.editsSeen.get(fullMid) ?? 0) > seenBefore;
  }

  // Edits in the same second tie. Prefer an update received since the request started.
  private isToldOver(fullMid: FullMid, told: Message, message: Message, seenBefore?: number) {
    const editDate = (copy: Message) => (copy as Message.message)?.edit_date || 0;
    return editDate(told) > editDate(message) || (editDate(told) === editDate(message) && this.editedSince(fullMid, seenBefore));
  }

  private markOutdone(copies: Message[], saved: Message.message[], outdone: ReadonlySet<FullMid>) {
    const savedByFullMid = new Map(saved.map((post) => [makeFullMid(post), post]));
    return copies.filter((copy) => {
      const fullMid = this.getForYouFullMid(copy);
      if(!fullMid) return true;
      const post = savedByFullMid.get(fullMid);
      if(!outdone.has(fullMid) && !(post && (post.edit_date || 0) > ((copy as Message.message).edit_date || 0))) return true;
      const {peerId, mid} = splitFullMid(fullMid);
      this.markForYouStale(peerId, mid);
      return false;
    });
  }

  private markForYouStale(peerId: PeerId, mid: number) {
    if(!peerId.isAnyChat()) return;
    const fullMid = makeFullMid(peerId, mid);
    this.changeForYou((snapshot) => {
      if(snapshot.stale?.includes(fullMid) || !this.isKeptForYou(snapshot, fullMid)) return;
      return {...snapshot, stale: [...snapshot.stale ?? [], fullMid]};
    });
  }

  private markForYouChannelStale(peerId?: PeerId) {
    this.changeForYou((snapshot) => {
      const fullMids = snapshot.batches.flatMap((batch) => this.getForYouMessages(batch))
      .map((message) => this.getChannelMessageId(message))
      .filter((id): id is NonNullable<typeof id> => !!id && (peerId === undefined || id.peerId === peerId))
      .map((id) => makeFullMid(id.peerId, id.mid))
      .filter((fullMid) => !snapshot.stale?.includes(fullMid));
      if(!fullMids.length) return;
      return {...snapshot, stale: [...snapshot.stale ?? [], ...fullMids]};
    });
  }

  private setForYouDismissed(fullMids: FullMid[], dismissed: boolean) {
    this.changeForYou((snapshot) => {
      const asked = new Set(fullMids);
      const card = snapshot.batches.flatMap((batch) => batch.items.map(getFeedItemMessages))
      .map((messages) => messages.map((message) => this.getForYouFullMid(message)).filter((fullMid): fullMid is FullMid => !!fullMid))
      .filter((fullMidsOfCard) => fullMidsOfCard.some((fullMid) => asked.has(fullMid)))
      .flat();
      const kept = [...new Set([...card, ...fullMids])].filter((fullMid) => this.isKeptForYou(snapshot, fullMid));
      const others = (snapshot.dismissed ?? []).filter((other) => !kept.includes(other));
      const next = dismissed ? [...others, ...kept] : others;
      if(next.length === (snapshot.dismissed?.length ?? 0) && next.every((fullMid) => snapshot.dismissed?.includes(fullMid))) return;
      return {...snapshot, dismissed: next};
    });
  }

  /** Ranks count posts, not items: every message of a group has its own, numbered on through the batch. */
  private getForYouOrigins(batch: FeedForYouFeed) {
    const origins: Record<FullMid, NewsPostOrigin> = {};
    let rank = 0;
    batch.items.forEach((item) => getFeedItemMessages(item).forEach((message) => {
      ++rank;
      const fullMid = this.getForYouFullMid(message);
      if(fullMid && !origins[fullMid]) origins[fullMid] = {id: batch.recommendation_id, rank};
    }));
    return origins;
  }

  /** A refresh's batch is a fresh feed, an empty one too: it takes the place of every post kept. */
  private keepForYouBatch(batch: FeedForYouFeed, ranked: Record<FullMid, NewsPostOrigin>, userId: PeerId, refresh: boolean) {
    if(!batch.items.length && !refresh) return;
    const isDeleted = (message: Message) => {
      const id = this.getChannelMessageId(message);
      return !!id && this.isPostGone(id.peerId, id.mid);
    };
    batch = this.mapForYouMessages([batch], (message) => isDeleted(message) ? undefined : message)?.[0] ?? batch;
    this.changeForYou((was) => {
      // What the user dismissed stays dismissed, should the fresh feed give it again.
      const snapshot: ForYouSnapshot = refresh ? {userId: was.userId, batches: [], dismissed: was.dismissed} : was;
      const given = new Map(this.getForYouMessages(batch).map((message) => [this.getForYouFullMid(message), message]));
      const kept = this.mapForYouMessages(snapshot.batches, (message) => {
        const now = given.get(this.getForYouFullMid(message));
        return now && ((now as Message.message).edit_date || 0) >= ((message as Message.message).edit_date || 0) ? now : message;
      }) ?? snapshot.batches;
      if(snapshot.userId !== userId) return;
      // Persist groups as displayed, so replaying a refresh before older batches can't regroup the same posts.
      type Card = {messages: Message[], kept?: string};
      const grouping: NewsGrouping<Card> = {byMessage: new Map(), byAlbum: new Map()};
      const albumOf = (message: Message) => {
        const id = this.getChannelMessageId(message);
        const groupedId = (message as Message.message).grouped_id;
        return id && groupedId ? getNewsAlbumKey(id.peerId, groupedId) : undefined;
      };
      const messagesOf = (item: FeedItem) => getFeedItemMessages(item).filter((message) => this.getForYouFullMid(message));
      kept.forEach((item, batchIdx) => item.items.forEach((feedItem, itemIdx) => {
        const card: Card = {messages: [], kept: [batchIdx, itemIdx].join()};
        messagesOf(feedItem).forEach((message) => {
          const fullMid = this.getForYouFullMid(message);
          if(fullMid) setNewsGroup(grouping, fullMid, albumOf(message), card);
        });
      }));
      const itemMessages = batch.items.map(messagesOf);
      const latest = new Map<FullMid, Message>();
      itemMessages.flat().forEach((message) => {
        const key = this.getForYouFullMid(message);
        if(!key) return;
        const was = latest.get(key) as Message.message | undefined;
        if(!was || ((message as Message.message).edit_date ?? 0) >= (was.edit_date ?? 0)) latest.set(key, message);
      });
      const made = new Map<number, Card>();
      const joining = new Map<string, Message[]>();
      groupNewsItems<Message, Card>({
        items: itemMessages,
        grouping,
        keyOf: (message) => this.getForYouFullMid(message)!,
        albumOf,
        make: (index) => {
          const card: Card = {messages: []};
          made.set(index, card);
          return card;
        },
        add: (card, given) => {
          const message = latest.get(this.getForYouFullMid(given)!) ?? given;
          if(card.kept !== undefined) joining.set(card.kept, [...joining.get(card.kept) ?? [], message]);
          else card.messages.push(message);
        }
      });

      const fresh: FeedForYouFeed = {
        ...batch,
        items: batch.items.map((item, index): FeedItem => {
          if(item._ === 'feedItemInterestCategories') return item;
          const messages = made.get(index)?.messages ?? [];
          // Keep `isSameArray` out of the worker's dependency graph.
          const given = itemMessages[index];
          const same = messages.length === given.length && messages.every((message, idx) => message === given[idx]);
          return same ? item : {_: 'feedItemMessageGroup', messages};
        })
      };
      const withPeers = <T extends {id: any}>(own: T[], more: T[]) => [...own, ...more.filter((peer) => !own.some((other) => other.id === peer.id))];
      const dismissed = new Set(snapshot.dismissed);
      const dismissedNow: FullMid[] = [];
      const joined = !joining.size ? kept : kept.map((item, batchIdx) => {
        const items = item.items.map((feedItem, itemIdx): FeedItem => {
          const added = joining.get([batchIdx, itemIdx].join());
          if(!added || feedItem._ === 'feedItemInterestCategories') return feedItem;
          const messages = getFeedItemMessages(feedItem);
          if(messages.some((message) => {
            const fullMid = this.getForYouFullMid(message);
            return !!fullMid && dismissed.has(fullMid);
          })) {
            dismissedNow.push(...added.map((message) => this.getForYouFullMid(message)).filter((fullMid): fullMid is FullMid => !!fullMid));
          }

          return {_: 'feedItemMessageGroup', messages: [...messages, ...added]};
        });
        if(items.every((feedItem, itemIdx) => feedItem === item.items[itemIdx])) return item;
        return {...item, items, chats: withPeers(item.chats, batch.chats), users: withPeers(item.users, batch.users)};
      });
      // A `min` peer can lack the access hash. Keep the full peer even if the batch that supplied it ages out.
      const isMin = (peer: object) => !!(peer as {pFlags?: {min?: true}})?.pFlags?.min;
      const newer = <T extends object>(own: T, now: T) => !(isMin(now) && !isMin(own)) ? now : own;
      const best = <T extends {id: any}>(records: T[]) => records.reduce((map, record) => {
        const prev = map.get(record.id);
        return map.set(record.id, prev ? newer(prev, record) : record);
      }, new Map<T['id'], T>());
      const bestChats = best([...joined.flatMap((item) => item.chats), ...batch.chats]);
      const bestUsers = best([...joined.flatMap((item) => item.users), ...batch.users]);
      const withBest = (item: FeedForYouFeed): FeedForYouFeed => ({
        ...item,
        chats: item.chats.map((chat) => bestChats.get(chat.id) ?? chat),
        users: item.users.map((user) => bestUsers.get(user.id) ?? user)
      });
      const current = joined.map(withBest);
      const all = [...current, withBest(fresh)];
      const counted = new Set<FullMid>();
      let asksInterests = false;
      const batches = all.map((item) => {
        if(counted.size >= FOR_YOU_SNAPSHOT_LIMIT) return;
        let adds = false;
        const items = item.items.map((feedItem): FeedItem => {
          if(feedItem._ === 'feedItemInterestCategories') return feedItem;
          const fresh = getFeedItemMessages(feedItem)
          .map((message) => this.getForYouFullMid(message))
          .filter((fullMid): fullMid is FullMid => !!fullMid && !counted.has(fullMid));
          if(fresh.length && counted.size + fresh.length > FOR_YOU_SNAPSHOT_LIMIT) {
            return {_: 'feedItemMessageGroup', messages: []};
          }

          if(fresh.length) adds = true;
          fresh.forEach((fullMid) => counted.add(fullMid));
          return feedItem;
        });
        const asks = this.asksInterests(item);
        const keep = adds || (asks && !asksInterests);
        if(keep && asks) asksInterests = true;
        if(!keep) return;
        return items.every((feedItem, idx) => feedItem === item.items[idx]) ? item : {...item, items};
      }).filter((item): item is FeedForYouFeed => !!item);
      const origins = {...ranked, ...snapshot.origins};
      return {
        ...snapshot,
        batches,
        dismissed: dismissedNow.length ? [...snapshot.dismissed ?? [], ...dismissedNow] : snapshot.dismissed,
        origins
      };
    });
  }

  public async getForYouSnapshot(): Promise<NewsForYouBatch[]> {
    let snapshot = await this.readForYou();
    if(snapshot.stale?.length) {
      snapshot.batches.forEach((batch) => this.saveKeptPeers(structuredClone(batch)));
      const byChannel = new Map<PeerId, number[]>();
      snapshot.stale.forEach((fullMid) => {
        const {peerId, mid} = splitFullMid(fullMid);
        byChannel.set(peerId, [...byChannel.get(peerId) ?? [], mid]);
      });
      // Late results still reach open feeds through `news_posts_reread`.
      const rereads = [...byChannel].map(([peerId, mids]) => this.reloadPosts(peerId, mids).catch(noop));
      await withTimeout(Promise.all(rereads), FOR_YOU_STALE_WAIT);
      snapshot = await this.readForYou();
    }

    if(snapshot.userId !== this.rootScope.myId) return [];
    const dismissed = new Set(snapshot.dismissed);
    return snapshot.batches.map((batch) => {
      const shown = this.mapForYouMessages([batch], (message) => {
        const fullMid = this.getForYouFullMid(message);
        return fullMid && dismissed.has(fullMid) ? undefined : message;
      });
      return this.takeForYouBatch(structuredClone(shown?.[0] ?? batch), snapshot.origins, true);
    });
  }

  private saveKeptPeers(batch: FeedForYouFeed) {
    // * a short (min) record kept here is older than any known, a short one included
    this.appPeersManager.saveApiPeers({
      chats: batch.chats.filter((chat) => !this.appChatsManager.hasChat(chat.id as ChatId, (chat as Chat.channel).pFlags?.min)),
      users: batch.users.filter((user) => !this.appUsersManager.hasUser(user.id as UserId, (user as User.user).pFlags?.min))
    });
  }

  private takeForYouBatch(result: FeedForYouFeed, origins: Record<FullMid, NewsPostOrigin> | undefined, restored?: boolean, seenBefore?: number, outdone?: Set<FullMid>): NewsForYouBatch {
    if(restored) this.saveKeptPeers(result);
    else this.appPeersManager.saveApiPeers(result);
    const entries: NewsForYouEntry[] = [];
    const dates: Record<string, number> = {};
    const given: FullMid[] = [];
    result.items.forEach((item: FeedItem) => {
      if(item._ === 'feedItemInterestCategories') {
        entries.push({interests: true});
        return;
      }

      const raw = getFeedItemMessages(item);
      raw.forEach((message) => {
        const id = this.getChannelMessageId(message);
        id && given.push(makeFullMid(id.peerId, id.mid));
      });
      entries.push({messages: this.saveMessages(raw, dates, restored, seenBefore, outdone)});
    });

    return {entries, origins, recommendationId: result.recommendation_id, given, dates};
  }

  private getChannelMessageId(message: Message) {
    if(message?._ !== 'message' || message.peer_id?._ !== 'peerChannel') {
      return;
    }

    const channelId = message.peer_id.channel_id;
    return {peerId: channelId.toPeerId(true), mid: this.appMessagesIdsManager.generateMessageId(message.id, channelId)};
  }

  private saveMessages(messages: Message[], dates: Record<string, number>, keepCached?: boolean, seenBefore?: number, outdone?: Set<FullMid>) {
    messages.forEach((message) => {
      const id = this.getChannelMessageId(message);
      if(id) dates[makeFullMid(id.peerId, id.mid)] = (message as Message.message).date;
    });

    if(seenBefore !== undefined) messages = messages.map((message) => {
      const id = this.getChannelMessageId(message);
      const fullMid = id && makeFullMid(id.peerId, id.mid);
      const told = fullMid && this.editedSince(fullMid, seenBefore) && this.editsTold.get(fullMid);
      if(!told || !this.isToldOver(fullMid, told, message, seenBefore) || this.appMessagesManager.getMessageByPeer(id.peerId, id.mid)) {
        return message;
      }

      outdone?.add(fullMid);
      return structuredClone(told);
    });


    const kept = new Map<Message, Message.message>();
    const available = messages.filter((message) => {
      const id = this.getChannelMessageId(message);
      if(!id) {
        return true;
      }

      if(this.isPostGone(id.peerId, id.mid)) {
        return false;
      }

      const cached = this.appMessagesManager.getMessageByPeer(id.peerId, id.mid) as Message.message;
      const fullMid = makeFullMid(id.peerId, id.mid);
      const toldOver = cached?._ === 'message' && this.isToldOver(fullMid, cached, message, seenBefore);
      if(toldOver) outdone?.add(fullMid);
      if(cached?._ === 'message' && (keepCached || toldOver)) {
        kept.set(message, cached);
      }

      return true;
    });

    const cachedBefore = new Map<Message, Message.message>();
    available.forEach((message) => {
      if(kept.has(message)) return;
      const id = this.getChannelMessageId(message);
      if(!id) return;
      const cached = this.appMessagesManager.getMessageByPeer(id.peerId, id.mid);
      if(cached?._ === 'message') cachedBefore.set(message, cached);
    });
    const said = (copy: Message.message) => JSON.stringify([copy.message, copy.entities ?? [], copy.edit_date]);
    const saidBefore = new Map([...cachedBefore].map(([message, cached]) => [message, said(cached)]));
    const richBefore = new Map([...cachedBefore].map(([message, cached]) => [message, cached.rich_message]));
    const saved = this.appMessagesManager.saveMessages(available.filter((message) => !kept.has(message)));
    const viewed: {peerId: PeerId, mid: number, views: number}[] = [];
    let idx = 0;
    const posts = available.map((message) => {
      if(kept.has(message)) return kept.get(message);
      const post = saved[idx++] as Message.message;
      const cached = cachedBefore.get(message);
      if(post?._ !== 'message' || !cached) return post;
      if(cached.views !== undefined && post.views !== undefined && post.views > cached.views && post.peerId !== undefined && post.mid !== undefined) {
        viewed.push({peerId: post.peerId, mid: post.mid, views: post.views});
      }

      if(said(post) !== saidBefore.get(message) || !deepEqual(richBefore.get(message), post.rich_message)) {
        this.appMessagesManager.takeMessageEditedAnew(cached, post);
      }

      return post;
    }).filter((message): message is Message.message => message?._ === 'message');
    if(viewed.length) this.rootScope.dispatchEvent('messages_views', viewed);
    return posts;
  }

  public async getForYou(options: {limit: number, refresh?: boolean, query?: string}): Promise<NewsForYouBatch> {
    const userId = this.rootScope.myId;
    const batch = await this.whileAsking((seenBefore) => this.apiManager.invokeApiSingleProcess({
      method: 'feed.getForYou',
      params: {
        limit: options.limit,
        refresh: options.refresh || undefined,
        query: options.query || undefined
      },
      processResult: (result) => {
        const origins = this.getForYouOrigins(result);
        if(options.query) return this.takeForYouBatch(result, origins, false, seenBefore);
        const copy = structuredClone(result);
        if(this.rootScope.myId === userId) this.keepForYouBatch(copy, origins, userId, !!options.refresh);
        const outdone = new Set<FullMid>();
        const batch = this.takeForYouBatch(result, origins, false, seenBefore, outdone);
        this.markOutdone(this.getForYouMessages(copy), batch.entries.flatMap((entry) => 'messages' in entry ? entry.messages : []), outdone);
        return batch;
      }
    }));
    if(options.query) return batch;

    const dismissed = (await this.readForYou()).dismissed;
    if(!dismissed?.length) return batch;
    const given = new Set(batch.given);
    return {...batch, ofDismissed: dismissed.filter((fullMid) => given.has(fullMid))};
  }

  /**
   * A negative `addOffset` pages towards newer posts. `offsetToMaxRead` centres the request on the server's read
   * mark.
   */
  public getAddedFeed(options: {limit: number, offsetPosition?: NewsFeedPosition, addOffset?: number, offsetToMaxRead?: boolean, fresh?: boolean}) {
    return this.whileAsking((seenBefore) => this.apiManager.invokeApiSingleProcess({
      options: options.fresh ? {overwrite: true} : undefined,
      method: 'feed.getFeed',
      params: {
        filter_id: ADDED_FILTER_ID,
        offset_to_max_read: options.offsetToMaxRead || undefined,
        offset_position: options.offsetPosition,
        add_offset: options.addOffset ?? 0,
        limit: options.limit,
        hash: 0
      },
      processResult: (result) => {
        if(result._ !== 'feed.feedMessages') {
          return {messages: [] as Message.message[]};
        }

        this.appPeersManager.saveApiPeers(result);
        // Derive both cursors before filtering: even a page with no visible messages must advance.
        const positionOf = (message?: Message): NewsFeedPosition | undefined => message?._ === 'message' ?
          {_: 'feedPosition', date: message.date, peer: message.peer_id, id: message.id} :
          undefined;
        const lastPosition = positionOf(result.messages[result.messages.length - 1]);
        const newestPosition = positionOf(result.messages[0]);
        const dates: Record<string, number> = {};
        return {
          given: result.messages.length,
          newestPosition,
          messages: this.saveMessages(result.messages, dates, false, seenBefore),
          dates,
          minPosition: result.min_position ?? lastPosition,
          maxPosition: result.max_position,
          readPosition: result.read_max_position
        };
      }
    }));
  }

  /**
   * Only an explicit `messageEmpty` counts as gone. Failed chunks contribute neither posts nor deletions; the
   * call rejects if every chunk fails.
   */
  public async reloadPosts(peerId: PeerId, mids: number[]): Promise<{posts: Message.message[], gone: number[]}> {
    const answers = await Promise.allSettled(chunk(mids, RELOAD_POSTS_CHUNK).map((part) => this.reloadPostsChunk(peerId, part)));
    const taken = answers.filter((answer) => answer.status === 'fulfilled');
    if(!taken.length && answers.length) throw (answers[0] as PromiseRejectedResult).reason;
    return {
      posts: taken.flatMap((answer) => answer.value.posts),
      gone: taken.flatMap((answer) => answer.value.gone)
    };
  }

  private reloadPostsChunk(peerId: PeerId, mids: number[]) {
    const channelId = peerId.toChatId();
    return this.whileAsking((seenBefore) => this.apiManager.invokeApiSingleProcess({
      // Don't deduplicate against an earlier request: it can predate the change that triggered this reread.
      options: {cacheKey: 'reread' + ++this.rereadsCount},
      method: 'channels.getMessages',
      params: {
        channel: this.appChatsManager.getChannelInput(channelId),
        id: mids.map((mid) => ({_: 'inputMessageID' as const, id: getServerMessageId(mid)!}))
      },
      processResult: (result) => {
        if(result._ === 'messages.messagesNotModified') {
          return {posts: [] as Message.message[], gone: [] as number[]};
        }

        this.appPeersManager.saveApiPeers(result);
        const gone = result.messages.filter((message): message is Message.messageEmpty => message._ === 'messageEmpty')
        .map((message) => this.appMessagesIdsManager.generateMessageId(message.id, channelId));
        const posts = this.takeAnswered(result.messages.filter((message) => message._ !== 'messageEmpty'), seenBefore);
        this.takeGone(peerId, gone);
        const answer = {posts, gone};
        if(posts.length || gone.length) this.rootScope.dispatchEvent('news_posts_reread', {peerId, ...answer});
        return answer;
      },
      processError: (error) => {
        if(error.type === 'CHANNEL_PRIVATE') this.appChatsManager.forbidChannel(channelId);
        throw error;
      }
    }));
  }

  private takeAnswered(messages: Message[], seenBefore: number) {
    const copies = structuredClone(messages);
    const outdone = new Set<FullMid>();
    const saved = this.saveMessages(messages, {}, false, seenBefore, outdone);
    this.replaceForYouMessages(this.markOutdone(copies, saved, outdone));
    copies.forEach((copy) => {
      const fullMid = this.getForYouFullMid(copy);
      if(fullMid && !outdone.has(fullMid)) this.tellEdit(fullMid, copy);
    });
    return saved;
  }

  private takeGone(peerId: PeerId, gone: number[]) {
    if(!gone.length) return;
    this.dropForYouMessages(peerId, new Set(gone));
    gone.forEach((mid) => this.goneMeanwhile.add(makeFullMid(peerId, mid)));
  }

  public readAddedFeed(position: NewsFeedPosition) {
    return this.apiManager.invokeApi('feed.readFeed', {
      filter_id: ADDED_FILTER_ID,
      max_position: position
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  public getInterests(): Promise<NewsInterests | undefined> {
    const saved = this.savedInterests;
    return this.apiManager.invokeApiSingleProcess({
      method: 'feed.getInterestCategories',
      params: {hash: 0},
      processResult: (result) => {
        if(result._ === 'feed.interestCategories') {
          const selected = this.savedInterests && this.savedInterests !== saved ? this.savedInterests.ids : result.selected;
          this.interests = {categories: result.categories, selected};
        }

        return this.interests;
      }
    });
  }

  public async setInterests(ids: number[]) {
    const result = await this.apiManager.invokeApi('feed.setInterestCategories', {category_ids: ids});
    if(result) {
      this.savedInterests = {ids};
      if(this.interests) this.interests = {...this.interests, selected: ids};
    }

    return result;
  }

  public keepHiddenChannels(peerIds: PeerId[]) {
    this.peersStorage.requestPeersForKey(peerIds, 'newsHidden');
  }

  /** Pin peers per tab. Gap recovery can otherwise evict a channel before the feed can reload its posts. */
  public keepFeedChannels(peerIds: PeerId[], tab: number) {
    this.peersStorage.requestPeersForKey(peerIds, `news_${tab}`);
  }

  /** Vote on the first part, but dismiss every part of the card. */
  public votePost(peerId: PeerId, mid: number, like: boolean, parts: FullMid[] = [makeFullMid(peerId, mid)]) {
    const userId = this.rootScope.myId;
    return this.apiManager.invokeApi(like ? 'feed.likePost' : 'feed.dislikePost', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: getServerMessageId(mid)!
    }).then((taken) => {
      if(taken && this.rootScope.myId === userId) this.setForYouDismissed(parts, !like);
      return taken;
    });
  }

  public forgetDismissal(parts: FullMid[]) {
    this.setForYouDismissed(parts, false);
    return true;
  }

  /** Posts the feed let go of unseen: a restart must not show them either. */
  public dropForYouPosts(fullMids: FullMid[]) {
    const gone = new Set(fullMids);
    if(gone.size) {
      this.dropForYouWhere((message) => {
        const fullMid = this.getForYouFullMid(message);
        return !!fullMid && gone.has(fullMid);
      });
    }
  }

  /** When For you was last in front of the user, and whether anything of it is kept. */
  public async getForYouState(): Promise<{seenAt?: number, kept: boolean}> {
    const userId = this.rootScope.myId;
    const [seen, snapshot] = await Promise.all([
      this.getForYouStorage().get(getForYouSeenKey(userId)).catch((): undefined => undefined) as Promise<KeptForYouSeen | undefined>,
      this.readForYou()
    ]);
    return {
      seenAt: seen?.userId === userId ? seen.at : undefined,
      kept: snapshot.userId === userId && snapshot.batches.length > 0
    };
  }

  public markForYouSeen(at: number) {
    const userId = this.rootScope.myId;
    if(userId) this.getForYouStorage().set({[getForYouSeenKey(userId)]: {userId, at}});
  }

  // Unlike a channel's, the feed's ads are shown to Premium users too.
  public getSponsoredMessages(forYou: boolean): Promise<MessagesSponsoredMessages> {
    return this.apiManager.invokeApi('feed.getSponsoredMessages', {for_you: forYou || undefined})
    .then((result) => this.appMessagesManager.saveSponsoredMessages(result));
  }

  /**
   * The server deduplicates retries by the returned `random_id`. For a timed action, pass `held` and call
   * `releaseEvent` when it ends.
   */
  public reportEvent(event: NewsFeedEvent, held?: boolean) {
    if(this.rootScope.myId) this.readEvents();
    const {peerId, mid, ...rest} = event;
    const randomId = randomLong();
    const pending: PendingNewsEvent = {
      event: {
        _: 'inputFeedEvent',
        ...rest,
        peer: this.appPeersManager.getInputPeerById(peerId),
        msg_id: getServerMessageId(mid)!,
        event_time: this.timeManager.getServerTime(),
        random_id: randomId
      },
      at: Date.now(),
      held: held || undefined
    };
    this.events.push(pending);
    this.changeEvents();
    this.scheduleEvents(EVENTS_DELAY);
    return randomId;
  }

  /** Settles once the event has left the outbox: taken by the server, or given up on. */
  public whenEventSent(randomId: string | number) {
    if(!this.events.some((pending) => pending.event.random_id === randomId)) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const before = this.eventsSent.get(randomId);
      this.eventsSent.set(randomId, () => (before?.(), resolve()));
    });
  }

  private settleSent(ids: Iterable<string | number | undefined>) {
    for(const id of ids) {
      if(id === undefined) continue;
      const settle = this.eventsSent.get(id);
      if(!settle) continue;
      this.eventsSent.delete(id);
      settle();
    }
  }

  public releaseEvent(randomId: string | number, durationMs?: number) {
    const pending = this.events.find((pending) => pending.held && pending.event.random_id === randomId);
    if(!pending) return;
    this.endHold(pending, Date.now(), durationMs);
    this.changeEvents();
    this.scheduleEvents(EVENTS_DELAY);
  }

  private endHold(pending: PendingNewsEvent, at: number, durationMs?: number) {
    pending.held = undefined;
    pending.at = at;
    if(durationMs !== undefined) pending.event.duration_ms = Math.round(durationMs);
  }

  // After a restart a held action has no known end time. Send it without a duration.
  private readEvents(): Promise<void> {
    const userId = this.rootScope.myId;
    if(this.eventsUser === userId && this.eventsRead) {
      return this.eventsRead;
    }

    this.events = [];
    this.eventsUser = userId;
    // The outbox has another owner now: those waiting for the former one's events wait no more.
    this.settleSent(new Set(this.eventsSent.keys()));
    return this.eventsRead = this.getForYouStorage().get(getEventsKey(userId)).then((kept) => {
      const events = (kept as KeptNewsEvents)?.userId === userId && (kept as KeptNewsEvents).events;
      if(!Array.isArray(events) || this.eventsUser !== userId) return;
      const told = new Set(this.events.map((pending) => pending.event.random_id));
      const taken = events.filter((pending) => pending?.event && !told.has(pending.event.random_id)).map((pending): PendingNewsEvent => ({...pending, held: undefined}));
      this.events.unshift(...taken);
    }, noop);
  }

  private changeEvents() {
    const userId = this.rootScope.myId;
    if(!userId) return;
    this.readEvents().then(() => {
      if(this.eventsUser !== userId) return;
      this.getForYouStorage().set({[getEventsKey(userId)]: {userId, events: this.events}});
    });
  }

  private scheduleEvents(delay: number) {
    if(this.eventsSending || this.eventsTimeout !== undefined) return;
    this.eventsTimeout = self.setTimeout(this.sendEvents, delay) as any as number;
  }

  private endHolds(now: number) {
    let changed = false;
    this.events.forEach((pending) => {
      if(!pending.held || now - pending.at < EVENTS_MAX_AGE) return;
      this.endHold(pending, now, EVENTS_MAX_AGE);
      changed = true;
    });
    if(changed) this.changeEvents();

    clearTimeout(this.holdsTimeout);
    this.holdsTimeout = undefined;
    const oldest = Math.min(...this.events.filter((pending) => pending.held).map((pending) => pending.at));
    if(oldest !== Infinity) {
      this.holdsTimeout = self.setTimeout(() => this.scheduleEvents(0), oldest + EVENTS_MAX_AGE - now) as any as number;
    }
  }

  /**
   * Retry here rather than in the request layer: expired events must drop out between attempts. As on iOS, split
   * rejected batches to isolate a bad event.
   */
  private sendEvents = async() => {
    this.eventsTimeout = undefined;
    if(this.eventsSending || !this.rootScope.myId) return;
    this.eventsSending = true;
    const userId = this.rootScope.myId;
    const handedOn = () => {
      if(this.rootScope.myId === userId) return false;
      this.eventsSending = false;
      this.scheduleEvents(0);
      return true;
    };
    await this.readEvents();
    if(handedOn()) return;

    const now = Date.now();
    this.endHolds(now);
    const expired = this.events.filter((pending) => !pending.held && now - pending.at >= EVENTS_MAX_AGE);
    if(expired.length) this.forgetEvents(expired);
    const batch = this.events.filter((pending) => !pending.held).slice(0, this.eventsBatchLimit);
    if(!batch.length) {
      this.eventsSending = false;
      return;
    }

    let failed = false, error: ApiError | undefined;
    try {
      await this.apiManager.invokeApi('messages.reportFeedEvents', {events: batch.map((pending) => pending.event)}, {floodMaxTimeout: 0, noRetry: true});
    } catch(err) {
      failed = true;
      error = err as ApiError;
    }

    if(handedOn()) return;
    let retryIn: number | undefined;
    const floodWait = error ? getFloodWaitTime(error) : undefined;
    if(!failed || error?.type === 'ACCESS_DENIED') {
      this.dropEvents(batch);
    } else if(floodWait?.hasWaitTime) {
      retryIn = Math.max(floodWait.waitTime * 1000, EVENTS_RETRY_DELAY);
    } else if(error?.code !== undefined && error.code >= 400 && error.code < 500) {
      if(batch.length > 1) {
        this.eventsBatchLimit = batch.length >> 1;
      } else if((batch[0].refusals = (batch[0].refusals ?? 0) + 1) >= EVENTS_REFUSALS) {
        this.dropEvents(batch);
      } else {
        this.changeEvents();
      }
    } else {
      this.eventsFailures = Math.min(this.eventsFailures + 1, EVENTS_MAX_FAILURES);
      retryIn = EVENTS_RETRY_DELAY * 2 ** (this.eventsFailures - 1);
    }

    this.eventsSending = false;
    if(retryIn !== undefined) {
      this.scheduleEvents(retryIn);
      return;
    }

    this.eventsFailures = 0;
    this.endHolds(Date.now());
    if(this.events.some((pending) => !pending.held)) this.scheduleEvents(0);
  };

  private forgetEvents(gone: PendingNewsEvent[]) {
    const ids = new Set(gone.map((pending) => pending.event.random_id));
    this.events = this.events.filter((pending) => !ids.has(pending.event.random_id));
    this.changeEvents();
    this.settleSent(ids);
  }

  private dropEvents(sent: PendingNewsEvent[]) {
    this.eventsBatchLimit = EVENTS_BATCH;
    this.forgetEvents(sent);
  }
}
