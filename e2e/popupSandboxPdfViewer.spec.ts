import {expect, FrameLocator, Page} from '@playwright/test';
import {test} from './workerContext';
import {countPaintedPixels, openStory, preparePopupSandbox} from './popupSandbox.helpers';
import {PDF_TAB_PARAM} from '../src/config/pdfTabPage';

/*
 * The PDF viewer of the in-app browser (`browser/pdf`): the sweep of every story sees only the browser come up, so here
 * the made-up document is seen drawn, in its sandboxed frame inside the jail, and searched from the keyboard.
 */

const FILE_NAME = 'Sandbox.pdf';
const FRAME = `iframe[title="${FILE_NAME}"]`;

const viewer = (page: Page): FrameLocator => page.frameLocator(FRAME).frameLocator('iframe');

// * the document at its very start: the room above its first page is in sight
const startShown = (page: Page) => viewer(page).locator('#viewerContainer').evaluate((container) => {
  return container.scrollTop === 0 && (container.querySelector('.page') as HTMLElement).offsetTop >= 16;
});

// * shown once its first page is drawn: till then it is hidden behind the spinner
const expectDrawn = (page: Page) => expect(page.locator(FRAME)).not.toHaveClass(/hidden/, {timeout: 30_000});

async function openPdf(page: Page) {
  // * without the sandbox's own list, which stands over the browser's left part
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'browser/pdf')).toBeNull();
  await expectDrawn(page);
}

test('the document is drawn: its three pages laid out, the first one painted, its note marked by its icon', async({page}) => {
  await openPdf(page);

  const pages = viewer(page).locator('.page');
  await expect(pages).toHaveCount(3);
  const canvas = viewer(page).locator('.page[data-loaded="true"] canvas').first();
  await expect(canvas).toBeVisible();
  expect(await countPaintedPixels(canvas)).toBeGreaterThan(0);

  // * the icon comes from the app, since the frame loads nothing by URL: a picture, not a broken image
  const icon = viewer(page).locator('.annotationLayer .textAnnotation img');
  await expect.poll(() => icon.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);

  // * opened at its start, with the room above its first page that there is below its last one
  expect(await startShown(page)).toBe(true);
});

test('the search is typed, stepped through and closed from the keyboard', async({page}) => {
  await openPdf(page);

  const more = page.locator('[class*="BrowserHeaderTab"][class*="active"] [class*="BrowserHeaderTabMore"]');
  await more.click();
  await page.locator('.btn-menu.active .btn-menu-item', {hasText: 'Search'}).click();
  const input = page.locator('[class*="SearchInput"] input');
  await expect(input).toBeFocused();

  const status = page.locator('[class*="SearchCount"][role="status"]');
  await page.keyboard.type('needle');
  await expect(status).toHaveText('1 of 12');
  await expect.poll(() => viewer(page).locator('.textLayer .highlight').count()).toBeGreaterThan(0);

  await page.keyboard.press('Enter');
  await expect(status).toHaveText('2 of 12');
  await page.keyboard.press('Shift+Enter');
  await expect(status).toHaveText('1 of 12');

  await page.keyboard.press('Escape');
  await expect(input).toHaveCount(0);
  await expect.poll(() => viewer(page).locator('.textLayer .highlight').count()).toBe(0);
});

test('a search closed while the first page\'s text is on its way moves the reader nowhere once it comes', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'the frame\'s pdf.js worker is reached over CDP');
  await openPdf(page);

  await page.locator('[class*="BrowserHeaderTab"][class*="active"] [class*="BrowserHeaderTabMore"]').click();
  await page.locator('.btn-menu.active .btn-menu-item', {hasText: 'Search'}).click();
  const input = page.locator('[class*="SearchInput"] input');
  await expect(input).toBeFocused();
  const scrollTop = () => viewer(page).locator('#viewerContainer').evaluate((container) => container.scrollTop);
  const before = await scrollTop();

  // * only the second page's heading has it: the search goes there once it has the first page's text
  await page.keyboard.type('document, page 2');
  // * pdf.js's worker held up from the last key on: the search, made 200 ms after it, waits for that text till after the
  // * Escape
  const workers = page.workers().filter((worker) => worker.url().startsWith('blob:null'));
  expect(workers).toHaveLength(1);
  const held = workers[0].evaluate(() => {
    const until = Date.now() + 2000;
    while(Date.now() < until);
  });
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await expect(input).toHaveCount(0);
  await held;
  // * nothing tells that pdf.js is done with the text: the time it takes to go to the match when nothing stops it
  await page.waitForTimeout(1500);
  expect(await scrollTop()).toBe(before);
});

// * the document open in the in-app browser, in a browser tab of its own from its page's menu: the app's page shows it
// * there, taking the file from this one
async function openTabFromMenu(page: Page) {
  await page.locator('[class*="BrowserHeaderTab"][class*="active"] [class*="BrowserHeaderTabMore"]').click();
  const [tab] = await Promise.all([
    page.waitForEvent('popup'),
    page.locator('.btn-menu.active .btn-menu-item', {hasText: 'Open in new tab'}).click()
  ]);
  await expectDrawn(tab);
  return tab;
}

async function openTab(page: Page) {
  await openPdf(page);
  return openTabFromMenu(page);
}

