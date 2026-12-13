import '@helpers/peerIdPolyfill';
import {getNewsGallery} from '@components/news/bubbleHost';
import {createEffect, createRoot, on} from 'solid-js';
import type {FeedPosition, Message} from '@layer';
import {createNewsFeed, getNewsPostKey, getNewsWholeRows, NewsAd, NewsAdAnchor, NewsFeed, NewsPost, NewsTab, placeNewsAds} from '@components/news/feed';
import {setIgnoredRestrictionReasons} from '@helpers/restrictions';
import pause from '@helpers/schedulers/pause';
import apiManagerProxy from '@lib/apiManagerProxy';
import deferred from '@/tests/helpers/deferred';

// * the channels' restrictions are read from the tab's mirror of them, which a unit test has none of
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: (): undefined => undefined}}));

// News's feeds as the server keeps them, read as the official clients read them: For you a batch at a time in the
// server's order, Added paged down by position with a read mark of its own, and the ads put where the server says.

const CHANNEL = (7 as ChatId).toPeerId(true);

const post = (id: number, extra: Partial<Message.message> = {}) => ({
  _: 'message', mid: id, id, peerId: CHANNEL, date: 1000 + id, message: 'post ' + id, pFlags: {}, ...extra
}) as any as Message.message;

const position = (id: number): FeedPosition.feedPosition => ({
  _: 'feedPosition', date: 1000 + id, peer: {_: 'peerChannel', channel_id: 7}, id
});

const photo = {_: 'messageMediaPhoto', photo: {_: 'photo', id: 1, sizes: [] as any[]}, pFlags: {}};

// * `prepare`: what happens as each page is prepared (`createNewsFeed`'s), with the feed and the page's posts;
// * `beforePrepend`: the feed's, as posts go in among those shown
function setup(
  tab: NewsTab,
  appNewsManager: any,
  prepare?: (feed: NewsFeed, posts: NewsPost[]) => void,
  beforePrepend?: () => (() => void) | void
) {
  const managers = {
    appNewsManager: {
      getSponsoredMessages: vi.fn(async() => ({_: 'messages.sponsoredMessagesEmpty'})),
      readAddedFeed: vi.fn(async() => {}),
      // * nothing kept on this device
      getForYouSnapshot: vi.fn(async(): Promise<any[]> => []),
      ...appNewsManager
    }
  } as any;
  const feed: NewsFeed = createRoot(() => createNewsFeed({managers, tab, query: '', prepare: prepare && ((posts) => prepare(feed, posts)), beforePrepend}));
  return {feed, managers};
}

// * For you's answers, a batch at a time: each of its groups an item
const forYouQueue = (batches: any[]) => async() => ({entries: batches.shift().map((messages: any[]) => ({messages}))});

describe('For you', () => {
  test('takes 100 posts first, 40 more after, and a refresh of 100 goes on top without what is there already', async() => {
    const batches = [[1, 2, 3], [4, 5], [6, 1, 7]];
    const getForYou = vi.fn(async() => ({entries: batches.shift().map((id) => ({messages: [post(id)]})), recommendationId: 9}));
    const {feed} = setup('forYou', {getForYou});

    await feed.loadMore();
    await feed.loadMore();
    expect(await feed.refresh()).toBe(2);

    expect(getForYou.mock.calls.map(([options]: any[]) => [options.limit, !!options.refresh])).toEqual([[100, false], [40, false], [100, true]]);
    expect(feed.posts().map((post) => post.message.id)).toEqual([6, 7, 1, 2, 3, 4, 5]);
    expect(feed.posts()[0].recommendation).toEqual({id: 9, rank: 1, batch: 3});
  });

  test('shows what was kept on this device first, batch by batch, then asks the server for the next ones', async() => {
    const batch = (ids: number[], recommendationId: number) => ({
      entries: ids.map((id) => ({messages: [post(id)]})),
      recommendationId,
      given: ids.map((id) => CHANNEL + '_' + id),
      dates: {}
    });
    const getForYou = vi.fn(async(options: any) => batch(options.refresh ? [30] : [20], 3));
    const {feed} = setup('forYou', {getForYouSnapshot: async() => [batch([10, 11], 1), batch([12], 2)], getForYou});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 11, 12]);
    expect(getForYou).not.toHaveBeenCalled();
    expect(feed.restored()).toBe(true);
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.id)).toEqual([30, 10, 11, 12, 20]);
    expect(getForYou.mock.calls.map(([options]: any[]) => [options.limit, !!options.refresh])).toEqual([[40, false], [100, true]]);
  });

  test('what was kept on this device says nothing of where the server\'s paging ends, and a forbidden channel\'s posts stay out', async() => {
    const batch = (ids: number[], peerId = CHANNEL) => ({
      entries: ids.map((id) => ({messages: [{...post(id), peerId}]})),
      recommendationId: 1,
      given: ids.map((id) => peerId + '_' + id),
      dates: {}
    });
    const FORBIDDEN = (9 as ChatId).toPeerId(true);
    const getChat = vi.spyOn(apiManagerProxy, 'getChat').mockImplementation((chatId: ChatId) => {
      return (chatId === 9 ? {_: 'channelForbidden', id: 9} : undefined) as any;
    });
    try {
      const getForYou = vi.fn(async() => batch([20]));
      const {feed} = setup('forYou', {getForYouSnapshot: async() => [batch([10]), batch([10]), batch([11], FORBIDDEN)], getForYou});
      await feed.loadMore();
      expect(feed.posts().map((post) => post.message.id)).toEqual([10]);
      expect(feed.isEnd()).toBe(false);
      await feed.loadMore();
      expect(feed.posts().map((post) => post.message.id)).toEqual([10, 20]);
    } finally {
      getChat.mockRestore();
    }
  });

  test('makes no card of posts of a card said Not Interested, but a card it shows takes such a part in', async() => {
    const part = (id: number) => post(id, {grouped_id: '5', media: photo as any, message: id === 21 ? 'caption' : ''});
    const batches: any[] = [
      {entries: [{messages: [part(21)]}, {messages: [post(30)]}], recommendationId: 1},
      {entries: [{messages: [part(22)]}, {messages: [post(31)]}], recommendationId: 2, ofDismissed: [CHANNEL + '_22', CHANNEL + '_31']}
    ];
    const {feed} = setup('forYou', {getForYou: async() => batches.shift()});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[21, 22], [30]]);
  });

  test('gives a card said Not Interested here a post the server groups with one of it, so its Undo shows it whole', async() => {
    const batches: any[] = [
      {entries: [{messages: [post(40)]}], recommendationId: 1},
      {entries: [{messages: [post(40), post(41)]}], recommendationId: 2, ofDismissed: [CHANNEL + '_40', CHANNEL + '_41']}
    ];
    const {feed} = setup('forYou', {getForYou: async() => batches.shift()});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[40, 41]]);
  });

  test('keeps a post of a card said Not Interested here out of another card the server groups it with', async() => {
    const {feed} = setup('forYou', {getForYou: async() => ({entries: [{messages: [post(40), post(41)]}], recommendationId: 1, ofDismissed: [CHANNEL + '_41']})});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[40]]);
  });

  test('ends with a batch that brings nothing new', async() => {
    const batches = [[1, 2], [2, 1]];
    const {feed} = setup('forYou', {getForYou: async() => ({entries: batches.shift().map((id) => ({messages: [post(id)]}))})});
    await feed.loadMore();
    expect(feed.isEnd()).toBe(false);
    await feed.loadMore();
    expect(feed.isEnd()).toBe(true);
  });

  test('asks about the interests where the server first put the question, and nowhere else after', async() => {
    const batches = [
      [{messages: [post(1)]}, {messages: [post(2)]}, {interests: true}, {messages: [post(3)]}],
      [{interests: true}, {messages: [post(4)]}]
    ];
    const {feed} = setup('forYou', {getForYou: async() => ({entries: batches.shift()})});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.interestsAfter()).toBe(feed.posts()[1].key);
  });

  test('asks about the interests on top where the server put the question nowhere, as the iOS client does', async() => {
    const batches = [[{messages: [post(1)]}, {messages: [post(2)]}], [{interests: true}, {messages: [post(3)]}]];
    const {feed} = setup('forYou', {getForYou: async() => ({entries: batches.shift()})});
    await feed.loadMore();
    expect(feed.interestsAfter()).toBe(null);
    // * one block only: the server's question later on does not move it
    await feed.loadMore();
    expect(feed.interestsAfter()).toBe(null);
  });

  test('shows an album as one post, its pictures in the order they were sent', async() => {
    const parts = [post(12, {grouped_id: '5', media: photo as any, message: ''}), post(11, {grouped_id: '5', media: photo as any})];
    const {feed} = setup('forYou', {getForYou: async() => ({entries: [{messages: parts}]})});
    await feed.loadMore();
    expect(feed.posts()).toHaveLength(1);
    expect(getNewsGallery(feed.posts()[0]).map((part) => part.id)).toEqual([11, 12]);
    expect(feed.posts()[0].message.id).toBe(11);
  });
});

