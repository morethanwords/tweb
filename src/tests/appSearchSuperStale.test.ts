// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appSearchSuperUi';
import '@/tests/helpers/a11yLayer';
const stub = vi.hoisted(() => () => ({default: {}}));
const groups = vi.hoisted(() => [] as {name: string, onFound: (el: HTMLElement) => boolean}[]);
vi.mock('@components/searchGroup', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/searchGroup')>(),
  createSearchGroup: (options: typeof groups[number]) => {
    groups.push(options);
    const container = document.createElement('div');
    const list = document.createElement('ul');
    container.append(list);
    return {setActive() {}, needShowMoreButton() {}, container, list};
  }
}));
vi.mock('@components/lazyLoadQueue', stub);
vi.mock('@components/searchWebPageRow', () => ({}));
vi.mock('@components/wrappers/webPageDescription', stub);
vi.mock('@components/wrappers/webPageTitle', stub);
vi.mock('@components/wrappers/sentTime', stub);
vi.mock('@lib/richTextProcessor/wrapRichText', stub);
vi.mock('@lib/apiManagerProxy', stub);
vi.mock('@lib/langPack', () => ({
  default: {format: () => ''},
  i18n: (key: string, args: HTMLElement[] = []) => {
    const span = document.createElement('span');
    span.append(key, ...args);
    return span;
  },
  join: (items: Node[]) => items
}));

import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import getBubbleFullMid from '@components/chat/getBubbleFullMid';
import {getSimulatedEvent} from '@helpers/dom/dispatchEvent';
import Modes from '@config/modes';
import mediaSizes from '@helpers/mediaSizes';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import {onTestFinished} from 'vitest';
import pause from '@helpers/schedulers/pause';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

// the methods are private and need a whole search page around them: they run on a stand-in of it
let proto: any;

beforeAll(async() => {
  // the app graph fetches a few files as it loads
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  stubBrowserGlobals();
  vi.doUnmock('@components/wrappers/getChatMembersString');
  vi.doMock('@components/sortedUserList', () => ({default: class {
    list = document.createElement('ul');
    ranks = new Map();
    has() { return false; }
    add(peerId: PeerId) {
      const row = document.createElement('a');
      row.dataset.peerId = String(peerId);
      this.list.append(row);
    }
  }}));
  proto = (await import('@components/appSearchSuper')).default.prototype;
}, 60_000);

test.each(['docked', 'floating', 'popup'])('a group in common opens its chat from a %s profile', async(place) => {
  const a11y = Modes.a11y;
  document.body.classList.toggle('right-column-floats', place === 'floating');
  Modes.a11y = place === 'docked';
  onTestFinished(() => {
    document.body.classList.remove('right-column-floats');
    Modes.a11y = a11y;
  });
  const open = vi.fn(), showPeerProfilePopup = vi.fn();
  const appSidebarRight = {toggleSidebar: vi.fn(async() => {})};
  const popup = {closeAllTabs: vi.fn()};
  registerHotReloadGuard({appImManager: {open}, appSidebarRight, showPeerProfilePopup} as any);
  const chat = place === 'popup' ? {_: 'channel', id: 45, pFlags: {forum: true}} : {_: 'chat', id: 45, pFlags: {}};
  const itemsTab = document.createElement('div');
  await proto.loadMembers.call({
    uncoverChat: proto.uncoverChat,
    slider: place === 'popup' ? popup : appSidebarRight,
    managers: {
      appUsersManager: {getCommonChats: async() => ({chats: [chat]})},
      appPeersManager: {getPeer: async() => chat}
    },
    searchContext: {peerId: (77).toPeerId(false)},
    nextRates: {}, loaded: {}, counters: {}, middleware: getMiddleware(),
    setCounter: noop, afterPerforming: noop
  }, {mediaTab: {type: 'groups', itemsTab}});

  const row = itemsTab.querySelector('a')!;
  const click = new MouseEvent('click', {bubbles: true, cancelable: true});
  if(!Modes.a11y) row.dispatchEvent(getSimulatedEvent('mousedown'));
  row.dispatchEvent(click);
  await Promise.resolve();
  expect(showPeerProfilePopup).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledExactlyOnceWith({peerId: (45).toPeerId(true)});
  if(Modes.a11y) expect(click.defaultPrevented).toBe(true);
  expect(appSidebarRight.toggleSidebar).toHaveBeenCalledTimes(place === 'floating' ? 1 : 0);
  expect(popup.closeAllTabs).toHaveBeenCalledTimes(place === 'popup' ? 1 : 0);
});

