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
