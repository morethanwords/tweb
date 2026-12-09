import canOpenFolder from '@lib/canOpenFolder';
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import deferredPromise from '@helpers/cancellablePromise';
import {getMiddleware} from '@helpers/middleware';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import {LIST_HELD_CLASS} from '@lib/bootSnapshot/pageMarks';
import makeDialogFilter from '@/tests/helpers/dialogFilter';
import pause from '@helpers/schedulers/pause';

// * The folders not known at the start (the first start), the chat list is held unseen until the first folder the server
// * gives is open. Its tab's pick, once the folders came, is the start's own: the first folder is always within the
// * folder limit, so no limit is looked up for it (the app's config, a request that may hang or fail) - and a pick that
// * fails for all that is a folder not opened, which shows the list held unseen (`AppDialogsManager.liftFolderGate`)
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

// * The start's pick declined - the state cleared while a tab of the sidebar with unsaved edits refuses to close, the
// * folders not known yet: the list is not left held unseen, and the folder open before stays the open one
describe('the start\'s pick of the first folder, declined', () => {
  let AppDialogsManager: any;

  beforeAll(async() => {
    await loadChatBubbles();
    AppDialogsManager = (await import('@lib/appDialogsManager')).default.constructor;
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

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
      // * the folders not known: the gate waits for no folder yet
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
    // * the next start (`onStateLoaded`) cleans what the previous one held
    manager.stateMiddlewareHelper.clean();
    canOpen.resolve(false);
    await picked;

    expect(manager.listGate?.shown).toBe(shown);
    expect(manager.filterId).toBe(-1);
  });
});