test('opened in a tab of its own, it is drawn there with no worker of the app and no way back to the app\'s tab, searched, saved, and closed', async({page}) => {
  // * the workers a PDF's tab makes, from before its first module: the app's (MTProto, crypto) would be a session there.
  // * Watched from the tab's first document, about:blank, whose window the app's page takes over - the script does not
  // * run again for that page
  await page.context().addInitScript((param) => {
    const isPdfTab = () => new URLSearchParams(location.search).has(param);
    if(location.href !== 'about:blank' && !isPdfTab()) return;
    (window as any).__workersWatched = true;
    for(const name of ['SharedWorker', 'Worker'] as const) {
      const Original = window[name] as any;
      (window as any)[name] = class extends Original {
        constructor(url: string | URL, options?: object) {
          if(isPdfTab()) ((window as any).__workersMade ??= []).push(String(url));
          super(url, options);
        }
      };
    }
  }, PDF_TAB_PARAM);

  const tab = await openTab(page);
  await expect(tab).toHaveTitle(FILE_NAME);
  await expect(viewer(tab).locator('.page')).toHaveCount(3);
  expect(await startShown(tab)).toBe(true);
  // * (the page's own checks of what a browser can do, and the sandbox's timers, are no workers of the app's)
  const [watched, made] = await tab.evaluate(() => [(window as any).__workersWatched, (window as any).__workersMade ?? []]);
  expect(watched).toBe(true);
  expect((made as string[]).filter((url) => /worker/i.test(url) && !url.startsWith('blob:'))).toEqual([]);
  // * (a page the tab is taken to later reaches nothing of the app's tab: no reverse tabnabbing)
  expect(await tab.evaluate(() => window.opener)).toBeNull();
  // * nor does it keep Back to itself, as the app does: its page is the only entry of its history
  expect(await tab.evaluate(() => history.length)).toBe(1);

  await tab.locator('header button[aria-label="Search"]').click();
  await tab.keyboard.type('needle');
  await expect(tab.locator('[class*="SearchCount"][role="status"]')).toHaveText('1 of 12');
  await tab.keyboard.press('Escape');

  await tab.locator('header .btn-menu-toggle').click();
  const [download] = await Promise.all([
    tab.waitForEvent('download'),
    tab.locator('.btn-menu.active .btn-menu-item', {hasText: 'Download'}).click()
  ]);
  expect(download.suggestedFilename()).toBe(FILE_NAME);

  // * the menu again, with its zoom: and its Dark-Mode toggle switches the theme of this tab alone - the app's tab keeps
  // * its own, and the one the app's next start paints first stays as it was
  const isNight = (page: Page) => page.evaluate(() => document.documentElement.classList.contains('night'));
  const [tabNight, appNight] = [await isNight(tab), await isNight(page)];
  const readBootTheme = () => tab.evaluate(async() => {
    return localStorage.getItem((await window.e2eImport('/src/helpers/bootTheme.ts')).BOOT_THEME_KEY);
  });
  const bootTheme = await readBootTheme();
  expect(bootTheme).not.toBeNull(); // * (the app's tab paints its theme: there is one to keep)
  await tab.locator('header .btn-menu-toggle').click();
  await expect(tab.locator('.btn-menu.active > .btn-menu-item[class*="ScaleMenu"]')).toBeVisible();
  await tab.locator('.btn-menu.active .btn-menu-item', {hasText: tabNight ? 'Disable Dark Mode' : 'Enable Dark Mode'}).click();
  await expect.poll(() => isNight(tab)).toBe(!tabNight);
  expect(await isNight(page)).toBe(appNight);
  expect(await readBootTheme()).toBe(bootTheme);

  // * its bar's close button closes it (in Firefox before the press is over, which the click then reports as failed)
  await Promise.all([
    tab.waitForEvent('close'),
    tab.locator('header button[aria-label="Close"]').click().catch(() => {})
  ]);
});

test('a link pressed in the document in a tab of its own asks first, with its whole address', async({page}) => {
  const tab = await openTab(page);
  await viewer(tab).locator('.annotationLayer a[href^="https://telegram.org"]').click();
  await expect(tab.locator('.popup-masked-url')).toBeVisible();
  await expect(tab.locator('.popup-masked-url')).toContainText('https://telegram.org/');

  // * the question let go of, the tab is back on its first history entry, from where Back leaves it, as before the
  // * question: it is no page of the app's that keeps Back to itself (the app's entry, `history.state`, is Firefox's -
  // * without the Navigation API - and none stays). Again for a second question
  for(let i = 0; i < 2; ++i) {
    if(i) await viewer(tab).locator('.annotationLayer a[href^="https://telegram.org"]').click();
    await expect(tab.locator('.popup-masked-url')).toBeVisible();
    await tab.locator('.popup-masked-url').getByRole('button', {name: 'Cancel'}).click();
    await expect(tab.locator('.popup-masked-url')).toHaveCount(0);
    await expect.poll(() => tab.evaluate(() => history.state)).toBeNull();
  }

  // * and Back with a question open closes it
  await viewer(tab).locator('.annotationLayer a[href^="https://telegram.org"]').click();
  await expect(tab.locator('.popup-masked-url')).toBeVisible();
  await tab.goBack();
  await expect(tab.locator('.popup-masked-url')).toHaveCount(0);
  await expect.poll(() => tab.evaluate(() => history.state)).toBeNull();
});

test('the tab of its own closes when the app locks, and when the app\'s tab goes', async({page}) => {
  const locked = await openTab(page);
  const lockedClosed = locked.waitForEvent('close');
  await page.evaluate(async() => {
    const {default: rootScope} = await window.e2eImport('/src/lib/rootScope.ts');
    rootScope.dispatchEventSingle('app_locked');
  });
  await lockedClosed;

  // * (the story again: the page is the same)
  const tab = await openTabFromMenu(page);
  const tabClosed = tab.waitForEvent('close');
  await page.goto('about:blank');
  await tabClosed;
});

