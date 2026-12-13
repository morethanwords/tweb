import {Accessor, batch, createSignal} from 'solid-js';
import {hasNewsBubbleMedia} from '@components/news/bubbleHost';
import getNewsAlbumKey from '@appManagers/utils/messages/getNewsAlbumKey';
import groupNewsItems, {NewsGrouping} from '@appManagers/utils/news/groupNewsItems';
import type {Message, MessageMedia, SponsoredMessage} from '@layer';
import type {AppManagers} from '@lib/managers';
import type {MyPhoto} from '@appManagers/appPhotosManager';
import type {MyDocument} from '@appManagers/appDocsManager';
import type AppNewsManager from '@appManagers/appNewsManager';
import type {NewsFeedPosition, NewsForYouBatch} from '@appManagers/appNewsManager';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {getMessageMediaOrRich} from '@appManagers/utils/richMessage/getRichMessageMedia';
import isMessageRestricted, {isMessageSensitive} from '@appManagers/utils/messages/isMessageRestricted';
import isNewsChannelRestricted from '@components/news/restriction';
import apiManagerProxy from '@lib/apiManagerProxy';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import bytesToHex from '@helpers/bytes/bytesToHex';
import withTimeout from '@helpers/schedulers/withTimeout';
import debounce from '@helpers/schedulers/debounce';
import filterUnique from '@helpers/array/filterUnique';
import isSameArray from '@helpers/array/isSameArray';
import mapDeleteWhere from '@helpers/mapDeleteWhere';
import partition from '@helpers/array/partition';
import noop from '@helpers/noop';
import bindManagersToAccount from '@lib/accounts/bindManagersToAccount';
import {getManagersSession} from '@lib/accounts/getCurrentAccount';

/**
 * The news feeds, as the server keeps them (`appNewsManager`), as the official clients read them:
 *
 * - **For you** is a batch of recommended posts at a time, in the server's order: the first of 100, then 40 more as the
 *   end comes near. A refresh takes a batch of 100 the server hands out once and puts it above what was read; a batch
 *   that brings nothing new is the end. Where the server asks about the interests, among the posts, it says so.
 * - **Added** is the posts of the channels joined, newest first, paged down from where the last page ended, with a
 *   read mark the server keeps across devices. A refresh reads the newest page again: what it has above the top goes
 *   on top, unless it is a whole page of nothing that is shown, a gap to the newest, which the feed is read anew for.
 * - **Search** is one page of what the server finds in For you.
 *
 * Each of them has the ads it was given for it (`ads`, none for a search).
 */

/** One card: an album is one post, its text from the part that has it and its cover from the first part. */
export type NewsPost = {
  key: string,
  message: Message.message,
  media?: Message.message,
  /** every part, as the server gave them: what a vote or an event is about is the first */
  parts: Message.message[],
  /**
   * For you's and a search's: the batch it came in — the server's recommendation, where it named one (`id`), and the
   * feed's own count of its batches (`batch`), which keeps their order where it did not — and its place there (from 1)
   */
  recommendation?: {id?: string | number, rank: number, batch: number}
};

/** An ad among the posts: a sponsored message the feed was given. */
export type NewsAd = {
  key: string,
  ad: SponsoredMessage.sponsoredMessage,
  /** the channel it was given for, where it was a channel's */
  peerId?: PeerId
};

export type NewsItem = NewsPost | NewsAd;

/** A channel's posts asked about again (`appNewsManager.reloadPosts`): those there, and the ids of those gone. */
type NewsReread = Awaited<ReturnType<AppNewsManager['reloadPosts']>>;

/** For you — the posts Telegram recommends — or Added, the posts of the channels joined. */
export type NewsTab = 'forYou' | 'added';

/** Where the ads of a feed go: the first after `first` posts, then one every `between` posts (none: only one). */
export type NewsAdRule = {first: number, between?: number};

export const isNewsAd = (item: NewsItem): item is NewsAd => 'ad' in item;

/** How much of an ad is in sight for it to be seen. */
export const NEWS_AD_SHOWN_RATIO = .5;

/** An ad's key among the posts: by the ad, so an answer given again has it the same. */
export const getNewsAdKey = (ad: SponsoredMessage.sponsoredMessage) => 'ad_' + bytesToHex(ad.random_id);

export type NewsFeed = {
  tab: NewsTab,
  /** a search's: For you's, whichever tab it is typed in */
  query: string,
  posts: Accessor<NewsPost[]>,
  /** For you: the interests are asked about after this post — at the top for `null` — or nowhere while undefined */
  interestsAfter: Accessor<string | null | undefined>,
  loading: Accessor<boolean>,
  refreshing: Accessor<boolean>,
  isEnd: Accessor<boolean>,
  /** the last page did not load: asked again only by a press */
  failed: Accessor<boolean>,
  /** Added: the newest post read */
  readPosition: Accessor<NewsFeedPosition | undefined>,
  /** Added: whether a post is past the read mark, by the feed's own server dates */
  isUnread: (post: NewsPost) => boolean,
  /**
   * Added: the post it opens at, as on iOS — the oldest unread of the posts its first page brought around its read mark,
   * while that page is its first: none once it is read anew (`reload`), nor once none of them is unread
   */
  readAnchor: Accessor<string | undefined>,
  /** Added: the newest page is far above the top, beyond what a refresh brings in */
  hasNewer: Accessor<boolean>,
  ads: Accessor<NewsAd[]>,
  adRule: Accessor<NewsAdRule | undefined>,
  /** a read anew of the feed: what its ads were placed by before goes with it */
  adsVersion: Accessor<number>,
  /** the next page; none after one that did not load, until `retry` */
  loadMore: () => Promise<void>,
  retry: () => Promise<void>,
  /** the newest posts, put above what is shown; how many came */
  refresh: () => Promise<number>,
  /** Added: the posts over its top, as it is read on up from its read mark (`hasNewer`) */
  loadNewer: () => Promise<number>,
  /** Added: the feed read anew from its newest post, as a gap to it is closed */
  reload: () => Promise<void>,
  /** messages deleted: their posts go, an album shown with what is left of it, and they stay out of what comes after */
  removeMessages: (peerId: PeerId, mids: ReadonlySet<number>) => void,
  /** a message edited: the post it is part of shown as it is now, or gone, restricted since */
  editMessage: (message: Message.message) => void,
  /**
   * A channel's history read anew (`history_reload`: its edits and deletions since are not told one by one): its posts
   * shown are asked about again, and shown as they are now or go — again once the pages on their way are in
   */
  /**
   * `late`: an answer to a reading asked before (For you kept, its posts edited since), which a later one goes over;
   * `since`: the edits it is against, those told since it was given (one given while pages were on their way)
   */
  revalidate: (peerId: PeerId, shared?: Promise<NewsReread>, late?: boolean, since?: number) => Promise<void>,
  /** the ids of a channel's posts it shows and holds out, which `revalidate` asks about */
  channelMids: (peerId: PeerId) => number[],
  /** the channels of the posts it shows and holds out */
  channels: () => PeerId[],
  /** Added: a channel come into it since, whose posts are all through it: its next refresh reads it anew */
  invalidate: () => void,
  /**
   * A channel whose posts the feed no longer shows (`gone`) — restricted since, or Added's left — has them out of it,
   * those on their way too; one that is not any more comes back with what the feed brings next
   */
  setChannelGone: (peerId: PeerId, gone: boolean) => void,
  /** For you: the recommendation a post came in first (its batch's, its item's rank), which an event about it names */
  recommendationOf: (part: Message.message) => NewsPost['recommendation'] | undefined,
  /** A channel's history cut off up to a post: its posts up to there go — shown, held, or on their way */
  cutOff: (peerId: PeerId, availableMinMid: number) => void,
  /**
   * What the account may see changed (a restriction reason it ignores, sensitive content it can turn on): every card
   * made again — one that cannot be now taken out, as an edit restricting it would, one taken out put back where it can
   * be — and the pages on their way once they are in
   */
  recheck: () => void,
  /** Added: read up to this post, here and on the server */
  markRead: (post: NewsPost) => void,
  /** Added: read up to its newest post known, here and on the server */
  markAllRead: () => void,
  /** Added: the read mark the server moved (`news_feed_read`) */
  onRead: (position: NewsFeedPosition) => void,
  /** an ad reported or hidden: out of the feed, and out of what it is given again */
  removeAd: (key: string) => void,
  /** ads turned off by a Premium account (`sponsored_messages_toggle`): every one goes at once; turned on, asked for */
  toggleAds: (enabled: boolean) => void,
  /** For you: its first posts are what this device kept of it, not the server's answer (`getForYouSnapshot`) */
  restored: Accessor<boolean>,
  destroy: () => void
};