describe('Added', () => {
  test('goes on from where the server said the page ended, or from its last post', async() => {
    const pages = [
      {messages: [post(9), post(8)], minPosition: position(8)},
      {messages: [post(7), post(6)]},
      {messages: []}
    ];
    const getAddedFeed = vi.fn(async() => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    await feed.loadMore();
    await feed.loadMore();

    expect(getAddedFeed.mock.calls.map(([options]: any[]) => options.offsetPosition?.id)).toEqual([undefined, 8, 6]);
    expect(feed.posts().map((post) => post.message.id)).toEqual([9, 8, 7, 6]);
    expect(feed.isEnd()).toBe(true);
  });

  test('joins an album the page ended in with its rest on the next page', async() => {
    const pages = [
      {messages: [post(10), post(9, {grouped_id: '3'})]},
      {messages: [post(8, {grouped_id: '3'}), post(7)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [9, 8], [7]]);
  });

  test('a refresh puts the newer posts on top; a whole page of nothing shown is a gap, read anew by reload', async() => {
    const pages: any[] = [
      {messages: [post(5), post(4)]},
      {messages: [post(7), post(6), post(5)]},
      {messages: Array.from({length: 40}, (_, idx) => post(200 - idx))},
      {messages: [post(200), post(199)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();

    expect(await feed.refresh()).toBe(2);
    expect(feed.posts().map((post) => post.message.id)).toEqual([7, 6, 5, 4]);

    expect(await feed.refresh()).toBe(0);
    expect(feed.hasNewer()).toBe(true);
    expect(feed.posts()).toHaveLength(4);

    await feed.reload();
    expect(feed.hasNewer()).toBe(false);
    expect(feed.posts().map((post) => post.message.id)).toEqual([200, 199]);
  });

  test('Added opens around its read mark; with a whole half of it unread, what is over its top is paged in as it is read on up', async() => {
    const unread = Array.from({length: 50}, (_, idx) => post(300 - idx));
    const pages: any[] = [
      // * around the read mark: 50 unread over it, the read ones under it
      {messages: [...unread, post(100), post(99)], readPosition: position(100)},
      // * the newest page does not reach what is shown: a gap
      {messages: Array.from({length: 40}, (_, idx) => post(500 - idx))},
      // * the page over the top: a whole one, and then the rest up to the newest
      {messages: Array.from({length: 40}, (_, idx) => post(340 - idx))},
      {messages: [post(342), post(341)]}
    ];
    const getAddedFeed = vi.fn(async(options: any) => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    expect(getAddedFeed.mock.calls[0][0]).toMatchObject({limit: 100, addOffset: -50, offsetToMaxRead: true});
    expect(getAddedFeed.mock.calls[1][0].offsetPosition).toBeUndefined();
    expect(feed.hasNewer()).toBe(true);
    expect(feed.posts()[0].message.id).toBe(300);

    expect(await feed.loadNewer()).toBe(40);
    expect(getAddedFeed.mock.calls[2][0]).toMatchObject({offsetPosition: position(300), addOffset: -40});
    expect(feed.posts()[0].message.id).toBe(340);
    expect(feed.hasNewer()).toBe(true);

    expect(await feed.loadNewer()).toBe(2);
    expect(feed.posts().slice(0, 3).map((post) => post.message.id)).toEqual([342, 341, 340]);
    expect(feed.hasNewer()).toBe(false);
    expect(await feed.loadNewer()).toBe(0);
    expect(getAddedFeed).toHaveBeenCalledTimes(4);
  });

  test('Added whose read mark has fewer unread posts over it than asked for holds its newest: none is looked for', async() => {
    const getAddedFeed = vi.fn(async() => ({messages: [post(3), post(2), post(1)], readPosition: position(2)}));
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    expect(getAddedFeed).toHaveBeenCalledTimes(1);
    expect(feed.hasNewer()).toBe(false);
  });

  test('Retry after a read anew of an empty Added failed reads it anew from the top', async() => {
    const answers: any[] = [{messages: []}, Promise.reject(new Error('network')), {messages: [post(3)]}];
    answers[1].catch(() => {});
    const getAddedFeed = vi.fn(() => answers.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    expect(feed.isEnd()).toBe(true);
    await feed.reload();
    expect(feed.failed()).toBe(true);
    await feed.retry();
    expect(getAddedFeed).toHaveBeenCalledTimes(3);
    expect(feed.posts().map((post) => post.message.id)).toEqual([3]);
  });

  test('is read up to a post once, after it stood half a second, and never back', async() => {
    vi.useFakeTimers();
    try {
      const {feed, managers} = setup('added', {
        getAddedFeed: async() => ({messages: [post(3), post(2), post(1)], readPosition: position(1)})
      });
      await feed.loadMore();
      const [third, second] = feed.posts();

      feed.markRead(second);
      feed.markRead(third);
      await vi.advanceTimersByTimeAsync(500);
      expect(managers.appNewsManager.readAddedFeed).toHaveBeenCalledTimes(1);
      expect(managers.appNewsManager.readAddedFeed).toHaveBeenCalledWith(position(3));

      feed.markRead(second);
      feed.onRead(position(2));
      await vi.advanceTimersByTimeAsync(500);
      expect(managers.appNewsManager.readAddedFeed).toHaveBeenCalledTimes(1);
      expect(feed.readPosition().id).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a read mark still waiting its half second goes as the feed is let go (another account taking the tab)', async() => {
    vi.useFakeTimers();
    try {
      const {feed, managers} = setup('added', {
        getAddedFeed: async() => ({messages: [post(3), post(2), post(1)], readPosition: position(1)})
      });
      await feed.loadMore();
      feed.markRead(feed.posts()[0]);
      feed.destroy();
      expect(managers.appNewsManager.readAddedFeed).toHaveBeenCalledTimes(1);
      expect(managers.appNewsManager.readAddedFeed).toHaveBeenCalledWith(position(3));
      await vi.advanceTimersByTimeAsync(500);
      expect(managers.appNewsManager.readAddedFeed).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('what changes after a feed was read', () => {
  // * what a card cannot show: no words, no picture and nothing its bubble draws (a file, a poll would be drawn there)
  const file = {_: 'messageMediaUnsupported'};
  // * a photo of an album, with no caption but the one given; one of another album, with its post's; a file with no
  // * caption, which makes no card
  const part = (id: number, extra: any = {}) => post(id, {grouped_id: '5', media: photo as any, message: '', ...extra});
  const album = (id: number, extra: any = {}) => post(id, {grouped_id: '3', media: photo as any, ...extra});
  const bare = (id: number, extra: any = {}) => post(id, {media: file as any, message: '', ...extra});

  // * Added of an album over two pages, the part the second brings restricted; `deleted` go as that page is prepared
  const loadAlbumOverTwoPages = async(deleted: number[]) => {
    const pages: any[] = [
      {messages: [post(20), album(10, {date: 1015})]},
      {messages: [album(9, {date: 1015, ...restricted}), post(7)]}
    ];
    let prepared = 0;
    const {feed} = setup('added', {
      getAddedFeed: async() => pages.shift()
    }, (feed) => {
      if(++prepared === 2) feed.removeMessages(CHANNEL, new Set(deleted));
    });
    await feed.loadMore();
    await feed.loadMore();
    return feed;
  };

  test('an album whose first page has nothing to show is shown with the caption its next page brings', async() => {
    const pages = [
      {messages: [post(10), post(9, {grouped_id: '3', message: '', media: file as any})]},
      {messages: [post(8, {grouped_id: '3', media: photo as any}), post(7)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([10]);
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [9, 8], [7]]);
  });

  test('a channel joined meanwhile, its posts among those shown, has Added read anew: from its first page, going on after it', async() => {
    const other = (8 as ChatId).toPeerId(true);
    const pages: any[] = [
      {messages: [post(30), post(10)]},
      {messages: []},
      {messages: [post(30), post(20, {peerId: other}), post(10)]},
      {messages: [post(30), post(20, {peerId: other}), post(10)]},
      {messages: [post(5)]}
    ];
    const getAddedFeed = vi.fn(async() => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.isEnd()).toBe(true);
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.id)).toEqual([30, 20, 10]);
    expect(feed.isEnd()).toBe(false);
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([30, 20, 10, 5]);
  });

  test('a post edited since is shown as it is now', async() => {
    const pages: any[] = [
      {messages: [post(2), post(1)]},
      {messages: [post(2, {message: 'edited', edit_date: 2000}), post(1)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.message)).toEqual(['edited', 'post 1']);
  });

  const restricted = {restriction_reason: [{_: 'restrictionReason', platform: 'all', reason: 'porn', text: ''}] as any[]};

  test('a channel\'s history cutoff takes its posts up to there: those shown, and those of a page on its way', async() => {
    const pages: any[] = [{messages: [post(5), post(4)]}, {messages: [post(3), post(2), post(1)]}];
    let prepared = 0;
    const {feed} = setup('added', {
      getAddedFeed: async() => ({...pages.shift(), minPosition: position(1)})
    }, (feed) => {
      // * told as the second page waits for its translations
      if(++prepared === 2) feed.cutOff(CHANNEL, 2);
    });
    await feed.loadMore();
    feed.cutOff(CHANNEL, 4);
    expect(feed.posts().map((post) => post.message.id)).toEqual([5]);
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([5, 3]);
  });

  test('For you names the recommendation each post came in: a part joining a card later its own', async() => {
    const batches: any[] = [
      {entries: [{messages: [post(10)]}, {messages: [part(21)]}], recommendationId: 1},
      {entries: [{messages: [part(22, {message: 'caption'})]}], recommendationId: 2}
    ];
    const {feed} = setup('forYou', {getForYou: async() => batches.shift()});
    await feed.loadMore();
    await feed.loadMore();
    const card = feed.posts().find((post) => post.parts.length === 2);
    expect(feed.recommendationOf(card.parts.find((part) => part.id === 21))).toMatchObject({id: 1, rank: 2});
    expect(feed.recommendationOf(card.message)).toMatchObject({id: 2, rank: 1});
  });

  test('an album of Added a next page gives again keeps an edit of its part over the page\'s older copy', async() => {
    const pages: any[] = [
      {messages: [post(30), part(22, {message: 'caption'})], minPosition: position(22)},
      {messages: [part(22, {message: 'caption'}), part(21), post(10)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    feed.editMessage(part(22, {message: 'edited', edit_date: 2000}));
    await feed.loadMore();
    const album = feed.posts().find((post) => post.parts.length === 2);
    expect(album.message.message).toBe('edited');
  });

  test('a reading answered late as a page is prepared is applied to that page once it is in, not asked again', async() => {
    const reloadPosts = vi.fn();
    const {feed} = setup('forYou', {
      getForYou: async() => ({entries: [{messages: [post(3)]}, {messages: [post(2)]}]}),
      reloadPosts
    }, (feed) => {
      feed.revalidate(CHANNEL, Promise.resolve({posts: [post(3, {message: 'now', edit_date: 2000}) as any], gone: [2]}), true);
    });
    await feed.loadMore();
    await pause(0);
    expect(feed.posts().map((post) => [post.message.id, post.message.message])).toEqual([[3, 'now']]);
    expect(reloadPosts).not.toHaveBeenCalled();
  });

  test('For you restored names the recommendation each post kept came in, not the batch it is kept in', async() => {
    const {feed} = setup('forYou', {
      getForYouSnapshot: async() => [{entries: [{messages: [post(10), post(11)]}], recommendationId: 1, given: [] as string[], dates: {}, origins: {[CHANNEL + '_11']: {id: 2, rank: 3}}}],
      getForYou: async() => ({entries: [] as any[]})
    });
    await feed.loadMore();
    const card = feed.posts()[0];
    expect(feed.recommendationOf(card.parts.find((part) => part.id === 10))).toMatchObject({id: 1, rank: 1});
    expect(feed.recommendationOf(card.parts.find((part) => part.id === 11))).toMatchObject({id: 2, rank: 3});
  });

  test('For you keeps an album out whose part is restricted in a group it is not first in, for a later batch too', async() => {
    const batches: any[] = [
      {entries: [{messages: [post(10), part(21, restricted)]}, {messages: [post(30)]}]},
      {entries: [{messages: [part(22, {message: 'caption'})]}, {messages: [post(40)]}]}
    ];
    const {feed} = setup('forYou', {getForYou: async() => batches.shift()});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[30], [40]]);
  });

  test('a reading answered late, applied again once a page is in, does not take back an edit told since, of its second', async() => {
    let page: () => void;
    const pages: any[] = [{entries: [{messages: [post(3)]}]}, new Promise((resolve) => page = () => resolve({entries: [{messages: [post(2)]}]}))];
    const {feed} = setup('forYou', {getForYou: () => pages.shift()});
    await feed.loadMore();
    const loading = feed.loadMore();
    // * given as the next page is on its way, then 3 edited in the same second, differently
    await feed.revalidate(CHANNEL, Promise.resolve({posts: [post(3, {message: 'read', edit_date: 2000}) as any], gone: [] as number[]}), true);
    feed.editMessage(post(3, {message: 'pushed', edit_date: 2000}));
    page();
    await loading;
    await pause(0);
    expect(feed.posts().find((post) => post.message.id === 3).message.message).toBe('pushed');
  });

  test('For you puts a group of two albums withheld back once, a later part of either joined to it', async() => {
    const of = (album: string) => (id: number, extra: any = {}) => post(id, {grouped_id: album, media: photo as any, message: '', ...extra});
    const a = of('5'), b = of('6');
    const batches: any[] = [
      {entries: [{messages: [a(21, restricted), b(31, {message: 'caption'})]}, {messages: [post(10)]}]},
      {entries: [{messages: [b(32)]}, {messages: [post(40)]}]}
    ];
    const {feed} = setup('forYou', {getForYou: async() => batches.shift()});
    await feed.loadMore();
    await feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([21]));
    const cards = feed.posts().filter((post) => post.parts.some((part) => part.id === 31 || part.id === 32));
    expect(cards.map((post) => post.parts.map((part) => part.id).sort())).toEqual([[31, 32]]);
  });

  test('For you puts a group led by a post of no album back with the album parts a later page brought', async() => {
    const batches: any[] = [
      {entries: [{messages: [post(10), part(21, restricted)]}, {messages: [post(30)]}]},
      {entries: [{messages: [part(22)]}, {messages: [post(40)]}]}
    ];
    const {feed} = setup('forYou', {getForYou: async() => batches.shift()});
    await feed.loadMore();
    await feed.loadMore();
    feed.editMessage(part(21, {edit_date: 2000}));
    const card = feed.posts().find((post) => post.parts.some((part) => part.id === 10));
    expect(card?.parts.map((part) => part.id).sort()).toEqual([10, 21, 22]);
  });

  test('For you puts a group back whole, its leading post deleted and a later page\'s album part joined since', async() => {
    const batches: any[] = [
      {entries: [{messages: [post(10, {message: ''}), part(21, {...restricted, message: 'caption'})]}, {messages: [post(30)]}]},
      {entries: [{messages: [part(22)]}, {messages: [post(40)]}]}
    ];
    const {feed} = setup('forYou', {getForYou: async() => batches.shift()});
    await feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([10]));
    await feed.loadMore();
    feed.editMessage(part(21, {message: 'caption', edit_date: 2000}));
    const cards = feed.posts().filter((post) => post.parts.some((part) => part.grouped_id));
    expect(cards.map((post) => post.parts.map((part) => part.id).sort())).toEqual([[21, 22]]);
  });

  test('For you shows a group a later page makes drawable once, its place under its deleted leading post\'s key let go', async() => {
    const pdf = {_: 'messageMediaDocument', document: {_: 'document', id: 2, mime_type: 'application/pdf', attributes: [] as any[]}, pFlags: {}} as any;
    const part = (id: number, extra: any = {}) => post(id, {grouped_id: '5', media: pdf, message: '', ...extra});
    const batches: any[] = [
      {entries: [{messages: [post(10, {message: ''}), part(21)]}, {messages: [post(30)]}]},
      {entries: [{messages: [part(22, {message: 'caption'})]}, {messages: [post(40)]}]}
    ];
    const {feed} = setup('forYou', {getForYou: async() => batches.shift()});
    await feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([10]));
    await feed.loadMore();
    feed.editMessage(part(21, {message: 'its own caption', edit_date: 2000}));
    const cards = feed.posts().filter((post) => post.parts.some((part) => part.grouped_id));
    expect(cards.map((post) => post.parts.map((part) => part.id).sort())).toEqual([[21, 22]]);
  });

  test('For you keeps a post it held in the group it came in: a later item that gives it with a post shown makes no second card of it', async() => {
    // * nothing a card shows: no words, no picture, nothing its bubble draws
    const pdf = {_: 'messageMediaUnsupported'} as any;
    const batches: any[] = [
      {entries: [{messages: [post(30)]}, {messages: [post(31, {message: '', media: pdf})]}]},
      {entries: [{messages: [post(30), post(31, {message: '', media: pdf})]}, {messages: [post(40)]}]}
    ];
    const {feed} = setup('forYou', {getForYou: async() => batches.shift()});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[30], [40]]);
    feed.editMessage(post(31, {message: 'a caption now', media: pdf, edit_date: 2000}));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[30], [31], [40]]);
  });

  test('For you keeps the later word of an album part withheld over an older copy a later page gives', async() => {
    const batches: any[] = [
      {entries: [{messages: [part(21, restricted), part(22, {message: 'caption'})]}, {messages: [post(30)]}]},
      {entries: [{messages: [part(22, {message: 'caption'})]}, {messages: [post(40)]}]}
    ];
    const {feed} = setup('forYou', {getForYou: async() => batches.shift()});
    await feed.loadMore();
    // * restricted since, told by an edit
    feed.editMessage(part(22, {...restricted, message: 'caption', edit_date: 2000}));
    await feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([21]));
    expect(feed.posts().filter((post) => post.parts.some((part) => part.grouped_id))).toEqual([]);
  });

  test('a video sent as a file is no cover: drawn by the post\'s bubble, as a file, with a caption or without', async() => {
    const file = {_: 'messageMediaDocument', pFlags: {}, document: {_: 'document', id: 3, mime_type: 'video/mp4', attributes: [] as any[]}} as any;
    const {feed} = setup('added', {getAddedFeed: async() => ({messages: [post(2, {message: '', media: file}), post(1, {message: 'caption', media: file})]})});
    await feed.loadMore();
    expect(feed.posts().map((post) => [post.message.id, !!post.media])).toEqual([[2, false], [1, false]]);
  });

  test('a GIF of no caption is a card of its own, a native one too', async() => {
    const gif = (id: number, mime: string) => ({_: 'messageMediaDocument', pFlags: {}, document: {_: 'document', id, mime_type: mime, type: 'gif', attributes: [] as any[]}}) as any;
    const {feed} = setup('added', {getAddedFeed: async() => ({messages: [post(2, {message: '', media: gif(2, 'image/gif')}), post(1, {message: '', media: gif(1, 'video/mp4')})]})});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([2, 1]);
  });

  test('a post restricted for a reason the account stops ignoring goes, and comes back where it stood once ignored again', async() => {
    setIgnoredRestrictionReasons(new Set(['porn']));
    try {
      const {feed} = setup('added', {getAddedFeed: async() => ({messages: [post(3), post(2, restricted), post(1)]})});
      await feed.loadMore();
      expect(feed.posts().map((post) => post.message.id)).toEqual([3, 2, 1]);
      setIgnoredRestrictionReasons(new Set());
      feed.recheck();
      expect(feed.posts().map((post) => post.message.id)).toEqual([3, 1]);
      setIgnoredRestrictionReasons(new Set(['porn']));
      feed.recheck();
      expect(feed.posts().map((post) => post.message.id)).toEqual([3, 2, 1]);
    } finally {
      setIgnoredRestrictionReasons(new Set());
    }
  });

  test('a post deleted goes, an album with what is left of it', async() => {
    const {feed} = setup('added', {getAddedFeed: async() => ({messages: [post(5), post(4, {grouped_id: '3', media: photo as any}), post(3, {grouped_id: '3', media: photo as any})]})});
    await feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([5, 3]));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[4]]);
    feed.removeMessages(CHANNEL, new Set([4]));
    expect(feed.posts()).toEqual([]);
  });

  test('a part of an album the page ended in, deleted, does not come back with the next page; nor one on its way', async() => {
    const answer = deferred<any>();
    const pages: any[] = [
      {messages: [post(10), post(9, {grouped_id: '3', media: photo as any})]},
      answer.promise
    ];
    const {feed} = setup('added', {getAddedFeed: () => pages.shift()});
    await feed.loadMore();
    const loading = feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([9, 7]));
    answer.resolve({messages: [post(8, {grouped_id: '3', media: photo as any}), post(7)]});
    await loading;
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [8]]);
  });

  test('a post deleted while its page is prepared is not put in; a restricted channel\'s posts go from For you', async() => {
    // * deleted as the page is prepared, after the answer was read
    const {feed} = setup('forYou', {
      getForYou: async() => ({entries: [{messages: [post(3)]}, {messages: [post(2)]}, {messages: [post(1, {peerId: (8 as ChatId).toPeerId(true)})]}]})
    }, (feed) => feed.removeMessages(CHANNEL, new Set([2])));
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 1]);
    feed.setChannelGone((8 as ChatId).toPeerId(true), true);
    expect(feed.posts().map((post) => post.message.id)).toEqual([3]);
  });

  test('a channel gone while For you\'s batch is prepared has none of its posts put in', async() => {
    const other = (8 as ChatId).toPeerId(true);
    const {feed} = setup('forYou', {
      getForYou: async() => ({entries: [{messages: [post(2)]}, {messages: [post(1, {peerId: other})]}]})
    }, (feed) => feed.setChannelGone(other, true));
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([2]);
  });

  test('a mixed item\'s post of a channel gone, deleted as its batch is prepared, keeps none of the rest out', async() => {
    const other = (8 as ChatId).toPeerId(true);
    const {feed} = setup('forYou', {
      getForYou: async() => ({entries: [{messages: [post(2), post(1, {peerId: other})]}]})
    }, (feed) => {
      feed.removeMessages(other, new Set([1]));
      feed.setChannelGone(other, true);
    });
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([2]);
  });

  test('a card gone with a channel takes no later post with it by a post of it deleted as a batch was prepared', async() => {
    const other = (8 as ChatId).toPeerId(true);
    let prepared = 0;
    const {feed} = setup('forYou', {getForYou: forYouQueue([[[post(3), post(4, {peerId: other})]], [[post(3), post(5)]]])}, (feed) => {
      if(++prepared !== 2) return;
      feed.removeMessages(CHANNEL, new Set([3]));
      feed.setChannelGone(other, true);
    });
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([3]);
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([5]);
  });

  test('an album whose last part goes while another page is prepared keeps no key for itself: its next part has it', async() => {
    const albumPart = (id: number) => post(id, {grouped_id: '9', media: photo as any, message: ''});
    let prepared = 0;
    const {feed} = setup('forYou', {getForYou: forYouQueue([[[albumPart(3)], [post(2)]], [[post(1)]], [[albumPart(4)]]])}, (feed) => {
      if(++prepared === 2) feed.removeMessages(CHANNEL, new Set([3]));
    });
    await feed.loadMore();
    await feed.loadMore();
    await feed.loadMore();
    const album = feed.posts().find((post) => post.parts.some((part) => part.id === 4));
    expect(album.key).toBe(getNewsPostKey(album.parts[0]));
  });

  test('a post a batch gives in two items is the very card prepared, shown', async() => {
    let preparedCards: NewsPost[] = [];
    const {feed} = setup('forYou', {getForYou: forYouQueue([[[post(1)], [post(1), post(2)]]])}, (feed, posts) => {
      preparedCards = posts;
    });
    await feed.loadMore();
    const [card] = feed.posts();
    expect(card.parts.map((part) => part.id)).toEqual([1, 2]);
    expect(preparedCards).toContain(card);
  });

  test('a channel come into Added since has it read anew by the next refresh', async() => {
    const pages: any[] = [{messages: [post(5), post(4)]}, {messages: [post(5), post(4, {peerId: (8 as ChatId).toPeerId(true)}), post(3)]}];
    const getAddedFeed = vi.fn(async() => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    feed.invalidate();
    await feed.refresh();
    expect(getAddedFeed.mock.calls.map(([options]: any[]) => options.offsetPosition)).toEqual([undefined, undefined]);
    expect(feed.posts().map((post) => post.message.id)).toEqual([5, 4, 3]);
  });

  test('the interests asked after a post that goes are asked after the one before it, or at the top', async() => {
    const {feed} = setup('forYou', {getForYou: async() => ({entries: [{messages: [post(1)]}, {messages: [post(2)]}, {interests: true}, {messages: [post(3)]}]})});
    await feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([2]));
    expect(feed.interestsAfter()).toBe(feed.posts()[0].key);
    feed.removeMessages(CHANNEL, new Set([1]));
    expect(feed.interestsAfter()).toBe(null);
  });

  test('a rich message is a post, its picture its cover; a link preview\'s cover is its photo, not its document', async() => {
    const picture = {_: 'photo', id: 4, sizes: [] as any[]};
    const rich = {
      _: 'richMessage', pFlags: {}, photos: [picture], documents: [] as any[],
      blocks: [{_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'rich'}}, {_: 'pageBlockPhoto', pFlags: {}, photo_id: 4, caption: {}}]
    };
    const webpage = {_: 'messageMediaWebPage', pFlags: {}, webpage: {_: 'webPage', pFlags: {}, photo: picture, document: {_: 'document', id: 5}}};
    const {feed} = setup('forYou', {getForYou: async() => ({entries: [
      {messages: [post(2, {message: '', rich_message: rich as any})]},
      {messages: [post(1, {media: webpage as any})]}
    ]})});
    await feed.loadMore();
    expect(feed.posts().map((post) => [post.message.id, post.media.media._, (post.media.media as any).photo.id])).toEqual([
      [2, 'messageMediaPhoto', 4],
      [1, 'messageMediaPhoto', 4]
    ]);
    expect(feed.posts()[1].parts[0].media._).toBe('messageMediaWebPage');
  });

  test('For you shows a post it gives again edited as it is now, and an album shown with a part restricted since goes', async() => {
    const batches: any[] = [
      [[post(5)], [post(4, {grouped_id: '2', media: photo as any})], [post(3, {grouped_id: '2', media: photo as any})]],
      [[post(5, {message: 'edited', edit_date: 2000})], [post(4, {grouped_id: '2', media: photo as any, ...restricted})], [post(1)]]
    ];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.message)).toEqual(['edited', 'post 1']);
  });

  test('a new part of an album shown, given by a refresh of Added, joins it', async() => {
    const pages: any[] = [
      {messages: [post(5), post(4, {grouped_id: '2', media: photo as any})]},
      {messages: [post(5), post(4, {grouped_id: '2', media: photo as any}), post(3, {grouped_id: '2', media: photo as any})]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[5], [4, 3]]);
  });

  test('the interests asked on top stay over the posts they were asked over: what a refresh brings goes above them', async() => {
    const batches: any[] = [
      [{messages: [post(1)]}],
      [{interests: true}, {messages: [post(3)]}, {messages: [post(2)]}]
    ];
    const {feed} = setup('forYou', {getForYou: async() => ({entries: batches.shift()})});
    await feed.loadMore();
    expect(feed.interestsAfter()).toBe(null);
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 2, 1]);
    expect(feed.interestsAfter()).toBe(feed.posts()[1].key);
  });

  test('the album the last page ended in goes on with the next page as a refresh gave it', async() => {
    const pages: any[] = [
      {messages: [post(10), post(9, {grouped_id: '3', media: photo as any, message: 'old'})]},
      {messages: [post(10), post(9, {grouped_id: '3', media: photo as any, message: 'new', edit_date: 2000})]},
      {messages: [post(8, {grouped_id: '3', media: photo as any, message: ''}), post(7)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    await feed.loadMore();
    expect(feed.posts().map((post) => [post.parts.map((part) => part.id), post.message.message])).toEqual([
      [[10], 'post 10'],
      [[9, 8], 'new'],
      [[7], 'post 7']
    ]);
  });

  test('a post edited is shown as it is now, and goes once restricted', async() => {
    const {feed} = setup('added', {getAddedFeed: async() => ({messages: [post(2), post(1)]})});
    await feed.loadMore();
    feed.editMessage(post(2, {message: 'edited', edit_date: 2000}));
    expect(feed.posts().map((post) => post.message.message)).toEqual(['edited', 'post 1']);
    feed.editMessage(post(1, restricted));
    expect(feed.posts().map((post) => post.message.id)).toEqual([2]);
  });

  test('Added goes on past a page the client left all of out, and For you past a batch of only an album\'s new part', async() => {
    const pages: any[] = [{messages: [], given: 40, minPosition: position(5)}, {messages: [post(4)]}];
    const getAddedFeed = vi.fn(async(_options: {offsetPosition?: FeedPosition}) => pages.shift());
    const {feed: added} = setup('added', {getAddedFeed});
    await added.loadMore();
    expect(added.isEnd()).toBe(false);
    await added.loadMore();
    expect(getAddedFeed.mock.calls[1][0].offsetPosition.id).toBe(5);
    expect(added.posts().map((post) => post.message.id)).toEqual([4]);

    const batches: any[] = [
      [[post(12, {grouped_id: '5', media: photo as any})]],
      [[post(12, {grouped_id: '5', media: photo as any}), post(11, {grouped_id: '5', media: photo as any})]]
    ];
    const {feed: forYou} = setup('forYou', {getForYou: forYouQueue(batches)});
    await forYou.loadMore();
    await forYou.loadMore();
    expect(forYou.posts()[0].parts.map((part) => part.id)).toEqual([12, 11]);
    expect(forYou.isEnd()).toBe(false);
  });

  test('a refresh asked for while a page is on its way goes after it', async() => {
    const answer = deferred<any>();
    const batches: any[] = [[1], answer.promise, [3]];
    const getForYou = vi.fn(async() => {
      const batch = await batches.shift();
      return {entries: batch.map((id: number) => ({messages: [post(id)]}))};
    });
    const {feed} = setup('forYou', {getForYou});
    await feed.loadMore();
    const loading = feed.loadMore();
    const refreshing = feed.refresh();
    expect(feed.refreshing()).toBe(true);
    answer.resolve([2]);
    await loading;
    expect(await refreshing).toBe(1);
    expect(getForYou.mock.calls.map(([options]: any[]) => !!options.refresh)).toEqual([false, false, true]);
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 1, 2]);
  });

  test('a post edited while its page is prepared is put in as it is now', async() => {
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(2), post(1)]})
    }, (feed) => {
      feed.editMessage(post(2, {message: 'edited', edit_date: 2000}));
      feed.editMessage(post(1, restricted));
    });
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.message)).toEqual(['edited']);
  });

  test('For you\'s refresh that went on, though it shows nothing new, opens its paging again', async() => {
    const batches: any[] = [[[post(1)]], [[post(1)]], [[post(2, restricted)]]];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.isEnd()).toBe(true);
    await feed.refresh();
    expect(feed.isEnd()).toBe(false);
  });

  test('Added opened again while it is read anew waits for that, and puts in its first page once', async() => {
    const answer = deferred<any>();
    const pages: any[] = [{messages: [post(3)]}, answer.promise, {messages: [post(5), post(4)]}];
    const {feed} = setup('added', {getAddedFeed: () => pages.shift()});
    await feed.loadMore();
    const reloading = feed.reload();
    const refreshing = feed.refresh();
    answer.resolve({messages: [post(5), post(4)]});
    await reloading;
    await refreshing;
    expect(feed.posts().map((post) => post.message.id)).toEqual([5, 4]);
  });

  test('an album\'s parts that came apart, in a page or across pages, are one card where its first part is', async() => {
    const other = (8 as ChatId).toPeerId(true);
    // * the parts of an album sent a little apart, with another channel's post between them in the feed's order
    const album = (id: number, date: number) => post(id, {grouped_id: '3', media: photo as any, date});
    const pages: any[] = [
      {messages: [album(10, 1100), post(50, {peerId: other, date: 1099}), album(9, 1098), post(7)]},
      {messages: [post(60, {peerId: other, date: 1006}), album(8, 1006), post(6)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10, 9], [50], [7]]);
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10, 9, 8], [50], [7], [60], [6]]);
  });

  test('a refresh whose page reaches the top only by a post restricted since is no gap: the post goes, the rest goes on top', async() => {
    const pages: any[] = [
      {messages: [post(1)]},
      {messages: [...Array.from({length: 39}, (_, idx) => post(100 - idx)), post(1, restricted)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    expect(feed.hasNewer()).toBe(false);
    expect(feed.posts().map((post) => post.message.id)).toEqual(Array.from({length: 39}, (_, idx) => 100 - idx));
  });

  test('an album met with a part restricted stays out when the rest of it comes on a later page', async() => {
    const pages: any[] = [
      {messages: [post(10, {grouped_id: '3', media: photo as any, ...restricted}), post(7)]},
      {messages: [post(6), post(9, {grouped_id: '3', media: photo as any})]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([7, 6]);
  });

  test('For you keeps an album out whose restricted part came in an earlier batch', async() => {
    const batches: any[] = [
      [[post(12, {grouped_id: '5', media: photo as any, ...restricted})], [post(1)]],
      [[post(11, {grouped_id: '5', media: photo as any})], [post(2)]]
    ];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([1, 2]);
  });

  test('an album withheld for a restricted part is shown once that part is deleted and the rest of it comes', async() => {
    const pages: any[] = [
      {messages: [post(10, {grouped_id: '3', media: photo as any, ...restricted}), post(7)]},
      {messages: [post(6), post(9, {grouped_id: '3', media: photo as any})]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([10]));
    await feed.loadMore();
    // * where its newest part stands in the feed's order
    expect(feed.posts().map((post) => post.message.id)).toEqual([9, 7, 6]);
  });

  test('an album withheld is not taken by a refresh for a post new among those shown', async() => {
    const pages: any[] = [
      {messages: [post(10), post(9)]},
      {messages: [post(8), album(7, restricted)]},
      {messages: [post(10), post(9), post(8), album(6)]}
    ];
    const getAddedFeed = vi.fn(async(_options: {offsetPosition?: FeedPosition}) => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    await feed.loadMore();
    await feed.refresh();
    expect(getAddedFeed).toHaveBeenCalledTimes(3);
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 9, 8]);
  });

  test('a feed read anew has the ads of its new answer alone', async() => {
    const answers: any[] = [
      {_: 'messages.sponsoredMessages', messages: [{random_id: new Uint8Array([1])}], posts_between: 0, first_after_posts: 1},
      {_: 'messages.sponsoredMessagesEmpty'}
    ];
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(2), post(1)]}),
      getSponsoredMessages: vi.fn(async() => answers.shift())
    });
    await feed.loadMore();
    await Promise.resolve();
    expect(feed.ads()).toHaveLength(1);
    const version = feed.adsVersion();
    await feed.reload();
    await Promise.resolve();
    expect(feed.ads()).toEqual([]);
    expect(feed.adsVersion()).toBe(version + 1);
  });

  test('an album withheld that ends a page stays withheld as the next page goes on with it', async() => {
    const pages: any[] = [
      {messages: [post(10), album(9, restricted), post(8)]},
      {messages: [post(7), album(6)]},
      {messages: [album(5), post(4)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 8, 7, 4]);
  });

  test('For you\'s refresh that loads, empty, after a page that failed: no failure stands, and nothing is its end', async() => {
    const batches: any[] = [new Error('FLOOD'), []];
    const getForYou = vi.fn(async() => {
      const batch = batches.shift();
      if(batch instanceof Error) throw batch;
      return {entries: batch};
    });
    const {feed} = setup('forYou', {getForYou});
    await feed.loadMore();
    expect(feed.failed()).toBe(true);
    await feed.refresh();
    expect(feed.failed()).toBe(false);
    expect(feed.isEnd()).toBe(true);
  });

  test('an album an edit took out comes back where it stood once an edit lets it be shown', async() => {
    const {feed} = setup('added', {getAddedFeed: async() => ({messages: [post(10), album(9), album(8), post(7)]})});
    await feed.loadMore();
    feed.editMessage(album(8, {...restricted, edit_date: 2000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 7]);
    feed.editMessage(album(8, {edit_date: 3000}));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [9, 8], [7]]);
  });

  test('a post an edit took out comes back with an edit that lets it be shown, an album once what kept it out is deleted', async() => {
    const {feed} = setup('added', {getAddedFeed: async() => ({messages: [post(10), post(9, {media: file as any}), album(8), album(7), post(6)]})});
    await feed.loadMore();
    feed.editMessage(post(9, {media: file as any, message: '', edit_date: 2000}));
    feed.editMessage(album(7, {...restricted, edit_date: 2000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 6]);
    feed.editMessage(post(9, {media: file as any, message: 'back', edit_date: 3000}));
    feed.removeMessages(CHANNEL, new Set([7]));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [9], [8], [6]]);
  });

  test('a refresh with a copy older than an edit shown keeps the edit', async() => {
    const pages: any[] = [{messages: [post(2), post(1)]}, {messages: [post(2), post(1)]}];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    feed.editMessage(post(2, {message: 'edited', edit_date: 2000}));
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.message)).toEqual(['edited', 'post 1']);
  });

  test('For you\'s album a batch took out comes back where it stood once the part that kept it out is deleted', async() => {
    const batches: any[] = [
      [[post(12, {grouped_id: '5', media: photo as any})], [post(1)]],
      [[post(11, {grouped_id: '5', media: photo as any, ...restricted})], [post(2)]]
    ];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([1, 2]);
    feed.removeMessages(CHANNEL, new Set([11]));
    expect(feed.posts().map((post) => post.message.id)).toEqual([12, 1, 2]);
  });

  test('For you\'s album a batch would take out stays where the part that would have is deleted as the batch is prepared', async() => {
    const batches: any[] = [
      [[post(12, {grouped_id: '5', media: photo as any})], [post(1)]],
      [[post(11, {grouped_id: '5', media: photo as any, ...restricted})], [post(2)]]
    ];
    let prepared = 0;
    const {feed} = setup('forYou', {
      getForYou: forYouQueue(batches)
    }, (feed) => {
      if(++prepared === 2) feed.removeMessages(CHANNEL, new Set([11]));
    });
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([12, 1, 2]);
  });

  test('an album of Added a later page takes out comes back once the part that took it out is deleted', async() => {
    const pages: any[] = [
      {messages: [post(20), album(10, {date: 1015})]},
      {messages: [album(9, {date: 1015, ...restricted}), post(7)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([20, 7]);
    feed.removeMessages(CHANNEL, new Set([9]));
    expect(feed.posts().map((post) => post.message.id)).toEqual([20, 10, 7]);
  });

  test('an album of Added stays where the restricted part a later page brings is deleted as that page is prepared', async() => {
    const feed = await loadAlbumOverTwoPages([9]);
    expect(feed.posts().map((post) => post.message.id)).toEqual([20, 10, 7]);
  });

  test('an album a page brings with a restricted part is shown once that part is deleted as the page is prepared', async() => {
    const forPage = (tab: NewsTab, answer: any, mid: number) => {
      let prepared = false;
      const {feed} = setup(tab, {
        getAddedFeed: async() => answer,
        getForYou: async() => answer
      }, (feed) => {
        if(!prepared) feed.removeMessages(CHANNEL, new Set([mid]));
        prepared = true;
      });
      return feed;
    };

    const added = forPage('added', {messages: [post(20), album(10, {date: 1015}), album(9, {date: 1015, ...restricted}), post(7)]}, 9);
    await added.loadMore();
    expect(added.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[20], [10], [7]]);

    const forYou = forPage('forYou', {entries: [[album(12)], [album(11, restricted)], [post(1)]].map((messages) => ({messages}))}, 11);
    await forYou.loadMore();
    expect(forYou.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[12], [1]]);
  });

  test('a channel read anew has its posts asked about again: shown as they are now, or gone — those of a page on its way too', async() => {
    let release: () => void;
    const pages: any[] = [{messages: [post(3), post(2), post(1)]}, {messages: [post(0, {message: 'as it was'})]}];
    const {feed} = setup('added', {
      getAddedFeed: async() => {
        const page = pages.shift();
        if(!pages.length) await new Promise<void>((resolve) => release = resolve);
        return page;
      },
      // * as the server has them now: 2 deleted, the rest edited
      reloadPosts: async(peerId: PeerId, mids: number[]) => ({
        posts: mids.filter((mid) => mid !== 2).map((mid) => post(mid, {message: 'now ' + mid, edit_date: 3000})),
        gone: mids.filter((mid) => mid === 2)
      })
    });
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 2, 1]);
    const more = feed.loadMore();
    await vi.waitFor(() => expect(release).toBeDefined());
    await feed.revalidate(CHANNEL);
    expect(feed.posts().map((post) => [post.message.id, post.message.message])).toEqual([[3, 'now 3'], [1, 'now 1']]);
    release();
    await more;
    await vi.waitFor(() => expect(feed.posts().map((post) => post.message.message)).toEqual(['now 3', 'now 1', 'now 0']));
  });

  test.each([
    ['keeps an edit pushed while its posts were asked about, newer than what came back', 3000, 'pushed'],
    ['takes what came back over an edit pushed while it was asked about where its edit is later', 5000, 'read']
  ])('a channel read anew %s', async(_, readDate, shown) => {
    const answer = deferred<any>();
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3)]}),
      reloadPosts: () => answer.promise
    });
    await feed.loadMore();
    const revalidated = feed.revalidate(CHANNEL);
    feed.editMessage(post(3, {message: 'pushed', edit_date: 4000}));
    answer.resolve({posts: [post(3, {message: 'read', edit_date: readDate})], gone: []});
    await revalidated;
    expect(feed.posts()[0].message.message).toBe(shown);
  });

  test('a refresh of Added with an album\'s newer part and a post older than that part puts each at its place', async() => {
    const pages: any[] = [
      {messages: [post(5), part(3, {message: 'caption'}), post(2)]},
      {messages: [part(7), post(6), post(5), part(3, {message: 'caption'}), post(2)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[7, 3], [6], [5], [2]]);
  });

  test('an album of Added whose newest part is deleted goes down to where the part left newest puts it', async() => {
    const {feed} = setup('added', {getAddedFeed: async() => ({messages: [part(6), post(5), part(3, {message: 'caption'}), post(2)]})});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[6, 3], [5], [2]]);
    feed.removeMessages(CHANNEL, new Set([6]));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[5], [3], [2]]);
  });

  test('a refresh of Added that brings an album\'s newer part moves the album to where that part puts it', async() => {
    const pages: any[] = [
      {messages: [post(5), part(3, {message: 'caption'}), post(2)]},
      {messages: [part(6), post(5), part(3, {message: 'caption'}), post(2)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([5, 3, 2]);
    await feed.refresh();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[6, 3], [5], [2]]);
  });

  test('a channel read anew shows what a post says now though its edit date is the one shown, but not over an edit told meanwhile', async() => {
    const answer = deferred<any>();
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3, {message: 'first', edit_date: 3000}), post(2, {message: 'two', edit_date: 3000})]}),
      reloadPosts: () => answer.promise
    });
    await feed.loadMore();
    const revalidated = feed.revalidate(CHANNEL);
    // * told while it was asked about, in the same second as the copy that comes back
    feed.editMessage(post(2, {message: 'two told', edit_date: 3000}));
    answer.resolve({posts: [post(3, {message: 'second', edit_date: 3000}), post(2, {message: 'two read', edit_date: 3000})], gone: []});
    await revalidated;
    expect(feed.posts().map((post) => post.message.message)).toEqual(['second', 'two told']);
  });

  test('a channel read anew twice at once ends as the later edit, whichever answer comes first', async() => {
    const answers: ((value: any) => void)[] = [];
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3, {message: 'first', edit_date: 3000})]}),
      reloadPosts: () => new Promise((resolve) => answers.push(resolve))
    });
    await feed.loadMore();
    let older = feed.revalidate(CHANNEL), newer = feed.revalidate(CHANNEL);
    answers[0]({posts: [post(3, {message: 'second', edit_date: 4000})], gone: []});
    await older;
    answers[1]({posts: [post(3, {message: 'third', edit_date: 5000})], gone: []});
    await newer;
    expect(feed.posts()[0].message.message).toBe('third');

    // * the newer answered first: the older one's copy, of an earlier edit, takes nothing back
    older = feed.revalidate(CHANNEL), newer = feed.revalidate(CHANNEL);
    answers[3]({posts: [post(3, {message: 'fifth', edit_date: 7000})], gone: []});
    await newer;
    answers[2]({posts: [post(3, {message: 'fourth', edit_date: 6000})], gone: []});
    await older;
    expect(feed.posts()[0].message.message).toBe('fifth');
  });

  test('a channel read anew shows a post it held out that the server has a caption for now', async() => {
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3), bare(2), post(1)]}),
      reloadPosts: async(peerId: PeerId, mids: number[]) => ({
        posts: mids.map((mid) => mid === 2 ? bare(2, {message: 'caption', edit_date: 3000}) : post(mid)),
        gone: [] as number[]
      })
    });
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 1]);
    await feed.revalidate(CHANNEL);
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 2, 1]);
  });

  test('a channel read anew once for every feed takes that reading\'s answer, and says which posts it asks about', async() => {
    const {feed} = setup('added', {getAddedFeed: async() => ({messages: [post(3), post(2)]})});
    await feed.loadMore();
    expect(feed.channelMids(CHANNEL).sort()).toEqual([2, 3]);
    await feed.revalidate(CHANNEL, Promise.resolve({posts: [post(3, {message: 'now', edit_date: 3000})], gone: [2]}));
    expect(feed.posts().map((post) => post.message.message)).toEqual(['now']);
  });

  test('a late answer to a reading asked before does not take the place of a later reading on its way', async() => {
    const answer = deferred<any>();
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3, {message: 'first', edit_date: 3000}), post(2, {edit_date: 3000})]}),
      reloadPosts: () => answer.promise
    });
    await feed.loadMore();
    const later = feed.revalidate(CHANNEL);
    await feed.revalidate(CHANNEL, Promise.resolve({posts: [post(3, {message: 'late', edit_date: 4000})], gone: []}), true);
    expect(feed.posts()[0].message.message).toBe('late');
    answer.resolve({posts: [post(3, {message: 'later', edit_date: 5000})], gone: [2]});
    await later;
    expect(feed.posts().map((post) => post.message.message)).toEqual(['later']);
  });

  test('a channel read anew whose posts could not be asked about keeps them as they are', async() => {
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3), post(2)]}),
      reloadPosts: async() => {
        throw {type: 'NETWORK_ERROR'};
      }
    });
    await feed.loadMore();
    await feed.revalidate(CHANNEL);
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 2]);
  });

  test('a post marked sensitive since, in the same edit, is shown as it is now', async() => {
    const sensitive = {restriction_reason: [{_: 'restrictionReason', platform: 'all', reason: 'sensitive', text: ''}] as any[]};
    const pages: any[] = [{messages: [post(2, {media: photo as any}), post(1)]}, {messages: [post(2, {media: photo as any, ...sensitive}), post(1)]}];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts()[0].message.restriction_reason?.[0].reason).toBe('sensitive');
  });

  test('an album of Added deleted whole as a page is prepared leaves nothing behind that a later deletion trips on', async() => {
    const feed = await loadAlbumOverTwoPages([9, 10]);
    expect(() => feed.removeMessages(CHANNEL, new Set([20]))).not.toThrow();
    expect(feed.posts().map((post) => post.message.id)).toEqual([7]);
  });

  test('For you\'s album taken out comes back with a part a batch brought while it was out', async() => {
    const batches: any[] = [
      [[post(12, {grouped_id: '5', media: photo as any})], [post(1)]],
      [[post(11, {grouped_id: '5', media: photo as any, ...restricted})], [post(2)]],
      [[post(10, {grouped_id: '5', media: photo as any})], [post(3)]]
    ];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([1, 2, 3]);
    feed.removeMessages(CHANNEL, new Set([11]));
    expect(feed.posts()[0].parts.map((part) => part.id).sort()).toEqual([10, 12]);
  });

  test('For you\'s album whose shown part is deleted as a batch bringing another is prepared goes on with that one, where it stood', async() => {
    const batches: any[] = [
      [[post(12, {grouped_id: '5', media: photo as any})], [post(1)]],
      [[post(11, {grouped_id: '5', media: photo as any})], [post(2)]]
    ];
    let prepared = 0;
    const {feed} = setup('forYou', {
      getForYou: forYouQueue(batches)
    }, (feed) => {
      if(++prepared === 2) feed.removeMessages(CHANNEL, new Set([12]));
    });
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[11], [1], [2]]);
  });

  test('a first page of Added with nothing to go on from (no cursor, nothing left of it) is its end, asked for once', async() => {
    const getAddedFeed = vi.fn(async() => ({messages: [] as any[], given: 3}));
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.isEnd()).toBe(true);
    expect(getAddedFeed).toHaveBeenCalledTimes(1);
  });

  test('For you\'s group of posts of two channels loses only the post of the channel a deletion is of', async() => {
    const OTHER = (8 as ChatId).toPeerId(true);
    const other = (id: number) => ({...post(id), peerId: OTHER}) as Message.message;
    const {feed} = setup('forYou', {getForYou: async() => ({entries: [{messages: [post(10), other(11), other(12)]}]})});
    await feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([11]));
    expect(feed.posts().map((post) => post.parts.map((part) => [part.peerId, part.id]))).toEqual([[[CHANNEL, 10], [OTHER, 11], [OTHER, 12]]]);
    feed.removeMessages(OTHER, new Set([11]));
    expect(feed.posts().map((post) => post.parts.map((part) => [part.peerId, part.id]))).toEqual([[[CHANNEL, 10], [OTHER, 12]]]);
  });

  test('For you\'s post an edit takes out and puts back goes among its batch\'s posts, below a batch refreshed in on top', async() => {
    const batches: any[] = [[[post(1)], [post(2)], [post(3)]], [[post(10)]]];
    const {feed} = setup('forYou', {getForYou: async() => ({entries: batches.shift().map((messages: any) => ({messages})), recommendationId: 7})});
    await feed.loadMore();
    feed.editMessage(post(1, {...restricted, edit_date: 2000}));
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 2, 3]);
    feed.editMessage(post(1, {edit_date: 3000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 1, 2, 3]);
  });

  test('For you\'s group keeps its key (its dismissal, its place) when its first post is deleted', async() => {
    const {feed} = setup('forYou', {getForYou: async() => ({entries: [{messages: [post(10), post(11)]}]})});
    await feed.loadMore();
    const key = feed.posts()[0].key;
    feed.removeMessages(CHANNEL, new Set([10]));
    expect(feed.posts().map((post) => [post.key, post.parts.map((part) => part.id)])).toEqual([[key, [11]]]);
  });

  test('For you\'s group keeps its key through every rebuild: an edit of what is left after its first post went too', async() => {
    const {feed} = setup('forYou', {getForYou: async() => ({entries: [{messages: [post(10), post(11), post(12)]}]})});
    await feed.loadMore();
    const key = feed.posts()[0].key;
    feed.removeMessages(CHANNEL, new Set([10]));
    feed.editMessage(post(11, {message: 'edited', edit_date: 2000}));
    expect(feed.posts().map((post) => [post.key, post.parts.map((part) => part.id)])).toEqual([[key, [11, 12]]]);
    // * taken out by an edit and put back by the next one: the same card
    feed.editMessage(post(12, {...restricted, edit_date: 3000}));
    feed.editMessage(post(12, {edit_date: 4000}));
    expect(feed.posts().map((post) => [post.key, post.parts.map((part) => part.id)])).toEqual([[key, [11, 12]]]);
  });

  test('For you\'s group of posts of two channels goes with either channel gone', async() => {
    const OTHER = (8 as ChatId).toPeerId(true);
    const {feed} = setup('forYou', {getForYou: async() => ({entries: [{messages: [post(10), {...post(11), peerId: OTHER}]}, {messages: [post(12)]}]})});
    await feed.loadMore();
    feed.setChannelGone(OTHER, true);
    expect(feed.posts().map((post) => post.message.id)).toEqual([12]);
  });

  test('For you\'s card a later batch adds a post of a channel gone meanwhile to stays as it was', async() => {
    const OTHER = (8 as ChatId).toPeerId(true);
    const batches: any[] = [[[post(10)]], [[post(10), {...post(11), peerId: OTHER}], [post(12)]]];
    let prepared = 0;
    const {feed} = setup('forYou', {
      getForYou: forYouQueue(batches)
    }, (feed) => {
      if(++prepared === 2) feed.setChannelGone(OTHER, true);
    });
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [12]]);
  });

  test('a refresh of Added shows what a post says now though its edit date is the one shown', async() => {
    const pages: any[] = [{messages: [post(3, {message: 'first', edit_date: 3000})]}, {messages: [post(3, {message: 'second', edit_date: 3000})]}];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.message)).toEqual(['second']);
  });

  test('For you\'s later group of a post shown and a new part of an album shown puts each with its own card', async() => {
    const batches: any[] = [[[post(10)], [part(21, {message: 'caption'}), part(22)]], [[post(10), part(23)]]];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [21, 22, 23]]);
  });

  test('an album shown keeps an edit of its part when a page gives an older copy of it with a new part', async() => {
    const batches: any[] = [[[part(21, {message: 'caption'}), part(22)]], [[part(21, {message: 'caption'}), part(23)]]];
    const forYou = setup('forYou', {getForYou: forYouQueue(batches)});
    await forYou.feed.loadMore();
    forYou.feed.editMessage(part(21, {message: 'edited', edit_date: 2000}));
    await forYou.feed.loadMore();
    expect(forYou.feed.posts().map((post) => [post.message.message, post.parts.map((part) => part.id)])).toEqual([['edited', [21, 22, 23]]]);

    const pages: any[] = [{messages: [part(22), part(21, {message: 'caption'})]}, {messages: [part(23), part(22), part(21, {message: 'caption'})]}];
    const added = setup('added', {getAddedFeed: async() => pages.shift()});
    await added.feed.loadMore();
    added.feed.editMessage(part(21, {message: 'edited', edit_date: 2000}));
    await added.feed.refresh();
    expect(added.feed.posts().map((post) => [post.message.message, post.parts.map((part) => part.id)])).toEqual([['edited', [23, 22, 21]]]);
  });

  test('a refresh of Added shows a post\'s new picture though its edit date is the one shown', async() => {
    const picture = (id: number) => ({_: 'messageMediaPhoto', photo: {_: 'photo', id, sizes: [] as any[]}, pFlags: {}}) as any;
    const pages: any[] = [
      {messages: [post(3, {media: picture(1), edit_date: 3000})]},
      {messages: [post(3, {media: picture(9), edit_date: 3000})]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    expect((feed.posts()[0].media.media as any).photo.id).toBe(9);
  });

  test('For you\'s item with new parts of two albums of its batch puts each with its own album', async() => {
    const part = (id: number, album: string, extra: any = {}) => post(id, {grouped_id: album, media: photo as any, message: '', ...extra});
    const entries = [[part(21, 'a', {message: 'a'})], [part(31, 'b', {message: 'b'})], [part(22, 'a'), part(32, 'b')]];
    const {feed} = setup('forYou', {getForYou: async() => ({entries: entries.map((messages) => ({messages}))})});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[21, 22], [31, 32]]);
  });

  test('a refresh of Added covers a picture a spoiler was put on though its edit date is the one shown', async() => {
    const pages: any[] = [
      {messages: [post(3, {media: photo as any, edit_date: 3000})]},
      {messages: [post(3, {media: {...photo, pFlags: {spoiler: true}} as any, edit_date: 3000})]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    expect((feed.posts()[0].media.media as any).pFlags.spoiler).toBe(true);
  });

  test('For you\'s card that several groups of a later batch add to takes the posts of all of them', async() => {
    const batches: any[] = [[[post(10), post(11)]], [[post(10), post(12)], [post(11), post(13)]]];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10, 11, 12, 13]]);
  });

  test('For you\'s later group of posts shown in cards of their own adds none of them to another card', async() => {
    const batches: any[] = [[[post(10)], [post(11)]], [[post(10), post(11)]]];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [11]]);
  });

  test('For you\'s items that share a post are one card, each post in it once', async() => {
    const {feed} = setup('forYou', {getForYou: async() => ({entries: [{messages: [post(10)]}, {messages: [post(10), post(11)]}]})});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10, 11]]);
  });

  test('Added\'s positions go by the server\'s clock: a page saved after the offset changed keeps its place and the paging', async() => {
    const at = (id: number, date: number): FeedPosition.feedPosition => ({_: 'feedPosition', date, peer: {_: 'peerChannel', channel_id: 7}, id});
    const pages: any[] = [
      {messages: [post(10, {date: 1100})], dates: {[`${CHANNEL}_10`]: 1100}, minPosition: at(10, 1100)},
      // * this device's clock taken 60 seconds on meanwhile: the post's own date looks newer than the page before
      {messages: [post(9, {date: 1150})], dates: {[`${CHANNEL}_9`]: 1090}, minPosition: at(9, 1090)},
      {messages: []}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.isEnd()).toBe(false);
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 9]);
  });

  test('For you\'s album shown whole where an edit lifts the restriction a batch brought as the batch is prepared', async() => {
    const batches: any[] = [
      [[post(12, {grouped_id: '5', media: photo as any})], [post(1)]],
      [[post(11, {grouped_id: '5', media: photo as any, ...restricted})], [post(2)]]
    ];
    let prepared = 0;
    const {feed} = setup('forYou', {
      getForYou: forYouQueue(batches)
    }, (feed) => {
      if(++prepared === 2) feed.editMessage(post(11, {grouped_id: '5', media: photo as any, edit_date: 2000}));
    });
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id).sort())).toEqual([[11, 12], [1], [2]]);
  });

  test('For you\'s later batch with a post shown in a card already, not its first, adds no card of it', async() => {
    const batches: any[] = [[{messages: [post(10), post(11)]}], [{messages: [post(11)]}, {messages: [post(1)]}]];
    const {feed} = setup('forYou', {getForYou: async() => ({entries: batches.shift()})});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10, 11], [1]]);
  });

  test('a page newer than an edit that came while it was on its way keeps its own copy', async() => {
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(2, {message: 'eleven', edit_date: 11})]})
    }, (feed) => {
      feed.editMessage(post(2, {message: 'ten', edit_date: 10}));
    });
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.message)).toEqual(['eleven']);
  });

  test('a post a page could not show, given a caption as the page is prepared, is shown with it', async() => {
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3), post(2, {message: '', media: file as any})]})
    }, (feed) => {
      feed.editMessage(post(2, {message: 'a caption', media: file as any, edit_date: 2000}));
    });
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.message)).toEqual(['post 3', 'a caption']);
  });

  test('a post a page could not show, edited and then deleted as the page is prepared, takes nothing else of the page with it', async() => {
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3), post(2, {message: '', media: file as any})]})
    }, (feed) => {
      feed.editMessage(post(2, {message: 'a caption', media: file as any, edit_date: 2000}));
      feed.removeMessages(CHANNEL, new Set([2]));
    });
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([3]);
  });

  test('a refresh that reaches the posts shown clears the gap a refresh before found', async() => {
    const pages: any[] = [
      {messages: [post(5)]},
      {messages: Array.from({length: 40}, (_, idx) => post(200 - idx))},
      {messages: [post(6), post(5)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    expect(feed.hasNewer()).toBe(true);
    await feed.refresh();
    expect(feed.hasNewer()).toBe(false);
  });

  test('a post a batch or a page could not show comes in its place once an edit lets it be shown', async() => {
    const fileAlbum = (id: number, extra: any = {}) => post(id, {grouped_id: '5', media: file as any, message: '', ...extra});
    const {feed: forYou} = setup('forYou', {getForYou: async() => ({
      entries: [{messages: [post(1)]}, {messages: [fileAlbum(12), fileAlbum(11)]}, {messages: [post(2)]}],
      recommendationId: 7
    })});
    await forYou.loadMore();
    expect(forYou.posts().map((post) => post.message.id)).toEqual([1, 2]);
    forYou.editMessage(fileAlbum(12, {message: 'a caption', edit_date: 2000}));
    expect(forYou.posts().map((post) => [post.message.id, post.recommendation?.rank])).toEqual([[1, 1], [12, 2], [2, 3]]);

    const {feed: added} = setup('added', {getAddedFeed: async() => ({messages: [post(3), post(2, {media: file as any, message: ''}), post(1)]})});
    await added.loadMore();
    added.editMessage(post(2, {media: file as any, message: 'now', edit_date: 2000}));
    expect(added.posts().map((post) => post.message.id)).toEqual([3, 2, 1]);
  });

  test('For you\'s post an edit lets be shown as its batch is prepared goes in the batch\'s order', async() => {
    const {feed} = setup('forYou', {
      getForYou: async() => ({entries: [{messages: [post(1)]}, {messages: [post(2, {media: file as any, message: ''})]}, {messages: [post(3)]}], recommendationId: 7})
    }, (feed) => {
      feed.editMessage(post(2, {media: file as any, message: 'now', edit_date: 2000}));
    });
    await feed.loadMore();
    expect(feed.posts().map((post) => [post.message.id, post.recommendation?.rank])).toEqual([[1, 1], [2, 2], [3, 3]]);
  });

  test('a read anew of Added asks anew; a refresh holds what it cannot show yet for an edit to let it be', async() => {
    const pages: any[] = [{messages: [post(5)]}, {messages: [post(6, {media: file as any, message: ''}), post(5)]}, {messages: [post(5)]}];
    const getAddedFeed = vi.fn(async(_options: {fresh?: boolean}) => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.id)).toEqual([5]);
    feed.editMessage(post(6, {media: file as any, message: 'now', edit_date: 2000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([6, 5]);
    await feed.reload();
    expect(getAddedFeed.mock.calls.map(([options]) => !!options.fresh)).toEqual([false, false, true]);
  });

  test('For you\'s posts held after one post come back in their batch\'s order, whichever edit comes first', async() => {
    const {feed} = setup('forYou', {getForYou: async() => ({
      entries: [{messages: [post(1)]}, {messages: [bare(2)]}, {messages: [bare(3)]}, {messages: [post(4)]}],
      recommendationId: 7
    })});
    await feed.loadMore();
    feed.editMessage(bare(3, {message: 'three', edit_date: 2000}));
    feed.editMessage(bare(2, {message: 'two', edit_date: 2000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([1, 2, 3, 4]);
  });

  test('For you\'s post it could not show comes back in its batch\'s order where the server named no recommendation', async() => {
    const {feed} = setup('forYou', {getForYou: async() => ({entries: [{messages: [post(1)]}, {messages: [bare(2)]}, {messages: [post(3)]}]})});
    await feed.loadMore();
    feed.editMessage(bare(2, {message: 'two', edit_date: 2000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([1, 2, 3]);
  });

  test('For you\'s group it could not show comes back where it stood with an edit of any of its posts that lets it be', async() => {
    const {feed} = setup('forYou', {getForYou: async() => ({
      entries: [{messages: [post(1)]}, {messages: [bare(2), bare(3)]}, {messages: [post(4)]}],
      recommendationId: 7
    })});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([1, 4]);
    feed.editMessage(bare(3, {message: 'three', edit_date: 2000}));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[1], [2, 3], [4]]);
  });

  test('For you\'s album met in an item past its first post is one card with its other parts, in a batch and in the next', async() => {
    const batches: any[] = [
      [[post(20), part(12)], [part(11, {message: 'caption'})]],
      [[post(21), part(13)]]
    ];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[20, 12, 11]]);
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[20, 12, 11, 21, 13]]);
  });

  test('a post that cannot be shown after its page\'s wait (its caption gone) comes back with the edit that gives it one', async() => {
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3), post(2, {media: file as any, message: 'was'})]})
    }, (feed) => {
      feed.editMessage(post(2, {media: file as any, message: '', edit_date: 2000}));
    });
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([3]);
    feed.editMessage(post(2, {media: file as any, message: 'back', edit_date: 3000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 2]);
  });

  test('an album whose caption is deleted comes back where it stood with an edit that gives it one again', async() => {
    const doc = (id: number, extra: any = {}) => post(id, {grouped_id: '3', media: file as any, message: '', ...extra});
    const {feed} = setup('added', {getAddedFeed: async() => ({messages: [post(10), doc(9, {message: 'caption'}), doc(8), post(7)]})});
    await feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([9]));
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 7]);
    feed.editMessage(doc(8, {message: 'again', edit_date: 2000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 8, 7]);
  });

  test('a refresh shows what it could not, given a caption while it waited', async() => {
    let prepared = 0;
    const pages: any[] = [{messages: [post(5)]}, {messages: [post(7), post(6, {media: file as any, message: ''}), post(5)]}];
    const {feed} = setup('added', {
      getAddedFeed: async() => pages.shift()
    }, (feed) => {
      if(++prepared === 2) feed.editMessage(post(6, {media: file as any, message: 'now', edit_date: 2000}));
    });
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.id)).toEqual([7, 6, 5]);
  });

  test('a refresh puts a post older than the top, shown by an edit while it was on its way, at its place', async() => {
    let calls = 0;
    const getAddedFeed = async() => {
      if(++calls === 1) return {messages: [post(10), post(8), post(7)]};
      feed.editMessage(post(9, {media: file as any, message: 'now', edit_date: 2000}));
      return {messages: [post(10), post(9, {media: file as any, message: ''}), post(8), post(7)]};
    };
    const {feed} = setup('added', {
      getAddedFeed
    });
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 9, 8, 7]);
  });

  test('a post restricted since goes from Added', async() => {
    const pages: any[] = [
      {messages: [post(2), post(1)]},
      {messages: [post(2, restricted), post(1)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.id)).toEqual([1]);
  });

  test('For you goes on past a batch of nothing it can show, and an album shown goes once a part of it is restricted', async() => {
    const batches: any[] = [
      [[post(12, {grouped_id: '5', media: photo as any})], [post(1)]],
      [[post(2, restricted)], [post(11, {grouped_id: '5', media: photo as any, ...restricted})]],
      [[post(3)]]
    ];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([1]);
    expect(feed.isEnd()).toBe(false);
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([1, 3]);
  });

  test('a channel left has its posts out of Added, and out of what comes after', async() => {
    const pages: any[] = [{messages: [post(3), post(2)]}, {messages: [post(1)]}];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    feed.setChannelGone(CHANNEL, true);
    expect(feed.posts()).toEqual([]);
    await feed.loadMore();
    expect(feed.posts()).toEqual([]);
  });

  test('For you goes on after a refresh that brought posts, a page that failed before it or the end', async() => {
    const batches: any[] = [[1], new Error('FLOOD'), [2]];
    const getForYou = vi.fn(async() => {
      const batch = batches.shift();
      if(batch instanceof Error) throw batch;
      return {entries: batch.map((id: number) => ({messages: [post(id)]}))};
    });
    const {feed} = setup('forYou', {getForYou});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.failed()).toBe(true);
    expect(await feed.refresh()).toBe(1);
    expect(feed.failed()).toBe(false);
    expect(feed.isEnd()).toBe(false);
  });

  test('the parts of an album given as items of their own are one post, and parts of one shown join it', async() => {
    const batches: any[] = [
      [[post(12, {grouped_id: '5', media: photo as any, message: ''})], [post(20)], [post(11, {grouped_id: '5', media: photo as any})]],
      [[post(13, {grouped_id: '5', media: photo as any, message: ''})], [post(21)]]
    ];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[12, 11], [20]]);
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[12, 11, 13], [20], [21]]);
  });

  test('Added read anew keeps what it shows till the new page comes, and as it was where the read fails', async() => {
    let fail = false;
    const {feed} = setup('added', {getAddedFeed: async() => {
      if(fail) throw {type: 'NETWORK_ERROR'};
      return {messages: [post(3), post(2)], minPosition: position(2)};
    }});
    await feed.loadMore();
    fail = true;
    const reloaded = feed.reload();
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 2]);
    await reloaded;
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 2]);
    expect(feed.failed()).toBe(false);
  });

  test('Added asked to be read anew stays so where the read fails, and is read anew by the next refresh', async() => {
    let fail = false;
    const getAddedFeed = vi.fn(async() => {
      if(fail) throw {type: 'NETWORK_ERROR'};
      return {messages: [post(3), post(2)], minPosition: position(2)};
    });
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    feed.invalidate();
    fail = true;
    await feed.refresh();
    fail = false;
    await feed.refresh();
    expect(getAddedFeed.mock.calls.map(([options]: any[]) => !!options.fresh)).toEqual([false, true, true]);
    await feed.refresh();
    expect(getAddedFeed.mock.calls.map(([options]: any[]) => !!options.fresh)).toEqual([false, true, true, false]);
  });

  test('a page of Added that ends where it was asked from is the end', async() => {
    const pages: any[] = [{messages: [post(5), post(4)]}, {messages: [post(5), post(4)], minPosition: position(4)}];
    const getAddedFeed = vi.fn(async() => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.isEnd()).toBe(true);
    await feed.loadMore();
    expect(getAddedFeed).toHaveBeenCalledTimes(2);
  });

  test('Added emptied while a refresh is on its way takes its answer as its first page', async() => {
    let resolve: (value: any) => void;
    const pages: any[] = [
      {messages: [post(5)]},
      new Promise((r) => resolve = r),
      {messages: [post(7), post(6)]}
    ];
    const {feed} = setup('added', {getAddedFeed: () => pages.shift()});
    await feed.loadMore();
    const refreshed = feed.refresh();
    feed.setChannelGone(CHANNEL, true);
    feed.setChannelGone(CHANNEL, false);
    resolve({messages: [post(6)]});
    await refreshed;
    expect(feed.posts().map((post) => post.message.id)).toEqual([7, 6]);
  });

  test('an ad reported does not come back with the next answer', async() => {
    const answer = () => ({_: 'messages.sponsoredMessages', posts_between: 5, messages: [{random_id: new Uint8Array([1])}, {random_id: new Uint8Array([2])}]});
    const getSponsoredMessages = vi.fn(async() => answer());
    const {feed} = setup('forYou', {getSponsoredMessages, getForYou: async() => ({entries: [{messages: [post(1)]}]})});
    await feed.loadMore();
    await vi.waitFor(() => expect(feed.ads()).toHaveLength(2));
    feed.removeAd(feed.ads()[0].key);
    await feed.refresh();
    await vi.waitFor(() => expect(getSponsoredMessages).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(feed.ads().map((ad) => ad.key)).toEqual(['ad_02']));
  });

  test('Added read on up over a whole page with nothing to show goes on from the top of that page', async() => {
    const pages: any[] = [
      {messages: [...Array.from({length: 50}, (_, idx) => post(300 - idx)), post(100)], readPosition: position(100)},
      // * the newest page does not reach what is shown: a gap
      {messages: Array.from({length: 40}, (_, idx) => post(500 - idx))},
      // * over the top: a whole page of files with no caption, then what can be shown
      {messages: Array.from({length: 40}, (_, idx) => bare(340 - idx))},
      {messages: [post(342), post(341)]}
    ];
    const getAddedFeed = vi.fn(async(options: any) => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    expect(await feed.loadNewer()).toBe(0);
    expect(feed.hasNewer()).toBe(true);
    expect(await feed.loadNewer()).toBe(2);
    expect(getAddedFeed.mock.calls[3][0]).toMatchObject({offsetPosition: position(340), addOffset: -40});
    expect(feed.posts().slice(0, 3).map((post) => post.message.id)).toEqual([342, 341, 300]);
  });

  test('Added opening at its read mark looks for newer posts where the server\'s newest is past its page', async() => {
    const pages: any[] = [
      {messages: [post(3), post(2), post(1)], readPosition: position(2), maxPosition: position(9)},
      {messages: [post(9), post(8), post(3)]}
    ];
    const getAddedFeed = vi.fn(async() => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    expect(getAddedFeed).toHaveBeenCalledTimes(2);
    expect(feed.posts().map((post) => post.message.id)).toEqual([9, 8, 3, 2, 1]);
  });

  test('Mark All as Read reads up to the first post shown where it is newer than the newest the server told of', async() => {
    const pages: any[] = [
      {messages: [post(3), post(2)], readPosition: position(2), maxPosition: position(3)},
      {messages: [post(5), post(4), post(3)]}
    ];
    const {feed, managers} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    feed.markAllRead();
    expect(managers.appNewsManager.readAddedFeed).toHaveBeenCalledWith(position(5));
  });

  test('For you\'s group withheld that a later batch lets be shown is shown where it stood, with a new part of its album', async() => {
    const other = (id: number, extra: any = {}) => part(id, {grouped_id: '7', ...extra});
    const batches: any[] = [
      [[part(21, restricted), other(31)], [post(1)]],
      [[part(21, {edit_date: 2000})], [other(32)]]
    ];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[21, 31, 32], [1]]);
  });

  test('a channel read anew shows the buttons a post has now though its edit date is the one shown', async() => {
    const markup = (text: string): any => ({_: 'replyInlineMarkup', rows: [{_: 'keyboardButtonRow', buttons: [{_: 'keyboardButtonCallback', text, data: new Uint8Array()}]}]});
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3, {edit_date: 3000, reply_markup: markup('old')})]}),
      reloadPosts: async() => ({posts: [post(3, {edit_date: 3000, reply_markup: markup('new')})], gone: [] as number[]})
    });
    await feed.loadMore();
    await feed.revalidate(CHANNEL);
    expect((feed.posts()[0].message.reply_markup as any).rows[0].buttons[0].text).toBe('new');
  });

  test('For you\'s post taken out, the only one of its batch, comes back under a batch a refresh put on top meanwhile', async() => {
    const {feed} = setup('forYou', {getForYou: forYouQueue([[[post(1)]], [[post(5)]]])});
    await feed.loadMore();
    feed.editMessage(bare(1, {edit_date: 2000}));
    expect(feed.posts()).toEqual([]);
    await feed.refresh();
    feed.editMessage(post(1, {edit_date: 3000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([5, 1]);
  });

  test('a refresh of an Added that had nothing to show around its read mark reads its newest page', async() => {
    const getAddedFeed = vi.fn(async(options: any) => options.offsetToMaxRead ?
      {messages: [bare(3), bare(2)], readPosition: position(2), maxPosition: position(9)} :
      {messages: [post(9), post(8)]});
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    expect(getAddedFeed.mock.calls.map(([options]) => !!options.offsetToMaxRead)).toEqual([true, false]);
    expect(feed.posts().map((post) => post.message.id)).toEqual([9, 8]);
  });

  test('Mark All as Read reads up to the newest post of a page read over a gap, though the server named no newest', async() => {
    const pages: any[] = [
      {messages: [post(3), post(2)], readPosition: position(2)},
      {messages: Array.from({length: 40}, (_, idx) => post(500 - idx))}
    ];
    const {feed, managers} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    expect(feed.hasNewer()).toBe(true);
    feed.markAllRead();
    expect(managers.appNewsManager.readAddedFeed).toHaveBeenCalledWith(position(500));
  });

  test('Added read on up over a page all of whose posts are left out asks for it no more, and is read anew for what is over it', async() => {
    const pages: any[] = [
      {messages: [...Array.from({length: 50}, (_, idx) => post(300 - idx)), post(100)], readPosition: position(100)},
      {messages: Array.from({length: 40}, (_, idx) => post(500 - idx))},
      {messages: [], given: 40},
      {messages: [post(500), post(499)]}
    ];
    const getAddedFeed = vi.fn(async(options: any) => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    expect(await feed.loadNewer()).toBe(0);
    expect(await feed.loadNewer()).toBe(0);
    expect(getAddedFeed).toHaveBeenCalledTimes(3);
    // * the pill over the feed: there is more over it still
    expect(feed.hasNewer()).toBe(true);
    await feed.reload();
    expect(feed.posts().map((post) => post.message.id)).toEqual([500, 499]);
  });

  test('For you\'s later item with a post shown and a part of an album withheld puts the part with its album, held with it', async() => {
    const batches: any[] = [
      [[post(10)], [part(21, restricted), part(22)], [post(1)]],
      [[post(10), part(23)]]
    ];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [1]]);
    feed.editMessage(part(21, {edit_date: 2000}));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [21, 22, 23], [1]]);
  });

  test('an album of Added the next page goes on is shown as the post prepared for it, its parts as they were', async() => {
    const prepared: NewsPost[] = [];
    const pages: any[] = [
      {messages: [post(20), album(10)], minPosition: position(10)},
      {messages: [album(9), post(7)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()}, (feed, posts) => prepared.push(...posts));
    await feed.loadMore();
    await feed.loadMore();
    const shown = feed.posts().find((post) => post.parts.length === 2);
    expect(shown).toBe(prepared.find((post) => post.parts.length === 2));
  });

  test('a channel read anew shows the file a post has now though its edit date is the one shown', async() => {
    const pdf = (id: number): any => ({_: 'messageMediaDocument', pFlags: {}, document: {_: 'document', id, mime_type: 'application/pdf', attributes: []}});
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3, {edit_date: 3000, media: pdf(1)})]}),
      reloadPosts: async() => ({posts: [post(3, {edit_date: 3000, media: pdf(2)})], gone: [] as number[]})
    });
    await feed.loadMore();
    await feed.revalidate(CHANNEL);
    expect((feed.posts()[0].message.media as any).document.id).toBe(2);
  });

  test('For you asks about the interests after a post given before them that an edit let be shown as the batch was prepared', async() => {
    const {feed} = setup('forYou', {
      getForYou: async() => ({entries: [{messages: [post(1)]}, {messages: [bare(2)]}, {interests: true}, {messages: [post(3)]}]})
    }, (feed) => feed.editMessage(bare(2, {message: 'two', edit_date: 2000})));
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([1, 2, 3]);
    expect(feed.interestsAfter()).toBe(feed.posts()[1].key);
  });

  test('For you asks about the interests after a post given before them again, once an edit shows it', async() => {
    const {feed} = setup('forYou', {
      getForYou: async() => ({entries: [{messages: [post(1)]}, {messages: [bare(2)]}, {interests: true}, {messages: [post(3)]}]})
    });
    await feed.loadMore();
    expect(feed.interestsAfter()).toBe(feed.posts()[0].key);
    feed.editMessage(bare(2, {message: 'two', edit_date: 2000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([1, 2, 3]);
    expect(feed.interestsAfter()).toBe(feed.posts()[1].key);
  });

  test('For you\'s post held that a later item gives with a post shown comes back in its own place once what kept it out is lifted', async() => {
    const batches: any[] = [[[post(10)], [post(20, restricted)]], [[post(10), post(20, restricted)]]];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10]]);
    feed.editMessage(post(20, {edit_date: 2000}));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [20]]);
  });

  test('Added read anew keeps no place of a post of the feed it replaces, taken out as its page was prepared', async() => {
    const pages: any[] = [{messages: [post(3), post(2)]}, {messages: [post(5), post(4)]}];
    let prepared = 0;
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()}, (feed) => {
      if(++prepared === 2) feed.editMessage(bare(2, {edit_date: 2000}));
    });
    await feed.loadMore();
    await feed.reload();
    feed.editMessage(post(2, {edit_date: 3000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([5, 4]);
  });

  test('a channel read anew shows a link\'s preview loaded since though its edit date is the one shown', async() => {
    const preview = (webpage: any): any => ({_: 'messageMediaWebPage', pFlags: {}, webpage});
    const loaded = {_: 'webPage', id: 1, hash: 5, url: 'https://t.me', display_url: 't.me', pFlags: {}};
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3, {edit_date: 3000, media: preview({_: 'webPagePending', id: 1, date: 0})})]}),
      reloadPosts: async() => ({posts: [post(3, {edit_date: 3000, media: preview(loaded)})], gone: [] as number[]})
    });
    await feed.loadMore();
    await feed.revalidate(CHANNEL);
    expect((feed.posts()[0].message.media as any).webpage._).toBe('webPage');
  });

  test('a channel read anew shows paid media bought since though its edit date is the one shown', async() => {
    const paid = (extended: any): any => ({_: 'messageMediaPaidMedia', stars_amount: 5, extended_media: [extended]});
    const bought = {_: 'messageExtendedMedia', media: photo};
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(3, {edit_date: 3000, media: paid({_: 'messageExtendedMediaPreview', pFlags: {}})})]}),
      reloadPosts: async() => ({posts: [post(3, {edit_date: 3000, media: paid(bought)})], gone: [] as number[]})
    });
    await feed.loadMore();
    await feed.revalidate(CHANNEL);
    expect((feed.posts()[0].message.media as any).extended_media[0]._).toBe('messageExtendedMedia');
  });

  test('For you\'s group withheld takes the parts of both its albums a later batch gives, and is shown where it stood', async() => {
    const batches: any[] = [
      [[post(10)], [bare(21, {grouped_id: '5'}), bare(31, {grouped_id: '7'})], [post(1)]],
      [[post(10), part(22)], [part(32, {grouped_id: '7'})]]
    ];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[10], [21, 31, 22, 32], [1]]);
  });

  test('For you\'s album taken out by a batch and by an edit as the batch is prepared keeps both parts that keep it out', async() => {
    const batches: any[] = [[[part(21, {message: 'caption'}), part(22)]], [[part(23, restricted)], [post(5)]]];
    let prepared = 0;
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)}, (feed) => {
      if(++prepared === 2) feed.editMessage(part(22, {...restricted, edit_date: 2000}));
    });
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([5]);
    feed.editMessage(part(22, {edit_date: 3000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([5]);
  });

  test('For you\'s group held, its leading post deleted, shows once an edit lifts what kept out an album part a later batch gave', async() => {
    const batches: any[] = [[[post(1)], [post(20, restricted), bare(21, {grouped_id: '5'})]], [[part(22, restricted)]]];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([20]));
    await feed.loadMore();
    feed.editMessage(part(22, {edit_date: 2000}));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id).sort())).toEqual([[1], [21, 22]]);
  });

  test('Added read anew holds nothing of the feed it replaces that an edit took out as its page was prepared', async() => {
    const pages: any[] = [{messages: [post(3), album(2), album(1)]}, {messages: [post(5), post(4)]}];
    let prepared = 0;
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()}, (feed) => {
      if(++prepared === 2) feed.editMessage(album(2, {...restricted, edit_date: 2000}));
    });
    await feed.loadMore();
    await feed.reload();
    expect(feed.channelMids(CHANNEL).sort()).toEqual([4, 5]);
  });

  test('an album of Added the last page ended in, withheld, goes on with the restricted part a refresh brought of it', async() => {
    const pages: any[] = [
      {messages: [post(20), bare(10, {grouped_id: '3'})], minPosition: position(10)},
      {messages: [post(20), album(11, restricted), bare(10, {grouped_id: '3'})]},
      {messages: [album(9), post(7)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    await feed.refresh();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([20, 7]);
  });

  test('For you\'s album that grew and cannot be shown after its batch\'s wait, its shown part deleted, keeps its place', async() => {
    const batches: any[] = [[[part(21, {message: 'caption'})], [post(1)]], [[part(22)], [post(2)]]];
    let prepared = 0;
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)}, (feed) => {
      if(++prepared !== 2) return;
      feed.removeMessages(CHANNEL, new Set([21]));
      feed.editMessage(part(22, {...restricted, edit_date: 2000}));
    });
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([1, 2]);
    feed.editMessage(part(22, {edit_date: 3000}));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[22], [1], [2]]);
  });

  test('a check of what may be seen puts back every card it lets be shown under one hold of what is in sight', async() => {
    const beforePrepend = vi.fn();
    const {feed} = setup('added', {
      getAddedFeed: async() => ({messages: [post(4), post(3, restricted), post(2, restricted), post(1)]})
    }, undefined, beforePrepend);
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([4, 1]);
    setIgnoredRestrictionReasons(new Set(['porn']));
    try {
      feed.recheck();
      expect(feed.posts().map((post) => post.message.id)).toEqual([4, 3, 2, 1]);
      expect(beforePrepend).toHaveBeenCalledTimes(1);
    } finally {
      setIgnoredRestrictionReasons(new Set());
    }
  });

  test('For you restored asks about the interests where a later batch kept says, not on top for the one before it', async() => {
    const batch = (entries: any[]) => ({entries, recommendationId: 1, given: [] as string[], dates: {}});
    const {feed} = setup('forYou', {
      getForYouSnapshot: async() => [batch([{messages: [post(5)]}]), batch([{messages: [post(2)]}, {interests: true}, {messages: [post(1)]}])],
      getForYou: async() => ({entries: [] as any[]})
    });
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([5, 2, 1]);
    expect(feed.interestsAfter()).toBe(feed.posts()[1].key);
  });

  test('For you\'s album held across batches is shown where it stood once an edit lets it be, what is in sight kept', async() => {
    const beforePrepend = vi.fn();
    const batches: any[] = [
      [[part(21, {message: 'caption'})], [post(1)]],
      [[part(22, restricted)], [post(2)]],
      [[part(23)], [post(3)]]
    ];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)}, undefined, beforePrepend);
    await feed.loadMore();
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 1, 2]);
    beforePrepend.mockClear();
    feed.editMessage(part(22, {edit_date: 2000}));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[3], [21, 22, 23], [1], [2]]);
    expect(beforePrepend).toHaveBeenCalledTimes(1);
  });

  test('Added\'s album held for a restricted part a later page brings is shown at its place once an edit lifts it', async() => {
    const feed = await loadAlbumOverTwoPages([]);
    expect(feed.posts().map((post) => post.message.id)).toEqual([20, 7]);
    feed.editMessage(album(9, {date: 1015, edit_date: 2000}));
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[20], [10, 9], [7]]);
  });

  test('an edit told while a batch is prepared stands over the batch\'s older copy of the post, in the card the batch grows', async() => {
    const batches: any[] = [[[part(21, {message: 'caption'})], [post(1)]], [[part(21, {message: 'caption'}), part(22)], [post(2)]]];
    let prepared = 0;
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)}, (feed) => {
      if(++prepared === 2) feed.editMessage(part(21, {message: 'edited', edit_date: 2000}));
    });
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => [post.message.message, post.parts.map((part) => part.id)])).toEqual([
      ['edited', [21, 22]],
      ['post 1', [1]],
      ['post 2', [2]]
    ]);
  });

  test('a channel read anew shows its edits and its deletions as one change', async() => {
    const {feed} = setup('added', {getAddedFeed: async() => ({messages: [post(3), post(2), post(1)]})});
    await feed.loadMore();
    let changes = 0;
    createRoot(() => createEffect(on(feed.posts, () => ++changes, {defer: true})));
    await feed.revalidate(CHANNEL, Promise.resolve({posts: [post(3, {message: 'a', edit_date: 2000}), post(2, {message: 'b', edit_date: 2000})], gone: [1]}));
    expect(feed.posts().map((post) => post.message.message)).toEqual(['a', 'b']);
    expect(changes).toBe(1);
  });

  test('tells the channels of what it holds as a page brings only posts it cannot show', async() => {
    const OTHER = (8 as ChatId).toPeerId(true);
    const pages: any[] = [{messages: [post(3)]}, {messages: [bare(2, {peerId: OTHER})]}];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    let channels: PeerId[];
    createRoot(() => createEffect(() => channels = feed.channels()));
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([3]);
    expect(channels).toEqual([CHANNEL, OTHER]);
  });

  test('Added read anew takes the place of what it showed from its top, and takes what its page says of a post as it is', async() => {
    const beforePrepend = vi.fn();
    const factcheck = {_: 'factCheck', pFlags: {}, hash: 1} as any;
    const pages: any[] = [{messages: [post(3), post(2)]}, {messages: [post(5), post(4), post(3, {factcheck})]}];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()}, undefined, beforePrepend);
    await feed.loadMore();
    await feed.reload();
    expect(feed.posts().map((post) => post.message.id)).toEqual([5, 4, 3]);
    expect(beforePrepend).not.toHaveBeenCalled();
    expect(feed.posts()[2].message.factcheck).toBe(factcheck);
  });

  test('For you asks about the interests over a batch held whole, on top, once a refresh came above it and an edit shows it', async() => {
    const batches: any[] = [[[bare(1)]], [[post(2)]], [[post(3)]]];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    await feed.loadMore();
    await feed.refresh();
    feed.editMessage(bare(1, {message: 'one', edit_date: 2000}));
    expect(feed.posts().map((post) => post.message.id)).toEqual([3, 1, 2]);
    expect(feed.interestsAfter()).toBe(feed.posts()[0].key);
  });

  test('For you\'s album come again after the card it led lost it to a deletion is a card of a key of its own', async() => {
    const batches: any[] = [[[part(21, {message: 'caption'}), post(30)]], [[part(22, {message: 'caption'})]]];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)});
    await feed.loadMore();
    feed.removeMessages(CHANNEL, new Set([21]));
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[30], [22]]);
    expect(new Set(feed.posts().map((post) => post.key)).size).toBe(2);
  });

  test('Added read anew shows an edit told as its page is prepared, though the post\'s channel left and came back meanwhile', async() => {
    const pages: any[] = [{messages: [post(3), post(2)]}, {messages: [post(3), post(2)]}];
    let prepared = 0;
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()}, (feed) => {
      if(++prepared !== 2) return;
      feed.editMessage(post(3, {message: 'edited', edit_date: 2000}));
      feed.setChannelGone(CHANNEL, true);
      feed.setChannelGone(CHANNEL, false);
    });
    await feed.loadMore();
    await feed.reload();
    expect(feed.posts().map((post) => post.message.message)).toEqual(['edited', 'post 2']);
  });

  test('a refresh of Added that brings the newer part of an album on top holds what is in sight as the album takes its place', async() => {
    const beforePrepend = vi.fn();
    const pages: any[] = [{messages: [part(3, {message: 'caption'}), post(2)]}, {messages: [part(4), part(3, {message: 'caption'}), post(2)]}];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()}, undefined, beforePrepend);
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[4, 3], [2]]);
    expect(beforePrepend).toHaveBeenCalledTimes(1);
  });

  test('a refresh of Added that takes a card above an album out as the album gets its newer part holds what is in sight', async() => {
    const beforePrepend = vi.fn();
    const hidden = {restriction_reason: [{_: 'restrictionReason', platform: 'all', reason: 'porn', text: ''}] as any[]};
    const pages: any[] = [
      {messages: [post(5), part(3, {message: 'caption'}), post(2)]},
      {messages: [post(5, hidden), part(4), part(3, {message: 'caption'}), post(2)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()}, undefined, beforePrepend);
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[5], [3], [2]]);
    await feed.refresh();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[4, 3], [2]]);
    expect(beforePrepend).toHaveBeenCalledTimes(1);
  });

  test('a refresh of Added that reads it anew takes what it says of the posts held first: the read anew may fail', async() => {
    const hidden = {restriction_reason: [{_: 'restrictionReason', platform: 'all', reason: 'porn', text: ''}] as any[]};
    const pages: any[] = [{messages: [post(5), post(3)]}, {messages: [post(5, hidden), post(4), post(3)]}];
    const getAddedFeed = vi.fn(async() => {
      const page = pages.shift();
      if(!page) throw {type: 'NETWORK_ERROR'};
      return page;
    });
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    await feed.refresh();
    expect(feed.posts().map((post) => post.message.id)).toEqual([3]);
  });

  test('Added reads on up from the top it had where a gap was found, not from an album a post held put above the gap', async() => {
    const albumPart = (id: number, extra: any = {}) => post(id, {grouped_id: '9', message: '', ...extra});
    const pages: any[] = [
      // * the album makes no card yet: nothing of it to draw
      {messages: [post(10), albumPart(6), post(4)]},
      // * a whole page that does not reach the top: a gap, of which only the album's new part goes in
      {messages: [post(40), albumPart(30, {media: photo})], given: 1000},
      {messages: [] as any[]}
    ];
    const getAddedFeed = vi.fn(async() => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    expect(feed.posts().map((post) => post.message.id)).toEqual([10, 4]);
    await feed.refresh();
    expect(feed.posts()[0].parts.map((part) => part.id)).toEqual([30, 6]);
    expect(feed.hasNewer()).toBe(true);
    await feed.loadNewer();
    const [options] = getAddedFeed.mock.calls[getAddedFeed.mock.calls.length - 1] as any[];
    expect(options.offsetPosition).toEqual(position(10));
  });

  test('Added tells pages against the top it had where a gap was found while the gap is open, not an album put above it', async() => {
    const albumPart = (id: number, extra: any = {}) => post(id, {grouped_id: '9', message: '', ...extra});
    const gap = () => ({messages: [post(40), albumPart(30, {media: photo})], given: 1000});
    const pages: any[] = [
      {messages: [post(10), albumPart(6), post(4)]},
      gap(),
      // * the same gap again: seeing the album is not reaching the top
      gap(),
      // * the posts filling the gap, read on up: they go on top, no read anew
      {messages: [post(20)]}
    ];
    const getAddedFeed = vi.fn(async() => pages.shift());
    const {feed} = setup('added', {getAddedFeed});
    await feed.loadMore();
    await feed.refresh();
    await feed.refresh();
    expect(feed.hasNewer()).toBe(true);
    await feed.loadNewer();
    expect(getAddedFeed).toHaveBeenCalledTimes(4);
    expect(feed.posts().map((post) => post.message.id)).toContain(20);
  });

  test('a refresh of Added takes a post restricted since out before what it brings new is prepared', async() => {
    const hidden = {restriction_reason: [{_: 'restrictionReason', platform: 'all', reason: 'porn', text: ''}] as any[]};
    const pages: any[] = [{messages: [post(5), post(3)]}, {messages: [post(6), post(5, hidden), post(3)]}];
    let prepared = 0, shownAsPrepared: number[];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()}, (feed) => {
      if(++prepared === 2) shownAsPrepared = feed.posts().map((post) => post.message.id);
    });
    await feed.loadMore();
    await feed.refresh();
    expect(shownAsPrepared).toEqual([3]);
    expect(feed.posts().map((post) => post.message.id)).toEqual([6, 3]);
  });

  test('For you\'s post given with one whose card is deleted as its batch is prepared is shown where that card stood', async() => {
    const batches: any[] = [[[post(1)], [post(2)]], [[post(1), post(3)]]];
    let prepared = 0;
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)}, (feed) => {
      if(++prepared === 2) feed.removeMessages(CHANNEL, new Set([1]));
    });
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts().map((post) => post.parts.map((part) => part.id))).toEqual([[3], [2]]);
  });

  test('For you\'s card a batch grows is shown as the card prepared for it', async() => {
    const prepared: NewsPost[] = [];
    const batches: any[] = [[[part(21, {message: 'caption'})]], [[part(22)], [post(2)]]];
    const {feed} = setup('forYou', {getForYou: forYouQueue(batches)}, (feed, posts) => prepared.push(...posts));
    await feed.loadMore();
    await feed.loadMore();
    expect(feed.posts()[0].parts.map((part) => part.id)).toEqual([21, 22]);
    expect(prepared).toContain(feed.posts()[0]);
  });
});