const GONE = 'This file is no longer open here. Open it again from its chat in Telegram.';

// * no page the tab shows has a way back to the app's tab - not even one the reader takes it to before the app's page comes
// * up there (no reverse tabnabbing): the link is cut as the tab opens, while its first document, about:blank, is there.
// * (In a context of its own: what a test routes there stays for the worker's next tests)
test.describe(() => {
  test.use({freshContext: true});

  test('a tab of its own has no way back to the app\'s tab from its first moment', async({page}) => {
    await openPdf(page);
    await page.evaluate(() => {
      const open = window.open;
      window.open = (...args) => (window as any).__tab = open.apply(window, args);
    });
    let release: () => void;
    const held = new Promise<void>((resolve) => release = resolve);
    await page.context().route((url) => url.searchParams.has(PDF_TAB_PARAM), async(route) => {
      await held;
      await route.continue();
    });

    await page.locator('[class*="BrowserHeaderTab"][class*="active"] [class*="BrowserHeaderTabMore"]').click();
    const popup = page.waitForEvent('popup');
    await page.locator('.btn-menu.active .btn-menu-item', {hasText: 'Open in new tab'}).click();
    // * (read from this side: the tab's page is held back, and Playwright gives it out only once it loads)
    await expect.poll(() => page.evaluate(() => {
      const tab: Window = (window as any).__tab;
      return !!tab && tab.location.href === 'about:blank' && tab.opener === null;
    })).toBe(true);
    // * (past a look of the app's tab at it, every two seconds: its first document is still its own)
    await page.waitForTimeout(2500);

    release();
    const tab = await popup;
    await expectDrawn(tab);
    expect(await tab.evaluate(() => window.opener)).toBeNull();
  });
});

// * nothing of the app's tab's own storage goes with it: the browser copies it into a tab opened this way, and the
// * passcode's key handed over for a reload may be among it (keyHandoff.ts) - which the tab's page, needing none, would take
// * in. Nor does its page tell a worker it has not of its use (tabState): what is sent to none waits for good
test('a tab of its own takes nothing of the app\'s tab\'s session storage, and sends its worker nothing', async({page}) => {
  await openPdf(page);
  // * (handed over just now, at the site's start count: what a page starting now would take)
  await page.evaluate(() => {
    const siteStarts = localStorage.getItem('tweb-site-starts') || '0';
    sessionStorage.setItem('encryption_key_handoff', [Date.now(), siteStarts, 'e2eKey'].join(':'));
  });
  const tab = await openTabFromMenu(page);
  await page.evaluate(() => sessionStorage.removeItem('encryption_key_handoff'));
  expect(await tab.evaluate(async() => {
    return (await window.e2eImport('/src/lib/passcode/keyHandoff.ts')).takeEncryptionKeyHandoff() ?? null;
  })).toBeNull();

  const sent = await tab.evaluate(async() => {
    const {default: apiManagerProxy} = await window.e2eImport('/src/lib/apiManagerProxy.ts');
    const {default: idleController} = await window.e2eImport('/src/helpers/idleController.ts');
    const names: string[] = (window as any).__sent = [];
    const invokeVoid = apiManagerProxy.invokeVoid.bind(apiManagerProxy);
    apiManagerProxy.invokeVoid = (name: string, ...rest: any[]) => {
      names.push(name);
      return invokeVoid(name, ...rest);
    };
    const invoke = apiManagerProxy.invoke.bind(apiManagerProxy);
    apiManagerProxy.invoke = (name: string, payload: any, ...rest: any[]) => {
      names.push(name === 'manager' ? `${payload.name}.${payload.method}` : name);
      return invoke(name, payload, ...rest);
    };
    idleController.isIdle = !idleController.isIdle;
    idleController.isIdle = !idleController.isIdle;
    return names;
  });
  expect(sent).toEqual([]);

  // * nor of its theme, which the app's worker hands its mini apps: this tab's own is no one's but its
  const isNight = () => tab.evaluate(() => document.documentElement.classList.contains('night'));
  const night = await isNight();
  await tab.locator('header .btn-menu-toggle').click();
  await tab.locator('.btn-menu.active .btn-menu-item', {hasText: 'Dark Mode'}).click();
  await expect.poll(isNight).toBe(!night);
  expect(await tab.evaluate(() => (window as any).__sent)).toEqual([]);
});

// * the app's tab answers the tab's page at its word, which no timer of the app's tab waits for: a background tab's are
// * put off up to a minute (the app in a Document PiP window long enough) - here they never come
test('a tab of its own comes up with its file though the app\'s tab\'s timers are put off', async({page}) => {
  await openPdf(page);
  await page.evaluate(() => window.setInterval = (() => 0) as any);
  await openTabFromMenu(page);
});

// * the app's tab answers the page it opened, not one loaded again in its place, which has no way back to it (tab.tsx)
test('a tab of its own loaded again shows the file no more', async({page}) => {
  const tab = await openTab(page);
  await tab.reload();
  await expect(tab.locator('[role="alert"]')).toHaveText(GONE, {timeout: 30_000});
  await expect(tab.locator(FRAME)).toHaveCount(0);
});

test('a tab of its own opened by no tab of the app says the file is not there', async({page}) => {
  await page.goto(`/?${PDF_TAB_PARAM}=1#0123456789abcdef`);
  await expect(page.locator('[role="alert"]')).toHaveText(GONE, {timeout: 30_000});
});