/** What a page waits for before it is shown (`prepare`): its translations, at most this long. */
const PREPARE_TIMEOUT = 1500;
const FOR_YOU_FIRST = 100;
const FOR_YOU_MORE = 40;
const FOR_YOU_REFRESH = 100;
const SEARCH_LIMIT = 50;
const ADDED_PAGE = 40;
/** Added's first page, around its read mark: larger, so it opens with plenty to scroll either way (the iOS client's). */
const ADDED_FIRST = 100;
/** Added's read mark goes to the server once it has stood this long. */
const READ_DELAY = 500;

/**
 * What a card's cover is drawn from: a photo, a video's frame (a GIF's, a round one's), or the photo of a link's preview.
 * A video is what the app's documents say is one (`type`), not what its file is: a video sent as a file is a file, as in
 * a chat — none of it plays, nor loads, by itself.
 */
export function getNewsCover(media: MessageMedia): {photo?: MyPhoto, video?: MyDocument} {
  if(media?._ === 'messageMediaPhoto' && media.photo?._ === 'photo') {
    return {photo: media.photo as MyPhoto};
  }

  const document = media?._ === 'messageMediaDocument' && media.document?._ === 'document' && media.document as MyDocument;
  if(document && (document.type === 'video' || document.type === 'gif' || document.type === 'round')) {
    return {video: document};
  }

  if(media?._ === 'messageMediaWebPage' && media.webpage?._ === 'webPage' && media.webpage.photo?._ === 'photo') {
    return {photo: media.webpage.photo as MyPhoto};
  }

  return {};
}

/** Whether there is a picture to draw of this media. */
export const isNewsCoverMedia = (media: MessageMedia) => {
  const cover = getNewsCover(media);
  return !!(cover.photo || cover.video);
};

// * a rich message's picture is in its blocks, not in its media
const hasCover = (message: Message.message) => isNewsCoverMedia(getMessageMediaOrRich(message));
const hasText = (message: Message.message) => !!message.message?.trim() || !!message.rich_message?.blocks?.length;

/**
 * A part as its card draws its picture, which is what the media viewer opens of it too: a link preview's photo (the
 * viewer would take the preview's document first), a rich message's picture (it has no media of its own).
 */
function asCover(part: Message.message): Message.message {
  const media = getMessageMediaOrRich(part);
  if(media?._ === 'messageMediaWebPage') {
    return {...part, media: {_: 'messageMediaPhoto', pFlags: {}, photo: getNewsCover(media).photo}};
  }

  return media === part.media ? part : {...part, media};
}

/** A post's key in the feed: an album's is its group's, so it is one card whichever of its parts is at hand. */
const getNewsMessageAlbum = (message: Message.message) => message.grouped_id ? getNewsAlbumKey(message.peerId, message.grouped_id) : undefined;
export const getNewsPostKey = (message: Message.message) => getNewsMessageAlbum(message) ?? makeFullMid(message);

/** The server's dates of posts, by full mid (`appNewsManager` gives them with each answer), which Added keeps. */
type NewsServerDates = ReadonlyMap<string, number>;

/**
 * Where a message stands in Added: by the server's clock, as the positions it gives are — by its date there (`dates`),
 * not the message's own, on this device's clock, whose offset may change between two pages
 */
export function getFeedPosition(message: Message.message, dates?: NewsServerDates): NewsFeedPosition {
  return {
    _: 'feedPosition',
    date: dates?.get(makeFullMid(message)) ?? message.date,
    peer: {_: 'peerChannel', channel_id: message.peerId.toChatId()},
    id: getServerMessageId(message.mid)
  };
}

/** The order of Added: by date, then by the channel, then by the post. */
export function compareFeedPositions(a: NewsFeedPosition, b: NewsFeedPosition) {
  return (a.date - b.date) || (Math.abs(+getPeerId(a.peer)) - Math.abs(+getPeerId(b.peer))) || (a.id - b.id);
}

// * the later of two places in Added, either of which may be unknown
const laterPosition = (a: NewsFeedPosition | undefined, b: NewsFeedPosition | undefined) => !a || (b && compareFeedPositions(b, a) > 0) ? b : a;

/**
 * A part of a post shown, as the server gives it now, changed: edited since, or restricted or marked sensitive (or not)
 * since in the same edit. A copy older than the one shown (an answer that left before an edit came) is no change.
 */
// * what a post shows: its text and how it is drawn, a rich message's blocks, and its picture, covered or not
const coverId = (message: Message.message) => {
  const cover = getNewsCover(getMessageMediaOrRich(message));
  return (cover.photo || cover.video)?.id;
};
// * its picture under a spoiler: drawn covered
const hasSpoiler = (message: Message.message) => !!(getMessageMediaOrRich(message) as MessageMedia.messageMediaPhoto)?.pFlags?.spoiler;
// * what its expanded post's bubble draws besides: its media of another kind, another file or poll, a link's preview
// * loaded since (its hash says what it shows), paid media bought since (no more a preview)
const mediaKey = (message: Message.message) => {
  const media = getMessageMediaOrRich(message);
  switch(media?._) {
    case 'messageMediaDocument': return media._ + ' ' + media.document?.id;
    case 'messageMediaPoll': return media._ + ' ' + media.poll?.id;
    case 'messageMediaWebPage': return media._ + ' ' + media.webpage?._ + ' ' + (media.webpage?._ === 'webPage' ? media.webpage.hash : '');
    case 'messageMediaPaidMedia': return media._ + ' ' + media.extended_media?.map((item) => item._).join();
    default: return media?._;
  }
};
// * and its buttons, which its expanded post draws
const isContentChanged = (shown: Message.message, now: Message.message) => {
  return shown.message !== now.message ||
    JSON.stringify(shown.entities ?? []) !== JSON.stringify(now.entities ?? []) ||
    ((!!shown.rich_message || !!now.rich_message) && JSON.stringify(shown.rich_message) !== JSON.stringify(now.rich_message)) ||
    ((!!shown.reply_markup || !!now.reply_markup) && JSON.stringify(shown.reply_markup) !== JSON.stringify(now.reply_markup)) ||
    coverId(shown) !== coverId(now) ||
    mediaKey(shown) !== mediaKey(now) ||
    hasSpoiler(shown) !== hasSpoiler(now);
};

const isPartChanged = (shown: Message.message, now: Message.message) => {
  const shownEdit = shown.edit_date || 0, nowEdit = now.edit_date || 0;
  return nowEdit > shownEdit || (nowEdit === shownEdit && (
    isMessageRestricted(shown) !== isMessageRestricted(now) ||
    // * marked sensitive (or not) since: its media's cover changes
    isMessageSensitive(shown) !== isMessageSensitive(now) ||
    // * edited twice in one second, the second edit's push missed: one edit date, two contents
    isContentChanged(shown, now)
  ));
};

// * Whether a copy given is the later word of a part held: one of a later edit — but where no edit was told since it was
// * asked for (`toldSince`), one of the same edit that shows something else too (`isPartChanged`). An older copy given
// * again (a page, a batch, a reading) takes no edit back
const isLaterWord = (held: Message.message, given: Message.message, toldSince?: boolean) => toldSince ?
  (given.edit_date || 0) > (held.edit_date || 0) :
  isPartChanged(held, given);

// * an album's is its newest part's
const groupPosition = (parts: Message.message[], dates?: NewsServerDates) => getFeedPosition(parts.reduce((a, b) => b.mid > a.mid ? b : a), dates);
const postPosition = (post: NewsPost, dates?: NewsServerDates) => groupPosition(post.parts, dates);

// * What keeps a card of these parts out whatever they show: a part restricted where the app is, or its channel's, as
// * its chat is closed (`isNewsChannelRestricted`: sensitive content is a cover over the media, `NewsMediaBox`, but
// * where the account cannot turn its filter off; one known as forbidden — a post kept on this device — is as gone).
// * Asked anew each time: what the account may see changes (`recheck`)
const isWithheld = (parts: Message.message[]) => parts.some(isMessageRestricted) ||
  parts.some((part) => isNewsChannelRestricted(apiManagerProxy.getChat(part.peerId.toChatId())));

/**
 * An album's parts, or a single post, as one card — of its words, its pictures or what its channel's bubble draws (a
 * poll, a file, a voice message: `hasNewsBubbleMedia`) — none for what a chat would not show either, a post restricted
 * where the app is.
 */
export function makeNewsPost(parts: Message.message[], recommendation?: NewsPost['recommendation']): NewsPost | undefined {
  const head = parts[0];
  const message = parts.find(hasText) ?? parts.find(hasNewsBubbleMedia) ?? head;
  const media = parts.find(hasCover);
  if((!hasText(message) && !media && !hasNewsBubbleMedia(message)) || isWithheld(parts)) {
    return;
  }

  // * an album laid out as it was sent, whatever order its parts came in
  const album = parts.filter(hasCover).sort((a, b) => a.mid - b.mid).map(asCover);
  return {
    key: getNewsPostKey(head),
    message,
    media: album[0],
    parts,
    recommendation
  };
}