describe('AppSearchSuper stale loads', () => {
  test('prefetching Files leaves Groups on Messages and searches all chats for documents', async() => {
    const getHistory = vi.fn(async(_request: {chatType?: string}) => ({history: [], messages: [], count: 0, isEnd: {top: true}}));
    const search = Object.assign(Object.create(proto), {
      managers: {appMessagesManager: {getHistory}},
      mediaTab: {type: 'chats', inputFilter: 'inputMessagesFilterEmpty'},
      loadedChats: true,
      searchContext: {query: 'report', folderId: 0, peerId: ''.toPeerId(), chatType: 'groups'},
      middleware: getMiddleware(),
      historyStorage: {}, usedFromHistory: {}, loadPromises: {}, counters: {}, nextRates: {}, loaded: {},
      setCounter: noop, performSearchResult: noop
    });
    const files = {type: 'files', inputFilter: 'inputMessagesFilterDocument'};
    search.prefetchMediaTab(files);
    await search.loadPromises.files;

    expect(getHistory).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      query: 'report', folderId: 0, inputFilter: {_: 'inputMessagesFilterDocument'}
    }));
    expect(search.canLoadMediaTab(files)).toBe(false);
    expect(search.searchContext.chatType).toBe('groups');
    expect(getHistory.mock.calls[0][0].chatType ?? 'all').toBe('all');
    expect(search.copySearchContext(files.inputFilter, 0, false).chatType ?? 'all').toBe('all');

    await search.loadType({mediaTab: search.mediaTab, loadCount: 30, middleware: search.middleware.get()});
    expect(getHistory.mock.calls[1][0].chatType).toBe('groups');
  });

  test('an answer of a query that is over does not write the counter of the next one', async() => {
    const helper = getMiddleware();
    const setCounter = vi.fn();
    const self: any = {
      managers: {
        appMessagesManager: {
          getHistory: vi.fn(async() => {
            helper.clean();
            return {history: [], messages: [], count: 42, isEnd: {top: true}, nextRate: 0};
          })
        }
      },
      searchContext: {query: 'q', peerId: undefined},
      historyStorage: {},
      loadPromises: {},
      counters: {},
      nextRates: {},
      loaded: {},
      usedFromHistory: {},
      setCounter,
      refiller: {schedule: vi.fn()},
      loadChats: vi.fn(() => Promise.resolve())
    };

    await proto.loadType.call(self, {
      mediaTab: {type: 'media', inputFilter: 'inputMessagesFilterPhotos'},
      justLoad: false,
      loadCount: 30,
      middleware: helper.get(),
      side: 'bottom'
    });

    expect(setCounter).not.toHaveBeenCalled();
  });
});