// * gone elsewhere, nothing closes it any more: it lets go of the file, and back (from the back/forward cache, where a
// * browser keeps one) it is not given it again
test('a tab of its own taken to another page and back shows the file no more', async({page}) => {
  const tab = await openTab(page);
  await tab.goto('about:blank');
  // * the app's tab lets go of it once it sees it elsewhere: it looks every two seconds (newTab.ts)
  await tab.waitForTimeout(3000);
  await tab.goBack();
  await expect(tab.locator('[role="alert"]')).toHaveText(GONE, {timeout: 30_000});
  await expect(tab.locator(FRAME)).toHaveCount(0);
});

// * its opener gone without a word (a browser unloading it to save memory) or letting go of it: nothing would close it
test('a tab of its own its opener no longer watches over shows the file no more', async({page}) => {
  await openPdf(page);
  await page.evaluate(() => {
    const open = window.open;
    window.open = (...args) => (window as any).__tab = open.apply(window, args);
  });
  const tab = await openTabFromMenu(page);
  await page.evaluate(() => (window as any).tgPdfTabsWatched.clear());
  await expect(tab.locator('[role="alert"]')).toHaveText(GONE, {timeout: 30_000});
  await expect(tab.locator(FRAME)).toHaveCount(0);

  // * nor a file on its way to it then (one sent before it was let go of, say) - not even for a moment, till its next look
  // * lets go of it again: a title of the file's is never there
  await tab.evaluate(() => new MutationObserver(() => {
    if(document.title === 'Late.pdf') (window as any).__lateShown = true;
  }).observe(document.head, {childList: true, subtree: true, characterData: true}));
  await page.evaluate(() => {
    const tab: Window = (window as any).__tab;
    const token = tab.location.hash.slice(1);
    const data = new Blob(['%PDF-1.4'], {type: 'application/pdf'});
    tab.postMessage({type: 'pdfTabFile', token, data, title: 'Late.pdf', fileName: 'Late.pdf'}, location.origin);
  });
  await tab.waitForTimeout(500);
  expect(await tab.evaluate(() => !!(window as any).__lateShown)).toBe(false);
  await expect(tab.locator('[role="alert"]')).toHaveText(GONE);
});

// * a sign-out in any tab of the app moves the accounts' places, and every tab of the app starts again: the file goes from
// * a tab of its own too, though the tab that opened it does not tell it (frozen by the browser, say: here kept from
// * starting again). In a context of its own: the sign-out's word takes down the context's worker
test.describe(() => {
  test.use({freshContext: true});

  test('a tab of its own shows the file no more once an account is signed out in any tab of the app', async({page}) => {
    await openPdf(page);
    await page.evaluate(() => {
      const open = window.open;
      window.open = (...args) => (window as any).__tab = open.apply(window, args);
    });
    const tab = await openTabFromMenu(page);
    await page.evaluate(async() => {
      const {default: apiManagerProxy} = await window.e2eImport('/src/lib/apiManagerProxy.ts');
      (apiManagerProxy as any).startAgainWithoutWorker = async() => {};
    });
    await tab.evaluate(async() => {
      const {emitOnMainChannel} = await window.e2eImport('/src/config/broadcastChannel.ts');
      emitOnMainChannel('slotsMoved', {from: 'e2e', test: false});
    });
    await expect(tab.locator('[role="alert"]')).toHaveText(GONE, {timeout: 10_000});
    await expect(tab.locator(FRAME)).toHaveCount(0);

    // * for good: nothing the tab that opened it says after it (late on its way, still watching over it) brings it back
    await tab.evaluate(() => new MutationObserver(() => {
      if(document.title === 'Late.pdf') (window as any).__lateShown = true;
    }).observe(document.head, {childList: true, subtree: true, characterData: true}));
    await page.evaluate(() => {
      const tab: Window = (window as any).__tab;
      const token = tab.location.hash.slice(1);
      const data = new Blob(['%PDF-1.4'], {type: 'application/pdf'});
      tab.postMessage({type: 'pdfTabLoading', token}, location.origin);
      tab.postMessage({type: 'pdfTabFile', token, data, title: 'Late.pdf', fileName: 'Late.pdf'}, location.origin);
    });
    await tab.waitForTimeout(500);
    expect(await tab.evaluate(() => !!(window as any).__lateShown)).toBe(false);
    await expect(tab.locator('[role="alert"]')).toHaveText(GONE);
  });

  // * with the keyboard layer: the keyboard in what goes with the file (its search here) goes to the bar's Close, which stays
  test('a tab of its own whose file goes hands the keyboard to its Close button', async({page}) => {
    const file = await mountPdfRow(page, {a11y: true});
    const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
    const [tab] = await Promise.all([page.waitForEvent('popup'), file.click({modifiers: [modifier]})]);
    await expectDrawn(tab);
    await page.evaluate(async() => {
      const {default: apiManagerProxy} = await window.e2eImport('/src/lib/apiManagerProxy.ts');
      (apiManagerProxy as any).startAgainWithoutWorker = async() => {};
    });
    await tab.locator('header button[aria-label="Search"]').focus();
    await tab.evaluate(async() => {
      const {emitOnMainChannel} = await window.e2eImport('/src/config/broadcastChannel.ts');
      emitOnMainChannel('slotsMoved', {from: 'e2e', test: false});
    });
    await expect(tab.locator('[role="alert"]')).toHaveText(GONE, {timeout: 10_000});
    await expect(tab.locator('header button[aria-label="Close"]')).toBeFocused();
  });

  // * and a lock - anything that starts every tab of the app again: the tab goes at the word of it, itself - before its
  // * page loads again, which the app's tab would know no more for the one it opened (here both kept from starting
  // * again, and the app's tab from closing it)
  test('a tab of its own goes at once when every tab of the app starts again', async({page}) => {
    const tab = await openTab(page);
    const keepFromStartingAgain = async() => {
      const {default: apiManagerProxy} = await window.e2eImport('/src/lib/apiManagerProxy.ts');
      (apiManagerProxy as any).startAgainForSite = () => {};
    };
    await page.evaluate(keepFromStartingAgain);
    await tab.evaluate(keepFromStartingAgain);
    const closed = tab.waitForEvent('close', {timeout: 10_000});
    await page.evaluate(async() => {
      const {emitOnMainChannel} = await window.e2eImport('/src/config/broadcastChannel.ts');
      emitOnMainChannel('reload', undefined);
    });
    await closed;
  });
});

