import type {FeedForYouFeed, FeedInterestCategories, FeedItem, FeedPosition, InputFeedEvent, Message, MessagesSponsoredMessages, Update} from '@layer';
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

/**
 * News, as the server keeps it (`feed.*`): For you — the posts Telegram recommends — and Added — the posts of the
 * channels joined, read as one feed with a read mark of its own. Who may read them is the app config's `news_feed`
 * (`@components/news/access`); the server answers `feed.*` the same way.
 */

/** Where a post stands in Added: its date — by this device's clock, as a message's — then its channel's message id. */
export type NewsFeedPosition = FeedPosition.feedPosition;

/** Something of For you: a post — one message, or an album's — or the place the interests are asked about. */
export type NewsForYouEntry = {messages: Message.message[]} | {interests: true};

export type NewsInterests = Omit<FeedInterestCategories.feedInterestCategories, '_'>;

/** A batch of For you as the feed takes it: its posts and where the interests are asked, by rank. */
/** The recommendation a post came in first: its batch's id and its item's rank in it. */
export type NewsPostOrigin = {id: string | number, rank: number};

export type NewsForYouBatch = {
  entries: NewsForYouEntry[],
  /** of a batch kept on this device: the recommendation each post came in, wherever the batch keeps it now */
  origins?: Record<FullMid, NewsPostOrigin>,
  /** posts of it of a card said Not Interested on this device: they make no card of their own */
  ofDismissed?: FullMid[],
  recommendationId: string | number,
  /** every post the server gave, those left out too: how far it has gone */
  given: FullMid[],
  dates: Record<string, number>
};

/** What a feed event is about: the post and the recommendation it came in, where it came in one. */
export type NewsFeedEvent = Omit<InputFeedEvent.inputFeedEvent, '_' | 'peer' | 'msg_id' | 'flags' | 'event_time' | 'random_id'> & {
  peerId: PeerId,
  mid: number
};

/** The only id Added has: the server's feed of every channel joined. */
const ADDED_FILTER_ID = 0;
/** The most events one request carries. */
const EVENTS_BATCH = 100;
/** How long events wait for others to go with them. */
const EVENTS_DELAY = 1000;
/**
 * A send the server said nothing about (no network, a timeout, its own failure) is sent again this much later, twice as
 * late after each such one in a row, up to 2⁷ times — as the iOS client sends its events
 */
const EVENTS_RETRY_DELAY = 2000;
const EVENTS_MAX_FAILURES = 8;
/** How many times an event the server refuses alone is sent before it is given up. */
const EVENTS_REFUSALS = 3;
/** How old an event may be, from its end, to be sent; an action held this long is sent as lasting this long. */
const EVENTS_MAX_AGE = oneHourInSeconds * 1000;
/** The events not sent yet, kept for a user under a key of theirs, as For you is (`getForYouKey`). */
const getEventsKey = (userId: PeerId) => 'newsEvents:' + userId;
/**
 * For you kept for a user, under a key of theirs: a worker that still acts for a user who left the slot (Web A signs users
 * in and out of it) writes only under that user's, never over the next one's. Of the cards its posts make
 * (`groupNewsItems`): one kept before them (`newsForYou:`, its items as the server gave them) is not read
 */
const getForYouKey = (userId: PeerId) => 'newsForYou2:' + userId;
/** The messages of a feed's item: its post's, an album's; none of the place the interests are asked about. */
const getFeedItemMessages = (item: FeedItem): Message[] => item._ === 'feedItemMessage' ? [item.message] : item._ === 'feedItemMessageGroup' ? item.messages : [];
/** The most posts one request asks about again. */
const RELOAD_POSTS_CHUNK = 100;
/** How long For you kept on this device waits for its posts edited since, asked about again, before it is shown. */
const FOR_YOU_STALE_WAIT = 1500;
/** How many of For you's posts are kept on this device (the iOS client keeps as many). */
const FOR_YOU_SNAPSHOT_LIMIT = 300;
/**
 * For you as it was last shown: the batches the server gave, as it gave them, in the feed's order, and whose they are;
 * the posts of them edited since (`stale`: asked for again before they are shown) and those said Not Interested
 * (`dismissed`: not shown again), by full mid
 */
// * `origins`: the recommendation each post kept came in — a post joining a card kept in an older batch goes there, as
// * the feed joins it, and is not of that batch's recommendation
type ForYouSnapshot = {
  userId: PeerId,
  batches: FeedForYouFeed[],
  stale?: FullMid[],
  dismissed?: FullMid[],
  origins?: Record<FullMid, NewsPostOrigin>
};

/**
 * An event not sent yet: since when it counts (as it ended, or, held, as it began), whether it is held (an action going
 * on: it is sent as it ends, with how long it took — or untimed, where the tab went before), and how many times the
 * server refused it alone
 */
type PendingNewsEvent = {
  event: InputFeedEvent.inputFeedEvent,
  at: number,
  held?: boolean,
  refusals?: number
};
type KeptNewsEvents = {userId: PeerId, events: PendingNewsEvent[]};

