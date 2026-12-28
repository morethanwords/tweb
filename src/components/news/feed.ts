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
import {FullMid, makeFullMid} from '@appManagers/utils/messages/fullMid';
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
import {bindManagersToOwnAccount} from '@lib/accounts/getCurrentAccount';
import {MILLIS_IN_MINUTE} from '@helpers/date';
import {oneHourInSeconds} from '@lib/constants';

export type NewsPost = {
  key: string,
  message: Message.message,
  media?: Message.message,
  /** In server order. Votes go to the first part; the card's own actions are of `message`, media of the part opened. */
  parts: Message.message[],
  /** `rank` orders the card among its batch's items; a part's own rank is `NewsFeed.recommendationOf`'s. */
  recommendation?: {id?: string | number, rank: number, batch: number}
};

export type NewsAd = {
  key: string,
  ad: SponsoredMessage.sponsoredMessage,
  peerId?: PeerId
};

export type NewsItem = NewsPost | NewsAd;

type NewsReread = Awaited<ReturnType<AppNewsManager['reloadPosts']>>;

export type NewsTab = 'forYou' | 'added';

export type NewsAdRule = {first: number, between?: number};

export const isNewsAd = (item: NewsItem): item is NewsAd => 'ad' in item;

export const NEWS_AD_SHOWN_RATIO = .5;

export const getNewsAdKey = (ad: SponsoredMessage.sponsoredMessage) => 'ad_' + bytesToHex(ad.random_id);

export type NewsFeed = {
  tab: NewsTab,
  query: string,
  posts: Accessor<NewsPost[]>,
  /** `null` places the prompt at the top; `undefined` hides it. */
  interestsAfter: Accessor<string | null | undefined>,
  loading: Accessor<boolean>,
  refreshing: Accessor<boolean>,
  isEnd: Accessor<boolean>,
  failed: Accessor<boolean>,
  readPosition: Accessor<NewsFeedPosition | undefined>,
  isUnread: (post: NewsPost) => boolean,
  readAnchor: Accessor<string | undefined>,
  hasNewer: Accessor<boolean>,
  /** For you was away long enough to offer a fresh feed; the old one is still shown. */
  outdated: Accessor<boolean>,
  markOutdated: () => void,
  /** Every ad of the feed's session, placed or waiting for a place. */
  ads: Accessor<NewsAd[]>,
  adRule: Accessor<NewsAdRule | undefined>,
  /** Rises when the ads start over from the feed's top. */
  adsVersion: Accessor<number>,
  /** The placed ads by ad key. Placing changes the map in place, so a caller keeps it across changes. */
  adAnchors: Accessor<Map<string, NewsAdAnchor>>,
  placeAds: (anchors: NewsAdAnchor[]) => void,
  waitingAds: () => NewsAd[],
  /** Asks for more ads once none waits for a place. */
  moreAds: () => void,
  /** The feed was opened again: a tab the server had no ads for asks again. */
  newAdsSession: () => void,
  /**
   * Lets go of the posts after `key`, loaded but unseen. A page on its way lands after it, as iOS lets a load-more in
   * flight land: the server gives no batch twice.
   */
  dropAfter: (key: string) => void,
  loadMore: () => Promise<void>,
  retry: () => Promise<void>,
  refresh: () => Promise<number>,
  loadNewer: () => Promise<number>,
  /** True when the posts were replaced by the ones read anew. */
  reload: () => Promise<boolean>,
  removeMessages: (peerId: PeerId, mids: ReadonlySet<number>) => void,
  editMessage: (message: Message.message) => void,
  /**
   * A late reread may predate a newer answer. `since` is the edit counter when the answer arrived, before
   * pending pages finished.
   */
  revalidate: (peerId: PeerId, shared?: Promise<NewsReread>, late?: boolean, since?: number) => Promise<void>,
  channelMids: (peerId: PeerId) => number[],
  channels: () => PeerId[],
  invalidate: () => void,
  setChannelGone: (peerId: PeerId, gone: boolean) => void,
  recommendationOf: (part: Message.message) => NewsPost['recommendation'] | undefined,
  cutOff: (peerId: PeerId, availableMinMid: number) => void,
  recheck: () => void,
  markRead: (post: NewsPost) => void,
  markAllRead: () => void,
  onRead: (position: NewsFeedPosition) => void,
  removeAd: (key: string) => void,
  destroy: () => void
};

const PREPARE_TIMEOUT = 1500;
const FOR_YOU_FIRST = 100;
const FOR_YOU_MORE = 40;
const FOR_YOU_REFRESH = 100;
const SEARCH_LIMIT = 50;
const ADDED_PAGE = 40;
/** Like iOS, request a larger first page around the read mark to allow scrolling both ways. */
const ADDED_FIRST = 100;
const READ_DELAY = 500;
const FOR_YOU_KEEP = 10 * MILLIS_IN_MINUTE;
const FOR_YOU_DROP = oneHourInSeconds * 1000;

/**
 * Back in For you after `away` ms: a short while keeps the feed as it was, a longer one offers a fresh feed at
 * once, and after an hour nothing old is shown.
 */
export function getForYouComeBack(away: number): 'keep' | 'outdated' | 'fresh' {
  return away < FOR_YOU_KEEP ? 'keep' : away < FOR_YOU_DROP ? 'outdated' : 'fresh';
}