// * the menu's Dark-Mode item says where it goes as the theme is now: once the theme has changed under the open menu (in
// * the app's tabs), and on the menu opened again at once, while it still closes (ButtonMenuToggle shows it as it stood)
test('a tab of its own\'s Dark-Mode item says where it goes whatever changed the theme', async({page}) => {
  const tab = await openTab(page);
  const isNight = () => tab.evaluate(() => document.documentElement.classList.contains('night'));
  const item = tab.locator('.btn-menu.active .btn-menu-item', {hasText: 'Dark Mode'});
  const label = (night: boolean) => night ? 'Disable Dark Mode' : 'Enable Dark Mode';
  const night = await isNight();
  await tab.locator('header .btn-menu-toggle').click();
  await expect(item).toContainText(label(night));

  await tab.evaluate(async() => {
    const {default: themeController} = await window.e2eImport('/src/helpers/themeController.ts');
    const {setAppSettingsSilent} = await window.e2eImport('/src/stores/appSettings.ts');
    setAppSettingsSilent('theme', themeController.getSwitchedThemeName());
    themeController.setTheme();
  });
  await expect.poll(isNight).toBe(!night);
  await expect(item).toContainText(label(!night));
  await item.click();
  await expect.poll(isNight).toBe(night);

  // * (the menu closes with the press, and is opened again before it is gone)
  await tab.locator('header .btn-menu-toggle').click();
  await expect(item).toContainText(label(night));
});

// * the focus in it is the app in use, as a tab of the app's own is: the auto-lock waits for it, till it is closed
// * what the app's tab tells its worker of the tabs of their own being in use (the hold of the auto-lock), in order
async function watchInUse(page: Page) {
  await page.evaluate(async() => {
    const {default: apiManagerProxy} = await window.e2eImport('/src/lib/apiManagerProxy.ts');
    const told: boolean[] = (window as any).__inUse = [];
    const invokeVoid = apiManagerProxy.invokeVoid.bind(apiManagerProxy);
    apiManagerProxy.invokeVoid = (name: string, payload: any, ...rest: any[]) => {
      if(name === 'toggleUninteruptableActivity' && String(payload.activity).startsWith('PdfTab:')) told.push(payload.active);
      return invokeVoid(name, payload, ...rest);
    };
  });
  return () => page.evaluate(() => (window as any).__inUse as boolean[]);
}

test('a tab of its own with the focus holds the auto-lock off, till it closes', async({page}) => {
  await openPdf(page);
  const told = await watchInUse(page);
  await page.evaluate(() => {
    const open = window.open;
    window.open = (...args) => (window as any).__tab = open.apply(window, args);
  });

  const tab = await openTabFromMenu(page);
  await tab.bringToFront();
  await expect.poll(told).toEqual([true]);
  // * the focus gone from the document's frame: the tab's window had its blur as the frame took it, and has none as it
  // * goes - it is told all the same, at the tab's next look (every two seconds). (A headless browser keeps every page
  // * focused: the focus is taken from the tab here by its document's word)
  await viewer(tab).locator('.page').first().click();
  await tab.evaluate(() => document.hasFocus = () => false);
  await expect.poll(told, {timeout: 10_000}).toEqual([true, false]);
  await tab.evaluate(() => delete document.hasFocus);
  await expect.poll(told, {timeout: 10_000}).toEqual([true, false, true]);
  // * the tab hidden (another tab of the browser shown) is not in use, whatever its focus says. (Said by its document
  // * here, and told at its next look: the sandbox's page - this tab's too, by its address - says it is always visible
  // * and swallows visibilitychange, which tells it at once elsewhere: previewUnfreeze)
  const setVisibility = (state: DocumentVisibilityState) => tab.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', {get: () => state, configurable: true});
  }, state);
  await setVisibility('hidden');
  await expect.poll(told, {timeout: 10_000}).toEqual([true, false, true, false]);
  await setVisibility('visible');
  await expect.poll(told, {timeout: 10_000}).toEqual([true, false, true, false, true]);
  // * the app's tab frozen by the browser (a background one, to save power) lets go of the hold, which nothing could let
  // * go of then; the tab's is held again as it resumes. (Said by the page lifecycle's events, here as Chromium says it:
  // * a page the test shows is not frozen)
  await page.evaluate(() => document.dispatchEvent(new Event('freeze')));
  await expect.poll(told).toEqual([true, false, true, false, true, false]);
  await page.evaluate(() => document.dispatchEvent(new Event('resume')));
  await expect.poll(told).toEqual([true, false, true, false, true, false, true]);

  // * the tab's word that lets go of the hold is taken from no window of its own too: the last one, posted as it closes,
  // * comes when its window is gone. (Here from this one's own, at once - not at the next look at the tab)
  await page.evaluate(() => {
    const token = ((window as any).__tab as Window).location.hash.slice(1);
    window.postMessage({type: 'pdfTabInUse', token, inUse: false}, location.origin);
  });
  await expect.poll(told, {timeout: 1000}).toEqual([true, false, true, false, true, false, true, false]);

  await tab.close();
  await page.waitForTimeout(2500); // * (a look at the tab: let go of, it has nothing more to let go of)
  expect(await told()).toEqual([true, false, true, false, true, false, true, false]);
});