/**
 * The cards of the compact grid that are drawn: while more comes after them, its last row is drawn whole — what is over
 * goes in with the next page, after it, where nothing drawn moves — but for the row of `keep` (the card Added opens
 * at), which is drawn as it is.
 */
export function getNewsWholeRows<T extends {key: string}>(items: T[], across: number, keep?: string) {
  const over = items.length % across;
  if(!over || items.length <= over || (keep !== undefined && items.slice(-over).some((item) => item.key === keep))) {
    return items;
  }

  return items.slice(0, -over);
}

/**
 * What a feed holds — its source, which its cards are made of each time it changes (`cardsOf`): the posts it was given,
 * each as the later word of it (`copies`), in the groups they make (`groupNewsItems`). A group stands where it was
 * made: in For you by its batch, among the batches as they stand in the feed (`batchOrder`: a refresh's on top, the
 * next one's below), and by the rank of its item there; in Added by its newest part's place. A group whose card cannot
 * be shown now (a part restricted, nothing to draw) keeps its place, and its card is there once it can be — whatever
 * lets it (an edit, a deletion, a part a page brings, what the account may see), with nothing else to keep
 */
type NewsGroup = {
  /** its card's key, its first part's: kept for good (its dismissal, its place, what was drawn of it) */
  key: string,
  /** its parts' full mids, in the order they came */
  parts: string[],
  /** For you's: the batch and the item it was made in */
  recommendation?: NewsPost['recommendation']
};

type NewsModel = {
  groups: NewsGroup[],
  grouping: NewsGrouping<NewsGroup>,
  copies: Map<string, Message.message>,
  batchOrder: number[]
};

// * items by a key of theirs, each key's in the order they come
function collect<K, T>(items: T[], keyOf: (item: T) => K) {
  const byKey = new Map<K, T[]>();
  items.forEach((item) => {
    const key = keyOf(item), list = byKey.get(key);
    if(list) list.push(item);
    else byKey.set(key, [item]);
  });
  return byKey;
}

const emptyModel = (): NewsModel => ({groups: [], grouping: {byMessage: new Map(), byAlbum: new Map()}, copies: new Map(), batchOrder: []});

// * a copy to put a page in before it is shown (what it would show is prepared first): the model stays as it is
const cloneModel = (from: NewsModel): NewsModel => {
  const groups = new Map(from.groups.map((group) => [group, {...group, parts: [...group.parts]}]));
  const remap = (map: Map<string, NewsGroup>) => new Map([...map].map(([key, group]) => [key, groups.get(group)]));
  return {
    groups: [...groups.values()],
    grouping: {byMessage: remap(from.grouping.byMessage), byAlbum: remap(from.grouping.byAlbum)},
    copies: new Map(from.copies),
    batchOrder: [...from.batchOrder]
  };
};

// * the same batch and item: a group of a model and of its copy made in it are one
const isSameRecommendation = (a: NewsPost['recommendation'], b: NewsPost['recommendation']) => {
  return a === b || (!!a && !!b && a.id === b.id && a.rank === b.rank && a.batch === b.batch);
};