export function getNewsCover(media?: MessageMedia): {photo?: MyPhoto, video?: MyDocument} {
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

export const isNewsCoverMedia = (media?: MessageMedia) => {
  const cover = getNewsCover(media);
  return !!(cover.photo || cover.video);
};

const hasCover = (message: Message.message) => isNewsCoverMedia(getMessageMediaOrRich(message));
const hasText = (message: Message.message) => !!message.message?.trim() || !!message.rich_message?.blocks?.length;

function asCover(part: Message.message): Message.message {
  const media = getMessageMediaOrRich(part);
  if(media?._ === 'messageMediaWebPage') {
    return {...part, media: {_: 'messageMediaPhoto', pFlags: {}, photo: getNewsCover(media).photo}};
  }

  return media === part.media ? part : {...part, media};
}

const getNewsMessageAlbum = (message: Message.message) => message.grouped_id ? getNewsAlbumKey(message.peerId!, message.grouped_id) : undefined;
export const getNewsPostKey = (message: Message.message) => getNewsMessageAlbum(message) ?? makeFullMid(message);

type NewsServerDates = ReadonlyMap<string, number>;

/** Use server dates for pagination. The local clock offset applied to message dates can change between pages. */
export function getFeedPosition(message: Message.message, dates?: NewsServerDates): NewsFeedPosition {
  return {
    _: 'feedPosition',
    date: dates?.get(makeFullMid(message)) ?? message.date,
    peer: {_: 'peerChannel', channel_id: message.peerId!.toChatId()},
    id: getServerMessageId(message.mid!)
  };
}

export function compareFeedPositions(a: NewsFeedPosition, b: NewsFeedPosition) {
  return (a.date - b.date) || (Math.abs(+getPeerId(a.peer)) - Math.abs(+getPeerId(b.peer))) || (a.id - b.id);
}

function laterPosition(a: NewsFeedPosition, b: NewsFeedPosition | undefined): NewsFeedPosition;
function laterPosition(a: NewsFeedPosition | undefined, b: NewsFeedPosition): NewsFeedPosition;
function laterPosition(a: NewsFeedPosition | undefined, b: NewsFeedPosition | undefined): NewsFeedPosition | undefined;
function laterPosition(a: NewsFeedPosition | undefined, b: NewsFeedPosition | undefined) {
  return !a || (b && compareFeedPositions(b, a) > 0) ? b : a;
}

const coverId = (message: Message.message) => {
  const cover = getNewsCover(getMessageMediaOrRich(message));
  return (cover.photo || cover.video)?.id;
};
const hasSpoiler = (message: Message.message) => !!(getMessageMediaOrRich(message) as MessageMedia.messageMediaPhoto)?.pFlags?.spoiler;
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
    isMessageSensitive(shown) !== isMessageSensitive(now) ||
    isContentChanged(shown, now)
  ));
};

// Edit timestamps have second precision. Accept different content at the same timestamp unless a push arrived
// after the request.
const isLaterWord = (held: Message.message, given: Message.message, toldSince?: boolean) => toldSince ?
  (given.edit_date || 0) > (held.edit_date || 0) :
  isPartChanged(held, given);

const groupPosition = (parts: Message.message[], dates?: NewsServerDates) => getFeedPosition(parts.reduce((a, b) => b.mid! > a.mid! ? b : a), dates);
const postPosition = (post: NewsPost, dates?: NewsServerDates) => groupPosition(post.parts, dates);

const isWithheld = (parts: Message.message[]) => parts.some(isMessageRestricted) ||
  parts.some((part) => isNewsChannelRestricted(apiManagerProxy.getChat(part.peerId!.toChatId())));

export function makeNewsPost(parts: Message.message[], recommendation?: NewsPost['recommendation']): NewsPost | undefined {
  const head = parts[0];
  const message = parts.find(hasText) ?? parts.find(hasNewsBubbleMedia) ?? head;
  const media = parts.find(hasCover);
  if((!hasText(message) && !media && !hasNewsBubbleMedia(message)) || isWithheld(parts)) {
    return;
  }

  const album = parts.filter(hasCover).sort((a, b) => a.mid! - b.mid!).map(asCover);
  return {
    key: getNewsPostKey(head),
    message,
    media: album[0],
    parts,
    recommendation
  };
}

/** Keep an incomplete row if it contains the read anchor, or Added cannot open at the read mark. */
export function getNewsWholeRows<T extends {key: string}>(items: T[], across: number, keep?: string) {
  const over = items.length % across;
  if(!over || items.length <= over || (keep !== undefined && items.slice(-over).some((item) => item.key === keep))) {
    return items;
  }

  return items.slice(0, -over);
}

/**
 * Even groups with no visible card keep their place. An edit, a new album part or a restriction change can make
 * them visible again.
 */
type NewsGroup = {
  key: string,
  parts: string[],
  recommendation?: NewsPost['recommendation']
};

type NewsModel = {
  groups: NewsGroup[],
  grouping: NewsGrouping<NewsGroup>,
  copies: Map<string, Message.message>
};

function collect<K, T>(items: T[], keyOf: (item: T) => K) {
  const byKey = new Map<K, T[]>();
  items.forEach((item) => {
    const key = keyOf(item), list = byKey.get(key);
    if(list) list.push(item);
    else byKey.set(key, [item]);
  });
  return byKey;
}

// For you's groups stand in the order their batches came: a batch only ever adds after the ones before it.
const emptyModel = (): NewsModel => ({groups: [], grouping: {byMessage: new Map(), byAlbum: new Map()}, copies: new Map()});

const cloneModel = (from: NewsModel): NewsModel => {
  const groups = new Map(from.groups.map((group) => [group, {...group, parts: [...group.parts]}]));
  const remap = (map: Map<string, NewsGroup>) => new Map([...map].map(([key, group]): [string, NewsGroup] => [key, groups.get(group)!]));
  return {
    groups: [...groups.values()],
    grouping: {byMessage: remap(from.grouping.byMessage), byAlbum: remap(from.grouping.byAlbum)},
    copies: new Map(from.copies)
  };
};