// * a file of a message, drawn on the sandbox's page by the app's own wrapper (there is no chat here), its download
// * answered with the PDF story's made-up document: at once, or once the test lets it go (`window.__releaseDownload`)
// * (`broken`: bytes no PDF reader can read, which the viewer fails on)
async function mountPdfRow(page: Page, {downloaded = true, a11y = false, broken = false}: {downloaded?: boolean, a11y?: boolean, broken?: boolean} = {}) {
  await preparePopupSandbox(page, false, {a11y});
  await page.evaluate(async({downloaded, broken, fileName}) => {
    const [
      {default: wrapDocument},
      {default: appDownloadManager},
      {default: deferredPromise},
      {getMiddleware},
      {hotReloadGuard, registerHotReloadGuard},
      {makeSandboxPdf}
    ] = await Promise.all([
      window.e2eImport('/src/components/wrappers/document.ts'),
      window.e2eImport('/src/lib/appDownloadManager.ts'),
      window.e2eImport('/src/helpers/cancellablePromise.ts'),
      window.e2eImport('/src/helpers/middleware.ts'),
      window.e2eImport('/src/lib/solidjs/hotReloadGuardProvider.tsx'),
      window.e2eImport('/src/components/popupSandbox/stories/pdfViewer.ts')
    ]);
    // * (no chat, whose queue a download goes in)
    if(!hotReloadGuard.appImManager) registerHotReloadGuard({appImManager: {} as any});
    const blob: Blob = broken ? new Blob(['%PDF-1.4 no more than that'], {type: 'application/pdf'}) : makeSandboxPdf();
    const download = deferredPromise();
    (window as any).__releaseDownload = () => download.resolve(blob);
    if(downloaded) download.resolve(blob);
    appDownloadManager.downloadMedia = () => download;
    const doc = {_: 'document', id: 'pdf-row', type: 'pdf', file_name: fileName, mime_type: blob.type, size: blob.size, dc_id: 2};
    const row: HTMLElement = await wrapDocument({
      message: {_: 'message', mid: 1, peerId: 1, date: 0, pFlags: {}, media: {_: 'messageMediaDocument', document: doc}} as any,
      middleware: getMiddleware().get(),
      cacheContext: {downloaded: downloaded ? blob.size : 0, url: 'blob:test', type: 'full'} as any,
      managers: {apiFileManager: {isDownloading: async() => false}} as any
    });
    row.classList.add('e2e-pdf-row');
    Object.assign(row.style, {position: 'fixed', top: '100px', left: '100px', width: '300px'});
    document.body.append(row);
  }, {downloaded, broken, fileName: FILE_NAME});

  return page.locator('.e2e-pdf-row .document-ico');
}

test('a PDF pressed with the platform\'s modifier held, or by the middle button, opens in a tab of its own, and a plain press in the app', async({page, browserName}) => {
  const file = await mountPdfRow(page);
  // * Cmd on a Mac, Ctrl elsewhere: as the app tells the platform (WebKit says it is a Mac's)
  const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
  const [tab] = await Promise.all([page.waitForEvent('popup'), file.click({modifiers: [modifier]})]);
  await expectDrawn(tab);
  await expect(tab).toHaveTitle(FILE_NAME);
  await tab.close();

  // * (Safari has no auxclick to tell a middle press by)
  if(browserName !== 'webkit') {
    const [middle] = await Promise.all([page.waitForEvent('popup'), file.click({button: 'middle'})]);
    await expectDrawn(middle);
    await middle.close();
  }

  // * none of them opened the in-app browser; a plain press does, and opens no tab
  await expect(page.locator(FRAME)).toHaveCount(0);
  let tabs = 0;
  page.on('popup', () => ++tabs);
  await file.click();
  await expectDrawn(page);
  expect(tabs).toBe(0);
});

test('a PDF pressed with the platform\'s modifier held opens in the app where the browser blocks the tab', async({page}) => {
  const file = await mountPdfRow(page);
  const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
  await page.evaluate(() => window.open = () => null);
  await file.click({modifiers: [modifier]});
  await expectDrawn(page);
});

// * (in a context of its own: its route and its clock would stay for the worker's next tests)
test.describe(() => {
  test.use({freshContext: true});

  test('a PDF pressed with the platform\'s modifier held opens in the app where its tab does not come up', async({page, browserName}) => {
    const file = await mountPdfRow(page);
    const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
    // * the tab's page fails to load. Chromium puts its error page in its place, another origin's: told at the next look,
    // * and left for the reader to close (it could be a page of theirs). Firefox and WebKit keep the tab's first document,
    // * about:blank, as for a page on its way: told once the time for it to come up is over, and closed
    const errorPage = browserName === 'chromium';
    if(!errorPage) await page.clock.install();
    await page.context().route((url) => url.searchParams.has(PDF_TAB_PARAM), (route) => route.abort());
    const [tab] = await Promise.all([page.waitForEvent('popup'), file.click({modifiers: [modifier]})]);
    if(!errorPage) {
      const closed = tab.waitForEvent('close', {timeout: 10_000});
      await page.clock.fastForward(31_000);
      await closed;
    }

    await expectDrawn(page);
    expect(tab.isClosed()).toBe(!errorPage);
  });
});