test('a press on a saved preview reaches the list that opens the saved copy', async() => {
  const contentTab = document.createElement('div');
  const itemsTab = contentTab.appendChild(document.createElement('div'));
  const mediaTab = {type: 'saved', inputFilter: 'inputMessagesFilterEmpty', contentTab, itemsTab};
  const pressed = vi.fn();
  const appSidebarRight = {toggleSidebar: vi.fn()};
  const setListClickListener = vi.fn(({list}: {list: HTMLElement, onFound: () => boolean | void}) => list.addEventListener('mousedown', pressed, true));
  registerHotReloadGuard({appSidebarRight, appDialogsManager: {
    addDialogNew: () => ({container: document.createElement('a')}),
    setLastMessageN: ({dialogElement}: any) => dialogElement.container.append(document.createElement('span')),
    createChatList: () => Object.assign(document.createElement('ul'), {className: 'chatlist'}),
    setListClickListener
  }} as any);
  const search = Object.assign(Object.create(proto), {
    middleware: getMiddleware(),
    managers: {appPeersManager: {getPeerMigratedTo: noop}},
    tabs: {inputMessagesFilterEmpty: itemsTab},
    slider: appSidebarRight,
    searchContext: {peerId: -21},
    tabGhosts: new Map(),
    canAnimateResults: () => false
  });
  const message = {_: 'message', fromId: 7, peerId: 1, mid: 42, date: 100, message: 'A saved note'};
  await search.performSearchResult({mediaTab, messages: [message]});
  await search.performSearchResult({mediaTab, messages: [{...message, mid: 43}], append: false});

  const rows = [...itemsTab.querySelectorAll<HTMLElement>('[data-mid]')];
  expect(rows.map((row) => row.dataset.mid)).toEqual(['43', '42']);
  expect(setListClickListener).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({openInner: true}));
  for(const row of rows) {
    expect(row.dataset).toMatchObject({peerId: '1', threadId: '-21'});
    row.querySelector('span')!.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
  }
  expect(pressed).toHaveBeenCalledTimes(2);
  expect(rows[0].tabIndex).toBe(0);
  const {onFound} = setListClickListener.mock.calls[0][0];
  const floated = document.body.classList.contains('right-column-floats');
  onTestFinished(() => {
    document.body.classList.toggle('right-column-floats', floated);
  });
  document.body.classList.remove('right-column-floats');
  expect(onFound()).not.toBe(false);
  expect(appSidebarRight.toggleSidebar).not.toHaveBeenCalled();
  document.body.classList.add('right-column-floats');
  expect(onFound()).not.toBe(false);
  expect(appSidebarRight.toggleSidebar).toHaveBeenCalledExactlyOnceWith(false);
  search.selection = {isSelecting: true};
  expect(onFound()).toBe(false);
  expect(appSidebarRight.toggleSidebar).toHaveBeenCalledTimes(1);
});

test.each([true, false])('a media search says so when it found nothing, with matches: %s', async(hasMatches) => {
  const contentTab = document.createElement('div');
  const itemsTab = contentTab.appendChild(document.createElement('div'));
  const panel = document.createElement('div');
  panel.append(contentTab);
  const {createSearchGroup} = await import('@components/searchGroup');
  const searchGroupMedia = createSearchGroup({type: 'messages'} as any);
  if(hasMatches) searchGroupMedia.list.append(document.createElement('a'));
  const search = Object.assign(Object.create(proto), {
    middleware: getMiddleware(),
    searchContext: {query: 'budget'},
    searchGroupMedia
  });

  await search.performSearchResult({
    mediaTab: {type: 'media', inputFilter: 'inputMessagesFilterPhotoVideo', contentTab, itemsTab}, messages: []
  });
  expect(contentTab.contains(searchGroupMedia.list)).toBe(true);
  expect(panel.querySelector('.content-empty')?.textContent).toBe(hasMatches ? undefined : 'Chat.Search.NothingFound');
});

