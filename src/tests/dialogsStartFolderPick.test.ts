// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/workersAndSidebars';
import '@helpers/peerIdPolyfill';
import canOpenFolder from '@lib/canOpenFolder';
import deferredPromise from '@helpers/cancellablePromise';
import {getMiddleware} from '@helpers/middleware';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import {LIST_HELD_CLASS} from '@lib/bootSnapshot/pageMarks';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';
import makeDialogFilter from '@/tests/helpers/dialogFilter';
import makeFiltersStorage from '@/tests/helpers/filtersStorage';
import pause from '@helpers/schedulers/pause';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import appImManager from '@lib/appImManager';
import {ChatType} from '@components/chat/chatType';
import useFolders from '@stores/folders';
import * as accounts from '@lib/accounts/getCurrentAccount';
import {SETTINGS_INIT} from '@config/state';
import {setAppSettingsSilent} from '@stores/appSettings';

vi.mock('@lib/rootScope', () => ({
  default: {
    myId: 0,
    premium: false,
    managers: new Proxy({}, {get: () => ({})}),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
    dispatchEventSingle: vi.fn()
  }
}));
vi.mock('@components/popups/indexTsx', () => ({default: {}}));
vi.mock('@components/dialogsContextMenu', () => ({default: class {}}));
vi.mock('@components/dialogsSelection', () => ({default: class {}}));
vi.mock('@components/dotRenderer', () => ({default: {}}));
import {AutonomousDialogList} from '@components/autonomousDialogList/dialogs';
import {horizontalMenuObjArgs} from '@components/horizontalMenu';
vi.mock('@components/scrollable', () => ({default: class {}}));
vi.mock('@components/scrollable2', () => ({default: {}}));
vi.mock('@lib/appImManager', () => ({default: {setPeer: vi.fn(), setInnerPeer: vi.fn()}, AppImManager: class {}}));
vi.mock('@components/button', () => ({default: vi.fn()}));
vi.mock('@components/singleTransition', () => ({default: vi.fn()}));
vi.mock('@components/peerTitle', () => ({changeTitleEmojiColor: vi.fn()}));
vi.mock('@lib/lottie/lottieLoader', () => ({default: {}}));
vi.mock('@lib/warmFirstInteractions', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/photo', () => ({default: vi.fn()}));
vi.mock('@components/solidJsTabs/tabs', () => ({AppEditFolderTab: class {}, AppChatFoldersTab: class {}}));
vi.mock('@components/connectionStatus', () => ({default: class {}}));
vi.mock('@components/sidebarLeft/chatlistContacts', () => ({}));
vi.mock('@components/sendingStatus', () => ({}));
vi.mock('@components/appNavigationController', () => ({default: {removeItem: vi.fn(), pushItem: vi.fn(), spliceItems: vi.fn()}}));
vi.mock('@components/appMediaPlaybackController', () => ({default: {}}));
vi.mock('@components/wrappers/dialogSubtitle', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/messageForReply', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/messageForReplyContent', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/stickerEmoji', () => ({default: vi.fn()}));
vi.mock('@lib/appDownloadManager', () => ({default: {}}));
vi.mock('@lib/calls/groupCallsController', () => ({default: {}}));
vi.mock('@lib/calls/callsController', () => ({default: {}}));
vi.mock('@lib/calls/conferenceInvitesController', () => ({default: {}}));
vi.mock('@lib/calls/rtmpCallsController', () => ({default: {}}));
vi.mock('@components/sidebarRight/tabs/sharedMediaTab', () => ({default: class {}}));
vi.mock('@components/popups/sharedFolderInvite', () => ({default: vi.fn()}));
vi.mock('@components/popups/chatPreview', () => ({default: vi.fn(), chatPreviewAnchorFromDialogRow: vi.fn()}));
vi.mock('@components/popups/limit', () => ({default: vi.fn()}));
vi.mock('@components/stories/list', () => ({default: class {}}));
vi.mock('@components/icon', () => ({default: vi.fn()}));
vi.mock('@helpers/dom/createFolderContextMenu', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/mediaSpoiler', () => ({default: vi.fn()}));
vi.mock('@components/sidebarLeft/pendingSuggestion', () => ({}));
vi.mock('@components/sidebarLeft/newAuthorization', () => ({}));
vi.mock('@components/sidebarLeft/unreadOnlyBar', () => ({}));
vi.mock('@components/forumTab/forumTab', () => ({ForumTab: class {}}));
vi.mock('@components/forumTab/findForumTabByPeerId', () => ({default: vi.fn()}));
vi.mock('@components/forumTab/fillRegister', () => ({fillForumTabRegister: vi.fn()}));
vi.mock('@components/lazyLoadQueue', () => ({default: class {}}));
vi.mock('@components/archiveDialog', () => ({default: class {}, archiveDialogTagName: 'div'}));
vi.mock('@components/archiveDialogContextMenu', () => ({createArchiveDialogContextMenu: vi.fn()}));
vi.mock('@components/foldersTabs', () => ({default: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/sidebarLeft/chatlistTopNotification', () => ({renderChatlistTopNotification: vi.fn()}));
vi.mock('@components/avatarNew', () => ({}));
vi.mock('@lib/langPack', () => ({default: {format: (k: string) => k}, i18n: (k: string) => document.createTextNode(k), _i18n: vi.fn()}));

import appDialogsManager from '@lib/appDialogsManager';

setAppSettingsSilent('badgeCounter', SETTINGS_INIT.badgeCounter);

const AppDialogsManager = appDialogsManager.constructor as any;

describe('opening a row with a forum avatar', () => {
  const me = (101).toPeerId();
  const forum = (202).toPeerId(true);

  function press(peerId: PeerId, threadId?: PeerId, openInner = false) {
    const previousId = rootScope.myId;
    rootScope.myId = me;
    const open = vi.mocked(appImManager[openInner ? 'setInnerPeer' : 'setPeer']);
    const toggle = vi.spyOn(appDialogsManager, 'toggleForumTabByPeerId').mockResolvedValue(undefined);
    onTestFinished(() => {
      rootScope.myId = previousId;
      open.mockClear();
      toggle.mockRestore();
    });
    const list = appDialogsManager.createChatList();
    const row = list.appendChild(document.createElement('a'));
    row.dataset.peerId = String(peerId);
    if(threadId) row.dataset.threadId = String(threadId);
    row.appendChild(document.createElement('span')).className = 'avatar is-forum';
    const title = row.appendChild(document.createElement('span'));
    appDialogsManager.setListClickListener({list, openInner});
    title.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
    return {open, toggle};
  }

  test.each([true, false])('opens the saved copies from the forum (openInner = %s)', (openInner) => {
    const {open, toggle} = press(me, forum, openInner);
    expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({peerId: me, threadId: forum, type: ChatType.Saved}));
    expect(toggle).not.toHaveBeenCalled();
  });

  test.each([me, forum])('still toggles the top-level list for %s', (peerId) => {
    const {open, toggle} = press(peerId);
    expect(toggle).toHaveBeenCalledExactlyOnceWith(peerId, undefined, false);
    expect(open).not.toHaveBeenCalled();
  });
});

test('a pin in the chat list follows the original as it loads and is edited', () => {
  const lastMessage = {
    _: 'messageService', mid: 9, peerId: 1, pFlags: {}, action: {_: 'messageActionPinMessage'},
    reply_to: {_: 'messageReplyHeader'}, reply_to_mid: 8
  };
  const key = () => AppDialogsManager.prototype.getLastMessageRenderKey({peerId: 1, isSaved: false, lastMessage});
  const missing = key();
  expect(key()).toBe(missing);

  const original = {_: 'message', mid: 8, id: 8, peerId: 1 as PeerId, peer_id: {_: 'peerUser', user_id: 1}, date: 1, pFlags: {}, message: 'Room 305'} as const;
  const getMessage = apiManagerProxy.getMessageByPeer = vi.fn();
  getMessage.mockReturnValue(original);
  const loaded = key();
  expect(loaded).not.toBe(missing);
  expect(loaded).toContain('\x011\x018\x01');
  expect(key()).toBe(loaded);

  getMessage.mockReturnValue({...original, message: 'Room 507', edit_date: 2});
  expect(key()).not.toBe(loaded);
  getMessage.mockReset();
});

describe('opening a chat folder', () => {
  const setup = () => ({
    isFilterIdAvailable: vi.fn<() => Promise<boolean>>(() => new Promise(() => {})),
    onOverLimit: vi.fn(),
    closeOthers: vi.fn(async() => true)
  });

  test('the start\'s pick of the first folder looks up no limit', async() => {
    const options = setup();
    await expect(canOpenFolder({...options, withinLimit: true})).resolves.toBe(true);
    expect(options.isFilterIdAvailable).not.toHaveBeenCalled();
  });

  test('over the limit: the limit is told of, and the folder is not opened', async() => {
    const options = setup();
    options.isFilterIdAvailable.mockResolvedValue(false);
    await expect(canOpenFolder({...options, withinLimit: false})).resolves.toBe(false);
    expect(options.onOverLimit).toHaveBeenCalledTimes(1);
    expect(options.closeOthers).not.toHaveBeenCalled();
  });

  test.each([
    ['the limit could not be looked up', (options: ReturnType<typeof setup>) => options.isFilterIdAvailable.mockRejectedValue(new Error('TIMEOUT'))],
    ['the sidebar could not be closed', (options: ReturnType<typeof setup>) => options.closeOthers.mockRejectedValue(new Error('failed'))]
  ])('%s: the folder is not opened, nothing is left to reject', async(_, fail) => {
    const options = setup();
    options.isFilterIdAvailable.mockResolvedValue(true);
    fail(options);
    await expect(canOpenFolder({...options, withinLimit: false})).resolves.toBe(false);
  });
});

test.each([
  ['before leaving', 0],
  ['after leaving', 10_000]
])('returning to a shared folder waits out the update period when the empty reply arrives %s', async(_, responseDelay) => {
  const response = {_: 'chatlists.chatlistUpdates', missing_peers: [], chats: [], users: []};
  const request = vi.fn(async() => response).mockImplementationOnce(async() => {
    await pause(responseDelay);
    return response;
  });
  const apiManager = Object.assign(makeApiManagerMethods(request), {
    getAppConfig: async() => ({chatlist_update_period: 300})
  });
  const filtersStorage = Object.assign(makeFiltersStorage(), {
    apiManager,
    appUsersManager: {saveApiUsers: vi.fn()},
    appChatsManager: {saveApiChats: vi.fn()}
  });
  // Another tab's timestamp alone cannot tell this tab whether there are chats to show.
  filtersStorage.saveDialogFilter(makeDialogFilter(3, 2, {_: 'dialogFilterChatlist', updatedTime: Date.now()}));
  const list = () => ({
    onScreen: vi.fn(), reset: vi.fn(), onChatsScroll: vi.fn(),
    scrollable: {container: document.createElement('div')}
  });
  const manager = Object.assign(new AppDialogsManager(), {
    managers: {filtersStorage, apiManager},
    selection: {cancelSelection: vi.fn()},
    xds: {[FOLDER_ID_ALL]: list(), 3: list()},
    filtersRendered: {3: {id: 3}}
  });

  vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout']});
  try {
    await manager.setFilterIdAndChangeTab(3);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(request).toHaveBeenCalledExactlyOnceWith('chatlists.getChatlistUpdates', {
      chatlist: {_: 'inputChatlistDialogFilter', filter_id: 3}
    }, expect.any(Object));
    await manager.setFilterIdAndChangeTab(FOLDER_ID_ALL);
    await vi.advanceTimersByTimeAsync(115_000);
    expect(filtersStorage.appStateManager.pushToState).toHaveBeenCalledOnce();
    await manager.setFilterIdAndChangeTab(3);
    await vi.advanceTimersByTimeAsync(179_999);
    expect(request).toHaveBeenCalledOnce();
    expect(filtersStorage.appStateManager.pushToState).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    manager.cancelChatlistUpdatesFetching?.();
    vi.useRealTimers();
  }
});

describe('the start\'s pick of the first folder, declined', () => {
  const setup = () => {
    const shown = deferredPromise<void>();
    const container = document.createElement('div');
    container.classList.add(LIST_HELD_CLASS);
    const stateMiddlewareHelper = getMiddleware();
    const manager = Object.assign(Object.create(AppDialogsManager.prototype), {
      filterId: -1,
      filterIdBeforeStart: FOLDER_ID_ALL,
      xds: {[FOLDER_ID_ALL]: {}},
      filtersRendered: {},
      listGate: {shown},
      folders: {container},
      stateMiddlewareHelper,
      startAttempt: {middleware: stateMiddlewareHelper.get(), managers: {}},
      canOpenFolder: vi.fn(async() => false)
    });
    return {manager, shown, container};
  };

  test('the list is seen, and the folder open before stays open', async() => {
    const {manager, shown, container} = setup();
    await expect(manager.pickFolder(0)).resolves.toBe(false);

    expect(manager.listGate).toBeUndefined();
    expect(container.classList.contains(LIST_HELD_CLASS)).toBe(false);
    await expect(shown).resolves.toBeUndefined();
    expect(manager.filterId).toBe(FOLDER_ID_ALL);
  });

  test('of a start another took the place of: the other start\'s gate stays', async() => {
    const {manager, shown} = setup();
    const canOpen = deferredPromise<boolean>();
    manager.canOpenFolder.mockReturnValue(canOpen);
    const picked = manager.pickFolder(0);
    manager.stateMiddlewareHelper.clean();
    canOpen.resolve(false);
    await picked;

    expect(manager.listGate?.shown).toBe(shown);
    expect(manager.filterId).toBe(-1);
  });
});

describe('the start\'s pick of the first folder, let through after the folders came', () => {
  const CUSTOM_FOLDER_ID = 5;
  let managersBefore: any;
  beforeEach(() => {
    managersBefore = rootScope.managers;
    rootScope.managers = {
      dialogsStorage: {
        getFolderUnreadCount: async() => ({unreadUnmutedCount: 0, unreadCount: 0, unreadMentionsCount: 0}),
        getFolderDialogsCount: async() => 0
      }
    } as any;
  });

  afterEach(() => {
    useFolders().resetForAccountSwitch();
    rootScope.managers = managersBefore;
  });

  test('the folder the server put first is opened, and its tab marked', async() => {
    const tabClick = vi.fn();
    useFolders().setOnClick(() => tabClick);

    const canOpen = deferredPromise<boolean>();
    const xd = () => ({clear: vi.fn()});
    const stateMiddlewareHelper = getMiddleware();
    const manager = Object.assign(Object.create(AppDialogsManager.prototype), {
      filterId: -1,
      filterIdBeforeStart: FOLDER_ID_ALL,
      startFolderId: FOLDER_ID_ALL,
      xds: {[FOLDER_ID_ALL]: xd(), [CUSTOM_FOLDER_ID]: xd()},
      filtersRendered: {},
      listGate: {shown: deferredPromise<void>()},
      folders: {container: document.createElement('div')},
      foldersSlider: {showInstantly: vi.fn(), setFrom: vi.fn()},
      stateMiddlewareHelper,
      startAttempt: {middleware: stateMiddlewareHelper.get(), managers: {}},
      canOpenFolder: vi.fn(() => canOpen),
      setFilterIdAndChangeTab: vi.fn(async(id: number) => {
        manager.filterId = id;
      })
    });

    const picked = manager.pickFolder(0);
    await useFolders().hydrateFilters([
      makeDialogFilter(FOLDER_ID_ALL, 1),
      makeDialogFilter(CUSTOM_FOLDER_ID, 0)
    ]);
    expect(useFolders().folderItems[0]?.id).toBe(CUSTOM_FOLDER_ID);
    manager.listGate.folderId = CUSTOM_FOLDER_ID;

    canOpen.resolve(true);
    await picked;

    expect(manager.setFilterIdAndChangeTab).toHaveBeenCalledTimes(1);
    expect(manager.setFilterIdAndChangeTab).toHaveBeenCalledWith(CUSTOM_FOLDER_ID);
    expect(manager.filterId).toBe(CUSTOM_FOLDER_ID);
    expect(tabClick).toHaveBeenCalledWith(0, false);
  });
});

describe('the start\'s pick of the first folder, let through late', () => {
  afterEach(() => {
    accounts.setAccountSwitchingTo(undefined);
  });

  const CUSTOM_FOLDER_ID = 5;
  const setup = () => {
    const canOpen = deferredPromise<boolean>();
    const shown = deferredPromise<void>();
    const stateMiddlewareHelper = getMiddleware();
    const xd = () => ({clear: vi.fn()});
    const manager = Object.assign(Object.create(AppDialogsManager.prototype), {
      filterId: -1,
      filterIdBeforeStart: FOLDER_ID_ALL,
      startFolderId: CUSTOM_FOLDER_ID,
      xds: {[FOLDER_ID_ALL]: xd(), [CUSTOM_FOLDER_ID]: xd()},
      filtersRendered: {[FOLDER_ID_ALL]: {}, [CUSTOM_FOLDER_ID]: {}},
      listGate: {shown},
      folders: {container: document.createElement('div')},
      foldersSlider: {showInstantly: vi.fn(), setFrom: vi.fn()},
      stateMiddlewareHelper,
      startAttempt: {middleware: stateMiddlewareHelper.get(), managers: {}},
      canOpenFolder: vi.fn(() => canOpen),
      setFilterIdAndChangeTab: vi.fn(async(id: number) => {
        manager.filterId = id;
      })
    });
    return {manager, canOpen, shown};
  };

  test.each([
    ['the state was cleared again: the next start took its place', (manager: any) => {
      manager.stateMiddlewareHelper.clean();
      manager.startAttempt = {middleware: manager.stateMiddlewareHelper.get(), managers: {}};
    }],
    ['the tab began to move to another account', () => {
      accounts.setAccountSwitchingTo(accounts.getCurrentAccount() === 1 ? 2 : 1);
    }],
    ['the account\'s list was closed for a switch', (manager: any) => {
      manager.stateMiddlewareHelper.clean();
      manager.startAttempt = undefined;
    }]
  ])('%s: nothing is opened, the gate is left as it is', async(_, replace) => {
    const {manager, canOpen, shown} = setup();
    const picked = manager.pickFolder(0);
    replace(manager);
    canOpen.resolve(true);
    await expect(picked).resolves.toBe(false);

    expect(manager.setFilterIdAndChangeTab).not.toHaveBeenCalled();
    expect(manager.xds[CUSTOM_FOLDER_ID].clear).not.toHaveBeenCalled();
    expect(manager.foldersSlider.showInstantly).not.toHaveBeenCalled();
    expect(manager.listGate?.shown).toBe(shown);
    expect(manager.filterId).toBe(-1);
  });

  test('the first folder removed meanwhile: All is opened', async() => {
    const {manager, canOpen} = setup();
    const picked = manager.pickFolder(0);
    delete manager.xds[CUSTOM_FOLDER_ID];
    delete manager.filtersRendered[CUSTOM_FOLDER_ID];
    canOpen.resolve(true);
    await picked;

    expect(manager.setFilterIdAndChangeTab).toHaveBeenCalledTimes(1);
    expect(manager.setFilterIdAndChangeTab).toHaveBeenCalledWith(FOLDER_ID_ALL);
    expect(manager.filterId).toBe(FOLDER_ID_ALL);
  });
});

describe('a start replaced while its folders were read', () => {
  test('adds nothing of what it read', async() => {
    const reads: ReturnType<typeof deferredPromise<any[]>>[] = [];
    const xd = () => ({clear: vi.fn(), placeholderUntilShown: vi.fn()});
    const manager = Object.assign(Object.create(AppDialogsManager.prototype), {
      managers: {
        filtersStorage: {
          getDialogFiltersToStart: vi.fn(() => {
            const read = deferredPromise<any[]>();
            reads.push(read);
            return read;
          }),
          syncDialogFilters: vi.fn()
        },
        appNotificationsManager: {getNotifyPeerTypeSettings: vi.fn()},
        appMessagesManager: {fillConversations: vi.fn()}
      },
      filterId: FOLDER_ID_ALL,
      xds: {[FOLDER_ID_ALL]: xd()},
      filtersRendered: {[FOLDER_ID_ALL]: {}},
      folders: {container: document.createElement('div')},
      stateMiddlewareHelper: getMiddleware(),
      initedListeners: true,
      pickFolder: vi.fn(),
      renderStories: vi.fn(),
      addFilter: vi.fn(),
      suggestionContainer: {},
      authorizationContainer: {}
    });
    const hydrateFilters = vi.spyOn(useFolders(), 'hydrateFilters').mockImplementation(async() => {});
    useFolders().setOnClick(() => manager.pickFolder);

    const state = {filtersArr: [makeDialogFilter(FOLDER_ID_ALL, 0)]};
    const first = manager.onStateLoaded(state);
    const next = manager.onStateLoaded(state);
    expect(reads).toHaveLength(2);

    reads[0].resolve([makeDialogFilter(FOLDER_ID_ALL, 0), makeDialogFilter(5, 1)]);
    await first;
    expect(manager.addFilter).not.toHaveBeenCalled();
    expect(hydrateFilters).not.toHaveBeenCalled();

    reads[1].resolve([makeDialogFilter(FOLDER_ID_ALL, 0)]);
    await next;
    expect(hydrateFilters).toHaveBeenCalledTimes(1);
    hydrateFilters.mockRestore();
    useFolders().resetForAccountSwitch();
  });
});

describe('the start\'s first folder removed before its tab came', () => {
  const CUSTOM_FOLDER_ID = 5;
  let managersBefore: any;
  beforeEach(() => {
    managersBefore = rootScope.managers;
    rootScope.managers = {
      dialogsStorage: {
        getFolderUnreadCount: async() => ({unreadUnmutedCount: 0, unreadCount: 0, unreadMentionsCount: 0}),
        getFolderDialogsCount: async() => 0
      }
    } as any;
  });

  afterEach(() => {
    useFolders().resetForAccountSwitch();
    rootScope.managers = managersBefore;
  });

  test('All is opened, with its tab', async() => {
    const xd = () => ({clear: vi.fn(), placeholderUntilShown: vi.fn()});
    const manager: any = Object.assign(Object.create(AppDialogsManager.prototype), {
      managers: {
        filtersStorage: {syncDialogFilters: vi.fn()},
        appNotificationsManager: {getNotifyPeerTypeSettings: vi.fn()},
        appMessagesManager: {fillConversations: vi.fn()}
      },
      filterId: FOLDER_ID_ALL,
      xds: {[FOLDER_ID_ALL]: xd(), [CUSTOM_FOLDER_ID]: xd()},
      filtersRendered: {[FOLDER_ID_ALL]: {}, [CUSTOM_FOLDER_ID]: {}},
      folders: {container: document.createElement('div')},
      foldersSlider: {showInstantly: vi.fn(), setFrom: vi.fn()},
      stateMiddlewareHelper: getMiddleware(),
      initedListeners: true,
      renderStories: vi.fn(),
      addFilter: vi.fn(),
      suggestionContainer: {},
      authorizationContainer: {}
    });
    const tabClick = vi.fn((index: number) => {
      const id = useFolders().folderItems[index]?.filter.id ?? (manager.filterId === -1 ? manager.startFolderId : FOLDER_ID_ALL);
      manager.filterId = id;
    });
    useFolders().setOnClick(() => tabClick);

    const folders = useFolders();
    const hydrate = folders.hydrateFilters;
    const hydrateFilters = vi.spyOn(folders, 'hydrateFilters').mockImplementation(async(filters) => {
      await Promise.resolve();
      delete manager.xds[CUSTOM_FOLDER_ID];
      delete manager.filtersRendered[CUSTOM_FOLDER_ID];
      return hydrate(filters.filter((filter) => filter.id !== CUSTOM_FOLDER_ID));
    });
    const state = {filtersArr: [
      makeDialogFilter(FOLDER_ID_ALL, 1),
      makeDialogFilter(FOLDER_ID_ARCHIVE, 2),
      makeDialogFilter(CUSTOM_FOLDER_ID, 0)
    ]};
    const started = manager.onStateLoaded(state);
    hydrateFilters.mockRestore();
    expect(manager.filterId).toBe(CUSTOM_FOLDER_ID);

    await started;
    const allIndex = useFolders().getFolderIndex(FOLDER_ID_ALL);
    expect(allIndex).not.toBe(-1);
    expect(useFolders().getFolderIndex(CUSTOM_FOLDER_ID)).toBe(-1);
    expect(tabClick).toHaveBeenLastCalledWith(allIndex, false);
    expect(manager.filterId).toBe(FOLDER_ID_ALL);
  });
});

describe('the start again, with the first folder\'s tab marked already', () => {
  const CUSTOM_FOLDER_ID = 5;
  let managersBefore: any;
  beforeEach(() => {
    managersBefore = rootScope.managers;
    rootScope.managers = {
      dialogsStorage: {
        getFolderUnreadCount: async() => ({unreadUnmutedCount: 0, unreadCount: 0, unreadMentionsCount: 0}),
        getFolderDialogsCount: async() => 0
      }
    } as any;
  });

  afterEach(() => {
    useFolders().resetForAccountSwitch();
    rootScope.managers = managersBefore;
  });

  test.each([false, true])('switching folders restores the first page at the saved offset (exclude read: %s)', async(excludeRead) => {
    const filter = makeDialogFilter(CUSTOM_FOLDER_ID, 1, {pFlags: {exclude_read: excludeRead || undefined}});
    await useFolders().hydrateFilters([makeDialogFilter(FOLDER_ID_ALL, 0), filter]);
    const manager = Object.assign(Object.create(AppDialogsManager.prototype), {
      filterId: FOLDER_ID_ALL,
      canOpenFolder: async() => true,
      setFilterIdAndChangeTab: async(id: number) => {
        manager.filterId = id;
        manager.xd = manager.xds[id];
      }
    });
    const makeList = (filterId: number) => {
      const container = document.createElement('div');
      return Object.assign(Object.create(AutonomousDialogList.prototype), {
        filterId, appDialogsManager: manager, scrollable: {container},
        clear: () => {
          // A list the height of its viewport has no scroll range in the browser.
          container.scrollTop = 0;
        }
      });
    };
    const all = manager.xd = makeList(FOLDER_ID_ALL);
    const other = makeList(CUSTOM_FOLDER_ID);
    manager.xds = {[FOLDER_ID_ALL]: all, [CUSTOM_FOLDER_ID]: other};
    all.onFirstPageCommitted();
    all.scrollable.container.scrollTop = 2400;
    await manager.pickFolder(1);
    other.onFirstPageCommitted();
    other.scrollable.container.scrollTop = 750;
    await manager.pickFolder(0);
    expect(all.scrollable.container.scrollTop).toBe(0);
    all.onFirstPageCommitted();
    expect(all.scrollable.container.scrollTop).toBe(2400);
    await manager.pickFolder(1);
    other.onFirstPageCommitted();
    expect(other.scrollable.container.scrollTop).toBe(excludeRead ? 0 : 750);
  });

  test('the next pick leaves one list seen', async() => {
    const tabs = document.createElement('div');
    const content = document.createElement('div');
    const [allTab, customTab] = [0, 1].map(() => tabs.appendChild(document.createElement('div')));
    const [allList, customList] = [0, 1].map(() => content.appendChild(document.createElement('div')));
    const xd = () => ({clear: vi.fn(), placeholderUntilShown: vi.fn()});
    const manager: any = Object.assign(Object.create(AppDialogsManager.prototype), {
      managers: {
        filtersStorage: {syncDialogFilters: vi.fn()},
        appNotificationsManager: {getNotifyPeerTypeSettings: vi.fn()},
        appMessagesManager: {fillConversations: vi.fn()}
      },
      filterId: FOLDER_ID_ALL,
      xds: {[FOLDER_ID_ALL]: xd(), [CUSTOM_FOLDER_ID]: xd()},
      filtersRendered: {[FOLDER_ID_ALL]: {container: allList}, [CUSTOM_FOLDER_ID]: {container: customList}},
      folders: {container: content, menu: tabs},
      filtersNavigationItem: {},
      stateMiddlewareHelper: getMiddleware(),
      initedListeners: true,
      renderStories: vi.fn(),
      addFilter: vi.fn(),
      canOpenFolder: vi.fn(async() => true),
      setFilterIdAndChangeTab: vi.fn(async(id: number) => {
        manager.filterId = id;
      }),
      suggestionContainer: {},
      authorizationContainer: {}
    });
    const slider = manager.foldersSlider = horizontalMenuObjArgs({tabs, content, onClick: (index) => manager.pickFolder(index)});
    useFolders().setOnClick(() => slider);
    const filtersArr = [
      makeDialogFilter(FOLDER_ID_ALL, 0),
      makeDialogFilter(FOLDER_ID_ARCHIVE, 2),
      makeDialogFilter(CUSTOM_FOLDER_ID, 1)
    ];
    await useFolders().hydrateFilters(filtersArr);
    allTab.classList.add('active');
    slider.showInstantly(allList);

    await manager.onStateLoaded({filtersArr});
    await pause(0);
    expect(manager.filterId).toBe(FOLDER_ID_ALL);
    expect(allTab.classList.contains('active')).toBe(true);
    expect(slider.getFrom()).toBe(allList);

    slider(1, false);
    await pause(0);
    expect(manager.filterId).toBe(CUSTOM_FOLDER_ID);
    expect(customTab.classList.contains('active')).toBe(true);
    expect(content.querySelectorAll(':scope > .active')).toHaveLength(1);
    expect(customList.classList.contains('active')).toBe(true);
  });
});

describe('the start\'s pick of the folder the server put before All, let through late', () => {
  const CUSTOM_FOLDER_ID = 5;
  let managersBefore: any;
  beforeEach(() => {
    managersBefore = rootScope.managers;
    rootScope.managers = {
      dialogsStorage: {
        getFolderUnreadCount: async() => ({unreadUnmutedCount: 0, unreadCount: 0, unreadMentionsCount: 0}),
        getFolderDialogsCount: async() => 0
      }
    } as any;
  });

  afterEach(() => {
    accounts.setAccountSwitchingTo(undefined);
    useFolders().resetForAccountSwitch();
    rootScope.managers = managersBefore;
  });

  test.each([
    ['the state was cleared again: the next start took its place', (manager: any) => {
      manager.stateMiddlewareHelper.clean();
      manager.startAttempt = {middleware: manager.stateMiddlewareHelper.get(), managers: {}};
    }],
    ['the tab began to move to another account', () => {
      accounts.setAccountSwitchingTo(accounts.getCurrentAccount() === 1 ? 2 : 1);
    }],
    ['the account\'s list was closed for a switch', (manager: any) => {
      manager.stateMiddlewareHelper.clean();
      manager.startAttempt = undefined;
    }]
  ])('%s: nothing is opened', async(_, replace) => {
    const xd = () => ({clear: vi.fn(), placeholderUntilShown: vi.fn()});
    const canOpen = deferredPromise<boolean>();
    const manager: any = Object.assign(Object.create(AppDialogsManager.prototype), {
      managers: {
        filtersStorage: {
          getDialogFiltersToStart: vi.fn(async() => [makeDialogFilter(FOLDER_ID_ALL, 1), makeDialogFilter(CUSTOM_FOLDER_ID, 0)]),
          syncDialogFilters: vi.fn()
        },
        appNotificationsManager: {getNotifyPeerTypeSettings: vi.fn()},
        appMessagesManager: {fillConversations: vi.fn()}
      },
      filterId: FOLDER_ID_ALL,
      xds: {[FOLDER_ID_ALL]: xd()},
      filtersRendered: {[FOLDER_ID_ALL]: {}},
      folders: {container: document.createElement('div'), menu: document.createElement('div')},
      foldersSlider: {showInstantly: vi.fn(), setFrom: vi.fn()},
      filtersNavigationItem: {},
      stateMiddlewareHelper: getMiddleware(),
      initedListeners: true,
      renderStories: vi.fn(),
      addFilter: vi.fn((filter: any) => {
        manager.xds[filter.id] ??= xd();
        manager.filtersRendered[filter.id] ??= {};
      }),
      canOpenFolder: vi.fn(async() => true),
      setFilterIdAndChangeTab: vi.fn(async(id: number) => {
        manager.filterId = id;
      }),
      suggestionContainer: {},
      authorizationContainer: {}
    });
    const picks: Promise<unknown>[] = [];
    useFolders().setOnClick(() => (index: number) => {
      picks.push(manager.pickFolder(index));
    });

    const started = manager.onStateLoaded({filtersArr: [makeDialogFilter(FOLDER_ID_ALL, 0)]});
    manager.canOpenFolder.mockReturnValue(canOpen);
    await started;
    expect(picks).toHaveLength(2);
    expect(manager.filterId).toBe(FOLDER_ID_ALL);

    replace(manager);
    canOpen.resolve(true);
    await expect(picks[1]).resolves.toBe(false);
    expect(manager.setFilterIdAndChangeTab).not.toHaveBeenCalledWith(CUSTOM_FOLDER_ID);
    expect(manager.xds[CUSTOM_FOLDER_ID].clear).not.toHaveBeenCalled();
    expect(manager.filterId).toBe(FOLDER_ID_ALL);
  });
});

describe('forum unread repaint', () => {
  test('draws a forum again from its dialog as it is when its unread count arrives', async() => {
    const peerId = -100 as PeerId;
    const unreadAtFirst: any = {_: 'dialog', peerId, unread_count: 5, pFlags: {}};
    const readSince: any = {_: 'dialog', peerId, unread_count: 0, pFlags: {}};
    const forumCount = deferredPromise<{count: number, hasUnmuted: boolean}>();
    const setUnreadMessagesN = vi.fn();
    const manager = Object.assign(Object.create(AppDialogsManager.prototype), {
      setUnreadMessagesN,
      getLastMessageForDialog: async() => ({}),
      managers: {
        appNotificationsManager: {isPeerLocalMuted: async() => false},
        dialogsStorage: {isDialogPinned: async() => false},
        appMessagesManager: {isDialogUnread: async() => false, getDialogOnly: async() => readSince},
        acknowledged: {dialogsStorage: {getForumUnreadCount: async() => ({cached: false, result: forumCount})}}
      }
    });

    manager.setUnreadMessages({dialog: unreadAtFirst, dialogElement: {dom: {}}}).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve));
    forumCount.resolve({count: 0, hasUnmuted: false});
    await new Promise((resolve) => setTimeout(resolve));

    expect(setUnreadMessagesN).toHaveBeenCalledOnce();
    expect(setUnreadMessagesN.mock.calls[0][0].dialog).toBe(readSince);
  });
});

test.each([1, -100])('a later incoming message replaces the draft in the chat list until read, chat %i', async(peerId) => {
  const offset = 60;
  using _clock = vi.spyOn(await import('@stores/serverTime'), 'getServerTimeOffset').mockReturnValue(offset);
  const draft = {_: 'draftMessage', pFlags: {}, date: 100 + offset, message: 'Maybe'};
  const topMessage = {_: 'message', pFlags: {}, mid: 2, date: 120, message: 'Train cancelled'};
  const dialog = {_: 'dialog', peerId, top_message: 2, topMessage, draft, unread_count: 1};
  const preview = () => AppDialogsManager.prototype.getLastMessageForDialog(dialog);

  expect(preview()).toEqual({lastMessage: topMessage, draftMessage: undefined});
  dialog.unread_count = 0;
  expect(preview().draftMessage).toBe(draft);

  dialog.unread_count = 1;
  draft.date = topMessage.date + offset;
  expect(preview().draftMessage).toBe(draft);
});