test('a PDF pressed with the platform\'s modifier held while it downloads opens in a tab of its own, its download going on', async({page}) => {
  const file = await mountPdfRow(page, {downloaded: false});
  const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
  await file.click(); // * the download starts: the spinner takes the row's place, a press of which cancels it
  const spinner = page.locator('.e2e-pdf-row .preloader-container:not(.manual)');
  await expect(spinner).toBeVisible();
  const [tab] = await Promise.all([page.waitForEvent('popup'), spinner.click({modifiers: [modifier]})]);
  await page.evaluate(() => (window as any).__releaseDownload());
  await expectDrawn(tab);
});

// * with the keyboard layer: the tab's Close taken from the keyboard while the file comes keeps the keyboard as it comes -
// * the document takes it only when nothing else has it
test('a tab of its own keeps the keyboard on its Close button as the file comes', async({page}) => {
  const file = await mountPdfRow(page, {downloaded: false, a11y: true});
  const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
  const [tab] = await Promise.all([page.waitForEvent('popup'), file.click({modifiers: [modifier]})]);
  const close = tab.locator('header button[aria-label="Close"]');
  await close.focus();
  await page.evaluate(() => (window as any).__releaseDownload());
  await expectDrawn(tab);
  await expect(close).toBeFocused();
});

// * with the keyboard layer: the tab's Search taken from the keyboard while the document loads goes if it fails, and the
// * keyboard with it to what can still be done with the file, its Download
test('a tab of its own whose document fails hands the keyboard from its Search to its Download', async({page}) => {
  const file = await mountPdfRow(page, {a11y: true, broken: true});
  const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
  const [tab] = await Promise.all([page.waitForEvent('popup'), file.click({modifiers: [modifier]})]);
  // * the keyboard on Search the moment it is there: the document fails in a moment
  await tab.evaluate(() => {
    const focusSearch = () => {
      const search = document.querySelector<HTMLElement>('header button[aria-label="Search"]');
      if(!search) return false;
      search.focus();
      (window as any).__searchFocused = document.activeElement === search;
      return true;
    };
    if(focusSearch()) return;
    const observer = new MutationObserver(() => focusSearch() && observer.disconnect());
    observer.observe(document.documentElement, {childList: true, subtree: true});
  });
  const search = tab.locator('header button[aria-label="Search"]');
  await expect(tab.locator('main [role="alert"], main button', {hasText: 'Download'}).first()).toBeVisible({timeout: 30_000});
  expect(await tab.evaluate(() => (window as any).__searchFocused)).toBe(true);
  await expect(search).toHaveCount(0);
  await expect(tab.locator('main button', {hasText: 'Download'})).toBeFocused();
});

// * on a touch-capable device a press of the row is its mousedown, which the spinner and the row take too: the press for
// * a tab of its own is taken first, and the download it is for goes on (not cancelled by the spinner's own press)
test.describe(() => {
  test.use({freshContext: true, hasTouch: true});

  test('a PDF pressed with the platform\'s modifier held while it downloads opens in a tab of its own on a touch-capable device too', async({page}) => {
    const file = await mountPdfRow(page, {downloaded: false});
    const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
    expect(await page.evaluate(async() => (await window.e2eImport('/src/helpers/dom/clickEvent.ts')).CLICK_EVENT_NAME)).toBe('mousedown');
    await file.click();
    const spinner = page.locator('.e2e-pdf-row .preloader-container:not(.manual)');
    await expect(spinner).toBeVisible();
    const [tab] = await Promise.all([page.waitForEvent('popup'), spinner.click({modifiers: [modifier]})]);
    await expect(spinner).toBeVisible(); // * (its download goes on)
    await page.evaluate(() => (window as any).__releaseDownload());
    await expectDrawn(tab);
  });

  // * and the press asked for it, though the modifier is let go of before the button
  test('a PDF pressed with the platform\'s modifier, let go of before the button, opens in a tab of its own on a touch-capable device', async({page}) => {
    const file = await mountPdfRow(page);
    const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
    const box = await file.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.down(modifier);
    await page.mouse.down();
    await page.keyboard.up(modifier);
    const [tab] = await Promise.all([page.waitForEvent('popup'), page.mouse.up()]);
    await expectDrawn(tab);
  });

  // * with the keyboard layer: a press of the pointer for one, released off the row (no click of its own here), leaves the
  // * keyboard's press of the file's button after it a plain one - the file opens in the app
  test('a PDF\'s button pressed from the keyboard after a press for a tab of its own released off the row opens it in the app', async({page}) => {
    const file = await mountPdfRow(page, {a11y: true});
    const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
    let tabs = 0;
    page.on('popup', () => ++tabs);
    const box = await file.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.keyboard.down(modifier);
    await page.mouse.down();
    await page.mouse.move(x + 500, y + 300, {steps: 6});
    await page.mouse.up();
    await page.keyboard.up(modifier);

    await file.focus();
    await page.keyboard.press('Enter');
    await expectDrawn(page);
    expect(tabs).toBe(0);
  });

  // * its press is its mousedown there, but a tab opens with the click it makes: a drag that begins on it opens none
  test('a PDF dragged with the platform\'s modifier held opens no tab of its own on a touch-capable device', async({page}) => {
    const file = await mountPdfRow(page);
    const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
    let tabs = 0;
    page.on('popup', () => ++tabs);
    const box = await file.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.keyboard.down(modifier);
    await page.mouse.down();
    await page.mouse.move(x + 60, y, {steps: 6});
    await page.mouse.up();
    await page.keyboard.up(modifier);
    await page.waitForTimeout(1000);
    expect(tabs).toBe(0);
  });
});