export function createNewsFeed(options: {
  managers: AppManagers,
  tab: NewsTab,
  query: string,
  /** what a page's posts need before the page is shown — their translations — waited for `PREPARE_TIMEOUT` at most */
  prepare?: (posts: NewsPost[], alive: () => boolean) => MaybePromise<void>,
  /**
   * posts are about to go in among those shown, above them maybe — on top, or at their place in the feed's order: what it
   * returns is called once they are there
   */
  beforePrepend?: () => (() => void) | void
}): NewsFeed {
  const {managers, tab, query, prepare} = options;
  // * the account the feed is of, for good: what was read in it reaches it though the tab has left it since (a switch)
  const accountManagers = bindManagersToAccount(managers, getManagersSession(managers).accountNumber);
  const isSearch = !!query;
  const isAdded = tab === 'added' && !isSearch;

  const [posts, setPosts] = createSignal<NewsPost[]>([]);
  const [interestsAfter, setInterestsAfter] = createSignal<string | null>();
  const [loading, setLoading] = createSignal(false);
  const [refreshing, setRefreshing] = createSignal(false);
  const [isEnd, setIsEnd] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const [readPosition, setReadPosition] = createSignal<NewsFeedPosition>();
  const [hasNewer, setHasNewer] = createSignal(false);
  const [ads, setAds] = createSignal<NewsAd[]>([]);
  const [adRule, setAdRule] = createSignal<NewsAdRule>();
  const [adsVersion, setAdsVersion] = createSignal(0);
  let destroyed = false;
  // * Added: where the next page starts
  let offsetPosition: NewsFeedPosition;

  // * Added's: the server's dates of its posts, which it places them by (`getFeedPosition`); let go with the feed
  const serverDates = new Map<string, number>();
  const rememberServerDates = (dates?: Record<string, number>) => {
    if(isAdded) for(const key in dates) serverDates.set(key, dates[key]);
  };
  // * a card's place is its for good (its parts, by the server's dates of its page): worked out once
  const places = new WeakMap<NewsPost, NewsFeedPosition>();
  const placeOf = (post: NewsPost) => {
    let place = places.get(post);
    if(!place) places.set(post, place = postPosition(post, serverDates));
    return place;
  };

  let model = emptyModel();
  // * The edits told (`editMessage`), counted while pages are on their way: a copy a page asked for before one was told
  // * does not take its place but where it is of a later edit. And the edits of posts the feed does not hold, which a
  // * page on its way may bring
  let tells = 0;
  const toldAt = new Map<string, number>();
  const editsMeanwhile = new Map<string, Message.message>();
  // * A post given, as the later word of it (`isLaterWord`): a copy older than the one held (an answer that left before an
  // * edit came) takes no edit back; against one told since the page was asked for (`askedAt`), it is taken only where it
  // * is of a later edit. A feed read anew (`anew`) takes its page's copies as they are — what else they say since (a fact
  // * check) included — but over an edit told since it was asked. Held where it goes (`into`, the model or the copy a
  // * page is prepared on): a post given twice is taken the same way both times, the second against the first; read
  // * anew, held by the feed it replaces
  const takeCopy = (into: NewsModel, given: Message.message, askedAt: number, anew?: boolean) => {
    const id = makeFullMid(given), toldSince = (toldAt.get(id) ?? 0) > askedAt;
    const held = (!anew || toldSince) && ((anew ? model : into).copies.get(id) ?? editsMeanwhile.get(id));
    return !held || isLaterWord(held, given, toldSince) ? given : held;
  };
  // * Posts given — a page's, a batch's items — put in a model: each into the group it is of, as the later word of it.
  // * `batch`: For you's, which a group made in it stands in, by its item's rank. One deleted or cut off while it was on
  // * its way (`isAlive`) is no part of any, but still says where its item goes, as what keeps For you on this device
  // * has it (it put the item there before). The groups it made or changed
  type NewsItemGiven = {messages: Message.message[], rank?: number};
  const putIn = (into: NewsModel, items: NewsItemGiven[], askedAt: number, batch?: {id: number, recommendationId: string | number}, anew?: boolean) => {
    const touched = new Set<NewsGroup>();
    let keys: Set<string>;
    groupNewsItems({
      items: items.map((item) => item.messages),
      grouping: into.grouping,
      keyOf: (message) => makeFullMid(message),
      albumOf: getNewsMessageAlbum,
      make: (index) => {
        const group: NewsGroup = {key: undefined, parts: [], recommendation: batch && {id: batch.recommendationId, rank: items[index].rank, batch: batch.id}};
        into.groups.push(group);
        return group;
      },
      add: (group, message) => {
        if(!isAlive(message)) return;
        if(group.key === undefined) {
          // * an album's key kept by a group it was in, whose other posts are left (its parts deleted since): this one's
          // * is its first post's
          const key = getNewsPostKey(message);
          keys ??= new Set(into.groups.map((other) => other.key));
          group.key = message.grouped_id && keys.has(key) ? makeFullMid(message) : key;
          keys.add(group.key);
        }

        group.parts.push(makeFullMid(message));
        touched.add(group);
      }
    });
    items.forEach((item) => item.messages.forEach((message) => {
      if(!isAlive(message)) return;
      const id = makeFullMid(message), copy = takeCopy(into, message, askedAt, anew), group = into.grouping.byMessage.get(id);
      if(group && into.copies.get(id) !== copy) touched.add(group);
      into.copies.set(id, copy);
    }));
    return touched;
  };
  // * a post out of the model, out of its every index — but, while pages are on their way (`kept`), where it is grouped:
  // * an item of theirs it is in goes there (`putIn`)
  const forget = (id: string, kept?: boolean) => {
    model.copies.delete(id);
    if(!kept) model.grouping.byMessage.delete(id);
  };
  // * the albums of the pages and batches on their way, while they are prepared (`prepareTake`)
  const albumsComing = new Map<string, number>();
  // * posts out of the feed: their groups go on without them, and so does what was made of them (`made`)
  const dropMessages = (ids: ReadonlySet<string>) => {
    if(![...ids].some((id) => model.copies.has(id))) return false;
    model.groups.forEach((group) => {
      if(!group.parts.some((id) => ids.has(id))) return;
      group.parts = group.parts.filter((id) => !ids.has(id));
      made.set(group.key, made.get(group.key)?.filter((card) => !card.parts.some((part) => ids.has(makeFullMid(part)))) ?? []);
    });
    ids.forEach((id) => forget(id, !!loads));
    return true;
  };
  // * What nothing is held of goes: an album none of whose parts the feed holds (a part given later makes a group where
  // * it comes, as what keeps For you on this device has it, `keepForYouBatch`) — but one a page on its way has a part of:
  // * that part goes where the album stood, as what keeps For you has it then too (it took the part in before) — and a
  // * group left with no part that nothing goes to: no album, no post deleted while pages are on their way (`forget`)
  const prune = () => {
    const {byAlbum} = model.grouping;
    if(byAlbum.size) {
      const held = new Set<string>();
      model.copies.forEach((message) => message.grouped_id && held.add(getNewsMessageAlbum(message)));
      mapDeleteWhere(byAlbum, (album) => !held.has(album) && !albumsComing.has(album));
    }

    if(model.groups.some((group) => !group.parts.length)) {
      const placed = new Set([...byAlbum.values(), ...model.grouping.byMessage.values()]);
      model.groups = model.groups.filter((group) => group.parts.length || placed.has(group));
    }
  };
  // * a channel's posts out of the feed: every group with one of them, its other posts too (a For you group may have
  // * posts of several channels), as one not shown
  const dropChannel = (peerId: PeerId) => {
    const gone = new Set(model.groups.filter((group) => group.parts.some((id) => model.copies.get(id)?.peerId === peerId)));
    if(!gone.size) return false;
    model.groups = model.groups.filter((group) => !gone.has(group));
    gone.forEach((group) => {
      group.parts.forEach((id) => forget(id));
      made.delete(group.key);
    });
    // * nothing routes to a group gone: a post deleted from it while a page was on its way, which still pointed there, too
    const {byAlbum, byMessage} = model.grouping;
    mapDeleteWhere(byAlbum, (album) => gone.has(byAlbum.get(album)));
    mapDeleteWhere(byMessage, (id) => gone.has(byMessage.get(id)));
    return true;
  };

  // * The cards made, a few for each key: a group's card is the same one while its parts are — what was prepared for it
  // * (its bubbles, its translation) is its still, made as its page was prepared. Those of the groups gone let go of as
  // * the pages on their way are in. Whether one is withheld is asked again as what the account may see changes
  // * (`recheck`), not each time the cards are made
  const made = new Map<string, NewsPost[]>();
  let rechecks = 0;
  const checked = new WeakMap<NewsPost, number>();
  const cardOf = (group: NewsGroup, parts: Message.message[]) => {
    const versions = made.get(group.key);
    let card = versions?.find((card) => isSameRecommendation(card.recommendation, group.recommendation) && isSameArray(card.parts, parts));
    if(card) {
      if(checked.get(card) !== rechecks && isWithheld(parts)) return;
    } else {
      card = makeNewsPost(parts, group.recommendation);
      if(!card) return;
      card.key = group.key;
      made.set(group.key, [card, ...versions ?? []].slice(0, 3));
    }

    checked.set(card, rechecks);
    return card;
  };
  // * a group's parts as they are now: Added's newest first, as its pages give them
  const partsOf = (group: NewsGroup, from: NewsModel) => {
    const parts = group.parts.map((id) => from.copies.get(id));
    if(isAdded) parts.sort((a, b) => b.mid - a.mid);
    return parts;
  };
  // * the cards of a model, in the feed's order: For you's by its batches and their items' ranks, Added's newest first,
  // * by the server's places
  const cardsOf = (from: NewsModel) => {
    let groups = from.groups;
    if(!isAdded) {
      const byBatch = collect(groups, (group) => group.recommendation.batch);
      groups = from.batchOrder.flatMap((at) => byBatch.get(at) ?? []);
    }

    const cards = groups.flatMap((group) => {
      const card = group.parts.length && cardOf(group, partsOf(group, from));
      return card ? [card] : [];
    });
    if(isAdded) {
      const places = new Map(cards.map((card) => [card, placeOf(card)]));
      cards.sort((a, b) => compareFeedPositions(places.get(b), places.get(a)));
    }

    return cards;
  };
  // * What a page or batch would show that is not shown now — cards new, and made anew (an album grown): of the groups it
  // * made or changed — is prepared first (`prepare`): on a copy of the model with it put in (`put`) — read anew (`anew`),
  // * the page alone. Its albums are held meanwhile (`prune`)
  const prepareTake = async(put: (into: NewsModel) => Set<NewsGroup>, messages: Message.message[], anew?: boolean) => {
    const draft = anew ? emptyModel() : cloneModel(model);
    const shown = new Set(posts());
    const coming = [...put(draft)].flatMap((group) => {
      const card = group.parts.length && cardOf(group, partsOf(group, draft));
      return card && !shown.has(card) ? [card] : [];
    });
    const albums = filterUnique(messages.map(getNewsMessageAlbum).filter(Boolean));
    albums.forEach((album) => albumsComing.set(album, (albumsComing.get(album) ?? 0) + 1));
    try {
      await waitPrepared(coming);
    } finally {
      albums.forEach((album) => {
        const count = albumsComing.get(album) - 1;
        if(count) albumsComing.set(album, count);
        else albumsComing.delete(album);
      });
    }
  };

  // * For you: where the server asks about the interests — after the items of a batch up to a rank (0: before them all) —
  // * among the cards as they stand; on top for `null`; nowhere while undefined. The first place it was asked stays
  let interestsSlot: {batch: number, rank: number} | null | undefined;
  const interestsOf = (cards: NewsPost[]): string | null | undefined => {
    if(isSearch || !interestsSlot) {
      return interestsSlot as null | undefined;
    }

    const order = new Map(model.batchOrder.map((at, idx) => [at, idx]));
    const slotAt = order.get(interestsSlot.batch);
    let after: string = null;
    for(const card of cards) {
      const at = order.get(card.recommendation.batch);
      if(at > slotAt || (at === slotAt && card.recommendation.rank > interestsSlot.rank)) break;
      after = card.key;
    }

    return after;
  };

  // * Posts going in among those shown, above them maybe: the shown ones kept where they are on screen (`beforePrepend`).
  // * Once for all of them, however many go in under it
  let keeping = false;
  const keepingSight = (apply: () => void) => {
    if(keeping) {
      apply();
      return;
    }

    keeping = true;
    const restore = options.beforePrepend?.();
    try {
      batch(apply);
    } finally {
      keeping = false;
    }

    if(restore) restore();
  };
  // * whether cards come among those shown — above the last of them — or move among them (an album's newer part)
  const comesAmong = (before: NewsPost[], after: NewsPost[]) => {
    const was = new Map(before.map((post, idx) => [post.key, idx]));
    let last = -1, came = false;
    for(const post of after) {
      const idx = was.get(post.key);
      if(idx === undefined) {
        came = true;
        continue;
      }

      if(came || idx < last) return true;
      last = idx;
    }

    return false;
  };
  // * whether a card of Added stays where it is among the others but takes another place in the feed (an album's newer
  // * part): told by its key, as one above it may go at the same time
  const movesInPlace = (before: NewsPost[], after: NewsPost[]) => {
    if(!isAdded) return false;
    const was = new Map(before.map((post) => [post.key, post]));
    return after.some((card) => {
      const old = was.get(card.key);
      return old && old !== card && compareFeedPositions(placeOf(old), placeOf(card)) !== 0;
    });
  };
  // * The cards shown as the model makes them now, with `change` (the feed's flags) in the same update: what goes in
  // * among those shown keeps what is in sight where it is
  // * what the model holds changed, shown or not: what reads it (`channels`) reads it again
  const [held, setHeld] = createSignal(0);
  // * `anew`: the feed read anew, whose cards take the place of those shown, from its top
  const commit = (change?: () => void, cards?: NewsPost[], anew?: boolean) => {
    prune();
    cards ??= cardsOf(model);
    const before = posts();
    const same = isSameArray(cards, before);
    const apply = () => {
      change?.();
      if(!same) setPosts(cards);
      setInterestsAfter(interestsOf(cards));
      setHeld((version) => version + 1);
    };
    if(!same && !anew && (comesAmong(before, cards) || movesInPlace(before, cards))) keepingSight(apply);
    else batch(apply);
  };
  // * the changes made one by one under it are shown as one, once they are all made (a channel's reading: its edits and
  // * its deletions)
  let asOne = 0, changedAsOne = false;
  const commitChange = () => asOne ? changedAsOne = true : commit();
  // * An edit of a post held moves no card (its place is its date, or its batch and rank): a card shown that is still
  // * shown is made anew where it is, the rest as they are; what comes or goes is a change of the feed's (`commit`)
  const commitEdit = (id: string) => {
    if(asOne) {
      changedAsOne = true;
      return;
    }

    const group = model.grouping.byMessage.get(id), before = posts();
    const at = group ? before.findIndex((card) => card.key === group.key) : -1;
    const card = group?.parts.length ? cardOf(group, partsOf(group, model)) : undefined;
    if(at === -1 && !card) return;
    if(at === -1 || !card) {
      commit();
    } else if(card !== before[at]) {
      const next = before.slice();
      next[at] = card;
      setPosts(next);
    }
  };
  const changingAsOne = (apply: () => void) => {
    ++asOne;
    try {
      apply();
    } finally {
      if(!--asOne && changedAsOne) {
        changedAsOne = false;
        commit();
      }
    }
  };

  // * messages deleted while a page was on its way, which may still have them: kept only till the loads have settled
  const deleted = new Set<string>();
  // * the channels' history cutoffs told while pages were on their way, which those pages may not know of
  const cutOffs = new Map<PeerId, number>();
  const isAlive = (message: Message.message) => {
    const cutOff = cutOffs.get(message.peerId);
    return !deleted.has(makeFullMid(message)) && !(cutOff !== undefined && message.mid <= cutOff);
  };
  // * the channels gone since their posts came — restricted, or Added's left — whose posts it keeps out, those of the
  // * pages on their way too: one that is not any more comes back with what the feed brings next
  const goneChannels = new Set<PeerId>();
  const isOfChannelKept = (message: Message.message) => !goneChannels.has(message.peerId);
  // * channels read anew while pages were on their way, which may have had their posts as they were (`revalidate`)
  let revalidateAfterLoads: Set<PeerId>;
  // * and the answers of readings given late (For you's kept posts, asked about again as it was shown), applied again once
  // * the pages on their way are in: those may hold its posts. Against the edits told since they were given (`since`), as
  // * an answer is: the edits are counted meanwhile
  let lateAfterLoads: [PeerId, Promise<NewsReread>, number][];
  let recheckAfterLoads = false;
  // * the edits told while a channel is read anew, counted by full mid: what it says is not over one told since it was
  // * asked. Kept only while one is
  let revalidating = 0, editsCount = 0, applyingReread = false;
  const editsSeen = new Map<string, number>();
  let loads = 0;
  // * Added: a channel came into it, whose posts a refresh of its top would not find all of
  let stale = false, invalidations = 0;

  // * the read mark only goes forward
  const isAfterRead = (position: NewsFeedPosition) => isPastReadMark(position, readPosition());

  const waitPrepared = async(page: NewsPost[]) => {
    if(page.length && prepare && !destroyed) {
      // * asked for this read of the feed: one read anew (`reload`) drops what is queued for it
      const at = epoch;
      await withTimeout(Promise.resolve(prepare(page, () => !destroyed && at === epoch)).catch(noop), PREPARE_TIMEOUT);
    }
  };

  // * the ads of the feed, asked for as it loads anew; a feed that gets none shows none, and goes on as it is
  let adsEpoch = 0;
  const removedAds = new Set<string>();
  // * none of those before stays, wherever it was placed, nor one on its way
  const clearAds = () => {
    ++adsEpoch;
    setAds([]);
    setAdRule(undefined);
    setAdsVersion((version) => version + 1);
  };
  const loadAds = () => {
    if(isSearch) {
      return;
    }

    const epoch = ++adsEpoch;
    managers.appNewsManager.getSponsoredMessages(tab === 'forYou').then((result) => {
      if(destroyed || epoch !== adsEpoch) {
        return;
      }

      // * none now: those not placed yet are not placed after (those placed stay where they are)
      if(result._ !== 'messages.sponsoredMessages') {
        setAds([]);
        return;
      }

      const between = result.posts_between > 0 ? result.posts_between : undefined;
      batch(() => {
        // * a first of 0 would put an ad above the first post
        setAdRule({first: Math.max(1, result.first_after_posts ?? between ?? 1), between});
        setAds(result.messages
        .map((ad): NewsAd => ({key: getNewsAdKey(ad), ad}))
        .filter((item) => !removedAds.has(item.key)));
      });
    }, noop);
  };

  // * the recommendation each post came in first: a part joining a card later came in another than the card's
  const attribution = new Map<string, NewsPost['recommendation']>();
  // * For you: every item the server gave, shown or not: a batch of none of them new is its end
  const givenItems = new Set<string>();
  let batches = 0;

  // * For you as it was last shown on this device goes in first, batch by batch, before anything is asked: the server
  // * hands a batch out once (`getForYouSnapshot`). A refresh still asks
  let snapshotRead = isSearch;
  const [restored, setRestored] = createSignal(false);
  const loadForYou = async(refresh: boolean) => {
    if(!snapshotRead && !refresh) {
      snapshotRead = true;
      const askedAt = tells;
      const batches = await Promise.resolve(managers.appNewsManager.getForYouSnapshot()).catch((): NewsForYouBatch[] => []);
      let count = 0;
      for(const batch of batches) {
        if(destroyed) break;
        count += await takeForYou(batch, false, askedAt, true);
      }

      if(batches.length) {
        // * none of them said where the interests are asked: on top, as for a batch of the server's
        if(interestsSlot === undefined) {
          interestsSlot = null;
          setInterestsAfter(interestsOf(posts()));
        }

        setRestored(true);
        return count;
      }
    }

    const limit = isSearch ? SEARCH_LIMIT : refresh ? FOR_YOU_REFRESH : posts().length ? FOR_YOU_MORE : FOR_YOU_FIRST;
    const askedAt = tells;
    return takeForYou(await managers.appNewsManager.getForYou({limit, refresh, query}), refresh, askedAt);
  };

  // * A batch of For you put in: on top for a refresh, below what is there for the next — the cards of its groups new
  // * there, and what its posts add to those made before (an album's other parts, a post the server groups with one).
  // * One this device kept (`restored`) says nothing of where the server's paging ends. How many cards it made
  const takeForYou = async(result: NewsForYouBatch, refresh: boolean, askedAt: number, restored?: boolean) => {
    rememberServerDates(result.dates);
    const {entries, recommendationId} = result;
    const batchId = ++batches;
    // * every post it gave — an album's every part, those left out too
    const given: string[] = result.given ??
      entries.flatMap((entry) => 'messages' in entry ? entry.messages.map((message) => makeFullMid(message)) : []);
    const progressed = given.some((key) => !givenItems.has(key));
    given.forEach((key) => givenItems.add(key));
    // * Posts of a card said Not Interested on this device make no card, nor join another the server groups them with:
    // * only the card shown that has them (dismissed in it) takes them in — its album's new parts, and the posts the
    // * server groups with one of it, which joined it there (`keepForYouBatch`) — so its Undo shows it whole
    const ofDismissed = new Set(result.ofDismissed);
    const shownParts = ofDismissed.size && new Set(posts().flatMap((post) => post.parts.flatMap((part) => [makeFullMid(part), getNewsPostKey(part)])));
    const isOfDismissed = (message: Message.message) => !!shownParts && ofDismissed.has(makeFullMid(message));
    const isShown = (message: Message.message) => shownParts.has(makeFullMid(message)) || shownParts.has(getNewsPostKey(message));
    // * a batch kept on this device says where each of its posts came in, wherever it keeps them now
    if(result.origins) Object.entries(result.origins).forEach(([fullMid, origin]) => {
      if(!attribution.has(fullMid)) attribution.set(fullMid, {...origin, batch: batchId});
    });

    // * its items by their ranks, and where the server asks about the interests: after the items it gave before
    const items: NewsItemGiven[] = [];
    let interestsRank: number, rank = 0;
    for(const entry of entries) {
      if(!('messages' in entry)) {
        interestsRank ??= rank;
        continue;
      }

      ++rank;
      const joinsShown = entry.messages.some((message) => isOfDismissed(message) && isShown(message));
      const messages = entry.messages.filter((message) => isAlive(message) && (!isOfDismissed(message) || joinsShown || isShown(message)));
      messages.forEach((message) => {
        const key = makeFullMid(message);
        if(!attribution.has(key)) attribution.set(key, {id: recommendationId, rank, batch: batchId});
      });
      if(messages.length) items.push({messages, rank});
    }

    // * as they may go in now: no item with a post of a channel gone (its card is not shown) — but for one deleted
    // * meanwhile, which goes in with none (`putIn` leaves it out)
    const itemsNow = () => items.filter((item) => item.messages.every((message) => !isAlive(message) || !goneChannels.has(message.peerId)));
    const putBatch = (into: NewsModel) => {
      if(refresh) into.batchOrder.unshift(batchId);
      else into.batchOrder.push(batchId);
      return putIn(into, itemsNow(), askedAt, {id: batchId, recommendationId});
    };

    await prepareTake(putBatch, items.flatMap((item) => item.messages));
    if(destroyed) {
      return 0;
    }

    // * as they are now: deleted, edited, or of a channel gone, while they were prepared
    const before = posts();
    putBatch(model);
    const cards = cardsOf(model);
    const known = new Set(before.map((post) => post.key));
    const count = cards.filter((card) => card.recommendation?.batch === batchId && !known.has(card.key)).length;
    // * One place to ask about the interests: the first the server gave — none: on top, as the iOS client puts it, else
    // * an account with no topics picked would have no way to pick any but the settings. Not for a batch kept on this
    // * device: a later one kept may place it (`loadForYou` puts it on top once they are all in). The question asked on
    // * top stays over the posts it was asked over, as what is shown does: what a refresh brings goes above it
    if(!isSearch && interestsSlot === undefined) {
      if(interestsRank !== undefined) interestsSlot = {batch: batchId, rank: interestsRank};
      else if(!restored) interestsSlot = null;
    } else if(interestsSlot === null && refresh && before.length && count) {
      interestsSlot = {batch: model.batchOrder[1], rank: 0};
    }

    commit(() => {
      if(refresh) {
        // * it loaded: no failure stands; what it went on in reopens the paging, and nothing at all with nothing shown
        // * is the end, which says there is nothing
        setFailed(false);
        if(progressed) setIsEnd(false);
        else if(!before.length && !count) setIsEnd(true);
      } else if(!restored) {
        setIsEnd(isSearch || !progressed);
      }
    }, cards);

    return count;
  };

  // * Added's newest post the server has told of, its newest or one of a page read, shown or not: what Mark All as Read
  // * reads up to
  let newestKnown: NewsFeedPosition;
  // * Added: the top of the last page read on up over its top (`loadNewer`), which the next one goes on from — over
  // * the top shown, where that page had nothing to show; and where one brought nothing at all (all of it left out),
  // * which is not asked for again — what is over it comes as the feed is read anew (`hasNewer`)
  let newerFrom: NewsFeedPosition, newerExhausted: NewsFeedPosition;
  // * the top as it was where a refresh found a gap over it: what a post held shows above the gap meanwhile (an album's
  // * newer part) is not where the feed goes on up from
  let belowGap: NewsFeedPosition;
  const newerOffset = () => laterPosition(belowGap ?? placeOf(posts()[0]), newerFrom);
  // * Added's first page was read around its read mark: any other read with nothing shown is of its newest
  let openedAtRead = false;
  // * Added: the cards of its first page, read around its read mark, while the feed is that read (`readAnchor`)
  const [opening, setOpening] = createSignal<ReadonlySet<string>>();
  // * the newest of a page's posts, by the server's places
  const newestOf = (messages: Message.message[]) => {
    return messages.reduce<NewsFeedPosition>((newest, message) => laterPosition(newest, getFeedPosition(message, serverDates)), undefined);
  };

  // * Added: a page from `offset` down; `addOffset`: from that far above it (the page over the top: `-ADDED_PAGE`);
  // * `aroundRead`: the first page, around the read mark
  const loadAddedPage = async(offset?: NewsFeedPosition, fresh?: boolean, addOffset?: number, aroundRead?: boolean) => {
    const result = await managers.appNewsManager.getAddedFeed(aroundRead ?
      {limit: ADDED_FIRST, addOffset: -ADDED_FIRST / 2, offsetToMaxRead: true, fresh} :
      {limit: ADDED_PAGE, offsetPosition: offset, addOffset, fresh});
    rememberServerDates(result.dates);
    if(result.readPosition && isAfterRead(result.readPosition)) {
      setReadPosition(result.readPosition);
    }

    newestKnown = laterPosition(laterPosition(newestKnown, result.maxPosition), newestOf(result.messages));

    return result;
  };

  // * Added's page put in a model: each post an item of its own — an album's parts are one group, whatever page each
  // * came in (one the last page ended in goes on with the next)
  const putPage = (into: NewsModel, messages: Message.message[], askedAt: number, anew?: boolean) => {
    return putIn(into, messages.filter(isOfChannelKept).map((message) => ({messages: [message]})), askedAt, undefined, anew);
  };
  const isHeldMessage = (message: Message.message) => model.grouping.byMessage.has(makeFullMid(message)) ||
    model.grouping.byAlbum.has(getNewsMessageAlbum(message));

  // * what Added asks for belongs to the feed as it was asked for: one read anew (`reload`) drops what is on its way
  let epoch = 0;

  // * `anew`: a read anew, which asks anew
  // * `replace`: the feed read anew from its top — what is shown stays till the page comes, which then takes its place (a
  // * read that fails leaves the feed as it was)
  const loadAdded = async(anew?: boolean, replace?: boolean) => {
    const at = epoch, askedAt = tells;
    const asked = replace ? undefined : offsetPosition;
    // * Added opens at its read mark, as on iOS: its first page is around it — the unread posts above, the read below —,
    // * and what is newer than its top is looked for once it is in (`checkNewest`). One read anew starts at its newest,
    // * and so does any read after the first with nothing shown (a refresh of an Added with nothing to show)
    const around = !replace && !asked && !posts().length && !openedAtRead;
    const result = await loadAddedPage(asked, anew, undefined, around);
    // * only where it holds as many posts over the read mark as it was asked for: fewer, and its top is the newest —
    // * unless the server's newest is past it (a post of it left out)
    if(around && at === epoch) {
      openedAtRead = true;
      const above = result.messages.filter((message) => isPastReadMark(getFeedPosition(message, serverDates), result.readPosition));
      checkNewest = above.length >= ADDED_FIRST / 2 ||
        (!!result.maxPosition && isPastReadMark(result.maxPosition, newestOf(result.messages)));
    }
    if(at !== epoch) {
      return;
    }

    if(replace) {
      newerFrom = newerExhausted = belowGap = undefined;
    }

    await prepareTake((into) => putPage(into, result.messages, askedAt, replace), result.messages, replace);
    if(destroyed || at !== epoch) {
      return;
    }

    // * as they are now: deleted, edited or of a channel left while it waited. Read anew, it takes the place of the feed
    // * it replaces, of which nothing is held
    const next = replace ? emptyModel() : model;
    putPage(next, result.messages, askedAt, replace);
    model = next;
    const lastMessage = result.messages[result.messages.length - 1];
    offsetPosition = result.minPosition ?? (lastMessage ? getFeedPosition(lastMessage, serverDates) : offsetPosition);
    // * a page that ends where it was asked from would be asked for again and again, as one with no place to go on from
    const stuck = (!!asked && compareFeedPositions(offsetPosition, asked) >= 0) ||
      (!offsetPosition && !!(result.given ?? result.messages.length));
    // * the first page, around the read mark: Added opens at the oldest unread of its cards (`readAnchor`); read anew, at
    // * its top
    const opened = around && new Set(result.messages.map((message) => model.grouping.byMessage.get(makeFullMid(message))?.key).filter(Boolean));
    commit(() => {
      setIsEnd(!(result.given ?? result.messages.length) || stuck);
      setFailed(false);
      if(replace) setHasNewer(false);
      if(opened || replace) setOpening(opened || undefined);
    }, undefined, replace);
    return true;
  };

  // * The newest page of Added again: what it holds above the top goes on top — the whole of it while it is no whole
  // * page, or it reaches what is shown; a whole page of nothing shown is a gap, which `reload` closes.
  // * `newer`: the page right over the top instead (`loadNewer`), which reaches it; a whole one of it may have more above
  const refreshAdded = async(newer?: boolean): Promise<number> => {
    // * a channel came into it: its posts are all through it, read anew
    if(stale && posts().length) {
      await reload();
      return 0;
    }

    // * nothing shown yet — Added was empty: the newest page is its first, which the pages after it go on from
    if(!posts().length) {
      stale = false;
      setIsEnd(false);
      offsetPosition = newerFrom = newerExhausted = belowGap = undefined;
      await loadAdded();
      return posts().length;
    }

    const at = epoch, askedAt = tells;
    const from = newer ? newerOffset() : undefined;
    const result = await (newer ? loadAddedPage(from, false, -ADDED_PAGE) : loadAddedPage());
    if(at !== epoch) {
      return 0;
    }

    // * the page over the top goes on from its own top; one that brought nothing past where it was asked from (all of it
    // * left out) has nothing to go on from: it is not asked for from there again
    const pageTop = newer ? newestOf(result.messages) : undefined;
    if(pageTop && isPastReadMark(pageTop, from)) newerFrom = pageTop;
    else if(newer) newerExhausted = from;

    // * its last channel left meanwhile: Added is read from its first page, as an empty one is
    if(!posts().length) {
      return refreshAdded();
    }

    // * the page's groups by themselves, as the server gave them. The top they are told against: the one it had where a
    // * gap was found, while it is open (`belowGap`), not a card a post held put above the gap
    const top = posts()[0], topPlace = belowGap ?? placeOf(top), sameTop = !belowGap;
    const alive = result.messages.filter(isAlive);
    const pageGroups = [...collect(alive, getNewsPostKey)];
    const isAtTopOrBelow = (parts: Message.message[]) => compareFeedPositions(groupPosition(parts, serverDates), topPlace) <= 0;

    // * a whole page that does not reach what is shown — by what the server gave, a post shown or not — is a gap: of what
    // * it has, only what it says of the posts held goes in (an edit, an album's new part)
    const reaches = newer || pageGroups.some(([key, parts]) => (sameTop && key === top.key) || isAtTopOrBelow(parts));
    const isWhole = (result.given ?? result.messages.length) >= ADDED_PAGE;
    if(!reaches && isWhole) {
      belowGap ??= placeOf(top);
      putPage(model, alive.filter(isHeldMessage), askedAt);
      commit(() => setHasNewer(true));
      return 0;
    }

    // * one that reaches it closes a gap a refresh before found; the page over the top leaves more above it where whole
    if(!newer || !isWhole) belowGap = undefined;
    setHasNewer(!!newer && isWhole);

    // * what it says of the posts held that keeps them out (restricted since) goes in at once: what else it brings waits
    // * to be prepared, or for the feed read anew — either may not come (a refresh pressed meanwhile, a read that fails)
    const withheldNow = alive.filter((message) => isHeldMessage(message) && isWithheld([message]));
    if(withheldNow.length) {
      putPage(model, withheldNow, askedAt);
      commit();
    }

    // * What it has that is new and makes a card — by its own copies —: above the top it goes on top. Among what is shown
    // * — or past its end — it is a channel joined since, whose posts are all through the feed: Added is read anew, as
    // * the Android client does
    const isHeld = (key: string) => model.grouping.byMessage.has(key) || model.grouping.byAlbum.has(key);
    if(pageGroups.some(([key, parts]) => !isHeld(key) && !!makeNewsPost(parts) && isAtTopOrBelow(parts))) {
      await reload();
      return 0;
    }

    await prepareTake((into) => putPage(into, alive, askedAt), alive);
    if(destroyed || at !== epoch) {
      return 0;
    }

    // * each at its place in the feed's order (a post an edit let be shown while it waited too), as they are now
    const shown = new Set(posts().map((post) => post.key));
    const topNow = posts()[0] ?? top;
    putPage(model, result.messages, askedAt);
    const cards = cardsOf(model);
    commit(undefined, cards);
    // * how many came on top
    return cards.filter((card) => !shown.has(card.key) && compareFeedPositions(placeOf(card), placeOf(topNow)) > 0).length;
  };

  // * a refresh that did not load leaves the feed as it was; a page that did not load waits for `retry`
  // * a load of a feed read anew since does not say what the feed's is
  const run = async<T>(load: () => Promise<T>, flag: (value: boolean) => void, isRefresh?: boolean): Promise<T> => {
    const at = epoch;
    flag(true);
    ++loads;
    try {
      return await load();
    } catch(err) {
      console.error('news: the feed did not load', err);
      if(!destroyed && !isRefresh && at === epoch) setFailed(true);
    } finally {
      if(!--loads) {
        toldAt.clear();
        editsMeanwhile.clear();
        deleted.clear();
        cutOffs.clear();
        mapDeleteWhere(model.grouping.byMessage, (id) => !model.copies.has(id));
        // * what nothing routes to any more goes: an empty group kept for an album whose last part went meanwhile too
        prune();
        const keys = new Set(model.groups.map((group) => group.key));
        mapDeleteWhere(made, (key) => !keys.has(key));
        const reread = revalidateAfterLoads, late = lateAfterLoads;
        revalidateAfterLoads = lateAfterLoads = undefined;
        reread?.forEach((peerId) => feed.revalidate(peerId));
        late?.forEach(([peerId, answer, since]) => feed.revalidate(peerId, answer, true, since));
        if(recheckAfterLoads) {
          recheckAfterLoads = false;
          feed.recheck();
        }
      }
      if(!destroyed && at === epoch) flag(false);
    }
  };

  let loaded = false, loadingRun: Promise<unknown>;
  // * Added's first page came around its read mark: whether anything is newer than its top is asked once it is in
  let checkNewest = false;
  const loadMore = async() => {
    if(loading() || refreshing() || isEnd() || failed() || destroyed) {
      return;
    }

    if(!loaded) {
      loaded = true;
      loadAds();
    }

    await (loadingRun = run<unknown>(() => isAdded ? loadAdded() : loadForYou(false), setLoading));
    if(checkNewest) {
      checkNewest = false;
      await refresh();
    }
  };

  // * Added read on up past its top, as its read mark opened it below its newest posts: the page over the top
  const loadNewer = async() => {
    if(!isAdded || isSearch || !hasNewer() || loading() || refreshing() || failed() || destroyed || !posts().length) {
      return 0;
    }

    if(newerExhausted && !compareFeedPositions(newerOffset(), newerExhausted)) {
      return 0;
    }

    return (await run(() => refreshAdded(true), setRefreshing, true)) ?? 0;
  };

  const refresh = async() => {
    if(!loaded) {
      await loadMore();
      return 0;
    }

    if(refreshing() || destroyed || isSearch) {
      return 0;
    }

    // * a page on its way: the refresh goes after it, rather than beside it — refreshing meanwhile already. A read anew
    // * meanwhile is what it would have been
    if(loading()) {
      const at = epoch;
      setRefreshing(true);
      await loadingRun;
      if(destroyed || at !== epoch) {
        return 0;
      }
    }

    // * For you's refresh is a batch of its own: a load-more under way lands below it. Its ads are asked for anew with
    // * it; Added's only as it is read anew (`reload`), as the iOS client asks — not every time News is opened
    if(!isAdded) loadAds();
    return (await run(() => isAdded ? refreshAdded() : loadForYou(true), setRefreshing, true)) ?? 0;
  };

  let retryReload = false;
  const reload = async() => {
    if(destroyed) {
      return;
    }

    // * What is shown stays till the feed's first page comes, and takes its place then; a read that fails leaves the feed
    // * as it was, its paging too — and read anew still asked for, but where the read came after the ask. Loads on their
    // * way give way to it, the first page around the read mark too: the feed read anew opens at its newest, once it comes
    ++epoch;
    openedAtRead = true;
    const asked = invalidations;
    // * the ads too are read anew
    clearAds();
    // * what went (by a channel's history cutoff too, which may come back) is left out by the server's answer itself
    deleted.clear();
    batch(() => {
      setFailed(false);
      setLoading(false);
      setRefreshing(false);
    });
    loadAds();
    // * a failure with nothing shown says so (the feed's Retry); with posts shown, they stay as they are
    const shown = posts().length > 0;
    const replaced = await (loadingRun = run(() => loadAdded(true, true), shown ? setRefreshing : setLoading, shown));
    if(replaced && invalidations === asked) stale = false;
    // * one that failed with nothing shown is what Retry asks again: from the top, not the next page of the end it had
    retryReload = failed();
  };

  // * Added's read mark not taken by the server yet: sent half a second after it stood, and again after it was not taken,
  // * as the feed is read on
  let unsentRead: NewsFeedPosition;
  const flushRead = () => {
    const position = unsentRead;
    if(!position) {
      return;
    }

    accountManagers.appNewsManager.readAddedFeed(position).then(() => {
      if(unsentRead === position) unsentRead = undefined;
    }, noop);
  };
  const sendRead = debounce(() => destroyed || flushRead(), READ_DELAY, false, true);
  // * the read mark moved on here, where it is past it: whether there is one to send — read there already here, but not
  // * taken by the server yet (it failed), it is sent again
  const advanceRead = (position: NewsFeedPosition) => {
    if(isAfterRead(position)) setReadPosition(unsentRead = position);
    return !!unsentRead;
  };

  const markRead = (post: NewsPost) => {
    if(isAdded && advanceRead(placeOf(post))) {
      sendRead();
    }
  };

  // * Added read up to the newest post the server told of, or the first shown where that is newer, at once, as the iOS
  // * client's Mark All as Read
  const markAllRead = () => {
    const first = posts()[0];
    const position = laterPosition(newestKnown, first && placeOf(first));
    if(!isAdded || !position || !advanceRead(position)) {
      return;
    }

    sendRead.clearTimeout();
    flushRead();
  };

  // * read further on another device, or by another feed of this one
  const onRead = (position: NewsFeedPosition) => {
    if(isAdded && isAfterRead(position)) {
      setReadPosition(position);
    }
  };

  // * the channel's posts the feed holds, shown or not: an edit missed may let these be shown (every channel's, none
  // * given)
  const channelParts = (peerId?: PeerId) => [...model.copies.values()].filter((part) => peerId === undefined || part.peerId === peerId);

  const feed: NewsFeed = {
    tab,
    query,
    posts,
    interestsAfter,
    loading,
    refreshing,
    isEnd,
    failed,
    readPosition,
    isUnread: (post) => isNewsPostUnread(post, readPosition(), serverDates),
    readAnchor: () => {
      const keys = opening();
      if(!keys) return;
      const mark = readPosition();
      let anchor: string;
      for(const post of posts()) {
        if(keys.has(post.key) && isNewsPostUnread(post, mark, serverDates)) anchor = post.key;
      }

      return anchor;
    },
    hasNewer,
    ads,
    adRule,
    adsVersion,
    loadMore,
    retry: () => {
      setFailed(false);
      if(retryReload) {
        retryReload = false;
        return reload();
      }

      return loadMore();
    },
    refresh,
    loadNewer,
    reload,
    markRead,
    markAllRead,
    onRead,
    removeMessages: (peerId, mids) => {
      if(loads) mids.forEach((mid) => deleted.add(makeFullMid(peerId, mid)));
      if(dropMessages(new Set([...mids].map((mid) => makeFullMid(peerId, mid))))) commitChange();
    },
    invalidate: () => {
      stale = isAdded;
      ++invalidations;
    },
    editMessage: (message) => {
      const id = makeFullMid(message);
      if((revalidating || lateAfterLoads) && !applyingReread) editsSeen.set(id, ++editsCount);
      // * told now: the later word of it, over what a page on its way brings of the same second (`takeCopy`)
      if(loads) toldAt.set(id, ++tells);
      // * and kept for the pages on their way, whatever goes of the feed meanwhile (its channel left and joined again)
      if(loads) editsMeanwhile.set(id, message);
      if(model.copies.has(id)) {
        model.copies.set(id, message);
        commitEdit(id);
      }
    },
    setChannelGone: (peerId, gone) => {
      if(goneChannels.has(peerId) === gone) {
        return;
      }

      if(gone) {
        goneChannels.add(peerId);
        if(dropChannel(peerId)) commit();
      } else {
        goneChannels.delete(peerId);
      }
    },
    recheck: () => {
      if(destroyed) return;
      if(loads) recheckAfterLoads = true;
      ++rechecks;
      commit();
    },
    recommendationOf: (part) => attribution.get(makeFullMid(part)),
    cutOff: (peerId, availableMinMid) => {
      if(loads) cutOffs.set(peerId, Math.max(cutOffs.get(peerId) ?? availableMinMid, availableMinMid));
      const mids = new Set(channelParts(peerId).map((part) => part.mid).filter((mid) => mid <= availableMinMid));
      if(mids.size) feed.removeMessages(peerId, mids);
    },
    removeAd: (key) => {
      removedAds.add(key);
      setAds((ads) => ads.filter((item) => item.key !== key));
    },
    toggleAds: (enabled) => enabled ? loadAds() : clearAds(),
    channelMids: (peerId) => filterUnique(channelParts(peerId).map((part) => part.mid)),
    channels: () => (held(), filterUnique(channelParts().map((part) => part.peerId))),
    revalidate: async(peerId, shared, late, since) => {
      if(loads) {
        if(late && shared) (lateAfterLoads ??= []).push([peerId, shared, since ?? editsCount]);
        else (revalidateAfterLoads ??= new Set()).add(peerId);
      }

      const partsOf = () => channelParts(peerId);
      const shown = new Map(partsOf().map((part) => [part.mid, part]));
      if(!shown.size || destroyed) {
        return;
      }

      // * Those the server said are gone go; one whose read failed stays as it is. Answers are taken as they come, in
      // * whatever order: an older copy than the one shown is no change, and a post gone does not come back
      const seenBefore = since ?? editsCount;
      ++revalidating;
      // * one asked for every feed of the channel at once, or its own
      const result = await (shared ?? managers.appNewsManager.reloadPosts(peerId, [...shown.keys()])).catch((): undefined => undefined);
      if(!--revalidating) queueMicrotask(() => revalidating || lateAfterLoads || editsSeen.clear());
      if(!result || destroyed) {
        return;
      }

      // * Against the posts as they are now: an edit pushed while it was asked for stands over what it says of the same
      // * second, not over a later edit. What this answer edits is not told as one
      // * Shown as one change, its edits and its deletions
      const now = new Map(partsOf().map((part) => [part.mid, part]));
      changingAsOne(() => {
        applyingReread = true;
        try {
          result.posts.forEach((message) => {
            const part = now.get(message.mid);
            if(!part) return;
            if(isLaterWord(part, message, (editsSeen.get(makeFullMid(message)) ?? 0) > seenBefore)) {
              feed.editMessage(message);
            }
          });
        } finally {
          applyingReread = false;
        }

        if(result.gone.length) feed.removeMessages(peerId, new Set(result.gone));
      });
    },
    restored,
    destroy: () => {
      destroyed = true;
      ++adsEpoch;
      // * a read mark still waiting its half second goes now
      if(sendRead.isDebounced()) {
        sendRead.clearTimeout();
        flushRead();
      }
    }
  };

  return feed;
}

