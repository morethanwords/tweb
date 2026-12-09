import '@/tests/mocks/workersAndSidebars';
import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import setupDialogList from '@/tests/helpers/dialogList';

// * The app's first page brings a skeleton only once it is late, and none while the snapshot of the list the last
// * session left is on the screen. A snapshot that goes without the list taking its place (a timeout, an error) while the
// * page is still on its way leaves the column blank - the skeleton comes then.
const snapshot = vi.hoisted(() => ({shown: false, onGone: undefined as (reason: string) => void, firstPage: vi.fn(), switched: vi.fn()}));
vi.mock('@lib/bootSnapshot', () => ({
  isBootSnapshotShown: () => snapshot.shown,
  onChatListFirstPage: snapshot.firstPage,
  onChatListSwitch: snapshot.switched,
  onSnapshotGone: (callback: (reason: string) => void) => {
    if(snapshot.shown) snapshot.onGone = callback;
  }
}));

async function setup() {
  const {DIALOGS_PLACEHOLDER_DELAY} = await import('@components/autonomousDialogList/base');
  const page = deferredPromise<any>();
  const createPlaceholder = vi.fn(() => ({detach: () => {}}));
  const {list} = await setupDialogList({
    list: {
      appDialogsManager: {isFirstDialogsLoad: true},
      loadedDialogsAtLeastOnce: false,
      createPlaceholder,
      loadPage: () => page
    }
  });

  const loading = list.loadDialogsInner({canFinish: () => true});
  const gone = (reason: string) => {
    snapshot.shown = false;
    snapshot.onGone?.(reason);
  };
  return {list, page, loading, createPlaceholder, gone, delay: DIALOGS_PLACEHOLDER_DELAY};
}

describe('the chat list\'s first page under the boot snapshot', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    snapshot.shown = true;
    snapshot.onGone = undefined;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('the snapshot timing out while the page is late brings the skeleton', async() => {
    const {page, loading, createPlaceholder, gone, delay} = await setup();
    await vi.advanceTimersByTimeAsync(delay);
    expect(createPlaceholder, 'none over the snapshot').not.toHaveBeenCalled();

    gone('timeout');
    expect(createPlaceholder).toHaveBeenCalledTimes(1);

    page.resolve({});
    await loading;
  });

  test('the snapshot going before the page is late: the skeleton waits for the delay', async() => {
    const {page, loading, createPlaceholder, gone, delay} = await setup();
    gone('error');
    expect(createPlaceholder).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(delay);
    expect(createPlaceholder).toHaveBeenCalledTimes(1);

    page.resolve({});
    await loading;
  });

  test('the snapshot going after the page came, or handed off: no skeleton', async() => {
    const {page, loading, createPlaceholder, gone, delay} = await setup();
    await vi.advanceTimersByTimeAsync(delay);
    page.resolve({});
    await loading;

    gone('timeout');
    expect(createPlaceholder).not.toHaveBeenCalled();

    snapshot.shown = true;
    const next = await setup();
    await vi.advanceTimersByTimeAsync(delay);
    next.gone('handoff');
    expect(next.createPlaceholder).not.toHaveBeenCalled();
    next.page.resolve({});
    await next.loading;
  });
});

// * The snapshot goes once the list the start shows has its rows - which is not always the one whose request was the
// * app's first: with the folders not kept and the server putting a folder of one's own first, All Chats' first request
// * is called off as that folder opens, and the folder's own page is the one the snapshot is handed over to.
describe('the boot snapshot handed over to the list on the screen', () => {
  const page = {dialogs: [{peerId: (1 as UserId).toPeerId(false), index_0: 1}], count: 1, isEnd: true};
  const makeList = async(appDialogsManager: Record<string, any>) => {
    const {list} = await setupDialogList({
      sortedList: {
        getDialogElement: (): undefined => undefined,
        createItemForKey: async(key: PeerId) => ({id: key, index: key, value: {type: 'dialog', value: {destroy: () => {}}}}),
        discardItems: () => {},
        itemsLength: () => 1
      },
      list: {
        appDialogsManager,
        commitPage: () => {},
        dialogsFetcher: async() => page
      }
    });
    return list;
  };

  beforeEach(() => {
    snapshot.firstPage.mockClear();
  });

  test('a folder put before All Chats: its first page hands over, All\'s request called off does not', async() => {
    const appDialogsManager: Record<string, any> = {isFirstDialogsLoad: true};
    const [all, work] = [await makeList(appDialogsManager), await makeList(appDialogsManager)];
    // * All Chats' list is asked for first, the app's first page - and called off: the server's folders came, one of
    // * one's own first, and it is the folder's list that is opened
    appDialogsManager.xd = all;
    let allWanted = true;
    const allLoading = all.loadDialogsInner({offsetIndex: 0, canFinish: () => allWanted});
    expect(appDialogsManager.isFirstDialogsLoad).toBe(false);
    allWanted = false;
    appDialogsManager.xd = work;
    await expect(allLoading).rejects.toThrow();
    expect(snapshot.firstPage).not.toHaveBeenCalled();

    await work.loadDialogsInner({offsetIndex: 0, canFinish: () => true});
    expect(snapshot.firstPage).toHaveBeenCalledWith(1);
  });

  test('a list put on the screen in place of another: the snapshot waits for its page, unless it has had one', async() => {
    const appDialogsManager: Record<string, any> = {isFirstDialogsLoad: true};
    const [all, work] = [await makeList(appDialogsManager), await makeList(appDialogsManager)];
    // * All Chats' page came while the start held it unseen; the server's first folder opens over it, its page not in
    all.pageFetched = true;
    all.onScreen();
    expect(snapshot.switched).toHaveBeenLastCalledWith(1);
    work.onScreen();
    expect(snapshot.switched).toHaveBeenLastCalledWith(undefined);
  });

  test('a list not on the screen hands nothing over', async() => {
    const appDialogsManager: Record<string, any> = {isFirstDialogsLoad: true};
    const list = await makeList(appDialogsManager);
    await list.loadDialogsInner({offsetIndex: 0, canFinish: () => true});
    expect(snapshot.firstPage).not.toHaveBeenCalled();
  });
});