// * the focus on a tab of its own whose file is still on its way is the app in use too: a download may take longer than
// * the auto-lock's time
test('a tab of its own waiting for its file with the focus holds the auto-lock off', async({page}) => {
  const file = await mountPdfRow(page, {downloaded: false});
  const told = await watchInUse(page);
  const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
  const [tab] = await Promise.all([page.waitForEvent('popup'), file.click({modifiers: [modifier]})]);
  await tab.bringToFront();
  await expect.poll(told).toEqual([true]);
  await page.evaluate(() => (window as any).__releaseDownload());
  await expectDrawn(tab);
  expect(await told()).toEqual([true]);
  await tab.close();
  await expect.poll(told, {timeout: 10_000}).toEqual([true, false]);
});

// * the document failing under its open menu (opened while it loaded): the menu goes, with the zoom it could do nothing
// * with any more - and opened again at once, while it still closes, it is made anew without it (ButtonMenuToggle shows
// * a closing menu again as it stood only while its items are the same)
test('a tab of its own whose document fails closes its open menu', async({page}) => {
  const file = await mountPdfRow(page, {broken: true});
  const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
  const [tab] = await Promise.all([page.waitForEvent('popup'), file.click({modifiers: [modifier]})]);
  // * the menu opened the moment it is there (the document fails in a moment), and again the moment it closes
  await tab.evaluate(() => {
    const w = window as any;
    const clickToggle = () => {
      const toggle = document.querySelector<HTMLElement>('header .btn-menu-toggle');
      toggle?.click();
      return !!toggle;
    };
    const observer = new MutationObserver(() => {
      const open = !!document.querySelector('.btn-menu.active');
      if(document.querySelector('.btn-menu.active [class*="ScaleMenu"]')) w.__zoomShown = true;
      if(!w.__menuOpened) {
        if(clickToggle()) w.__menuOpened = true;
      } else if(w.__zoomShown && !open && !w.__reopened) {
        w.__reopened = true;
        clickToggle();
      }
    });
    observer.observe(document.documentElement, {childList: true, subtree: true, attributes: true, attributeFilter: ['class']});
  });
  await expect(tab.locator('main button', {hasText: 'Download'})).toBeVisible({timeout: 30_000});
  await expect(tab.locator('.btn-menu.active')).toBeVisible();
  await expect(tab.locator('.btn-menu.active [class*="ScaleMenu"]')).toHaveCount(0);
  expect(await tab.evaluate(() => [!!(window as any).__zoomShown, !!(window as any).__reopened])).toEqual([true, true]);
});

// * closed with the focus on its file, a tab of its own lets go of the hold itself, as it goes - not at the next look of
// * the app's tab at it, whose timers a background tab's put off (here they never come)
test('a tab of its own closed with the focus lets go of the auto-lock\'s hold as it goes', async({page}) => {
  await openPdf(page);
  const told = await watchInUse(page);
  await page.evaluate(() => window.setInterval = (() => 0) as any);
  const tab = await openTabFromMenu(page);
  await tab.bringToFront();
  await expect.poll(told).toEqual([true]);
  await tab.close();
  await expect.poll(told, {timeout: 5000}).toEqual([true, false]);
});

// * the in-app browser's menu of a PDF that fails while it is open goes, with what the document could do no more (its
// * zoom, its tab of its own): made anew at the next open
test('a PDF that fails in the in-app browser closes its page\'s open menu', async({page}) => {
  const file = await mountPdfRow(page, {broken: true});
  await page.evaluate(() => {
    const w = window as any;
    const observer = new MutationObserver(() => {
      if(document.querySelector('.btn-menu.active [class*="ScaleMenu"]')) w.__zoomShown = true;
      const more = document.querySelector<HTMLElement>('[class*="BrowserHeaderTab"][class*="active"] [class*="BrowserHeaderTabMore"]');
      if(more && !w.__menuOpened) {
        w.__menuOpened = true;
        more.click();
      }
    });
    observer.observe(document.documentElement, {childList: true, subtree: true, attributes: true, attributeFilter: ['class']});
  });
  await file.click();
  await expect(page.locator('.btn-primary', {hasText: 'Download'})).toBeVisible({timeout: 30_000});
  await expect(page.locator('.btn-menu.active')).toHaveCount(0);
  expect(await page.evaluate(() => !!(window as any).__zoomShown)).toBe(true);
});

// * the in-app browser's menu of a PDF opened while its first page is drawn stays open as it is drawn: only a failure
// * closes it
test('a PDF\'s menu in the in-app browser stays open as its document comes in', async({page}) => {
  const file = await mountPdfRow(page);
  await page.evaluate(() => {
    const w = window as any;
    const observer = new MutationObserver(() => {
      const more = document.querySelector<HTMLElement>('[class*="BrowserHeaderTab"][class*="active"] [class*="BrowserHeaderTabMore"]');
      if(more && !w.__menuOpened) {
        w.__menuOpened = true;
        more.click();
      }
    });
    observer.observe(document.documentElement, {childList: true, subtree: true, attributes: true, attributeFilter: ['class']});
  });
  await file.click();
  await expectDrawn(page);
  await page.waitForTimeout(500);
  await expect(page.locator('.btn-menu.active')).toBeVisible();
});