test.each([
  ['inputMessagesFilterVideo', {photos: 1, videos: 0}],
  ['inputMessagesFilterPhotos', {photos: 0, videos: 1}]
] as const)('an empty %s filter leaves Media open so the other type can be selected again', async(inputFilter, counters) => {
  const div = () => document.createElement('div');
  const media = {type: 'media', inputFilter: 'inputMessagesFilterPhotoVideo', menuTab: div(), itemsTab: div(), contentTab: div()};
  media.menuTab.classList.add('active');
  media.contentTab.append(media.itemsTab);
  const panel = div();
  panel.append(media.contentTab);
  const mediaTabs = [media, {type: 'files', menuTab: div()}];
  const getHistory = vi.fn(async() => ({history: [], messages: [], count: 0, isEnd: {top: true}}));
  const search = Object.assign(Object.create(proto), {
    managers: {appMessagesManager: {getHistory}},
    mediaTab: media, mediaTabs, mediaTabsDefaultOrder: mediaTabs.slice(),
    mediaTabsMap: new Map(mediaTabs.map((tab) => [tab.type, tab])),
    middleware: getMiddleware(), searchContext: {peerId: 1101, query: ''},
    counters: {media: 1, files: 1}, mediaCounters: {...counters}, mediaCountersVersion: 0, mediaCountersRefreshId: 0,
    mediaFilterChangeId: 0, firstLoad: false, hideEmptyTabs: true,
    tabs: {[media.inputFilter]: media.itemsTab}, historyStorage: {}, nextRates: {}, loaded: {media: true, files: true},
    usedFromHistory: {}, loadPromises: {}, refiller: {reset: noop, schedule: noop},
    lazyLoadQueue: {delete: noop, refresh: noop}, log: Object.assign(vi.fn(), {error: vi.fn()}),
    navScrollableContainer: div(), menuGradient: div(), container: div(),
    selectTab: vi.fn(), getLoadCount: () => 20, scrollToStart: noop
  });

  await search.setMediaInputFilter(inputFilter);
  expect(search.log.error).not.toHaveBeenCalled();
  expect(getHistory).toHaveBeenCalledWith(expect.objectContaining({inputFilter: {_: inputFilter}}));
  expect(search.counters.media).toBe(0);
  expect(media.menuTab.classList.contains('hide')).toBe(false);
  expect(search.selectTab).not.toHaveBeenCalled();
  expect(panel.querySelector('.content-empty')).not.toBeNull();

  search.getSearchCounters = async(filters: object[]) => filters.map((filter) => ({filter, count: 0}));
  await search.refreshMediaCounters();
  expect(media.menuTab.classList.contains('hide')).toBe(true);
});

describe('AppSearchSuper deleted messages', () => {
  const ALICE = 10 as PeerId;
  const CHANNEL = -20 as PeerId;

  function createSearch() {
    const found = [{peerId: ALICE, mid: 5}, {peerId: CHANNEL, mid: 5}, {peerId: CHANNEL, mid: 6}];
    const filesContent = document.createElement('div');
    const files = document.createElement('div');
    filesContent.append(files);
    files.append(...found.map(({peerId, mid}) => makeMessageBubble(peerId, mid)));

    const chats = document.createElement('div');
    const dialogRow = makeMessageBubble(CHANNEL, 5);
    chats.append(dialogRow);
    const dialogElement = {remove: vi.fn(() => dialogRow.remove())};
    (dialogRow as any).dialogElement = dialogElement;

    const self: any = {
      searchContext: {query: 'budget'},
      tabs: {inputMessagesFilterDocument: files, inputMessagesFilterEmpty: chats},
      mediaTab: {contentTab: filesContent},
      historyStorage: {inputMessagesFilterDocument: found.slice()},
      usedFromHistory: {inputMessagesFilterDocument: 3},
      selection: {isSelecting: false, deleteSelectedMids: vi.fn()},
      lazyLoadQueue: {delete: vi.fn()},
      scrollable: {scrollSize: 500, clientSize: 500, scrollPosition: 0, onScrollOffset: 300, lastScrollDirection: -1, onScrolledBottom: vi.fn()}
    };

    const shown = (list: HTMLElement) => [...list.children as HTMLCollectionOf<HTMLElement>].map(getBubbleFullMid);
    return {self, files, chats, dialogElement, shown};
  }

  test('a deleted message\'s rows leave every tab, the list fetched and the next page\'s place stay', async() => {
    const {self, files, chats, dialogElement, shown} = createSearch();

    proto.removeDeletedMessagesRows.call(self, CHANNEL, [5]);

    expect(shown(files)).toEqual([`${ALICE}_5`, `${CHANNEL}_6`]);
    expect(shown(chats)).toEqual([]);
    expect(dialogElement.remove).toHaveBeenCalled();
    expect(self.lazyLoadQueue.delete.mock.calls.map(([{div}]: [{div: HTMLElement}]) => getBubbleFullMid(div))).toEqual([`${CHANNEL}_5`, `${CHANNEL}_5`]);
    expect(self.historyStorage.inputMessagesFilterDocument).toHaveLength(3);
    expect(self.usedFromHistory.inputMessagesFilterDocument).toBe(3);
    await vi.waitFor(() => expect(self.scrollable.onScrolledBottom).toHaveBeenCalledOnce());
  });

  test('a deleted message leaves the selection', () => {
    const {self, files, shown} = createSearch();
    self.selection.isSelecting = true;

    proto.removeDeletedMessagesRows.call(self, CHANNEL, [5, 6]);

    expect(shown(files)).toEqual([`${ALICE}_5`]);
    expect(self.selection.deleteSelectedMids).toHaveBeenCalledExactlyOnceWith(CHANNEL, [5, 6]);
  });

  test('rows of a tab not shown leave it, and the one shown asks for no page for them', async() => {
    const {self, chats, shown} = createSearch();
    self.mediaTab = {contentTab: document.createElement('div')};

    proto.removeDeletedMessagesRows.call(self, CHANNEL, [5]);

    expect(shown(chats)).toEqual([]);
    await pause(50);
    expect(self.scrollable.onScrolledBottom).not.toHaveBeenCalled();
  });

  test('a message none of whose rows is shown changes nothing', async() => {
    const {self, files, shown} = createSearch();
    self.selection.isSelecting = true;

    proto.removeDeletedMessagesRows.call(self, ALICE, [6]);

    expect(shown(files)).toEqual([`${ALICE}_5`, `${CHANNEL}_5`, `${CHANNEL}_6`]);
    expect(self.selection.deleteSelectedMids).not.toHaveBeenCalled();
    await pause(50);
    expect(self.scrollable.onScrolledBottom).not.toHaveBeenCalled();
  });
});