// * Bytes (a file reference, a thumbnail's) kept as a list of numbers, given back as bytes: the store keeps what it is
// * given as JSON with a passcode on, which bytes do not go through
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
  private interests: NewsInterests;

  // * the picks last saved: a read on its way since says older ones
  private savedInterests: {ids: number[]};
  // * The events not taken yet, in the order they were told, kept on this device as they change (the iOS client keeps
  // * them in a file): one told before the tab went is sent by the next. Read once for the user signed in, before any is
  // * sent or kept
  private events: PendingNewsEvent[] = [];
  private eventsUser: PeerId;
  private eventsRead: Promise<void>;
  private eventsTimeout: number;
  private holdsTimeout: number;
  private eventsSending = false;
  // * sends in a row the server said nothing about, and how many events the next one carries: one the server refused is
  // * halved until the event it refuses is alone
  private eventsFailures = 0;
  private eventsBatchLimit = EVENTS_BATCH;
  // * The server hands a batch of For you out once: what was shown is kept on this device, as the official clients keep
  // * it, in the account's database (its store of messages), and read before the feed asks for more. Whose it is goes
  // * with it: the slot may have another user since (Web A signs users in and out of it). The events not sent yet are
  // * kept beside it
  private forYouStorage: AppStorage<Record<string, ForYouSnapshot | KeptNewsEvents>, AccountDatabase>;
  private forYou: Promise<ForYouSnapshot>;
  private forYouUser: PeerId;
  // * channel posts edited while News asks for posts (a page, a batch, posts asked about again), counted by full mid: an
  // * answer is not taken over an edit told since it was asked — one of the same second included. Kept only while one is
  // * on its way (`whileAsking`)
  private asking = 0;
  private editsCount = 0;
  private editsSeen = new Map<FullMid, number>();
  // * and what each brought, as the update gave it: a post not cached has no copy of it anywhere else
  private editsTold = new Map<FullMid, Message>();
  // * and the posts a reading confirmed are not there (`reloadPosts`' empty ones): an answer on its way meanwhile, which
  // * may hold a copy of one, saves, keeps and gives back none of them
  private goneMeanwhile = new Set<FullMid>();
  // * the readings of posts counted: each is a request of its own
  private rereadsCount = 0;

  protected after() {
    // * made with the account's other stores: a passcode turned on, off or changed goes through it, read or not
    this.getForYouStorage();
    this.appStateManager.getState().then((state) => {
      this.keepHiddenChannels(state.newsHiddenChannels ?? []);
      // * what a tab told and could not send before it went goes now, News opened or not
      this.scheduleEvents(EVENTS_DELAY);
    });
    // * a channel restricted where the app is, or forbidden, since: its posts kept go (its copy kept would show them again)
    // * as its chat is closed: by the account's own policy (what it ignores, sensitive content it cannot see)
    this.rootScope.addEventListener('chat_update', (chatId) => {
      const chat = this.appChatsManager.getChat(chatId);
      if(chat?._ !== 'channelForbidden' && chat?._ !== 'channel') return;
      const peerId = chatId.toPeerId(true);
      if(chat._ === 'channelForbidden') {
        this.dropForYouChannel(peerId);
        return;
      }

      // * only one with reasons to be restricted for: the check may ask the server for the account's content settings
      if(!chat.restriction_reason?.length) return;
      Promise.resolve(this.appPeersManager.isPeerRestricted(peerId)).then((restricted) => restricted && this.dropForYouChannel(peerId), noop);
    });
    this.apiUpdatesManager.addMultipleEventsListeners({
      // * A post kept of For you deleted goes from it too, or it would be shown again; one edited is asked for again
      // * before it is. By the channel's updates themselves: the posts kept need not be loaded in its history
      updateDeleteChannelMessages: (update: Update.updateDeleteChannelMessages) => {
        const channelId = update.channel_id;
        const mids = update.messages.map((id) => this.appMessagesIdsManager.generateMessageId(id, channelId));
        this.dropForYouMessages(channelId.toPeerId(true), new Set(mids));
        // * and out of every feed shown, which may show a post no chat has cached
        this.rootScope.dispatchEvent('news_posts_deleted', {peerId: channelId.toPeerId(true), mids});
      },
      // * a channel's history read anew (its edits and deletions not told one by one): its posts kept are asked about
      updateChannelReload: (update: Update.updateChannelReload) => this.markForYouChannelStale(update.channel_id.toPeerId(true)),
      updateEditChannelMessage: (update: Update.updateEditChannelMessage) => {
        const id = this.getChannelMessageId(update.message);
        if(!id) return;
        if(this.asking) this.tellEdit(makeFullMid(id.peerId, id.mid), structuredClone(update.message));
        this.markForYouStale(id.peerId, id.mid);
      },
      // * Added read further on another device
      updateReadFeed: (update: Update.updateReadFeed) => {
        if(update.filter_id === ADDED_FILTER_ID) {
          this.rootScope.dispatchEvent('news_feed_read', update.max_position);
        }
      }
    });
  }

  public clear = () => {
    // * the events not sent stay: what was done is not undone by a gap in the updates
    this.interests = undefined;
    this.savedInterests = undefined;
    // * A gap in the updates too long to be told (`differenceTooLong`): the edits and deletions of what is kept of For you
    // * may be among what was missed — every post of it is asked about again before it is shown. What is kept stays as
    // * it is, its changes on their way too: the marks go on after them, not over them from the disk
    if(this.rootScope.myId) this.markForYouChannelStale();
  };

  private getForYouStorage() {
    return this.forYouStorage ??= new AppStorage(getDatabaseState(this.getAccountNumber()), 'messages');
  }

  // * The snapshot kept, read once for the user signed in: another user's is none, and one read for the user before (the
  // * slot changed hands under these managers) is read anew
  private readForYou() {
    if(this.forYouUser !== this.rootScope.myId) {
      this.forYouUser = this.rootScope.myId;
      this.forYou = undefined;
    }

    // * Another user's of the slot is left as it is: a worker cannot tell whether its user is still the slot's (one that
    // * still acts for a user who left would take the next one's). It is never read for anyone else, and goes with the
    // * slot's other stores as it is signed out here
    return this.forYou ??= this.getForYouStorage().get(getForYouKey(this.rootScope.myId)).then(
      (snapshot) => snapshot?.userId === this.rootScope.myId ? unpackBytes(snapshot) as ForYouSnapshot : undefined as ForYouSnapshot,
      (): ForYouSnapshot => undefined
    ).then((snapshot) => snapshot ?? {userId: this.rootScope.myId, batches: []});
  }

  // * The snapshot as `change` makes it (nothing where it changes nothing), kept on the device. One change after another:
  // * each reads what the one before it made. The marks are kept only for posts still in it
  private changeForYou(change: (snapshot: ForYouSnapshot) => ForYouSnapshot | void) {
    this.forYou = this.readForYou().then((snapshot) => {
      // * another user's since (the slot changed hands): nothing of it goes on, nor is written as this one's
      if(snapshot.userId !== this.rootScope.myId) snapshot = {userId: this.rootScope.myId, batches: []};
      const changed = change(snapshot);
      if(!changed) return snapshot;
      const present = new Set(changed.batches.flatMap((batch) => this.getForYouMessages(batch)).map((message) => this.getForYouFullMid(message)));
      const next: ForYouSnapshot = {
        ...changed,
        // * a batch left with no post (deleted, of a channel gone) goes, but for one that asks about the interests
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

  /**
   * A post deleted, hidden by its channel's history cutoff, or found gone by a reading while an answer was on its way:
   * not saved, kept or given back
   */
  private isPostGone(peerId: PeerId, mid: number) {
    return this.appMessagesManager.isMessageDeleted(peerId, mid) ||
      this.appMessagesManager.isMessageIdUnavailableByChannelCutoff(peerId, mid) ||
      this.goneMeanwhile.has(makeFullMid(peerId, mid));
  }

  // * the messages `drop` names, out of the batches kept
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

  // * Each message of the batches as `map` makes it, none where it gives none: an item left with none keeps its place,
  // * empty, so the ranks after it stay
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
        return {_: 'feedItemMessageGroup', messages: mapped.filter(Boolean)};
      })
    }));
    return changed ? next : undefined;
  }

  // * a channel's posts, out of the batches kept
  private dropForYouChannel(peerId: PeerId) {
    this.dropForYouWhere((message) => this.getChannelMessageId(message)?.peerId === peerId);
  }

  /**
   * A channel's history cut off up to a post (`availableMinMid`), however it was learned — its update, or its full
   * channel read (`applyChannelAvailableMinId`): what is kept of it up to there goes, and what every feed shows of it
   * (`news_channel_cutoff`: the chats name only the posts they have cached)
   */
  public dropForYouByChannelCutoff(peerId: PeerId, availableMinMid: number) {
    this.rootScope.dispatchEvent('news_channel_cutoff', {peerId, availableMinMid});
    this.dropForYouWhere((message) => {
      const id = this.getChannelMessageId(message);
      return id?.peerId === peerId && id.mid <= availableMinMid;
    });
  }

  // * posts deleted, out of the batches kept
  private dropForYouMessages(peerId: PeerId, mids: ReadonlySet<number>) {
    const gone = new Set([...mids].map((mid) => makeFullMid(peerId, mid)));
    this.dropForYouWhere((message) => gone.has(this.getForYouFullMid(message)));
  }

  // * posts as the server gave them now (a copy, taken before they were saved), in place of those kept
  private replaceForYouMessages(messages: Message[]) {
    const byFullMid = new Map(messages.map((message) => [this.getForYouFullMid(message), message]));
    this.changeForYou((snapshot) => {
      const batches = this.mapForYouMessages(snapshot.batches, (message) => byFullMid.get(this.getForYouFullMid(message)) ?? message);
      const stale = snapshot.stale?.filter((fullMid) => !byFullMid.has(fullMid));
      return (batches || stale?.length !== snapshot.stale?.length) && {...snapshot, batches: batches ?? snapshot.batches, stale};
    });
  }

  private isKeptForYou(snapshot: ForYouSnapshot, fullMid: FullMid) {
    return snapshot.batches.some((batch) => this.getForYouMessages(batch).some((message) => this.getForYouFullMid(message) === fullMid));
  }

  // * an answer asked for: what is asked with the edits told since it was asked counted (`editedSince`)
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

  // * an edit told while an answer is on its way, and what it brought: that answer's copy of no later edit is not taken
  // * over it (`editedSince`, `editsTold`)
  private tellEdit(fullMid: FullMid, message: Message) {
    this.editsSeen.set(fullMid, ++this.editsCount);
    this.editsTold.set(fullMid, message);
  }

  private editedSince(fullMid: FullMid, seenBefore: number) {
    return seenBefore !== undefined && (this.editsSeen.get(fullMid) ?? 0) > seenBefore;
  }

  // * a copy told (cached, or an edit told since the answer was asked) over the answer's of no later edit: of the same
  // * second, the edit told is the later word
  private isToldOver(fullMid: FullMid, told: Message, message: Message, seenBefore: number) {
    const editDate = (copy: Message) => (copy as Message.message)?.edit_date || 0;
    return editDate(told) > editDate(message) || (editDate(told) === editDate(message) && this.editedSince(fullMid, seenBefore));
  }

  // * The copies of the server's the saving kept a later word over — an edit that came meanwhile (`outdone`, of the same
  // * second too), or a later edit the chat's own saving keeps: those are marked, to be asked about again; the rest are
  // * given back
  private markOutdone(copies: Message[], saved: Message.message[], outdone: ReadonlySet<FullMid>) {
    const savedByFullMid = new Map(saved.map((post) => [makeFullMid(post), post]));
    return copies.filter((copy) => {
      const fullMid = this.getForYouFullMid(copy);
      const post = savedByFullMid.get(fullMid);
      if(!outdone.has(fullMid) && !(post && (post.edit_date || 0) > ((copy as Message.message).edit_date || 0))) return true;
      const {peerId, mid} = splitFullMid(fullMid);
      this.markForYouStale(peerId, mid);
      return false;
    });
  }

  // * a post kept edited since: asked for again before it is shown. Not a chat's (no channel's post is in For you)
  private markForYouStale(peerId: PeerId, mid: number) {
    if(!peerId.isAnyChat()) return;
    const fullMid = makeFullMid(peerId, mid);
    this.changeForYou((snapshot) => {
      if(snapshot.stale?.includes(fullMid) || !this.isKeptForYou(snapshot, fullMid)) return;
      return {...snapshot, stale: [...snapshot.stale ?? [], fullMid]};
    });
  }

  // * every post kept of a channel: asked for again before it is shown
  // * none given: every channel's (a gap in the updates too long to be told, `clear`)
  private markForYouChannelStale(peerId?: PeerId) {
    this.changeForYou((snapshot) => {
      const fullMids = snapshot.batches.flatMap((batch) => this.getForYouMessages(batch))
      .map((message) => this.getChannelMessageId(message))
      .filter((id) => id && (peerId === undefined || id.peerId === peerId))
      .map((id) => makeFullMid(id.peerId, id.mid))
      .filter((fullMid) => !snapshot.stale?.includes(fullMid));
      if(!fullMids.length) return;
      return {...snapshot, stale: [...snapshot.stale ?? [], ...fullMids]};
    });
  }

  // * the posts of a card said Not Interested, and taken (or taken back)
  private setForYouDismissed(fullMids: FullMid[], dismissed: boolean) {
    this.changeForYou((snapshot) => {
      // * with the parts kept with them in one card as it is now (an album's that came since, or while the vote went)
      const asked = new Set(fullMids);
      const card = snapshot.batches.flatMap((batch) => batch.items.map(getFeedItemMessages))
      .map((messages) => messages.map((message) => this.getForYouFullMid(message)))
      .filter((fullMidsOfCard) => fullMidsOfCard.some((fullMid) => asked.has(fullMid)))
      .flat();
      const kept = [...new Set([...card, ...fullMids])].filter((fullMid) => this.isKeptForYou(snapshot, fullMid));
      const others = (snapshot.dismissed ?? []).filter((other) => !kept.includes(other));
      const next = dismissed ? [...others, ...kept] : others;
      if(next.length === (snapshot.dismissed?.length ?? 0) && next.every((fullMid) => snapshot.dismissed?.includes(fullMid))) return;
      return {...snapshot, dismissed: next};
    });
  }

  // * A batch shown, as the server gave it (a copy, taken before it is saved): above those kept for a refresh, below
  // * them for the next one; the batches that hold the first posts up to the limit are kept
  private keepForYouBatch(batch: FeedForYouFeed, refresh: boolean, userId: PeerId) {
    // * nothing to keep of an empty one
    if(!batch.items.length) return;
    // * not what was deleted while it was on its way (its item kept, empty, for the ranks after it)
    // * nor what a channel's history cutoff hides, which the next start may not know of
    const isDeleted = (message: Message) => {
      const id = this.getChannelMessageId(message);
      return !!id && this.isPostGone(id.peerId, id.mid);
    };
    batch = this.mapForYouMessages([batch], (message) => isDeleted(message) ? undefined : message)?.[0] ?? batch;
    this.changeForYou((snapshot) => {
      // * A post kept already stays where it stands, as the feed keeps its card there — as the server gives it now where
      // * that copy is not older — and the batch keeps only those new
      const given = new Map(this.getForYouMessages(batch).map((message) => [this.getForYouFullMid(message), message]));
      const kept = this.mapForYouMessages(snapshot.batches, (message) => {
        const now = given.get(this.getForYouFullMid(message));
        return now && ((now as Message.message).edit_date || 0) >= ((message as Message.message).edit_date || 0) ? now : message;
      }) ?? snapshot.batches;
      // * the user it was asked for only, still the one it is kept for
      if(snapshot.userId !== userId) return;
      // * Its posts go into cards as the feed puts them (`groupNewsItems`), each card kept as the item of the place it
      // * stands at, so that it is shown again as it was: a post kept stays in its card, a part of an album kept goes to
      // * its album's, the rest of an item goes with the card of the first of its posts (or albums) kept — or makes one of
      // * its own, at the first item of it in the batch. An item whose posts all went elsewhere keeps its place, empty,
      // * for the ranks after it. The cards kept they join take their channels and users along, for a cold start
      type Card = {messages: Message[], kept?: string};
      const grouping: NewsGrouping<Card> = {byMessage: new Map(), byAlbum: new Map()};
      const albumOf = (message: Message) => {
        const id = this.getChannelMessageId(message);
        return id && (message as Message.message).grouped_id ? getNewsAlbumKey(id.peerId, (message as Message.message).grouped_id) : undefined;
      };
      // * of channels' posts only, as the feed has them (an empty message is none)
      const messagesOf = (item: FeedItem) => getFeedItemMessages(item).filter((message) => this.getForYouFullMid(message));
      kept.forEach((item, batchIdx) => item.items.forEach((feedItem, itemIdx) => {
        const card: Card = {messages: [], kept: [batchIdx, itemIdx].join()};
        messagesOf(feedItem).forEach((message) => setNewsGroup(grouping, this.getForYouFullMid(message), albumOf(message), card));
      }));
      const itemMessages = batch.items.map(messagesOf);
      // * a post the batch gives twice (in two items) is kept as the later word of it, as the feed shows it: of a later
      // * edit, or of the same one given after (one second's two edits)
      const latest = new Map<string, Message>();
      itemMessages.flat().forEach((message) => {
        const key = this.getForYouFullMid(message), was = latest.get(key) as Message.message;
        if(!was || ((message as Message.message).edit_date ?? 0) >= (was.edit_date ?? 0)) latest.set(key, message);
      });
      const made = new Map<number, Card>();
      const joining = new Map<string, Message[]>();
      groupNewsItems<Message, Card>({
        items: itemMessages,
        grouping,
        keyOf: (message) => this.getForYouFullMid(message),
        albumOf,
        make: (index) => {
          const card: Card = {messages: []};
          made.set(index, card);
          return card;
        },
        add: (card, given) => {
          const message = latest.get(this.getForYouFullMid(given));
          if(card.kept !== undefined) joining.set(card.kept, [...joining.get(card.kept) ?? [], message]);
          else card.messages.push(message);
        }
      });

      const fresh: FeedForYouFeed = {
        ...batch,
        items: batch.items.map((item, index): FeedItem => {
          if(item._ === 'feedItemInterestCategories') return item;
          const messages = made.get(index)?.messages ?? [];
          // * the very posts it gave, in its order: the item as it came. By the posts themselves, not field by field (their
          // * thumbnails' bytes too); not by the tab's `isSameArray`, whose module would join the worker's graph
          const given = itemMessages[index];
          const same = messages.length === given.length && messages.every((message, idx) => message === given[idx]);
          return same ? item : {_: 'feedItemMessageGroup', messages};
        })
      };
      const withPeers = <T extends {id: any}>(own: T[], more: T[]) => [...own, ...more.filter((peer) => !own.some((other) => other.id === peer.id))];
      // * a card said Not Interested stays so with the parts that join it (an album's coming later)
      const dismissed = new Set(snapshot.dismissed);
      const dismissedNow: FullMid[] = [];
      const joined = !joining.size ? kept : kept.map((item, batchIdx) => {
        const items = item.items.map((feedItem, itemIdx): FeedItem => {
          const added = joining.get([batchIdx, itemIdx].join());
          if(!added || feedItem._ === 'feedItemInterestCategories') return feedItem;
          const messages = getFeedItemMessages(feedItem);
          if(messages.some((message) => dismissed.has(this.getForYouFullMid(message)))) {
            dismissedNow.push(...added.map((message) => this.getForYouFullMid(message)));
          }

          return {_: 'feedItemMessageGroup', messages: [...messages, ...added]};
        });
        if(items.every((feedItem, itemIdx) => feedItem === item.items[itemIdx])) return item;
        return {...item, items, chats: withPeers(item.chats, batch.chats), users: withPeers(item.users, batch.users)};
      });
      // * Every batch kept carries the best record known of its channels and users: what the batch says of them now (one
      // * restricted since), but not a `min` one for a full one — that has the access hash, and the batch that brought it
      // * may be the next to go past the limit
      const isMin = (peer: object) => !!(peer as {pFlags?: {min?: true}})?.pFlags?.min;
      const newer = <T extends object>(own: T, now: T) => !(isMin(now) && !isMin(own)) ? now : own;
      const best = <T extends {id: any}>(records: T[]) => records.reduce((map, record) => {
        return map.set(record.id, map.has(record.id) ? newer(map.get(record.id), record) : record);
      }, new Map<T['id'], T>());
      const bestChats = best([...joined.flatMap((item) => item.chats), ...batch.chats]);
      const bestUsers = best([...joined.flatMap((item) => item.users), ...batch.users]);
      const withBest = (item: FeedForYouFeed): FeedForYouFeed => ({
        ...item,
        chats: item.chats.map((chat) => bestChats.get(chat.id)),
        users: item.users.map((user) => bestUsers.get(user.id))
      });
      const current = joined.map(withBest);
      const all = refresh ? [withBest(fresh), ...current] : [...current, withBest(fresh)];
      // * each post counted once (a refresh may give again what an earlier batch has), and a batch that adds none not kept
      // * — but for the first to ask about the interests, which the feed shows once, wherever it came
      // * The limit is kept within a batch too: its items past it are kept empty, for the ranks after them
      const counted = new Set<FullMid>();
      let asksInterests = false;
      const batches = all.map((item) => {
        if(counted.size >= FOR_YOU_SNAPSHOT_LIMIT) return;
        let adds = false;
        const items = item.items.map((feedItem): FeedItem => {
          if(feedItem._ === 'feedItemInterestCategories') return feedItem;
          const fresh = getFeedItemMessages(feedItem)
          .map((message) => this.getForYouFullMid(message))
          .filter((fullMid) => !counted.has(fullMid));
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
      }).filter(Boolean);
      // * where each new post came in, as the feed counts the items' ranks (the interests not among them)
      const origins = {...snapshot.origins};
      let rank = 0;
      batch.items.forEach((item) => {
        if(item._ === 'feedItemInterestCategories') return;
        ++rank;
        getFeedItemMessages(item).forEach((message) => {
          const fullMid = this.getForYouFullMid(message);
          if(fullMid && !origins[fullMid]) origins[fullMid] = {id: batch.recommendation_id, rank};
        });
      });
      return {
        ...snapshot,
        batches,
        dismissed: dismissedNow.length ? [...snapshot.dismissed ?? [], ...dismissedNow] : snapshot.dismissed,
        origins
      };
    });
  }

  /**
   * For you as it was last shown on this device, batch by batch in the feed's order: its posts edited since asked for
   * again first (what cannot be is shown as it was kept), those said Not Interested left out. Its channels and users are
   * taken where none is known yet: what is known is newer
   */
  public async getForYouSnapshot(): Promise<NewsForYouBatch[]> {
    let snapshot = await this.readForYou();
    if(snapshot.stale?.length) {
      // * their channels first: one may be known only from what is kept (a cold start)
      snapshot.batches.forEach((batch) => this.saveKeptPeers(structuredClone(batch)));
      const byChannel = new Map<PeerId, number[]>();
      snapshot.stale.forEach((fullMid) => {
        const {peerId, mid} = splitFullMid(fullMid);
        byChannel.set(peerId, [...byChannel.get(peerId) ?? [], mid]);
      });
      // * Waited for a while only: what has not come by then is shown as it was kept, and kept as it comes — and the feeds
      // * that show it told as any reading tells them (`news_posts_reread`), to show it as it is now
      const rereads = [...byChannel].map(([peerId, mids]) => this.reloadPosts(peerId, mids).catch(noop));
      await withTimeout(Promise.all(rereads), FOR_YOU_STALE_WAIT);
      snapshot = await this.readForYou();
    }

    if(snapshot.userId !== this.rootScope.myId) return [];
    const dismissed = new Set(snapshot.dismissed);
    return snapshot.batches.map((batch) => {
      const shown = this.mapForYouMessages([batch], (message) => dismissed.has(this.getForYouFullMid(message)) ? undefined : message);
      return {...this.takeForYouBatch(structuredClone(shown?.[0] ?? batch), true), origins: snapshot.origins};
    });
  }

  // * the channels and users of a batch kept, where none is known yet: what is known is newer
  private saveKeptPeers(batch: FeedForYouFeed) {
    this.appPeersManager.saveApiPeers({
      chats: batch.chats.filter((chat) => !this.appChatsManager.hasChat(chat.id as ChatId)),
      users: batch.users.filter((user) => !this.appUsersManager.hasUser(user.id as UserId))
    });
  }

  // * a batch as the feed takes it: its peers and messages saved, its items as entries
  private takeForYouBatch(result: FeedForYouFeed, restored?: boolean, seenBefore?: number, outdone?: Set<FullMid>): NewsForYouBatch {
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
      // * one the client leaves all of out keeps its place: the posts after it keep their ranks
      entries.push({messages: this.saveMessages(raw, dates, restored, seenBefore, outdone)});
    });

    return {entries, recommendationId: result.recommendation_id, given, dates};
  }

  // * a channel's post as the app knows it, from what the server gave
  private getChannelMessageId(message: Message) {
    if(message?._ !== 'message' || message.peer_id?._ !== 'peerChannel') {
      return;
    }

    const channelId = message.peer_id.channel_id;
    return {peerId: channelId.toPeerId(true), mid: this.appMessagesIdsManager.generateMessageId(message.id, channelId)};
  }

  // * as a chat's history is saved (`saveApiResult`): what a channel's cutoff hides, or an update deleted meanwhile (the
  // * request on its way), is left out; a post kept already in a newer edit (an update meanwhile) stays as it is
  // * Positions are the server's, by its clock, and so are the posts' dates in them (`dates`, by full mid): saving puts a
  // * message's date on this device's, whose offset may change between two pages. The tab compares positions by them
  // * `keepCached`: copies of this device's (For you kept), which never take the place of one cached — its reactions,
  // * views and file reference are newer, whatever its edit date says
  // * `seenBefore`: a copy cached that an edit told since the answer was asked brought stays where the answer's is not
  // * newer: of the same second, the edit told is the later word
  // * `outdone`: what is given as that later word, not as the answer has it (`markOutdone`)
  private saveMessages(messages: Message[], dates: Record<string, number>, keepCached?: boolean, seenBefore?: number, outdone?: Set<FullMid>) {
    // * the server's dates of the answer's copies, by its clock: an edit told may be on this device's already
    messages.forEach((message) => {
      const id = this.getChannelMessageId(message);
      if(id) dates[makeFullMid(id.peerId, id.mid)] = (message as Message.message).date;
    });

    // * one edited since the answer was asked, and not cached (the edit went nowhere else): saved as that edit gave it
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

    // * The copy a post had cached, which saving puts another in place of: the views shown already (a chat's bubble, a
    // * card) are told as the chat's own count is (`messages_views`), the answer's copy having them. And one saved as
    // * another edit — seen first here: For you's channels, not joined, send none — lets go of what an edit's update
    // * does (`takeMessageEditedAnew`: its translation, its full rich content…), as saved both (emoji fixed, entities
    // * moved along)
    const cachedBefore = new Map<Message, Message.message>();
    available.forEach((message) => {
      const id = !kept.has(message) && this.getChannelMessageId(message);
      const cached = id && this.appMessagesManager.getMessageByPeer(id.peerId, id.mid) as Message.message;
      if(cached?._ === 'message') cachedBefore.set(message, cached);
    });
    const said = (copy: Message.message) => JSON.stringify([copy.message, copy.entities ?? [], copy.edit_date]);
    const saidBefore = new Map([...cachedBefore].map(([message, cached]) => [message, said(cached)]));
    // * and a rich message's blocks, which an edit of the same second may change alone: compared as an edit's update
    // * compares them (`releaseEditedMessageRichMedia`), the cached ones taken before the saving
    const richBefore = new Map([...cachedBefore].map(([message, cached]) => [message, cached.rich_message]));
    const saved = this.appMessagesManager.saveMessages(available.filter((message) => !kept.has(message)));
    const viewed: {peerId: PeerId, mid: number, views: number}[] = [];
    let idx = 0;
    const posts = available.map((message) => {
      if(kept.has(message)) return kept.get(message);
      const post = saved[idx++] as Message.message;
      const cached = cachedBefore.get(message);
      if(post?._ !== 'message' || !cached) return post;
      if(cached.views !== undefined && (post.views ?? 0) > cached.views) {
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

  /**
   * A batch of For you, newest first. Every `refresh` is a batch the server hands out once, put above what was read;
   * without it, the batch goes on below. A query searches For you instead: one page.
   */
  public async getForYou(options: {limit: number, refresh?: boolean, query?: string}): Promise<NewsForYouBatch> {
    // * kept as the user who asked for it: the slot may have another one by the answer
    const userId = this.rootScope.myId;
    const batch = await this.whileAsking((seenBefore) => this.apiManager.invokeApiSingleProcess({
      method: 'feed.getForYou',
      params: {
        limit: options.limit,
        refresh: options.refresh || undefined,
        query: options.query || undefined
      },
      processResult: (result) => {
        if(options.query) return this.takeForYouBatch(result, false, seenBefore);
        // * kept for this device as it came — not a search's; a post whose saving keeps a newer edit than the server's
        // * copy (one that came meanwhile) is marked, to be asked about again before it is shown
        const copy = structuredClone(result);
        if(this.rootScope.myId === userId) this.keepForYouBatch(copy, !!options.refresh, userId);
        const outdone = new Set<FullMid>();
        const batch = this.takeForYouBatch(result, false, seenBefore, outdone);
        this.markOutdone(this.getForYouMessages(copy), batch.entries.flatMap((entry) => 'messages' in entry ? entry.messages : []), outdone);
        return batch;
      }
    }));
    if(options.query) return batch;

    // * a post said Not Interested on this device, or one joining a card that was (an album's part coming later), is not
    // * shown on its own: its card's dismissal is not known to the feed after a restart
    // * They are told (`ofDismissed`): a feed that holds the card dismissed (said so while it was open) joins them to it,
    // * and an Undo shows it whole; another (after a restart, another tab's) shows no card of them
    const dismissed = (await this.readForYou()).dismissed;
    if(!dismissed?.length) return batch;
    const given = new Set(batch.given);
    return {...batch, ofDismissed: dismissed.filter((fullMid) => given.has(fullMid))};
  }

  /**
   * A page of Added, newest first, from `offsetPosition` down (from the newest without one) — from `addOffset` posts
   * past it (a negative one: above it), or around the read mark (`offsetToMaxRead`). `minPosition` is where the next
   * page starts; `readPosition` the read mark, which the server keeps across devices.
   */
  public getAddedFeed(options: {limit: number, offsetPosition?: NewsFeedPosition, addOffset?: number, offsetToMaxRead?: boolean, fresh?: boolean}) {
    return this.whileAsking((seenBefore) => this.apiManager.invokeApiSingleProcess({
      // * a read anew asks anew: the same request on its way may hold what was before the change it is read for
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
        // * The page goes on from where the server says, or from its last post, whether or not that is left out; how
        // * many it gave says whether it has ended. Read before the messages are saved, which puts their dates on
        // * this device's clock
        const positionOf = (message: Message): NewsFeedPosition => message?._ === 'message' ?
          {_: 'feedPosition', date: message.date, peer: message.peer_id, id: message.id} :
          undefined;
        const lastPosition = positionOf(result.messages[result.messages.length - 1]);
        // * and where it starts above: its newest post, left out or not — the page above goes on from there, though
        // * every post of this one was left out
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
   * A channel's posts as the server has them now, asked for anew (its history read anew): those there, and those it
   * says are not (an empty message for its id) — by its own answer, not a copy kept here. A read that fails rejects:
   * nothing is known of them
   */
  public async reloadPosts(peerId: PeerId, mids: number[]): Promise<{posts: Message.message[], gone: number[]}> {
    // * at most a hundred to a request (the server takes no more): what each answers is taken, what fails is not known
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
      // * Every time anew, and each its own answer (one asked for before may hold what was before the change it is asked
      // * again for), taken as it comes. In whatever order the answers come, none takes back what another gave: a post
      // * gone stays gone (a channel's post deleted never comes back: `goneMeanwhile`), a copy is saved over none of a
      // * later edit (`saveMessages`), and a reading that fails changes nothing
      options: {cacheKey: 'reread' + ++this.rereadsCount},
      method: 'channels.getMessages',
      params: {
        channel: this.appChatsManager.getChannelInput(channelId),
        id: mids.map((mid) => ({_: 'inputMessageID' as const, id: getServerMessageId(mid)}))
      },
      processResult: (result) => {
        if(result._ === 'messages.messagesNotModified') {
          return {posts: [] as Message.message[], gone: [] as number[]};
        }

        this.appPeersManager.saveApiPeers(result);
        // * whatever was told of it before: nothing comes after a deletion
        const gone = result.messages.filter((message): message is Message.messageEmpty => message._ === 'messageEmpty')
        .map((message) => this.appMessagesIdsManager.generateMessageId(message.id, channelId));
        const posts = this.takeAnswered(result.messages.filter((message) => message._ !== 'messageEmpty'), seenBefore);
        this.takeGone(peerId, gone);
        // * what it says goes to every feed of every tab (`news_posts_reread`), not only to the one that asked
        const answer = {posts, gone};
        if(posts.length || gone.length) this.rootScope.dispatchEvent('news_posts_reread', {peerId, ...answer});
        return answer;
      },
      // * a channel private now is forbidden, as its history read would make it: out of what is kept of News and of
      // * every feed (`chat_update`); any other failure leaves its posts as they are
      processError: (error) => {
        if(error.type === 'CHANNEL_PRIVATE') this.appChatsManager.forbidChannel(channelId);
        throw error;
      }
    }));
  }

  // * A reading's posts as it gave them, saved as the later of its copy and an edit told meanwhile (`saveMessages`, cached
  // * or not). What is kept of For you takes them as they are now (a copy, taken before they are saved) — where the edit's
  // * is kept, marked to be asked about again
  private takeAnswered(messages: Message[], seenBefore: number) {
    const copies = structuredClone(messages);
    const outdone = new Set<FullMid>();
    const saved = this.saveMessages(messages, {}, false, seenBefore, outdone);
    this.replaceForYouMessages(this.markOutdone(copies, saved, outdone));
    // * and told as an edit is to what else is on its way meanwhile (a page, a batch): its copy of the same second is not
    // * taken over this one (`editsSeen`, `editsTold`: the server's copy as it came)
    copies.forEach((copy) => {
      const fullMid = this.getForYouFullMid(copy);
      if(fullMid && !outdone.has(fullMid)) this.tellEdit(fullMid, copy);
    });
    return saved;
  }

  // * posts a reading found are not there: out of what is kept of For you, and of any answer on its way meanwhile
  private takeGone(peerId: PeerId, gone: number[]) {
    if(!gone.length) return;
    this.dropForYouMessages(peerId, new Set(gone));
    gone.forEach((mid) => this.goneMeanwhile.add(makeFullMid(peerId, mid)));
  }

  /** Added is read up to this post (its position by the server's clock). */
  public readAddedFeed(position: NewsFeedPosition) {
    return this.apiManager.invokeApi('feed.readFeed', {
      filter_id: ADDED_FILTER_ID,
      max_position: position
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
    });
  }

  /** The topics For you may lean to, and those picked. */
  public getInterests(): Promise<NewsInterests> {
    // * picks saved while it was on its way are newer than what it says was picked; it is read once, for every caller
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

  /** The channels hidden from News: kept with the account's peers, which the settings name them by after a reload. */
  public keepHiddenChannels(peerIds: PeerId[]) {
    this.peersStorage.requestPeersForKey(peerIds, 'newsHidden');
  }

  /**
   * The channels of the posts a tab's feeds hold (`tab`: each tab's its own, which another tab's do not let go of): kept
   * with the account's peers — a gap in the updates too long to be told clears the chats no one holds, and their posts
   * are asked about again then, by their channels' inputs
   */
  public keepFeedChannels(peerIds: PeerId[], tab: number) {
    this.peersStorage.requestPeersForKey(peerIds, `news_${tab}`);
  }

  /** More posts like this one in For you (`like`), or fewer. */
  /** About the post's first part; `parts`, the full mids of all the card's, which Not Interested leaves out of For you. */
  public votePost(peerId: PeerId, mid: number, like: boolean, parts: FullMid[] = [makeFullMid(peerId, mid)]) {
    // * the user who voted: the slot may have another one by the answer, whose For you it says nothing of
    const userId = this.rootScope.myId;
    return this.apiManager.invokeApi(like ? 'feed.likePost' : 'feed.dislikePost', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: getServerMessageId(mid)
    }).then((taken) => {
      // * Not Interested taken: what is kept of For you does not show the card again; Interesting (an Undo of it) takes
      // * that back
      if(taken && this.rootScope.myId === userId) this.setForYouDismissed(parts, !like);
      return taken;
    });
  }

  /** Not Interested of a post gone since (nothing to take back on the server): what is kept of For you shows its card's parts again. */
  public forgetDismissal(parts: FullMid[]) {
    this.setForYouDismissed(parts, false);
    return true;
  }

  /** The ads of a feed, saved as a chat's are: none for a Premium account that hid them, as a chat has none then. */
  public getSponsoredMessages(forYou: boolean): Promise<MessagesSponsoredMessages> {
    if(this.appMessagesManager.isSponsoredHidden()) {
      return Promise.resolve({_: 'messages.sponsoredMessagesEmpty'});
    }

    return this.apiManager.invokeApi('feed.getSponsoredMessages', {for_you: forYou || undefined})
    .then((result) => this.appMessagesManager.saveSponsoredMessages(result));
  }

  /**
   * What was done with a post of News, for its recommendations: sent with others a second later, a hundred at most at a
   * time, and kept on this device till the server has taken it (`sendEvents`). The same event twice is told apart by the
   * server by its `random_id`, which this gives back.
   * `held`: an action going on (a link opened, the media viewer) — sent as `releaseEvent` ends it, with how long it took;
   * untimed where the tab goes before, and as lasting an hour where it goes on that long.
   */
  public reportEvent(event: NewsFeedEvent, held?: boolean) {
    // * the user's own: those of a user before them are let go first (`readEvents`)
    if(this.rootScope.myId) this.readEvents();
    const {peerId, mid, ...rest} = event;
    const pending: PendingNewsEvent = {
      event: {
        _: 'inputFeedEvent',
        ...rest,
        peer: this.appPeersManager.getInputPeerById(peerId),
        msg_id: getServerMessageId(mid),
        event_time: this.timeManager.getServerTime(),
        random_id: randomLong()
      },
      at: Date.now(),
      held: held || undefined
    };
    this.events.push(pending);
    this.changeEvents();
    this.scheduleEvents(EVENTS_DELAY);
    return pending.event.random_id;
  }

  /** A held event's action is over: it is sent, with how long it took (untimed without it). */
  public releaseEvent(randomId: string | number, durationMs?: number) {
    const pending = this.events.find((pending) => pending.held && pending.event.random_id === randomId);
    if(!pending) return;
    this.endHold(pending, Date.now(), durationMs);
    this.changeEvents();
    this.scheduleEvents(EVENTS_DELAY);
  }

  // * a held event's action is over: it counts from `at`, with how long it took where that is known
  private endHold(pending: PendingNewsEvent, at: number, durationMs?: number) {
    pending.held = undefined;
    pending.at = at;
    if(durationMs !== undefined) pending.event.duration_ms = Math.round(durationMs);
  }

  // * The events kept for the user signed in, read once, before any is sent or kept: those a tab told before it went come
  // * first. One held then was never ended: it goes untimed. Another user's are left as they are (the slot may have
  // * changed hands, as For you's)
  private readEvents() {
    const userId = this.rootScope.myId;
    if(this.eventsUser === userId) {
      return this.eventsRead;
    }

    // * Those of the user before (the slot changed hands under these managers) are theirs: kept under their key as they
    // * changed, they are never sent or kept as this one's
    this.events = [];
    this.eventsUser = userId;
    return this.eventsRead = this.getForYouStorage().get(getEventsKey(userId)).then((kept) => {
      const events = (kept as KeptNewsEvents)?.userId === userId && (kept as KeptNewsEvents).events;
      if(!Array.isArray(events) || this.eventsUser !== userId) return;
      const told = new Set(this.events.map((pending) => pending.event.random_id));
      const taken = events.filter((pending) => pending?.event && !told.has(pending.event.random_id)).map((pending): PendingNewsEvent => ({...pending, held: undefined}));
      this.events.unshift(...taken);
    }, noop);
  }

  // * kept as they are now, once those of the tab before are in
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

  // * A held event an hour old is over: sent as lasting an hour. The next one's hour is waited for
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
   * The events not held, the oldest first, as the iOS client sends them: taken, or refused for good (`ACCESS_DENIED`),
   * they go; one refused (any other error of the request's own) halves the batch until the event refused is alone,
   * which goes after its third refusal; one the server said nothing about is sent again later, the longer the more such
   * sends in a row; a flood wait is waited out. None an hour old is sent. Each try is this one's, not the request's own
   * (no flood wait or failure of the server's is waited out under it): the next is a batch made anew, of the events
   * still young enough
   */
  private sendEvents = async() => {
    this.eventsTimeout = undefined;
    if(this.eventsSending || !this.rootScope.myId) return;
    this.eventsSending = true;
    const userId = this.rootScope.myId;
    // * The slot changed hands meanwhile (as they were read, or sent): what was read or sent is the user before's —
    // * kept under their key, sent again by their next tab, which the server tells apart by `random_id` — and the next
    // * user's are sent once read (`readEvents` lets the others go)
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
    const count = this.events.length;
    this.events = this.events.filter((pending) => pending.held || now - pending.at < EVENTS_MAX_AGE);
    if(this.events.length !== count) this.changeEvents();
    const batch = this.events.filter((pending) => !pending.held).slice(0, this.eventsBatchLimit);
    if(!batch.length) {
      this.eventsSending = false;
      return;
    }

    let failed = false, error: ApiError;
    try {
      await this.apiManager.invokeApi('messages.reportFeedEvents', {events: batch.map((pending) => pending.event)}, {floodMaxTimeout: 0, noRetry: true});
    } catch(err) {
      failed = true;
      error = err as ApiError;
    }

    if(handedOn()) return;
    let retryIn: number;
    const floodWait = getFloodWaitTime(error);
    if(!failed || error?.type === 'ACCESS_DENIED') {
      this.dropEvents(batch);
    } else if(floodWait.hasWaitTime) {
      retryIn = Math.max(floodWait.waitTime * 1000, EVENTS_RETRY_DELAY);
    } else if(error?.code >= 400 && error.code < 500) {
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
    // * a hold that ran out while this was sent ends now: its timer found a send under way
    this.endHolds(Date.now());
    if(this.events.some((pending) => !pending.held)) this.scheduleEvents(0);
  };

  // * taken or given up: those sent go, and the next batch is a whole one again
  private dropEvents(sent: PendingNewsEvent[]) {
    const ids = new Set(sent.map((pending) => pending.event.random_id));
    this.events = this.events.filter((pending) => !ids.has(pending.event.random_id));
    this.eventsBatchLimit = EVENTS_BATCH;
    this.changeEvents();
  }
}
