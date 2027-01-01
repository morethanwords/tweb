import {expect, test, type Page} from '@playwright/test';
import {bootApp, clickKey, walkScreens, type AppScreen} from './app';
import {finishRun, startRun} from './output';
import {waitForKey} from './sandbox';

/*
 * News feed, its prompts, menus, dismissed states, empty/error states, settings popup and channel controls, on a
 * signed-in test-DC preview with every feed, translation, interest and write method stubbed in the tab.
 */

// LANGSHOTS_SCREENS=a,b narrows the walk to those items
const ONLY = process.env.LANGSHOTS_SCREENS?.split(',');
const SURFACE = 'news';

type NewsToolbox = {
  channelPeerId: number,
  setupStubs(mode: 'forYou' | 'forYouEmpty' | 'forYouFail' | 'addedEmpty' | 'addedUnread' | 'searchEmpty' | 'forYouOutdated'): Promise<void>,
  openNews(options?: {tab?: 'forYou' | 'added', expanded?: boolean, translate?: boolean | undefined, hidden?: boolean}): Promise<void>,
  closeNews(): Promise<void>,
  openChannelControls(state: 'inNews' | 'inChatsMuted' | 'inChatsUnmuted'): Promise<void>,
  holdDismissTimers(): void,
  releaseDismissTimers(): void,
  setSearch(query: string): void,
  scrollDown(): void,
  back(): Promise<boolean>
};

declare global {
  interface Window {
    __langShotsNews?: NewsToolbox;
  }
}