test('a deleted row of a tab whose end is out of view asks for no page', async() => {
  const files = document.createElement('div');
  const row = makeMessageBubble(-20 as PeerId, 5);
  files.append(row);
  const self: any = {
    tabs: {inputMessagesFilterDocument: files},
    mediaTab: {contentTab: files},
    lazyLoadQueue: {delete: vi.fn()},
    scrollable: {scrollSize: 3000, clientSize: 500, scrollPosition: 0, onScrollOffset: 300, onScrolledBottom: vi.fn()}
  };

  proto.removeDeletedMessagesRows.call(self, -20 as PeerId, [5]);
  await pause(50);

  expect(files.childElementCount).toBe(0);
  expect(self.scrollable.onScrolledBottom).not.toHaveBeenCalled();
});

test.each([
  ['loadChats', 'server', '41\u00a0032'],
  ['loadChannels', 'server', '41\u00a0032'],
  ['loadChats', 'local', '41\u00a0000']
])('%s shows the subscriber count for a %s result', async(method, source, expected) => {
  const peer = {_: 'channel', id: 50, pFlags: {broadcast: true, left: source === 'server'}, participants_count: 41032};
  const peerId = peer.id.toPeerId(true);
  const managers = {
    appUsersManager: {
      getContactsPeerIds: async() => [],
      searchContacts: async() => ({my_results: [], results: source === 'server' ? [peerId] : []})
    },
    appPeersManager: {getPeer: async() => peer, getPeerUsername: async() => 'townnews', isBroadcast: async() => true},
    appProfileManager: {getCachedFullChat: async() => ({_: 'channelFull', participants_count: 41000})},
    appChatsManager: {getSponsoredPeers: async() => []},
    dialogsStorage: {getDialogs: async() => ({dialogs: source === 'local' ? [{peerId}] : []})}
  };
  const previousManagers = rootScope.managers, previousGetChat = apiManagerProxy.getChat;
  rootScope.managers = managers as any;
  Object.assign(apiManagerProxy, {getChat: () => peer});
  onTestFinished(() => {
    rootScope.managers = previousManagers;
    apiManagerProxy.getChat = previousGetChat;
  });

  const lastMessageSpan = document.createElement('span');
  const dom = {lastMessageSpan, containerEl: document.createElement('a')};
  registerHotReloadGuard({appDialogsManager: {addDialogNew: () => ({dom})} as any});
  const middleware = getMiddleware();
  const self = {
    managers, middleware, searchContext: {query: 'townnews'},
    searchGroups: {
      contacts: {toggle: noop},
      globalContacts: {toggle: noop, container: document.createElement('div'), list: document.createElement('ul')}
    },
    getSearchGroupsList: () => [], tabs: {}, loaded: {}, afterPerforming: noop, renderPeerDialogs: proto.renderPeerDialogs
  };

  await proto[method].call(self, {mediaTab: {type: 'channels'}, middleware: middleware.get()});

  expect(lastMessageSpan.textContent).toContain(expected);
});