// * The start's pick waited (a tab of the sidebar with unsaved edits asked about them) while the folders, not known at
// * the start, came with one of the user's put before All: what is opened, once the pick is let through, is that folder -
// * the one the start's gate waits for - not All, whose id the pick was given before the folders came
describe('the start\'s pick of the first folder, let through after the folders came', () => {
  let AppDialogsManager: any;
  let rootScope: any;
  let useFolders: typeof import('@stores/folders').default;

  beforeAll(async() => {
    await loadChatBubbles();
    AppDialogsManager = (await import('@lib/appDialogsManager')).default.constructor;
    rootScope = (await import('@lib/rootScope')).default;
    useFolders = (await import('@stores/folders')).default;
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  const CUSTOM_FOLDER_ID = 5;
  let managersBefore: any;
  beforeEach(() => {
    managersBefore = rootScope.managers;
    rootScope.managers = {
      dialogsStorage: {
        getFolderUnreadCount: async() => ({unreadUnmutedCount: 0, unreadCount: 0, unreadMentionsCount: 0}),
        getFolderDialogsCount: async() => 0
      }
    };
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
    // * the folders come, the user's first (`onStateLoaded` sets the gate's folder from them)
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

// * The start's pick waits for the left sidebar to close (a tab with unsaved edits asks) and is let through - but the
// * start it was of is no longer the one under way: the state was cleared again, or the tab began to move to another
// * account. The pick changes nothing: the gate, the open folder and its tab are the newer start's (`startAttempt`). And a
// * start whose first folder the server removed while its pick waited opens All, not the folder gone
describe('the start\'s pick of the first folder, let through late', () => {
  let AppDialogsManager: any;
  let accounts: typeof import('@lib/accounts/getCurrentAccount');

  beforeAll(async() => {
    await loadChatBubbles();
    AppDialogsManager = (await import('@lib/appDialogsManager')).default.constructor;
    accounts = await import('@lib/accounts/getCurrentAccount');
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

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
      // * the folders kept: the first is the user's, its list is opened before the tabs come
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
      // * as `onStateLoaded` does
      manager.stateMiddlewareHelper.clean();
      manager.startAttempt = {middleware: manager.stateMiddlewareHelper.get(), managers: {}};
    }],
    ['the tab began to move to another account', () => {
      accounts.setAccountSwitchingTo(accounts.getCurrentAccount() === 1 ? 2 : 1);
    }],
    ['the account\'s list was closed for a switch', (manager: any) => {
      // * as `closeForAccountSwitch` does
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
    // * the folder's list goes with it (`destroyFilter`)
    delete manager.xds[CUSTOM_FOLDER_ID];
    delete manager.filtersRendered[CUSTOM_FOLDER_ID];
    canOpen.resolve(true);
    await picked;

    expect(manager.setFilterIdAndChangeTab).toHaveBeenCalledTimes(1);
    expect(manager.setFilterIdAndChangeTab).toHaveBeenCalledWith(FOLDER_ID_ALL);
    expect(manager.filterId).toBe(FOLDER_ID_ALL);
  });
});

// * The folders not kept (the first start) are asked of the worker; the state is cleared before they come, and the next
// * start asks again. The folders the first start read are not added, nor their tabs hydrated: they are the next one's
describe('a start replaced while its folders were read', () => {
  let AppDialogsManager: any;
  let useFolders: typeof import('@stores/folders').default;

  beforeAll(async() => {
    await loadChatBubbles();
    AppDialogsManager = (await import('@lib/appDialogsManager')).default.constructor;
    useFolders = (await import('@stores/folders')).default;
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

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
      // * the pick of the first folder is another test's
      pickFolder: vi.fn(),
      renderStories: vi.fn(),
      addFilter: vi.fn(),
      suggestionContainer: {},
      authorizationContainer: {}
    });
    const hydrateFilters = vi.spyOn(useFolders(), 'hydrateFilters').mockImplementation(async() => {});
    useFolders().setOnClick(() => manager.pickFolder);

    // * no folders of the user's kept, and the list of them not known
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

// * The folders kept, the user's first: its list is opened at the start, before the tabs come. The server removes that
// * folder before its tab is hydrated - the store has no tab to fall back from, and the list goes with the folder. The
// * start opens All once the tabs are there, rather than leave the column with no list (and, for the only folder of the
// * user's, no tab to click)
describe('the start\'s first folder removed before its tab came', () => {
  let AppDialogsManager: any;
  let rootScope: any;
  let useFolders: typeof import('@stores/folders').default;

  beforeAll(async() => {
    await loadChatBubbles();
    AppDialogsManager = (await import('@lib/appDialogsManager')).default.constructor;
    rootScope = (await import('@lib/rootScope')).default;
    useFolders = (await import('@stores/folders')).default;
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  const CUSTOM_FOLDER_ID = 5;
  let managersBefore: any;
  beforeEach(() => {
    managersBefore = rootScope.managers;
    rootScope.managers = {
      dialogsStorage: {
        getFolderUnreadCount: async() => ({unreadUnmutedCount: 0, unreadCount: 0, unreadMentionsCount: 0}),
        getFolderDialogsCount: async() => 0
      }
    };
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
    // * a tab's pick: the start's first one opens the first folder's list before its tab is there
    const tabClick = vi.fn((index: number) => {
      const id = useFolders().folderItems[index]?.filter.id ?? (manager.filterId === -1 ? manager.startFolderId : FOLDER_ID_ALL);
      manager.filterId = id;
    });
    useFolders().setOnClick(() => tabClick);

    // * the folder's event comes while the tabs are read: the store drops it from what it hydrates (`deleteFolder`),
    // * and its list goes with it (`destroyFilter`)
    const folders = useFolders();
    const hydrate = folders.hydrateFilters;
    const hydrateFilters = vi.spyOn(folders, 'hydrateFilters').mockImplementation(async(filters) => {
      // * after the start has opened the folder's list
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

// * The start again (the state cleared) with All open, its tab marked already and first: the start only marks it. The
// * list on screen stays the one the folders' slider knows of, so the next pick puts it away - one list is seen, not two
describe('the start again, with the first folder\'s tab marked already', () => {
  let AppDialogsManager: any;
  let rootScope: any;
  let useFolders: typeof import('@stores/folders').default;
  let horizontalMenuObjArgs: typeof import('@components/horizontalMenu').horizontalMenuObjArgs;

  beforeAll(async() => {
    await loadChatBubbles();
    AppDialogsManager = (await import('@lib/appDialogsManager')).default.constructor;
    rootScope = (await import('@lib/rootScope')).default;
    useFolders = (await import('@stores/folders')).default;
    horizontalMenuObjArgs = (await import('@components/horizontalMenu')).horizontalMenuObjArgs;
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  const CUSTOM_FOLDER_ID = 5;
  let managersBefore: any;
  beforeEach(() => {
    managersBefore = rootScope.managers;
    rootScope.managers = {
      dialogsStorage: {
        getFolderUnreadCount: async() => ({unreadUnmutedCount: 0, unreadCount: 0, unreadMentionsCount: 0}),
        getFolderDialogsCount: async() => 0
      }
    };
  });

  afterEach(() => {
    useFolders().resetForAccountSwitch();
    rootScope.managers = managersBefore;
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
      // * a pick past the first tab goes back to it on the way back (`appNavigationController`): there already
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
    // * All open, as the start before left it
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

// * The folders not known at the start: All's list is opened, and the server puts a folder of the user's before it. The
// * start picks that one once the tabs come - a pick that waits too (a tab of the sidebar asked about its unsaved edits).
// * Let through after another start took its place, or as the tab began to move to another account, it changes nothing
describe('the start\'s pick of the folder the server put before All, let through late', () => {
  let AppDialogsManager: any;
  let rootScope: any;
  let useFolders: typeof import('@stores/folders').default;
  let accounts: typeof import('@lib/accounts/getCurrentAccount');

  beforeAll(async() => {
    await loadChatBubbles();
    AppDialogsManager = (await import('@lib/appDialogsManager')).default.constructor;
    rootScope = (await import('@lib/rootScope')).default;
    useFolders = (await import('@stores/folders')).default;
    accounts = await import('@lib/accounts/getCurrentAccount');
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  const CUSTOM_FOLDER_ID = 5;
  let managersBefore: any;
  beforeEach(() => {
    managersBefore = rootScope.managers;
    rootScope.managers = {
      dialogsStorage: {
        getFolderUnreadCount: async() => ({unreadUnmutedCount: 0, unreadCount: 0, unreadMentionsCount: 0}),
        getFolderDialogsCount: async() => 0
      }
    };
  });

  afterEach(() => {
    accounts.setAccountSwitchingTo(undefined);
    useFolders().resetForAccountSwitch();
    rootScope.managers = managersBefore;
  });

  test.each([
    ['the state was cleared again: the next start took its place', (manager: any) => {
      // * as `onStateLoaded` does
      manager.stateMiddlewareHelper.clean();
      manager.startAttempt = {middleware: manager.stateMiddlewareHelper.get(), managers: {}};
    }],
    ['the tab began to move to another account', () => {
      accounts.setAccountSwitchingTo(accounts.getCurrentAccount() === 1 ? 2 : 1);
    }],
    ['the account\'s list was closed for a switch', (manager: any) => {
      // * as `closeForAccountSwitch` does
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
      // * the start's own pick of All is let through at once, the next one waits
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

    // * no folders of the user's kept, and the list of them not known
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
