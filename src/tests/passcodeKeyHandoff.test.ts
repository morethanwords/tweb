const KEY = btoa('the passcode key');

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
    await startPage();
    expect(window.sessionStorage.length).toBe(0);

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

  test.each([
    ['before the next page starts', false],
    ['as the next page starts, before it takes it', true]
  ])('is refused by the tab that did not hear it: asked for %s', async(_, pageFirst) => {
    (await startPage()).writeEncryptionKeyHandoff(KEY);

    const anotherTab = async() => {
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
    const locking = await startPage();
    locking.noteSiteStartingAgain();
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