describe.each([
  ['loadChannels', 'broadcasts', true],
  ['loadApps', 'bots', false]
])('AppSearchSuper %s by a query', (method, type, isChat) => {
  test('shows my own matches first, then the global ones, each once', async() => {
    const searchContacts = vi.fn(async() => ({my_results: [1, 2] as PeerId[], results: [2, 3] as PeerId[]}));
    const self: any = {
      managers: {
        appUsersManager: {searchContacts},
        appPeersManager: {isBroadcast: async() => true, isBot: async() => true}
      },
      searchContext: {query: 'q'},
      renderPeerDialogs: vi.fn(() => Promise.resolve()),
      afterPerforming: vi.fn(),
      loaded: {}
    };

    await proto[method].call(self, {
      mediaTab: {type: 'tab', itemsTab: document.createElement('div')},
      middleware: getMiddleware().get()
    });

    expect(searchContacts).toHaveBeenCalledWith('q', expect.any(Number), type);
    expect(self.renderPeerDialogs.mock.calls[0][0]).toEqual([1, 2, 3].map((id) => id.toPeerId(isChat)));
    expect(self.afterPerforming).toHaveBeenCalledWith(3, expect.anything());
  });
});

// * tdesktop's popularAppChosen and globalAppChosen
test('a bot found by the server or among the popular ones opens its profile, one\'s own its app', async() => {
  const showPeerProfilePopup = vi.fn(), openWebApp = vi.fn();
  registerHotReloadGuard({showPeerProfilePopup, appImManager: {openWebApp}} as any);
  Object.assign(apiManagerProxy, {getUser: () => ({pFlags: {bot_has_main_app: true}})});
  const managers = {
    appUsersManager: {
      searchContacts: async() => ({my_results: [1] as PeerId[], results: [1, 2] as PeerId[]}),
      getTopPeers: async() => [{id: 1}]
    },
    appPeersManager: {isBot: async() => true},
    appProfileManager: {getProfile: async() => ({})},
    appAttachMenuBotsManager: {getPopularAppBots: async() => ({userIds: [2]})}
  };
  rootScope.managers = managers as any;
  const load = async(query?: string) => {
    groups.length = 0;
    await proto.loadApps.call({
      managers,
      searchContext: {query},
      renderPeerDialogs: async() => {},
      appendRenderedGroups: async() => true,
      afterPerforming: noop,
      loaded: {}
    }, {mediaTab: {type: 'apps', itemsTab: document.createElement('div')}, middleware: getMiddleware().get()});
  };
  const press = async(name: string, id: number) => {
    showPeerProfilePopup.mockClear();
    openWebApp.mockClear();
    const row = document.createElement('a');
    row.dataset.peerId = '' + id;
    expect(groups.find((group) => group.name === name)!.onFound(row)).toBe(false);
    await pause(0);
    return [showPeerProfilePopup.mock.calls.length, openWebApp.mock.calls.length];
  };

  await load('q');
  expect(await press('ChatList.Filter.Bots', 1)).toEqual([0, 1]);
  expect(await press('ChatList.Filter.Bots', 2)).toEqual([1, 0]);
  expect(showPeerProfilePopup).toHaveBeenCalledWith({peerId: 2});

  await load();
  expect(await press('MiniApps.Apps', 1)).toEqual([0, 1]);
  expect(await press('MiniApps.Popular', 2)).toEqual([1, 0]);
});