const isSameRecommendation = (a: NewsPost['recommendation'], b: NewsPost['recommendation']) => {
  return a === b || (!!a && !!b && a.id === b.id && a.rank === b.rank && a.batch === b.batch);
};

export function createNewsFeed(options: {
  managers: AppManagers,
  tab: NewsTab,
  query: string,
  prepare?: (posts: NewsPost[], alive: () => boolean) => MaybePromise<void>,
  /** Capture the scroll anchor before insertion and return a callback to restore it afterwards. */
  beforePrepend?: () => (() => void) | void,
  /** For you starts fresh, showing nothing kept. */
  fresh?: boolean
}): NewsFeed {
  const {managers, tab, query, prepare} = options;
  // Pending reads belong to this account even after the tab switches away.
  const accountManagers = bindManagersToOwnAccount(managers);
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
  let offsetPosition: NewsFeedPosition | undefined;

  const serverDates = new Map<string, number>();
  const rememberServerDates = (dates?: Record<string, number>) => {
    if(isAdded) for(const key in dates) serverDates.set(key, dates[key]);
  };
  const places = new WeakMap<NewsPost, NewsFeedPosition>();
  const placeOf = (post: NewsPost) => {
    let place = places.get(post);
    if(!place) places.set(post, place = postPosition(post, serverDates));
    return place;
  };

  let model = emptyModel();
  // A page in flight can introduce a post we don't hold yet. Its earlier copy must not overwrite an edit
  // received in the meantime.
  let tells = 0;
  const toldAt = new Map<string, number>();
  const editsMeanwhile = new Map<string, Message.message>();
  const takeCopy = (into: NewsModel, given: Message.message, askedAt: number, anew?: boolean) => {
    const id = makeFullMid(given), toldSince = (toldAt.get(id) ?? 0) > askedAt;
    const held = (!anew || toldSince) && ((anew ? model : into).copies.get(id) ?? editsMeanwhile.get(id));
    return !held || isLaterWord(held, given, toldSince) ? given : held;
  };
  type NewsItemGiven = {messages: Message.message[], rank?: number};
  const putIn = (into: NewsModel, items: NewsItemGiven[], askedAt: number, batch?: {id: number, recommendationId?: string | number}, anew?: boolean) => {
    const touched = new Set<NewsGroup>();
    let keys: Set<string> | undefined;
    groupNewsItems({
      items: items.map((item) => item.messages),
      grouping: into.grouping,
      keyOf: (message) => makeFullMid(message),
      albumOf: getNewsMessageAlbum,
      make: (index) => {
        const group: NewsGroup = {key: '', parts: [], recommendation: batch && {id: batch.recommendationId, rank: items[index].rank ?? 0, batch: batch.id}};
        into.groups.push(group);
        return group;
      },
      add: (group, message) => {
        if(!isAlive(message)) return;
        if(!group.key) {
          const key = getNewsPostKey(message);
          const knownKeys = keys ??= new Set(into.groups.map((other) => other.key));
          group.key = message.grouped_id && knownKeys.has(key) ? makeFullMid(message) : key;
          knownKeys.add(group.key);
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
  const forget = (id: string, kept?: boolean) => {
    model.copies.delete(id);
    if(!kept) model.grouping.byMessage.delete(id);
  };
  const albumsComing = new Map<string, number>();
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
  // A page being prepared may still have a part of an otherwise empty album. Keep its slot until that page
  // settles, matching the persisted grouping.
  const prune = () => {
    const {byAlbum} = model.grouping;
    if(byAlbum.size) {
      const held = new Set<string>();
      model.copies.forEach((message) => {
        const album = getNewsMessageAlbum(message);
        if(album) held.add(album);
      });
      mapDeleteWhere(byAlbum, (album) => !held.has(album) && !albumsComing.has(album));
    }

    if(model.groups.some((group) => !group.parts.length)) {
      const placed = new Set([...byAlbum.values(), ...model.grouping.byMessage.values()]);
      model.groups = model.groups.filter((group) => group.parts.length || placed.has(group));
    }
  };
  const dropGroups = (gone: ReadonlySet<NewsGroup>) => {
    model.groups = model.groups.filter((group) => !gone.has(group));
    gone.forEach((group) => {
      group.parts.forEach((id) => forget(id));
      made.delete(group.key);
    });
    const {byAlbum, byMessage} = model.grouping;
    const isGone = (group?: NewsGroup) => !!group && gone.has(group);
    mapDeleteWhere(byAlbum, (album) => isGone(byAlbum.get(album)));
    mapDeleteWhere(byMessage, (id) => isGone(byMessage.get(id)));
  };
  const dropChannel = (peerId: PeerId) => {
    const gone = new Set(model.groups.filter((group) => group.parts.some((id) => model.copies.get(id)?.peerId === peerId)));
    if(!gone.size) return false;
    dropGroups(gone);
    return true;
  };

  // Prepared bubbles and translations depend on card identity. Reuse the card while its parts are unchanged.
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
  const partsOf = (group: NewsGroup, from: NewsModel) => {
    const parts = group.parts.map((id) => from.copies.get(id)!);
    if(isAdded) parts.sort((a, b) => b.mid! - a.mid!);
    return parts;
  };
  const cardsOf = (from: NewsModel) => {
    const cards = from.groups.flatMap((group) => {
      const card = group.parts.length && cardOf(group, partsOf(group, from));
      return card ? [card] : [];
    });
    if(isAdded) {
      const places = new Map(cards.map((card) => [card, placeOf(card)]));
      cards.sort((a, b) => compareFeedPositions(places.get(b)!, places.get(a)!));
    }

    return cards;
  };
  const prepareTake = async(put: (into: NewsModel) => Set<NewsGroup>, messages: Message.message[], anew?: boolean) => {
    const draft = anew ? emptyModel() : cloneModel(model);
    const shown = new Set(posts());
    const coming = [...put(draft)].flatMap((group) => {
      const card = group.parts.length && cardOf(group, partsOf(group, draft));
      return card && !shown.has(card) ? [card] : [];
    });
    const albums = filterUnique(messages.map(getNewsMessageAlbum).filter((album): album is string => !!album));
    albums.forEach((album) => albumsComing.set(album, (albumsComing.get(album) ?? 0) + 1));
    try {
      await waitPrepared(coming);
    } finally {
      albums.forEach((album) => {
        const count = (albumsComing.get(album) ?? 0) - 1;
        if(count > 0) albumsComing.set(album, count);
        else albumsComing.delete(album);
      });
    }
  };

  // Prepares a page's new cards, then puts the page into the model; anew, it takes the old model's place. False when
  // the feed was read anew (`epoch`) meanwhile.
  const takePage = async(put: (into: NewsModel) => Set<NewsGroup>, messages: Message.message[], anew?: boolean) => {
    const at = epoch;
    await prepareTake(put, messages, anew);
    if(destroyed || at !== epoch) return false;
    const next = anew ? emptyModel() : model;
    put(next);
    model = next;
    return true;
  };

  let interestsSlot: {batch: number, rank: number} | null | undefined;
  const interestsOf = (cards: NewsPost[]): string | null | undefined => {
    if(isSearch || !interestsSlot) {
      return interestsSlot as null | undefined;
    }

    let after: string | null = null;
    for(const card of cards) {
      const recommendation = card.recommendation;
      if(!recommendation) continue;
      const {batch: at, rank} = recommendation;
      if(at > interestsSlot.batch || (at === interestsSlot.batch && rank > interestsSlot.rank)) break;
      after = card.key;
    }

    return after;
  };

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
  // A new album part can advance the cursor without moving the card. Removing an earlier card does the reverse.
  const movesInPlace = (before: NewsPost[], after: NewsPost[]) => {
    if(!isAdded) return false;
    const was = new Map(before.map((post) => [post.key, post]));
    return after.some((card) => {
      const old = was.get(card.key);
      return old && old !== card && compareFeedPositions(placeOf(old), placeOf(card)) !== 0;
    });
  };
  const [held, setHeld] = createSignal(0);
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
  let asOne = 0, changedAsOne = false;
  const commitChange = () => asOne ? changedAsOne = true : commit();
  // Edits cannot change a post's date or recommendation rank. Only a visibility change needs a full commit.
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

  // Keep deletions until all in-flight pages that could reintroduce the messages settle.
  const deleted = new Set<string>();
  const cutOffs = new Map<PeerId, number>();
  const isAlive = (message: Message.message) => {
    const cutOff = cutOffs.get(message.peerId!);
    return !deleted.has(makeFullMid(message)) && !(cutOff !== undefined && message.mid! <= cutOff);
  };
  const goneChannels = new Set<PeerId>();
  const isOfChannelKept = (message: Message.message) => !goneChannels.has(message.peerId!);
  let revalidateAfterLoads: Set<PeerId> | undefined;
  // Replay rereads after pending pages commit: those pages may contain posts missing from the current model.
  let lateAfterLoads: [PeerId, Promise<NewsReread>, number][] | undefined;
  let recheckAfterLoads = false;
  let revalidating = 0, editsCount = 0, applyingReread = false;
  const editsSeen = new Map<string, number>();
  let loads = 0;
  // A newly followed channel may have posts anywhere in Added, beyond the reach of a refresh.
  let stale = false, invalidations = 0;

  const isAfterRead = (position: NewsFeedPosition) => isPastReadMark(position, readPosition());

  const waitPrepared = async(page: NewsPost[]) => {
    if(page.length && prepare && !destroyed) {
      const at = epoch;
      await withTimeout(Promise.resolve(prepare(page, () => !destroyed && at === epoch)).catch(noop), PREPARE_TIMEOUT);
    }
  };

  // Each tab has its own queue of ads, as Android's. An answer without ads, or a failed one, ends the asking until the
  // feed is opened again.
  const removedAds = new Set<string>();
  const adAnchors = new Map<string, NewsAdAnchor>();
  const [adsPlaced, setAdsPlaced] = createSignal(0);
  let adsAsking = false, adsExhausted = false;
  const isAdWaiting = (item: NewsAd) => !adAnchors.has(item.key);
  const loadAds = () => {
    if(isSearch || adsAsking || adsExhausted || destroyed) {
      return;
    }

    adsAsking = true;
    managers.appNewsManager.getSponsoredMessages(tab === 'forYou').then((result) => {
      adsAsking = false;
      if(destroyed) {
        return;
      }

      const answer = result._ === 'messages.sponsoredMessages' ? result : undefined;
      const known = new Set(ads().map((item) => item.key));
      const fresh = (answer?.messages ?? [])
      .map((ad): NewsAd => ({key: getNewsAdKey(ad), ad}))
      .filter((item) => !removedAds.has(item.key) && !known.has(item.key));
      // Ads are told apart by their key: an answer of the same ads again would be asked for again at once.
      if(!answer || !fresh.length) {
        adsExhausted = true;
        return;
      }

      const between = answer.posts_between && answer.posts_between > 0 ? answer.posts_between : undefined;
      batch(() => {
        // `first_after_posts` counts from the feed's top: only the first answer places the first ad.
        setAdRule((rule) => ({first: rule?.first ?? Math.max(1, answer.first_after_posts ?? between ?? 1), between}));
        setAds((ads) => [...ads, ...fresh]);
      });
    }, () => {
      adsAsking = false;
      adsExhausted = true;
    });
  };
  // A feed read anew starts its ads over from its top: the ads it placed go with its old posts, the waiting ones stay.
  const restartAds = () => {
    const waiting = ads().filter(isAdWaiting);
    adAnchors.clear();
    batch(() => {
      setAds(waiting);
      setAdsVersion((version) => version + 1);
      setAdsPlaced((version) => version + 1);
    });
    if(!waiting.length) loadAds();
  };

  // Each part retains its first recommendation, even if it joins a card from another batch.
  let attribution = new Map<string, NewsPost['recommendation']>();
  // Detect duplicate batches by all server items, including those filtered out of the view.
  let givenItems = new Set<string>();
  let batches = 0;

  let snapshotRead = isSearch;
  const [outdated, setOutdated] = createSignal(false);
  const loadForYou = async(replace: boolean) => {
    const at = epoch;
    let refresh = replace, opening = false;
    if(!snapshotRead && !replace) {
      snapshotRead = opening = true;
      const askedAt = tells;
      const state = options.fresh ? undefined : await Promise.resolve(managers.appNewsManager.getForYouState()).catch((): undefined => undefined);
      const comeBack = getForYouComeBack(state?.seenAt === undefined ? Infinity : Date.now() - state.seenAt);
      if(destroyed || at !== epoch) return false;
      // The fresh feed is offered at once, not once what is kept has been read and shown.
      if(state?.kept && comeBack === 'outdated') setOutdated(true);
      const batches = state && comeBack !== 'fresh' ?
        await Promise.resolve(managers.appNewsManager.getForYouSnapshot()).catch((): NewsForYouBatch[] => []) :
        [];
      for(const batch of batches) {
        if(destroyed || at !== epoch) break;
        await takeForYou(batch, false, askedAt, true);
      }

      if(destroyed || at !== epoch) return false;
      if(batches.length) {
        if(interestsSlot === undefined) {
          interestsSlot = null;
          setInterestsAfter(interestsOf(posts()));
        }

        return true;
      }

      // Nothing old is shown. A feed that was shown before starts afresh rather than going on.
      replace = true;
      refresh = !!options.fresh || !!state?.kept || state?.seenAt !== undefined;
    }

    const limit = isSearch ? SEARCH_LIMIT : replace ? FOR_YOU_REFRESH : posts().length ? FOR_YOU_MORE : FOR_YOU_FIRST;
    const askedAt = tells;
    let result: NewsForYouBatch;
    try {
      result = await managers.appNewsManager.getForYou({limit, refresh, query});
    } catch(err) {
      // An opening that failed is decided anew by Retry: a fresh feed must not turn into the old one's next page.
      if(opening) snapshotRead = false;
      throw err;
    }

    if(destroyed || at !== epoch) return false;
    return takeForYou(result, replace, askedAt);
  };

  const takeForYou = async(result: NewsForYouBatch, replace: boolean, askedAt: number, restored?: boolean) => {
    rememberServerDates(result.dates);
    const {entries, recommendationId, origins} = result;
    const batchId = ++batches;
    // The batch's own recommendations, the first one of each part: they count once its cards are taken.
    const staged = new Map<string, NewsPost['recommendation']>();
    const given: string[] = result.given ??
      entries.flatMap((entry) => 'messages' in entry ? entry.messages.map((message) => makeFullMid(message)) : []);
    const progressed = given.some((key) => replace || !givenItems.has(key));
    // A dismissed group can gain parts for Undo, but those parts must not reappear in another card.
    const ofDismissed = new Set(result.ofDismissed);
    const shownParts = ofDismissed.size ? new Set(posts().flatMap((post) => post.parts.flatMap((part) => [makeFullMid(part), getNewsPostKey(part)]))) : undefined;
    const isOfDismissed = (message: Message.message) => !!shownParts && ofDismissed.has(makeFullMid(message));
    const isShown = (message: Message.message) => !!shownParts && (shownParts.has(makeFullMid(message)) || shownParts.has(getNewsPostKey(message)));
    given.forEach((key) => {
      const origin = origins?.[key as FullMid];
      if(origin && !staged.has(key)) staged.set(key, {...origin, batch: batchId});
    });

    const items: NewsItemGiven[] = [];
    // A card's rank orders it among its batch's items. What is reported is each part's own rank, counted over
    // posts as the server gave them (the manager's `origins`): every part of an album has one.
    let interestsRank: number | undefined, rank = 0, postRank = 0;
    for(const entry of entries) {
      if(!('messages' in entry)) {
        interestsRank ??= rank;
        continue;
      }

      ++rank;
      const joinsShown = entry.messages.some((message) => isOfDismissed(message) && isShown(message));
      const messages = entry.messages.filter((message) => isAlive(message) && (!isOfDismissed(message) || joinsShown || isShown(message)));
      entry.messages.forEach((message) => {
        const key = makeFullMid(message);
        postRank = origins?.[key]?.rank ?? postRank + 1;
        if(!staged.has(key) && messages.includes(message)) staged.set(key, {id: recommendationId, rank: postRank, batch: batchId});
      });
      if(messages.length) items.push({messages, rank});
    }

    const itemsNow = () => items.filter((item) => item.messages.every((message) => !isAlive(message) || !goneChannels.has(message.peerId!)));
    const putBatch = (into: NewsModel) => putIn(into, itemsNow(), askedAt, {id: batchId, recommendationId}, replace);

    const shown = posts().length;
    if(!await takePage(putBatch, items.flatMap((item) => item.messages), replace)) {
      return false;
    }

    // A fresh feed takes the place of the old one's records too.
    if(replace) {
      attribution = staged;
      givenItems = new Set(given);
      interestsSlot = undefined;
    } else {
      staged.forEach((recommendation, key) => {
        if(!attribution.has(key)) attribution.set(key, recommendation);
      });
      given.forEach((key) => givenItems.add(key));
    }

    const cards = cardsOf(model);
    if(!isSearch && interestsSlot === undefined) {
      if(interestsRank !== undefined) interestsSlot = {batch: batchId, rank: interestsRank};
      else if(!restored) interestsSlot = null;
    }

    commit(() => {
      if(replace) {
        setFailed(false);
        setOutdated(false);
      }

      if(replace && shown) restartAds();
      if(!restored) setIsEnd(isSearch || !progressed);
    }, cards, replace);

    return true;
  };

  let newestKnown: NewsFeedPosition | undefined;
  // Advance by the raw page even if no card was visible. Never request the same exhausted cursor again.
  let newerFrom: NewsFeedPosition | undefined, newerExhausted: NewsFeedPosition | undefined;
  // A new part of an existing album can appear above a gap without filling it. Resume below the gap.
  let belowGap: NewsFeedPosition | undefined;
  const newerOffset = () => laterPosition(belowGap ?? placeOf(posts()[0]), newerFrom);
  let openedAtRead = false;
  const [opening, setOpening] = createSignal<ReadonlySet<string>>();
  const newestOf = (messages: Message.message[]) => {
    return messages.reduce<NewsFeedPosition | undefined>((newest, message) => laterPosition(newest, getFeedPosition(message, serverDates)), undefined);
  };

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

  const putPage = (into: NewsModel, messages: Message.message[], askedAt: number, anew?: boolean) => {
    return putIn(into, messages.filter(isOfChannelKept).map((message) => ({messages: [message]})), askedAt, undefined, anew);
  };
  const isHeldMessage = (message: Message.message) => {
    const album = getNewsMessageAlbum(message);
    return model.grouping.byMessage.has(makeFullMid(message)) || (album !== undefined && model.grouping.byAlbum.has(album));
  };

  let epoch = 0;

  const loadAdded = async(anew?: boolean, replace?: boolean) => {
    const at = epoch, askedAt = tells;
    const asked = replace ? undefined : offsetPosition;
    // Only the first open starts around the read mark, as on iOS. An explicit reload starts at the newest post.
    const around = !replace && !asked && !posts().length && !openedAtRead;
    const result = await loadAddedPage(asked, anew, undefined, around);
    // A short upper half usually reaches the newest post, unless the server reports a newer one that was
    // filtered out.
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

    const shown = posts().length;
    if(!await takePage((into) => putPage(into, result.messages, askedAt, replace), result.messages, replace)) {
      return;
    }

    const lastMessage = result.messages[result.messages.length - 1];
    offsetPosition = result.minPosition ?? (lastMessage ? getFeedPosition(lastMessage, serverDates) : offsetPosition);
    const stuck = (!!asked && !!offsetPosition && compareFeedPositions(offsetPosition, asked) >= 0) ||
      (!offsetPosition && !!(result.given ?? result.messages.length));
    const opened = around ? new Set(result.messages.map((message) => model.grouping.byMessage.get(makeFullMid(message))?.key).filter((key): key is string => !!key)) : undefined;
    commit(() => {
      setIsEnd(!(result.given ?? result.messages.length) || stuck);
      setFailed(false);
      if(replace) setHasNewer(false);
      if(replace && shown) restartAds();
      if(opened || replace) setOpening(opened);
    }, undefined, replace);
    return true;
  };

  const refreshAdded = async(newer?: boolean): Promise<number> => {
    if(stale && posts().length) {
      await reload();
      return 0;
    }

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

    const pageTop = newer ? newestOf(result.messages) : undefined;
    if(pageTop && isPastReadMark(pageTop, from)) newerFrom = pageTop;
    else if(newer) newerExhausted = from;

    if(!posts().length) {
      return refreshAdded();
    }

    const top = posts()[0], topPlace = belowGap ?? placeOf(top), sameTop = !belowGap;
    const alive = result.messages.filter(isAlive);
    const pageGroups = [...collect(alive, getNewsPostKey)];
    const isAtTopOrBelow = (parts: Message.message[]) => compareFeedPositions(groupPosition(parts, serverDates), topPlace) <= 0;

    // Test overlap against all returned posts. A full page without overlap must not splice a gap into the
    // visible history.
    const reaches = newer || pageGroups.some(([key, parts]) => (sameTop && key === top.key) || isAtTopOrBelow(parts));
    const isWhole = (result.given ?? result.messages.length) >= ADDED_PAGE;
    if(!reaches && isWhole) {
      belowGap ??= placeOf(top);
      putPage(model, alive.filter(isHeldMessage), askedAt);
      commit(() => setHasNewer(true));
      return 0;
    }

    if(!newer || !isWhole) belowGap = undefined;
    setHasNewer(!!newer && isWhole);

    // Apply restrictions immediately: preparation or the replacement load can fail or be superseded.
    const withheldNow = alive.filter((message) => isHeldMessage(message) && isWithheld([message]));
    if(withheldNow.length) {
      putPage(model, withheldNow, askedAt);
      commit();
    }

    const isHeld = (key: string) => model.grouping.byMessage.has(key) || model.grouping.byAlbum.has(key);
    if(pageGroups.some(([key, parts]) => !isHeld(key) && !!makeNewsPost(parts) && isAtTopOrBelow(parts))) {
      await reload();
      return 0;
    }

    await prepareTake((into) => putPage(into, alive, askedAt), alive);
    if(destroyed || at !== epoch) {
      return 0;
    }

    const shown = new Set(posts().map((post) => post.key));
    const topNow = posts()[0] ?? top;
    putPage(model, result.messages, askedAt);
    const cards = cardsOf(model);
    commit(undefined, cards);
    return cards.filter((card) => !shown.has(card.key) && compareFeedPositions(placeOf(card), placeOf(topNow)) > 0).length;
  };

  const run = async<T>(load: () => Promise<T>, flag: (value: boolean) => void, isRefresh?: boolean): Promise<T | undefined> => {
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

  let loaded = false, loadingRun: Promise<unknown> | undefined;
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

  const loadNewer = async() => {
    if(!isAdded || isSearch || !hasNewer() || loading() || refreshing() || failed() || destroyed || !posts().length) {
      return 0;
    }

    const exhausted = newerExhausted;
    if(exhausted && !compareFeedPositions(newerOffset(), exhausted)) {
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

    if(loading()) {
      const at = epoch;
      setRefreshing(true);
      await loadingRun;
      if(destroyed || at !== epoch) {
        return 0;
      }
    }

    // For you has no newer page to put on top: a fresh feed takes the old one's place.
    if(!isAdded) {
      await reload();
      return posts().length;
    }

    return (await run(() => refreshAdded(), setRefreshing, true)) ?? 0;
  };

  let retryReload = false, reloading: Promise<boolean> | undefined;
  const reload = () => reloading ??= reloadNow().finally(() => reloading = undefined);
  const reloadNow = async() => {
    if(destroyed || isSearch) {
      return false;
    }

    ++epoch;
    loaded = snapshotRead = openedAtRead = true;
    const asked = invalidations;
    deleted.clear();
    batch(() => {
      setFailed(false);
      setLoading(false);
      setRefreshing(false);
    });
    const shown = posts().length > 0;
    const load = () => isAdded ? loadAdded(true, true) : loadForYou(true);
    const replaced = await (loadingRun = run<unknown>(load, shown ? setRefreshing : setLoading, shown));
    if(replaced && invalidations === asked) stale = false;
    retryReload = failed();
    return !!replaced;
  };

  let unsentRead: NewsFeedPosition | undefined;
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
  const advanceRead = (position: NewsFeedPosition) => {
    if(isAfterRead(position)) setReadPosition(unsentRead = position);
    return !!unsentRead;
  };

  const markRead = (post: NewsPost) => {
    if(isAdded && advanceRead(placeOf(post))) {
      sendRead();
    }
  };

  const markAllRead = () => {
    const first = posts()[0];
    const position = laterPosition(newestKnown, first && placeOf(first));
    if(!isAdded || !position || !advanceRead(position)) {
      return;
    }

    sendRead.clearTimeout();
    flushRead();
  };

  const onRead = (position: NewsFeedPosition) => {
    if(isAdded && isAfterRead(position)) {
      setReadPosition(position);
    }
  };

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
      let anchor: string | undefined;
      for(const post of posts()) {
        if(keys.has(post.key) && isNewsPostUnread(post, mark, serverDates)) anchor = post.key;
      }

      return anchor;
    },
    hasNewer,
    outdated,
    markOutdated: () => {
      if(!isAdded && !isSearch && posts().length) setOutdated(true);
    },
    ads,
    adRule,
    adsVersion,
    adAnchors: () => (adsPlaced(), adAnchors),
    placeAds: (anchors) => {
      if(!anchors.length) return;
      anchors.forEach((anchor) => adAnchors.set(anchor.ad.key, anchor));
      setAdsPlaced((version) => version + 1);
    },
    waitingAds: () => ads().filter(isAdWaiting),
    moreAds: () => {
      if(!ads().some(isAdWaiting)) loadAds();
    },
    newAdsSession: () => {
      adsExhausted = false;
      if(loaded && !ads().length) loadAds();
    },
    dropAfter: (key) => {
      if(isAdded || isSearch || destroyed) {
        return;
      }

      const groups = model.groups;
      const at = groups.findIndex((group) => group.key === key);
      const gone = new Set(at === -1 ? [] : groups.slice(at + 1));
      if(!gone.size) {
        return;
      }

      const parts = [...gone].flatMap((group) => group.parts) as FullMid[];
      accountManagers.appNewsManager.dropForYouPosts(parts);
      dropGroups(gone);
      parts.forEach((id) => {
        givenItems.delete(id);
        attribution.delete(id);
      });
      commit(() => setIsEnd(false));
    },
    loadMore,
    retry: () => {
      setFailed(false);
      if(retryReload) {
        retryReload = false;
        return reload().then(noop);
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
      if(loads) toldAt.set(id, ++tells);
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
      const mids = new Set(channelParts(peerId).map((part) => part.mid!).filter((mid) => mid <= availableMinMid));
      if(mids.size) feed.removeMessages(peerId, mids);
    },
    removeAd: (key) => {
      removedAds.add(key);
      if(adAnchors.delete(key)) setAdsPlaced((version) => version + 1);
      setAds((ads) => ads.filter((item) => item.key !== key));
    },
    channelMids: (peerId) => filterUnique(channelParts(peerId).map((part) => part.mid!)),
    channels: () => (held(), filterUnique(channelParts().map((part) => part.peerId!))),
    revalidate: async(peerId, shared, late, since) => {
      if(loads) {
        if(late && shared) (lateAfterLoads ??= []).push([peerId, shared, since ?? editsCount]);
        else (revalidateAfterLoads ??= new Set()).add(peerId);
      }

      const partsOf = () => channelParts(peerId);
      const shown = new Map(partsOf().map((part) => [part.mid!, part]));
      if(!shown.size || destroyed) {
        return;
      }

      // Rereads may finish out of order. An explicit deletion is final; a failed read isn't a deletion.
      const seenBefore = since ?? editsCount;
      ++revalidating;
      const result = await (shared ?? managers.appNewsManager.reloadPosts(peerId, [...shown.keys()])).catch((): undefined => undefined);
      if(!--revalidating) queueMicrotask(() => revalidating || lateAfterLoads || editsSeen.clear());
      if(!result || destroyed) {
        return;
      }

      const now = new Map(partsOf().map((part) => [part.mid!, part]));
      changingAsOne(() => {
        applyingReread = true;
        try {
          result.posts.forEach((message) => {
            const part = now.get(message.mid!);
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
    destroy: () => {
      destroyed = true;
      if(sendRead.isDebounced()) {
        sendRead.clearTimeout();
        flushRead();
      }
    }
  };

  return feed;
}

export type NewsAdAnchor = {ad: NewsAd, after: string, index: number};

const placedKeys = new WeakMap<Map<string, NewsAdAnchor>, string[]>();

/**
 * The placed ads among `postKeys`, by the post each follows. A seen ad whose post is gone follows the nearest
 * surviving predecessor in the previous order; an unseen one waits for a new place.
 */
export function placeNewsAds(postKeys: string[], anchors: Map<string, NewsAdAnchor>, isSeen: (ad: NewsAd) => boolean) {
  const placed = new Map<string, NewsAd>();
  const index = new Map(postKeys.map((key, idx) => [key, idx]));
  const put = (ad: NewsAd, at: number) => {
    placed.set(postKeys[at], ad);
    anchors.set(ad.key, {ad, after: postKeys[at], index: at});
  };

  const previous = placedKeys.get(anchors);
  const [present, lost] = partition([...anchors.values()].sort((a, b) => a.index - b.index), (anchor) => index.has(anchor.after));
  for(const anchor of present) {
    const at = index.get(anchor.after);
    if(at !== undefined && !placed.has(postKeys[at])) put(anchor.ad, at);
    else anchors.delete(anchor.ad.key);
  }

  for(const anchor of lost) {
    if(!isSeen(anchor.ad)) {
      anchors.delete(anchor.ad.key);
      continue;
    }

    const was = previous ? previous.indexOf(anchor.after) : -1;
    let at = Math.min(anchor.index, postKeys.length) - 1;
    if(previous && was !== -1) {
      const before = previous.slice(0, was).reverse().find((key) => index.has(key));
      at = before === undefined ? -1 : (index.get(before) ?? -1);
    }

    while(at >= 0 && placed.has(postKeys[at])) --at;
    if(at >= 0) put(anchor.ad, at);
    else anchors.delete(anchor.ad.key);
  }

  placedKeys.set(anchors, postKeys);
  return placed;
}

export const NEWS_AD_SCREENS = 2;

const lastAdAt = (index: ReadonlyMap<string, number>, anchors: ReadonlyMap<string, NewsAdAnchor>) => {
  let last = -1;
  anchors.forEach((anchor) => last = Math.max(last, index.get(anchor.after) ?? -1));
  return last;
};

/**
 * The posts the next ad may follow, after the one placed after post `last` (-1: none yet); undefined when none may.
 * After the first, an ad goes only between posts: the last loaded post may yet have more after it, or be the end.
 */
function getNewsAdRange(last: number, rule: NewsAdRule, ended: boolean, count: number) {
  const after = last !== -1;
  const step = after ? rule.between : rule.first;
  if(step === undefined) return;
  const from = last + step;
  const end = after ? count - 1 : count;
  // The posts have ended with none placed: the first ad stands at their very bottom.
  const bottom = !after && ended && count > 0;
  return from < end || bottom ? {from, end, bottom} : undefined;
}

export const hasNewsAdPlace = (postKeys: string[], anchors: ReadonlyMap<string, NewsAdAnchor>, rule: NewsAdRule, ended: boolean) => {
  return !!getNewsAdRange(lastAdAt(new Map(postKeys.map((key, idx) => [key, idx])), anchors), rule, ended, postKeys.length);
};

/**
 * Places the waiting ads, in order: the first after `rule.first` posts, each next one `rule.between` posts after the
 * one before, never earlier, and only once the posts since it fill `NEWS_AD_SCREENS` screens. An ad goes only where it
 * comes in out of sight, below the screen.
 */
export function placeWaitingNewsAds(options: {
  postKeys: string[],
  anchors: ReadonlyMap<string, NewsAdAnchor>,
  waiting: NewsAd[],
  rule: NewsAdRule,
  ended: boolean,
  screen: number,
  /** The height the post adds to the list: a share of its row where several stand in one. */
  heightOf: (index: number) => number,
  /** An ad after the post would come in below the screen. */
  isBelowSight: (index: number) => boolean
}): NewsAdAnchor[] {
  const {postKeys, rule, ended, screen, heightOf, isBelowSight} = options;
  const waiting = options.waiting.slice();
  let last = lastAdAt(new Map(postKeys.map((key, idx) => [key, idx])), options.anchors);
  const out: NewsAdAnchor[] = [];
  while(waiting.length) {
    const range = getNewsAdRange(last, rule, ended, postKeys.length);
    if(!range) break;
    let at = -1, gap = 0;
    for(let k = last + 1; k < range.end; ++k) {
      gap += heightOf(k);
      if(k < range.from || (last !== -1 && gap < NEWS_AD_SCREENS * screen) || !isBelowSight(k)) continue;
      at = k;
      break;
    }

    if(at === -1 && range.bottom) at = postKeys.length - 1;
    if(at === -1) break;
    const ad = waiting.shift();
    if(!ad) break;
    out.push({ad, after: postKeys[at], index: at});
    last = at;
  }

  return out;
}

const isPastReadMark = (position: NewsFeedPosition, mark: NewsFeedPosition | undefined) => !mark || compareFeedPositions(position, mark) > 0;

export function isNewsPostUnread(post: NewsPost, mark: NewsFeedPosition | undefined, dates?: NewsServerDates) {
  return isPastReadMark(postPosition(post, dates), mark);
}
