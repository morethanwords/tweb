import {expect, FrameLocator, Page} from '@playwright/test';
import {test} from './workerContext';
import {countPaintedPixels, openStory, preparePopupSandbox} from './popupSandbox.helpers';
import {PDF_TAB_PARAM} from '../src/config/pdfTabPage';

const FILE_NAME = 'Sandbox.pdf';
const FRAME = `iframe[title="${FILE_NAME}"]`;

const viewer = (page: Page): FrameLocator => page.frameLocator(FRAME).frameLocator('iframe');

const startShown = (page: Page) => viewer(page).locator('#viewerContainer').evaluate((container) => {
  return container.scrollTop === 0 && (container.querySelector('.page') as HTMLElement).offsetTop >= 16;
});

const expectDrawn = (page: Page) => expect(page.locator(FRAME)).not.toHaveClass(/hidden/, {timeout: 30_000});

async function openPdf(page: Page) {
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

  const icon = viewer(page).locator('.annotationLayer .textAnnotation img');
  await expect.poll(() => icon.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);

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

  await page.keyboard.type('document, page 2');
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
  await page.waitForTimeout(1500);
  expect(await scrollTop()).toBe(before);
});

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
  const [watched, made] = await tab.evaluate(() => [(window as any).__workersWatched, (window as any).__workersMade ?? []]);
  expect(watched).toBe(true);
  expect((made as string[]).filter((url) => /worker/i.test(url) && !url.startsWith('blob:'))).toEqual([]);
  expect(await tab.evaluate(() => window.opener)).toBeNull();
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

  const isNight = (page: Page) => page.evaluate(() => document.documentElement.classList.contains('night'));
  const [tabNight, appNight] = [await isNight(tab), await isNight(page)];
  const readBootTheme = () => tab.evaluate(async() => {
    return localStorage.getItem((await window.e2eImport('/src/helpers/bootTheme.ts')).BOOT_THEME_KEY);
  });
  const bootTheme = await readBootTheme();
  expect(bootTheme).not.toBeNull();
  await tab.locator('header .btn-menu-toggle').click();
  await expect(tab.locator('.btn-menu.active > .btn-menu-item[class*="ScaleMenu"]')).toBeVisible();
  await tab.locator('.btn-menu.active .btn-menu-item', {hasText: tabNight ? 'Disable Dark Mode' : 'Enable Dark Mode'}).click();
  await expect.poll(() => isNight(tab)).toBe(!tabNight);
  expect(await isNight(page)).toBe(appNight);
  expect(await readBootTheme()).toBe(bootTheme);

  // Firefox can close the tab before Playwright's click resolves, so use the close event as the result.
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

  for(let i = 0; i < 2; ++i) {
    if(i) await viewer(tab).locator('.annotationLayer a[href^="https://telegram.org"]').click();
    await expect(tab.locator('.popup-masked-url')).toBeVisible();
    await tab.locator('.popup-masked-url').getByRole('button', {name: 'Cancel'}).click();
    await expect(tab.locator('.popup-masked-url')).toHaveCount(0);
    await expect.poll(() => tab.evaluate(() => history.state)).toBeNull();
  }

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

  const tab = await openTabFromMenu(page);
  const tabClosed = tab.waitForEvent('close');
  await page.goto('about:blank');
  await tabClosed;
});

const GONE = 'This file is no longer open here. Open it again from its chat in Telegram.';

test.describe(() => {
  // Use a fresh context because a context route would survive into the next test on this worker.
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
    await page.waitForTimeout(2500);

    release();
    const tab = await popup;
    await expectDrawn(tab);
    expect(await tab.evaluate(() => window.opener)).toBeNull();
  });
});

test('a tab of its own takes nothing of the app\'s tab\'s session storage, and sends its worker nothing', async({page}) => {
  await openPdf(page);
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

  const isNight = () => tab.evaluate(() => document.documentElement.classList.contains('night'));
  const night = await isNight();
  await tab.locator('header .btn-menu-toggle').click();
  await tab.locator('.btn-menu.active .btn-menu-item', {hasText: 'Dark Mode'}).click();
  await expect.poll(isNight).toBe(!night);
  expect(await tab.evaluate(() => (window as any).__sent)).toEqual([]);
});

test('a tab of its own comes up with its file though the app\'s tab\'s timers are put off', async({page}) => {
  await openPdf(page);
  await page.evaluate(() => window.setInterval = (() => 0) as any);
  await openTabFromMenu(page);
});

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

test('a tab of its own taken to another page and back shows the file no more', async({page}) => {
  const tab = await openTab(page);
  await tab.goto('about:blank');
  await tab.waitForTimeout(3000);
  await tab.goBack();
  await expect(tab.locator('[role="alert"]')).toHaveText(GONE, {timeout: 30_000});
  await expect(tab.locator(FRAME)).toHaveCount(0);
});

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

  await tab.locator('header .btn-menu-toggle').click();
  await expect(item).toContainText(label(night));
});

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
  await page.evaluate(() => document.dispatchEvent(new Event('freeze')));
  await expect.poll(told).toEqual([true, false, true, false, true, false]);
  await page.evaluate(() => document.dispatchEvent(new Event('resume')));
  await expect.poll(told).toEqual([true, false, true, false, true, false, true]);

  await page.evaluate(() => {
    const token = ((window as any).__tab as Window).location.hash.slice(1);
    window.postMessage({type: 'pdfTabInUse', token, inUse: false}, location.origin);
  });
  await expect.poll(told, {timeout: 1000}).toEqual([true, false, true, false, true, false, true, false]);

  await tab.close();
  await page.waitForTimeout(2500); // * (a look at the tab: let go of, it has nothing more to let go of)
  expect(await told()).toEqual([true, false, true, false, true, false, true, false]);
});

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

test.describe(() => {
  test.use({freshContext: true});

  test('a PDF pressed with the platform\'s modifier held opens in the app where its tab does not come up', async({page, browserName}) => {
    const file = await mountPdfRow(page);
    const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
    // Chromium commits an error document on abort. Firefox and WebKit keep about:blank until the app's timeout.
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
  await file.click();
  const spinner = page.locator('.e2e-pdf-row .preloader-container:not(.manual)');
  await expect(spinner).toBeVisible();
  const [tab] = await Promise.all([page.waitForEvent('popup'), spinner.click({modifiers: [modifier]})]);
  await page.evaluate(() => (window as any).__releaseDownload());
  await expectDrawn(tab);
});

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

test('a tab of its own whose document fails hands the keyboard from its Search to its Download', async({page}) => {
  const file = await mountPdfRow(page, {a11y: true, broken: true});
  const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
  const [tab] = await Promise.all([page.waitForEvent('popup'), file.click({modifiers: [modifier]})]);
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
    await expect(spinner).toBeVisible();
    await page.evaluate(() => (window as any).__releaseDownload());
    await expectDrawn(tab);
  });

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

test('a tab of its own whose document fails closes its open menu', async({page}) => {
  const file = await mountPdfRow(page, {broken: true});
  const modifier = await page.evaluate(async() => (await window.e2eImport('/src/environment/userAgent.ts')).IS_APPLE ? 'Meta' : 'Control');
  const [tab] = await Promise.all([page.waitForEvent('popup'), file.click({modifiers: [modifier]})]);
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