describe('where Added opens', () => {
  test('at the oldest unread post of its first page, which goes up as it is read', async() => {
    const {feed} = setup('added', {getAddedFeed: async() => ({messages: [post(5), post(4), post(3), post(2)], readPosition: position(3)})});
    await feed.loadMore();
    expect(feed.readAnchor()).toBe(feed.posts()[1].key);
    feed.markRead(feed.posts()[1]);
    expect(feed.readAnchor()).toBe(feed.posts()[0].key);
    feed.onRead(position(5));
    expect(feed.readAnchor()).toBeUndefined();
  });

  test('at the same post as newer ones come over its first page', async() => {
    const unread = Array.from({length: 50}, (_, idx) => post(300 - idx));
    const pages: any[] = [
      {messages: [...unread, post(100)], readPosition: position(100)},
      {messages: [post(302), post(301), post(300)]}
    ];
    const {feed} = setup('added', {getAddedFeed: async() => pages.shift()});
    await feed.loadMore();
    expect(feed.posts().slice(0, 2).map((post) => post.message.id)).toEqual([302, 301]);
    expect(feed.readAnchor()).toBe(feed.posts().find((post) => post.message.id === 251).key);
  });

  test('at the same post while it is read anew, and where the read fails; at its newest once one comes', async() => {
    const failing = Promise.reject(new Error('network'));
    failing.catch(() => {});
    const reread = deferred<any>();
    const answers: any[] = [{messages: [post(5), post(4), post(3)], readPosition: position(3)}, failing, reread.promise];
    const {feed} = setup('added', {getAddedFeed: () => answers.shift()});
    await feed.loadMore();
    const anchor = feed.posts()[1].key;
    expect(feed.readAnchor()).toBe(anchor);
    await feed.reload();
    expect(feed.readAnchor()).toBe(anchor);
    const reloading = feed.reload();
    expect(feed.readAnchor()).toBe(anchor);
    reread.resolve({messages: [post(9), post(8)]});
    await reloading;
    expect(feed.readAnchor()).toBeUndefined();
  });

  test('at its newest, read anew while its first page comes: there is none to open at', async() => {
    const first = deferred<any>();
    const answers: any[] = [first.promise, {messages: [post(9), post(8)]}];
    const {feed} = setup('added', {getAddedFeed: () => answers.shift()});
    const loading = feed.loadMore();
    const reloading = feed.reload();
    first.resolve({messages: [post(5), post(4), post(3)], readPosition: position(3)});
    await loading;
    await reloading;
    expect(feed.posts().map((post) => post.message.id)).toEqual([9, 8]);
    expect(feed.readAnchor()).toBeUndefined();
  });

  test('in a compact grid, where the row of the post it opens at is drawn though it is not whole', () => {
    const cells = (count: number) => Array.from({length: count}, (_, idx) => ({key: 'c' + idx}));
    expect(getNewsWholeRows(cells(5), 2)).toHaveLength(4);
    expect(getNewsWholeRows(cells(5), 2, 'c1')).toHaveLength(4);
    expect(getNewsWholeRows(cells(5), 2, 'c4')).toHaveLength(5);
    expect(getNewsWholeRows(cells(7), 3, 'c5')).toHaveLength(6);
    expect(getNewsWholeRows(cells(7), 3, 'c6')).toHaveLength(7);
    expect(getNewsWholeRows(cells(1), 2)).toHaveLength(1);
  });
});