/** Where an ad was put: the post it follows, and that post's place then. */
export type NewsAdAnchor = {ad: NewsAd, after: string, index: number};

// * the posts' order the ads were last placed in, by the anchors they were placed by
const placedKeys = new WeakMap<Map<string, NewsAdAnchor>, string[]>();

/**
 * Where a feed's ads go among its posts, as the official clients place them: the first after `rule.first` posts, then
 * one every `rule.between` (only the first without it), counted from the top, none past the last post. An ad once put
 * after a post stays after it (`anchors`, kept by the caller) — through posts coming above it and newer answers — and
 * goes to the post above it once that post is gone; a new one keeps `between` posts from those already there.
 * Returns the ad after each post that has one.
 */
export function placeNewsAds(postKeys: string[], ads: NewsAd[], rule: NewsAdRule | undefined, anchors: Map<string, NewsAdAnchor>) {
  const placed = new Map<string, NewsAd>();
  const taken: number[] = [];
  const index = new Map(postKeys.map((key, idx) => [key, idx]));
  const put = (ad: NewsAd, at: number) => {
    placed.set(postKeys[at], ad);
    taken.push(at);
    anchors.set(ad.key, {ad, after: postKeys[at], index: at});
  };

  // * Those whose post is still there first; then those whose post is gone, after the nearest post before it that is
  // * left, by the order they were placed in (posts above it may have gone too)
  const previous = placedKeys.get(anchors);
  const [present, lost] = partition([...anchors.values()].sort((a, b) => a.index - b.index), (anchor) => index.has(anchor.after));
  for(const anchor of present) {
    const at = index.get(anchor.after);
    if(!placed.has(postKeys[at])) put(anchor.ad, at);
    else anchors.delete(anchor.ad.key);
  }

  for(const anchor of lost) {
    const was = previous?.indexOf(anchor.after) ?? -1;
    let at = Math.min(anchor.index, postKeys.length) - 1;
    if(was !== -1) {
      const before = previous.slice(0, was).reverse().find((key) => index.has(key));
      at = before === undefined ? -1 : index.get(before);
    }

    while(at >= 0 && placed.has(postKeys[at])) --at;
    if(at >= 0) put(anchor.ad, at);
    else anchors.delete(anchor.ad.key);
  }

  placedKeys.set(anchors, postKeys);

  if(!rule) {
    return placed;
  }

  const spacing = rule.between ?? 1;
  const waiting = ads.filter((ad) => !anchors.has(ad.key));
  for(let slot = 0, at = rule.first - 1; waiting.length && at < postKeys.length; at = rule.first - 1 + ++slot * spacing) {
    if(rule.between === undefined && (slot || taken.length)) break;
    if(taken.some((other) => Math.abs(other - at) < spacing)) continue;
    put(waiting.shift(), at);
  }

  return placed;
}

/** Whether a position of Added is past its read mark: unread. */
const isPastReadMark = (position: NewsFeedPosition, mark: NewsFeedPosition | undefined) => !mark || compareFeedPositions(position, mark) > 0;

/** Whether a post of Added is past its read mark (its position by the feed's server dates, `dates`). */
export function isNewsPostUnread(post: NewsPost, mark: NewsFeedPosition | undefined, dates?: NewsServerDates) {
  return isPastReadMark(postPosition(post, dates), mark);
}
