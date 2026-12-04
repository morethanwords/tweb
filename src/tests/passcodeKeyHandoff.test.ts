// * A log out of one of several accounts, or a switch that reloads, hands the passcode key to the page that comes
// * next, in the tab's storage, so the user is not asked for the passcode in the middle of it. The key is for that
// * start alone: a tab in the background starts its app only once it is looked at, which may be after the client was
// * locked - a lock reloads every tab, and the key must not wait for the page after that one.

const KEY = btoa('the passcode key');

// * a page of the tab starts: its modules are evaluated anew
const startPage = async() => {
  vi.resetModules();
  return import('@lib/passcode/keyHandoff');
};

describe('the passcode key handed over a reload', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('is taken by the start it was written for, once', async() => {
    (await startPage()).writeEncryptionKeyHandoff(KEY);
    vi.advanceTimersByTime(3e3);

    const page = await startPage();
    expect(page.takeEncryptionKeyHandoff()).toBe(KEY);
    expect(page.takeEncryptionKeyHandoff()).toBeFalsy();
  });

  test('leaves the tab\'s storage as the page starts, so the next page of the tab does not find it', async() => {
    (await startPage()).writeEncryptionKeyHandoff(KEY);
    // * a tab in the background: its page starts, its app waits to be looked at
    await startPage();
    expect(window.sessionStorage.length).toBe(0);

    // * the client is locked meanwhile, and every tab reloads
    const afterLock = await startPage();
    expect(afterLock.takeEncryptionKeyHandoff()).toBeUndefined();
  });

  test('is refused by a start that comes long after, and does not stay', async() => {
    (await startPage()).writeEncryptionKeyHandoff(KEY);
    vi.advanceTimersByTime(60e3);

    const page = await startPage();
    expect(page.takeEncryptionKeyHandoff()).toBeUndefined();
    expect(window.sessionStorage.length).toBe(0);
  });

  test('is refused without its time, as a build before kept it', async() => {
    window.sessionStorage.setItem('encryption_key_handoff', KEY);

    const page = await startPage();
    expect(page.takeEncryptionKeyHandoff()).toBeUndefined();
    expect(window.sessionStorage.length).toBe(0);
  });
});

describe('the passcode key handed over a reload, as every tab of the site starts again (a lock among the reasons)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('goes, and none is handed over after, by the tab that hears it', async() => {
    const page = await startPage();
    page.writeEncryptionKeyHandoff(KEY);
    page.noteSiteStartingAgain?.();
    page.writeEncryptionKeyHandoff(KEY);

    expect((await startPage()).takeEncryptionKeyHandoff()).toBeFalsy();
  });

  // * the tab's page is on its way to the next one as another tab asks for it: neither page of the tab hears it
  test.each([
    ['before the next page starts', false],
    ['as the next page starts, before it takes it', true]
  ])('is refused by the tab that did not hear it: asked for %s', async(_, pageFirst) => {
    (await startPage()).writeEncryptionKeyHandoff(KEY);

    const anotherTab = async() => {
      // * of the site's storage, the tab's own is not the other tab's
      const own = window.sessionStorage.getItem('encryption_key_handoff');
      (await startPage()).noteSiteStartingAgain?.();
      own === null ? window.sessionStorage.removeItem('encryption_key_handoff') : window.sessionStorage.setItem('encryption_key_handoff', own);
    };

    let page: Awaited<ReturnType<typeof startPage>>;
    if(pageFirst) {
      page = await startPage();
      await anotherTab();
    } else {
      await anotherTab();
      page = await startPage();
    }

    expect(page.takeEncryptionKeyHandoff()).toBeFalsy();
  });

  test('is refused by the tab that did not hear it, though it was handed over as the lock\'s screen came in', async() => {
    // * the tab whose user locks: asked for as its lock screen comes in, and told to every tab once it is in
    const locking = await startPage();
    locking.noteSiteStartingAgain();
    // * another tab hands its key over meanwhile, and its page is on its way to the next one as the site is told
    (await startPage()).writeEncryptionKeyHandoff(KEY);
    const own = window.sessionStorage.getItem('encryption_key_handoff');
    locking.noteSiteStartingAgain();
    window.sessionStorage.setItem('encryption_key_handoff', own);

    expect((await startPage()).takeEncryptionKeyHandoff()).toBeFalsy();
  });

  test('is taken when nothing started the site again meanwhile', async() => {
    (await startPage()).noteSiteStartingAgain?.();
    window.sessionStorage.clear();
    (await startPage()).writeEncryptionKeyHandoff(KEY);
    expect((await startPage()).takeEncryptionKeyHandoff()).toBe(KEY);
  });
});