const installNewsHelpers = async() => {
  const app = window.__langShotsApp;
  const [
    {hotReloadGuard, hotReloadGuardReady},
    {default: rootScope},
    {MESSAGE_ID_OFFSET},
    {setNewsOpen},
    {appState, setAppStateSilent},
    {appSettings, setAppSettingsSilent}
  ] = await Promise.all([
    app!.appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx'),
    app!.appImport('/src/lib/rootScope.ts'),
    app!.appImport('/src/lib/appManagers/constants.ts'),
    app!.appImport('/src/components/news/openState.ts'),
    app!.appImport('/src/stores/appState.ts'),
    app!.appImport('/src/stores/appSettings.ts')
  ]);
  await hotReloadGuardReady();

  const managers = rootScope.managers;
  const {dialogs} = await managers.dialogsStorage.getDialogs({filterId: 0, limit: 200});
  let channelPeerId = 0;
  let channelChat: any;
  for(const {peerId} of dialogs) {
    if(peerId >= 0) continue;
    const chat = await managers.appChatsManager.getChat(-peerId);
    if(chat?._ === 'channel' && chat.pFlags?.broadcast && !chat.pFlags?.restricted) {
      channelPeerId = peerId;
      channelChat = chat;
      break;
    }
  }
  if(!channelPeerId) {
    throw new Error('no broadcast channel in dialogs for News fixture');
  }

  const channelId = -channelPeerId;
  const now = Math.floor(Date.now() / 1000);
  const makeMsg = (id: number, dateOffset: number, text: string) => ({
    _: 'message',
    pFlags: {post: true},
    id,
    mid: MESSAGE_ID_OFFSET + id,
    peerId: channelPeerId,
    peer_id: {_: 'peerChannel', channel_id: channelId},
    date: now - dateOffset,
    message: text,
    views: 1200 + id * 37,
    entities: [] as any[]
  });

  const longParagraph = 'A detailed breakdown of how distributed web systems stay responsive across continents. '.repeat(14);
  const mediumParagraph = 'Software engineering notes covering layout, typography, rendering performance, and reliable state synchronization across devices. '.repeat(6);
  const timePosts = [
    makeMsg(101, 10, 'Hola amigos, esta es una noticia internacional muy importante para el resumen de hoy sobre ciencia y tecnologia.'),
    makeMsg(102, 5 * 60, 'Bonjour tout le monde, voici une deuxieme publication internationale pour tester la traduction automatique.'),
    makeMsg(103, 3 * 3600, longParagraph),
    makeMsg(104, 2 * 86400, 'Two days ago: ' + mediumParagraph),
    makeMsg(105, 2 * 7 * 86400, 'Two weeks ago: ' + mediumParagraph),
    makeMsg(106, 2 * 31 * 86400, 'Two months ago: ' + mediumParagraph),
    makeMsg(107, 2 * 366 * 86400, 'Two years ago: ' + mediumParagraph),
    ...Array.from({length: 12}, (_, i) => makeMsg(108 + i, (3 + i) * 366 * 86400, `Archive dispatch #${i + 1}: ` + mediumParagraph))
  ];

  const categories = [
    {_: 'feedInterestCategory', id: 1, title: 'Technology', emoji: '💻'},
    {_: 'feedInterestCategory', id: 2, title: 'Science', emoji: '🔬'},
    {_: 'feedInterestCategory', id: 3, title: 'Design', emoji: '🎨'},
    {_: 'feedInterestCategory', id: 4, title: 'Music', emoji: '🎵'}
  ];

  const savedAppConfig = {...appState.appConfig};
  const savedNewsSettings = {...appSettings.news};
  const savedTranslations = {...appSettings.translations};
  const savedHidden = [...(appState.newsHiddenChannels ?? [])];

  const enableNewsConfig = () => {
    setAppStateSilent('appConfig', {
      ...savedAppConfig,
      news_feed: 'enabled',
      translations_auto_enabled: 'enabled',
      translations_manual_enabled: 'enabled'
    });
  };

  let origSetTimeout: typeof window.setTimeout | undefined;
  const heldTimers: number[] = [];

  const stubBase = async(mode: 'forYou' | 'forYouEmpty' | 'forYouFail' | 'addedEmpty' | 'addedUnread' | 'searchEmpty' | 'forYouOutdated') => {
    await app!.stubManager('appStateManager', 'setByKey', (): undefined => undefined);
    await app!.stubManager('appStateManager', 'pushToState', (): undefined => undefined);
    await app!.stubManager('appNewsManager', 'getForYouState', () => {
      return mode === 'forYouOutdated' ? {kept: true, seenAt: Date.now() - 20 * 60_000} : {kept: false};
    });
    await app!.stubManager('appNewsManager', 'getForYouSnapshot', () => {
      if(mode !== 'forYouOutdated') return [];
      return [{
        entries: timePosts.map((m) => ({messages: [m]})),
        recommendationId: 'snap1',
        given: timePosts.map((m) => `${channelPeerId}_${m.mid}`),
        dates: {}
      }];
    });
    await app!.stubManager('appNewsManager', 'getInterests', () => ({categories, selected: [1]}));
    await app!.stubManager('appNewsManager', 'getSponsoredMessages', () => ({_: 'messages.sponsoredMessagesEmpty'}));
    await app!.stubManager('appNewsManager', 'votePost', () => true);
    await app!.stubManager('appNewsManager', 'setInterests', () => true);
    await app!.stubManager('appNewsManager', 'reloadPosts', () => ({posts: [], gone: []}));
    // Resetting the feed destroys its preview chat before a late peer-settings callback can reach its bubbles.
    await app!.stubManager('appProfileManager', 'getPeerSettings', () => ({_: 'peerSettings', pFlags: {}}), {cached: true});
    await app!.stubManager('appMessagesManager', 'preloadChannelHistoryAround', (): undefined => undefined);
    await app!.stubManager('appMessagesManager', 'canForward', () => true);
    await app!.stubManager('appTranslationsManager', 'translateTexts', (items: any[]) =>
      items.map((item) => ({_: 'textWithEntities', text: 'Translated: ' + (item?.text?.text || 'News story'), entities: [] as never[]}))
    );

    let forYouCalls = 0;
    await app!.stubManager('appNewsManager', 'getForYou', async({query}: {query?: string}) => {
      if(query) {
        if(mode === 'searchEmpty') {
          return {entries: [], recommendationId: 's1', given: [], dates: {}};
        }
        return {
          entries: [{messages: [timePosts[3]]}],
          recommendationId: 's1',
          given: [`${channelPeerId}_${timePosts[3].mid}`],
          dates: {}
        };
      }
      if(mode === 'forYouFail') {
        return Promise.reject(new Error('NETWORK_ERROR'));
      }
      if(mode === 'forYouEmpty') {
        return {entries: [], recommendationId: 'e1', given: [], dates: {}};
      }
      if(forYouCalls++ > 0) {
        return {entries: [], recommendationId: 'r1', given: [], dates: {}};
      }
      return {
        entries: [
          {messages: [timePosts[0]]},
          {messages: [timePosts[1]]},
          {interests: true},
          ...timePosts.slice(2).map((m) => ({messages: [m]}))
        ],
        recommendationId: 'r1',
        given: timePosts.map((m) => `${channelPeerId}_${m.mid}`),
        dates: {}
      };
    });

    await app!.stubManager('appNewsManager', 'getAddedFeed', ({offsetPosition}: {offsetPosition?: any}) => {
      if(mode === 'addedEmpty' || offsetPosition) {
        return {given: 0, messages: [], dates: {}};
      }
      if(mode === 'addedUnread') {
        const addedMsgs = timePosts;
        const readTarget = addedMsgs[addedMsgs.length - 2];
        const readPos = {_: 'feedPosition', date: readTarget.date, peer: readTarget.peer_id, id: readTarget.id};
        const maxPos = {_: 'feedPosition', date: addedMsgs[0].date, peer: addedMsgs[0].peer_id, id: addedMsgs[0].id};
        const minPos = {_: 'feedPosition', date: addedMsgs[addedMsgs.length - 1].date, peer: addedMsgs[addedMsgs.length - 1].peer_id, id: addedMsgs[addedMsgs.length - 1].id};
        return {
          given: addedMsgs.length,
          messages: addedMsgs,
          dates: {},
          readPosition: readPos,
          maxPosition: maxPos,
          minPosition: minPos
        };
      }
      return {given: 0, messages: [], dates: {}};
    });
  };

  const resetNewsFeeds = async() => {
    setNewsOpen(false);
    // account_switched resets NewsIsland's cached feeds map cleanly without touching the real account
    rootScope.dispatchEventSingle('account_switched', {accountNumber: 1, prevAccountNumber: 1});
    await app!.sleep(150);
  };

  window.__langShotsNews = {
    channelPeerId,
    setupStubs: stubBase,
    async openNews(options = {}) {
      enableNewsConfig();
      setAppSettingsSilent('news', {
        ...savedNewsSettings,
        expanded: !!options.expanded,
        translate: options.translate
      });
      setAppSettingsSilent('translations', {
        ...savedTranslations,
        showInMenu: true,
        doNotTranslate: ['en']
      });
      setAppStateSilent('newsHiddenChannels', options.hidden ? [channelPeerId] : []);
      await resetNewsFeeds();
      if(hotReloadGuard.appImManager.chat?.peerId) await hotReloadGuard.appImManager.setPeer({}, false);
      setNewsOpen(true);
      await app!.sleep(600);
      // Resetting the feeds keeps the previous screen's tab. Clicking it again refreshes that feed.
      const findTab = () => document.querySelector<HTMLElement>(`[class*="island"] [role="tab"][id$="-${options.tab}"]`);
      // the first opening loads the code of News
      for(let i = 0; i < 50 && !findTab(); ++i) await app!.sleep(200);
      const tab = findTab();
      if(!tab) throw new Error(`News tab ${options.tab} not found`);
      if(!tab.classList.contains('active')) {
        tab.click();
        await app!.sleep(500);
      }
    },
    async closeNews() {
      setNewsOpen(false);
      await app!.sleep(150);
    },
    async openChannelControls(state) {
      enableNewsConfig();
      await app!.stubManager('appMessagesManager', 'getDialogOnly', () => ({_: 'dialog', pFlags: {}}));
      setNewsOpen(false);
      hotReloadGuard.appImManager.setInnerPeer({peerId: channelPeerId});
      for(let i = 0; i < 40 && hotReloadGuard.appImManager.chat?.peerId !== channelPeerId; ++i) {
        await app!.sleep(200);
      }
      await app!.sleep(500);
      const input = hotReloadGuard.appImManager.chat.input;
      input.newsControlsPeerId = channelPeerId;
      const fakeChannel = {
        ...channelChat,
        pFlags: {
          ...channelChat.pFlags,
          broadcast: true,
          left: state === 'inNews' ? true : undefined,
          in_news: state === 'inNews' ? true : undefined
        }
      };
      input.newsControls.update(fakeChannel, state === 'inChatsMuted');
      await app!.sleep(200);
      const shownBtn = input.newsControls.buttons.find((btn: HTMLElement) => !btn.classList.contains('hide'));
      if(!shownBtn) throw new Error('newsControls button not visible');
      shownBtn.click();
      await app!.sleep(300);
    },
    holdDismissTimers() {
      if(origSetTimeout) return;
      origSetTimeout = window.setTimeout.bind(window);
      (window as any).setTimeout = (fn: any, delay?: number, ...args: any[]) => {
        if(typeof(delay) === 'number' && delay >= 1500 && delay <= 2500) {
          const id = origSetTimeout!(() => {}, 600_000);
          heldTimers.push(id);
          return id;
        }
        return origSetTimeout!(fn, delay, ...args);
      };
    },
    releaseDismissTimers() {
      if(!origSetTimeout) return;
      window.setTimeout = origSetTimeout;
      origSetTimeout = undefined;
      heldTimers.splice(0).forEach((id) => clearTimeout(id));
    },
    setSearch(query: string) {
      const input = document.querySelector<HTMLInputElement>('[class*="searchInput"] input');
      if(!input) throw new Error('news search input not found');
      input.value = query;
      input.dispatchEvent(new Event('input', {bubbles: true}));
    },
    scrollDown() {
      const scroller = document.querySelector<HTMLElement>('[class*="island"] [class*="scrollable"]');
      if(scroller) scroller.scrollTop = scroller.scrollHeight;
    },
    async back() {
      window.__langShotsNews!.releaseDismissTimers();
      await app!.dismissOverlays();
      app!.unstubManagers();
      setAppStateSilent('newsHiddenChannels', savedHidden);
      setAppStateSilent('appConfig', savedAppConfig);
      // * the settings merge an object into the one they hold: what was not there goes only when it is named
      setAppSettingsSilent('news', {expanded: undefined, translate: undefined, ...savedNewsSettings});
      setAppSettingsSilent('translations', savedTranslations);
      setNewsOpen(false);
      await app!.sleep(200);
      return true;
    }
  };
};