describe('the ads of a feed', () => {
  const keys = (count: number) => Array.from({length: count}, (_, idx) => 'p' + idx);
  const ads = (...names: string[]) => names.map((key) => ({key, ad: {} as any}) as NewsAd);
  const placedAfter = (placed: Map<string, NewsAd>) => [...placed].map(([after, ad]) => [after, ad.key]);

  test('the first after `first` posts, then one every `between` posts, none past the last one', () => {
    const placed = placeNewsAds(keys(12), ads('a', 'b', 'c', 'd'), {first: 2, between: 5}, new Map());
    expect(placedAfter(placed)).toEqual([['p1', 'a'], ['p6', 'b'], ['p11', 'c']]);
  });

  test('only one without `between`: one in its place, wherever posts above have moved it, holds it', () => {
    const anchors = new Map<string, NewsAdAnchor>();
    expect(placedAfter(placeNewsAds(keys(12), ads('a', 'b'), {first: 3}, anchors))).toEqual([['p2', 'a']]);
    expect(placedAfter(placeNewsAds(['n0', 'n1', 'n2', ...keys(12)], ads('b'), {first: 3}, anchors))).toEqual([['p2', 'a']]);
  });

  test('an ad stays after its post as posts come above, and goes to the post above once its own is gone', () => {
    const anchors = new Map<string, NewsAdAnchor>();
    placeNewsAds(keys(6), ads('a'), {first: 3}, anchors);

    const above = ['n0', 'n1', ...keys(6)];
    expect(placedAfter(placeNewsAds(above, ads('a'), {first: 3}, anchors))).toEqual([['p2', 'a']]);

    const gone = above.filter((key) => key !== 'p2');
    expect(placedAfter(placeNewsAds(gone, ads('a'), {first: 3}, anchors))).toEqual([['p1', 'a']]);
  });

  test('an ad whose post goes with posts above it goes after the nearest post before it that is left', () => {
    const anchors = new Map<string, NewsAdAnchor>();
    expect(placedAfter(placeNewsAds(['a', 'b', 'c', 'd', 'e'], ads('x'), {first: 3}, anchors))).toEqual([['c', 'x']]);
    expect(placedAfter(placeNewsAds(['b', 'd', 'e'], ads('x'), {first: 3}, anchors))).toEqual([['b', 'x']]);
  });

  test('a new ad keeps `between` posts away from one already there', () => {
    const anchors = new Map<string, NewsAdAnchor>();
    placeNewsAds(keys(10), ads('a'), {first: 2, between: 4}, anchors);
    const above = ['n0', 'n1', ...keys(10)];
    // * the old ad stands after p1, the fourth post now: the slots after the second and the sixth post are within 4 posts
    // * of it, the one after the tenth is not
    expect(placedAfter(placeNewsAds(above, ads('b', 'c'), {first: 2, between: 4}, anchors)))
    .toEqual([['p1', 'a'], ['p7', 'b']]);
  });
});
