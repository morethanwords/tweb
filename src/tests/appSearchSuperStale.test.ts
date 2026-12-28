// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appSearchSuperUi';
const stub = vi.hoisted(() => () => ({default: {}}));
const groups = vi.hoisted(() => [] as {name: string, onFound: (el: HTMLElement) => boolean}[]);
vi.mock('@components/searchGroup', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/searchGroup')>(),
  createSearchGroup: (options: typeof groups[number]) => {
    groups.push(options);
    return {setActive() {}, needShowMoreButton() {}, container: document.createElement('div')};
  }
}));
vi.mock('@components/lazyLoadQueue', stub);
vi.mock('@components/searchWebPageRow', () => ({}));
vi.mock('@components/wrappers/webPageDescription', stub);
vi.mock('@components/wrappers/webPageTitle', stub);
vi.mock('@components/wrappers/sentTime', stub);
vi.mock('@lib/richTextProcessor/wrapRichText', stub);
vi.mock('@lib/apiManagerProxy', stub);
vi.mock('@lib/langPack', () => ({default: {}, i18n: () => {}, join: () => {}}));

import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import getBubbleFullMid from '@components/chat/getBubbleFullMid';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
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
  proto = (await import('@components/appSearchSuper')).default.prototype;
}, 60_000);

describe('AppSearchSuper stale loads', () => {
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