function openFeed(page: Page, mode: Parameters<NewsToolbox['setupStubs']>[0] = 'forYou', options: Parameters<NewsToolbox['openNews']>[0] = {}) {
  return page.evaluate(async({mode, options}) => {
    await window.__langShotsNews!.setupStubs(mode);
    await window.__langShotsNews!.openNews({tab: 'forYou', expanded: false, translate: false, ...options});
  }, {mode, options});
}

async function dismissPost(page: Page, hold = false) {
  await openFeed(page);
  if(hold) await page.evaluate(() => window.__langShotsNews!.holdDismissTimers());
  await page.locator('[data-news-key]').first().click({button: 'right'});
  await clickKey(page, 'News.NotInterested', ['.btn-menu.active']);
}

function makeScreens(): AppScreen<Page>[] {
  const screens: AppScreen<Page>[] = [
    {
      item: 'for-you',
      open: async(page) => {
        await openFeed(page, 'forYou', {translate: undefined});
        await waitForKey(page, 'News.Translation.Ask', 10_000);
      }
    },
    {
      item: 'translate-picking',
      open: async(page) => {
        await openFeed(page, 'forYou', {translate: undefined});
        await waitForKey(page, 'News.Translation.Ask', 10_000);
        await clickKey(page, 'Translate', ['body']);
        await waitForKey(page, 'News.Translation.DoNotTranslate', 8_000);
      }
    },
    {
      item: 'for-you-menu',
      open: async(page) => {
        await openFeed(page);
        await page.locator('[data-news-key]').first().click({button: 'right'});
        await page.locator('.btn-menu.active').waitFor({timeout: 5_000});
      }
    },
    {
      item: 'header-more-menu',
      open: async(page) => {
        await openFeed(page);
        await page.locator('[class*="moreButton"]').first().click();
        await page.locator('.btn-menu.active').waitFor({timeout: 5_000});
      }
    },
    {
      item: 'dismissed-options',
      open: async(page) => {
        await dismissPost(page);
        await waitForKey(page, 'News.Hidden.Title', 5_000);
      }
    },
    {
      item: 'dismissed-channel',
      open: async(page) => {
        await dismissPost(page, true);
        await clickKey(page, 'News.Hidden.NotFromChannel', ['body']);
        await waitForKey(page, 'News.Hidden.ChannelDone', 5_000);
      }
    },
    {
      item: 'dismissed-similar',
      open: async(page) => {
        await dismissPost(page, true);
        await clickKey(page, 'News.Hidden.NotLikeThis', ['body']);
        await waitForKey(page, 'News.Feedback.Less', 5_000);
      }
    },
    {
      item: 'expanded-show-more',
      open: async(page) => {
        await openFeed(page, 'forYou', {expanded: true});
        await waitForKey(page, 'News.ShowMore', 10_000);
      }
    },
    {
      item: 'new-posts-pill',
      open: async(page) => {
        await openFeed(page, 'forYouOutdated', {expanded: true});
        await page.locator('[data-news-key]').nth(6).waitFor({timeout: 10_000});
        await page.evaluate(() => window.__langShotsNews!.scrollDown());
        await waitForKey(page, 'News.NewPosts', 10_000);
      }
    },
    {
      item: 'added-new-posts-count',
      open: async(page) => {
        await openFeed(page, 'addedUnread', {tab: 'added', expanded: true});
        await page.locator('[data-news-key]').nth(4).waitFor({timeout: 10_000});
        await page.evaluate(() => window.__langShotsNews!.scrollDown());
        await waitForKey(page, 'News.NewPostsCount', 10_000);
      }
    },
    {
      item: 'empty-for-you',
      open: async(page) => {
        await openFeed(page, 'forYouEmpty');
        await waitForKey(page, 'News.Empty.ForYou', 10_000);
      }
    },
    {
      item: 'empty-added',
      open: async(page) => {
        await openFeed(page, 'addedEmpty', {tab: 'added'});
        await waitForKey(page, 'News.Empty.Added', 10_000);
      }
    },
    {
      item: 'search-nothing-found',
      open: async(page) => {
        await openFeed(page, 'searchEmpty');
        await page.evaluate(() => window.__langShotsNews!.setSearch('zzzznonexistent'));
        await waitForKey(page, 'News.NothingFound', 10_000);
      }
    },
    {
      item: 'load-failed',
      open: async(page) => {
        await openFeed(page, 'forYouFail');
        await waitForKey(page, 'News.LoadFailed', 10_000);
      }
    },
    {
      item: 'settings',
      roots: ['.popup'],
      open: async(page) => {
        await openFeed(page, 'forYou', {hidden: true});
        await page.locator('[class*="settingsButton"]').first().click();
        await page.locator('.popup.active').waitFor({timeout: 10_000});
      }
    },
    {
      item: 'channel-controls-in-news',
      open: (page) => page.evaluate(() => window.__langShotsNews!.openChannelControls('inNews'))
    },
    {
      item: 'channel-controls-in-chats-muted',
      open: (page) => page.evaluate(() => window.__langShotsNews!.openChannelControls('inChatsMuted'))
    },
    {
      item: 'channel-controls-in-chats-unmuted',
      open: (page) => page.evaluate(() => window.__langShotsNews!.openChannelControls('inChatsUnmuted'))
    }
  ];

  return screens.filter(({item}) => !ONLY || ONLY.includes(item));
}

test.afterAll(() => {
  finishRun();
});

test('News', async({page}, testInfo) => {
  const {width, height} = page.viewportSize()!;
  startRun({runner: 'news', viewport: {name: testInfo.project.name, w: width, h: height}});
  const screens = makeScreens();
  test.skip(!screens.length, 'no News screen is asked for');

  const boot = async(page: Page) => {
    const marked = await bootApp(page);
    await page.evaluate(installNewsHelpers);
    return marked;
  };
  const marked = await boot(page);

  const {captured, failed, overlaid} = await walkScreens({
    page,
    testInfo,
    surface: SURFACE,
    screens,
    makeSteps: (page) => page,
    roots: ['body'],
    back: (page) => page.evaluate(() => window.__langShotsNews!.back()),
    boot,
    marked
  });

  await testInfo.attach('langshots-news.json', {body: JSON.stringify({captured, failed}, null, 2), contentType: 'application/json'});
  console.log(`LANGSHOTS news captured=${captured.length} failed=${failed.length}`);
  for(const line of failed) console.log('  ' + line);

  expect(overlaid, 'the dev server\'s error overlay kept screens from being photographed').toBe(false);
  expect(captured.length, 'the walk barely opened anything').toBeGreaterThan(screens.length / 2);
});
