import {devices, expect, type Page} from '@playwright/test';
import type {ContactBirthdaysState, MyPromoData} from '@appManagers/appPromoManager';
import {oneDayInSeconds as DAY, oneHourInSeconds as HOUR} from '../src/lib/constants';
import {test} from './workerContext';
import {closeStory, openMediaEditor, openStarsReceipt, openStory, popupSettled, preparePopupSandbox, setServerTimeOffset, trackBrowserErrors} from './popupSandbox.helpers';

declare global {
  interface Window {
    answerChartDay: () => void;
    couldGoBack: boolean;
  }
}

test.describe('auth password', () => {
  for(const dir of ['ltr', 'rtl'] as const) {
    test(`the password card leads back to the number (${dir})`, async({page}) => {
      await preparePopupSandbox(page, false, {a11y: true});
      await page.evaluate((dir) => window.popupSandbox.setDirection(dir), dir);
      expect(await openStory(page, 'auth/password')).toBeNull();

      const pages = page.locator('#auth-pages');
      const password = pages.locator('.input-field-input[type="password"]');
      await expect(password).toBeVisible();

      const back = pages.getByRole('button', {name: 'Cancel', exact: true});
      await expect(back).toBeVisible();
      await back.focus();
      await page.keyboard.press('Enter');

      await expect(pages.locator('.input-field-phone')).toBeVisible();
      await expect(password).toHaveCount(0);
    });

    test(`a recovery asked for before Cancel does not take the number's place (${dir})`, async({page}) => {
      await preparePopupSandbox(page, false, {a11y: true});
      await page.evaluate((dir) => window.popupSandbox.setDirection(dir), dir);
      expect(await openStory(page, 'auth/password')).toBeNull();

      const pages = page.locator('#auth-pages');
      await expect(pages.locator('.input-field-input[type="password"]')).toBeVisible();
      await pages.locator('a', {hasText: /forgot/i}).click();
      await pages.getByRole('button', {name: 'Cancel', exact: true}).click();
      const phone = pages.locator('.input-field-phone');
      await expect(phone).toBeVisible();

      await page.waitForTimeout(1500);
      await expect(phone).toBeVisible();
      await expect(pages.getByText('jo**@gm***.com')).toHaveCount(0);
    });
  }
});

test.describe('history flood', () => {
  test('the app keeps changing its address after a frame filled the tab\'s history', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'the history is the 50 entries Chromium keeps, and the queue is the Navigation API\'s');
    await preparePopupSandbox(page, false);
    await page.evaluate(async() => {
      const {default: appNavigationController} = await window.e2eImport('/src/components/appNavigationController.ts');
      const item = {type: 'popup' as const, onPop: (): void => {}};
      appNavigationController.pushItem(item);
      await new Promise((resolve) => setTimeout(resolve, 300));

      const frame = document.createElement('iframe');
      frame.srcdoc = '<p>A page of its own</p>';
      const loaded = new Promise((resolve) => frame.onload = resolve);
      document.body.append(frame);
      await loaded;
      for(let level = 1; level <= 60; ++level) frame.contentWindow!.history.pushState({level}, '');
      for(let tries = 0; tries < 40 && navigation.canGoBack; ++tries) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      window.couldGoBack = navigation.canGoBack;
      appNavigationController.removeItem(item);
      appNavigationController.overrideHash('after-the-frame');
    });

    expect(await page.evaluate(() => window.couldGoBack)).toBe(false);
    await expect.poll(() => page.evaluate(() => location.hash), {timeout: 3000}).toBe('#after-the-frame');
  });
});

test.describe('server time', () => {
  const OFFSET = 2 * HOUR;

  async function openSandboxWithServerAhead(page: Page, offset = OFFSET, managersAnswer = true) {
    await preparePopupSandbox(page);
    if(managersAnswer) {
      await page.evaluate(async(offset) => {
        const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
        getMockManagers().override({apiManager: {getServerTimeOffset: () => offset}});
      }, offset);
    }
    await setServerTimeOffset(page, offset);
  }

  async function openSubscription(page: Page) {
    return (await openStarsReceipt(page, 'transaction/subscription-minute')).locator('table');
  }

  test('a boost whose cooldown the server\'s clock is past can be moved', async({page}) => {
    await openSandboxWithServerAhead(page);
    await page.evaluate(async(hour) => {
      const {myBoosts} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
      myBoosts.my_boosts[0].cooldown_until_date = Math.floor(Date.now() / 1000) + hour;
    }, HOUR);
    expect(await openStory(page, 'reassignBoost')).toBeNull();

    const popup = page.locator('.popup.active');
    await expect(popup.locator('.row, .chatlist-chat').first()).toBeVisible();
    await expect(popup).toContainText('boost expires on');
    await expect(popup).not.toContainText('available in');
    await expect(popup.locator('.is-unavailable')).toHaveCount(0);
  });

  test('a login email whose reset date the server\'s clock is past is reset', async({page}) => {
    await openSandboxWithServerAhead(page);
    expect(await openStory(page, 'auth/codeEmailResetPending')).toBeNull();

    await expect.poll(() => page.evaluate(() => window.popupSandbox.calls()
    .some((call) => call.manager === 'appAccountManager' && call.method === 'resetLoginEmail'))).toBe(true);
    await expect(page.locator('body')).not.toContainText('Email will be reset in');
  });

  test('a Stars subscription whose end the server\'s clock is past reads as expired', async({page}) => {
    await openSandboxWithServerAhead(page, 2 * DAY);
    const receipt = await openSubscription(page);
    await expect(receipt).toContainText('Expired');
    await expect(receipt).not.toContainText('Renews');
  });

  test('fixtures put in over an account whose clock is off are by the device\'s clock, as they are dated', async({page}) => {
    await openSandboxWithServerAhead(page, 2 * DAY, false);
    const receipt = await openSubscription(page);
    await expect(receipt).toContainText('Renews');
    await expect(receipt).not.toContainText('Expired');
  });
});

test.describe('translate no copy', () => {
  const TRANSLATION = 'Переведённый текст';

  function copySelection(page: Page) {
    return page.evaluate(() => {
      let went = false;
      const onCopy = (e: ClipboardEvent) => went = !e.defaultPrevented;
      window.addEventListener('copy', onCopy, {once: true});
      document.execCommand('copy');
      window.removeEventListener('copy', onCopy);
      return went;
    });
  }

  async function readCopying(page: Page) {
    const popup = page.locator('.popup.active');
    await expect(popup).toContainText(TRANSLATION);
    await popupSettled(page, '.popup.active');

    const texts = popup.locator('[class*="_richTextScrollableContent_"]');
    await expect(texts).toHaveCount(2);
    const copied: boolean[] = [];
    for(const text of await texts.all()) {
      await text.click({clickCount: 3});
      copied.push(await copySelection(page));
    }

    await texts.first().click();
    await page.keyboard.press('ControlOrMeta+A');
    expect(await page.evaluate(() => getSelection()!.toString()), 'Select All did not take the popup\'s text in').toContain(TRANSLATION);
    copied.push(await copySelection(page));

    return {
      copyButtons: await popup.locator('[class*="_copyButton_"]').count(),
      copied
    };
  }

  test('a translation offers its text to be copied, and of a message that forbids copying it does not', async({page}) => {
    await preparePopupSandbox(page, false);

    expect(await openStory(page, 'translate')).toBeNull();
    const free = await readCopying(page);
    expect(free.copyButtons, 'the copy button is gone from a message that can be copied').toBe(1);
    expect(free.copied, 'a text of a message that can be copied could not be copied').toEqual([true, true, true]);
    expect(await closeStory(page, {})).toBe(true);

    expect(await openStory(page, 'translate/noForwards')).toBeNull();
    const kept = await readCopying(page);
    expect(kept.copyButtons, 'the translation of a protected message can be copied by its button').toBe(0);
    expect(kept.copied, 'a text of a protected message could be copied').toEqual([false, false, false]);
    await expect(page.getByText('Copying is restricted in this chat.'), 'nothing said why the copy was refused').toBeVisible();
  });
});

test.describe('the way to the app from the sign-in page', () => {
  // * the emulation leaves the platform of the machine it runs on, and an iPhone is known by it
  const beIPhone = () => Object.defineProperty(Navigator.prototype, 'platform', {get: () => 'iPhone'});
  const IPHONE = devices['iPhone 15'];
  const expectNoBanner = async(page: Page) => {
    await expect(page.locator('#auth-pages').getByRole('heading', {level: 1})).toBeVisible({timeout: 30_000});
    await page.waitForTimeout(1000);
    await expect(page.getByRole('link', {name: 'Install'})).toHaveCount(0);
  };

  for(const [name, device, store] of [
    ['an Android phone', devices['Pixel 7'], 'https://telegram.org/dl/android'],
    ['Chrome on an iPhone', {...IPHONE, userAgent: IPHONE.userAgent.replace(/Version\/\S+/, 'CriOS/131.0.0.0')}, 'https://telegram.org/dl/ios']
  ] as const) {
    test(`${name} is led to its store until the banner is closed`, async({browser, baseURL}) => {
      const context = await browser.newContext({...device, baseURL});
      const isAndroid = name === 'an Android phone';
      if(!isAndroid) await context.addInitScript(beIPhone);

      const page = await context.newPage();
      const pages = page.locator('#auth-pages');
      const install = pages.getByRole('link', {name: 'Install'});

      await page.goto('/');
      await expect(pages.getByRole('heading', {level: 1})).toBeVisible({timeout: 30_000});
      await expect(install).toHaveAttribute('href', store);
      await expect(pages.getByRole('link', {name: 'APK'})).toHaveCount(isAndroid ? 1 : 0);

      // * what is under it starts where it ends
      const banner = (await pages.locator('.row').boundingBox())!;
      const scrollable = (await pages.locator('.scrollable').first().boundingBox())!;
      expect(banner.y).toBe(0);
      expect(scrollable.y).toBe(banner.height);
      expect(scrollable.y + scrollable.height).toBe(page.viewportSize()!.height);

      await pages.getByRole('button', {name: 'Close'}).tap();
      await expect(install).toHaveCount(0);

      await page.reload();
      await expectNoBanner(page);
      await context.close();
    });
  }

  test('Safari on an iPhone shows its own banner instead', async({browser, baseURL}) => {
    const context = await browser.newContext({...IPHONE, baseURL});
    await context.addInitScript(beIPhone);
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.locator('meta[name="apple-itunes-app"]')).toHaveAttribute('content', 'app-id=686449807');
    await expectNoBanner(page);
    await context.close();
  });

  test('a computer is not', async({browser, baseURL}) => {
    const context = await browser.newContext({baseURL});
    const page = await context.newPage();
    await page.goto('/');
    await expectNoBanner(page);
    await context.close();
  });
});

test.describe('unsupported browser', () => {
  test('a browser without a feature the app needs gets the page instead of the app, and may open it anyway', async({browser, baseURL}) => {
    const context = await browser.newContext({baseURL});
    // * `@property` came to Firefox in 128
    await context.addInitScript(() => (CSS as any).registerProperty = undefined);
    const page = await context.newPage();
    const {pageErrors} = trackBrowserErrors(page);

    await page.goto('/?popups=1');
    const notice = page.locator('#unsupported-browser');
    await expect(notice.getByRole('heading', {name: 'This browser is not supported'})).toBeVisible();
    await expect(notice.getByRole('link', {name: 'Get the Telegram app'})).toHaveAttribute('href', 'https://telegram.org/apps');

    await page.waitForLoadState('load');
    expect(await page.evaluate(() => ({
      app: typeof(window.popupSandbox),
      rest: !!document.getElementById('page-chats'),
      zoomLocked: document.querySelector('meta[name="viewport"]')!.getAttribute('content')!.includes('user-scalable=no')
    }))).toEqual({app: 'undefined', rest: false, zoomLocked: false});

    const openAnyway = notice.getByRole('button', {name: 'Open anyway'});
    await openAnyway.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !!window.popupSandbox);
    await page.evaluate(() => window.popupSandbox.ready());
    await expect(notice).toHaveCount(0);
    expect(pageErrors).toEqual([]);

    // * the choice outlives a reload. The sandbox goes on importing after it is ready, and Firefox reports the imports a
    // * reload cuts short as errors, with or without this page: they are not looked at after it
    await page.reload();
    await page.waitForFunction(() => !!window.popupSandbox);
    await expect(notice).toHaveCount(0);
    await context.close();
  });

  test('a browser that cannot start the app at all is not offered to open it', async({browser, baseURL}) => {
    const context = await browser.newContext({baseURL});
    // * no module workers (Firefox before 114), and nothing else missing: the options' `type` is never read
    await context.addInitScript(() => (window as any).Worker = function() {});
    const page = await context.newPage();
    await page.goto('/?popups=1');
    const notice = page.locator('#unsupported-browser');
    await expect(notice.getByRole('heading', {name: 'This browser is not supported'})).toBeVisible();
    await expect(notice.getByRole('button')).toHaveCount(0);
    await context.close();
  });

  test('a browser that blocks site data is told to allow it instead of a blank page', async({browser, baseURL}) => {
    const context = await browser.newContext({baseURL});
    await context.addInitScript(() => Object.defineProperty(window, 'localStorage', {get() {
      throw new DOMException('Access is denied for this document.', 'SecurityError');
    }}));
    const page = await context.newPage();
    const {pageErrors} = trackBrowserErrors(page);
    await page.goto('/?popups=1');
    const notice = page.locator('#unsupported-browser');
    await expect(notice.getByRole('heading', {name: 'Site data is blocked'})).toBeVisible();
    await expect(notice.getByRole('link', {name: 'Get the Telegram app'})).toBeVisible();
    await expect(notice.getByRole('button')).toHaveCount(0);
    await page.waitForLoadState('load');
    expect(await page.evaluate(() => typeof(window.popupSandbox))).toBe('undefined');
    expect(pageErrors).toEqual([]);
    await context.close();
  });

  test('with scripts turned off the page says the app needs them', async({browser, baseURL}) => {
    const context = await browser.newContext({baseURL, javaScriptEnabled: false});
    const page = await context.newPage();
    await page.goto('/');
    const notice = page.locator('#unsupported-browser');
    await expect(notice.getByRole('heading', {name: 'JavaScript is turned off'})).toBeVisible();
    await expect(notice.getByRole('link', {name: 'Get the Telegram app'})).toBeVisible();
    await context.close();
  });
});

test.describe('reported fixes', () => {
  const MARKUP_TITLE = '<img src=x onerror="window.copiedMarkupRan = true">';

  for(const dir of ['ltr', 'rtl'] as const) {
    test(`a reply to a story keeps its subtitle (${dir})`, async({page}) => {
      await preparePopupSandbox(page, false);
      await page.evaluate(async(dir) => {
        window.popupSandbox.setDirection(dir);
        const {default: wrapReply} = await window.e2eImport('/src/components/wrappers/reply.ts');
        const {container, fillPromise} = wrapReply({
          title: 'Story author',
          storyItem: {
            _: 'storyItem',
            pFlags: {},
            id: 1,
            date: 1,
            expire_date: 2,
            media: {_: 'messageMediaUnsupported'}
          }
        });
        document.body.append(container);
        await fillPromise;
      }, dir);
      await expect(page.locator('.reply-title')).toHaveText('Story author');
      await expect(page.locator('.reply-subtitle')).toBeVisible();
      await expect(page.locator('.reply-subtitle')).toHaveText('Story');
    });
  }

  test('returning to the tab on a new day expires yesterday\'s birthday suggestion', async({page}) => {
    await preparePopupSandbox(page, false);
    const today = new Date(2026, 9, 25, 12);
    await page.clock.install({time: today});
    await page.evaluate(async() => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      const {CONTACT_USER_ID} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
      const firstDay = new Date().toDateString();
      getMockManagers().override({appPromoManager: {
        getPromoData: (): MyPromoData => ({pendingSuggestions: [], dismissedSuggestions: []}),
        getContactBirthdays: (): ContactBirthdaysState => {
          const today: ContactBirthdaysState['today'] = new Date().toDateString() === firstDay ? [{
            peerId: CONTACT_USER_ID.toPeerId(),
            birthday: {_: 'birthday', day: 25, month: 10}
          }] : [];
          return {contacts: today, today, yesterday: [], tomorrow: []};
        }
      }});
      const {default: createBirthdaySuggestions} = await window.e2eImport('/src/components/sidebarLeft/birthdaySuggestions.tsx');
      const {wrapSolidComponent} = await window.e2eImport('/src/helpers/solid/wrapSolidComponent.ts');
      const {getMiddleware} = await window.e2eImport('/src/helpers/middleware.ts');
      wrapSolidComponent(() => {
        (window as any).birthdaySuggestionsTest = createBirthdaySuggestions();
        return document.createElement('div');
      }, getMiddleware().get());
    });
    await expect.poll(() => page.evaluate(() => (window as any).birthdaySuggestionsTest.contacts.available())).toBe(true);

    await page.clock.setSystemTime(new Date(2026, 9, 26, 12));
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(() => page.evaluate(() => (window as any).birthdaySuggestionsTest.contacts.available())).toBe(false);
    expect(await page.evaluate(() => window.popupSandbox.calls().filter(({manager, method, args}) => (
      manager === 'appPromoManager' && method === 'getContactBirthdays' && args[0] === true
    )).length)).toBe(1);
  });

  for(const trapped of [false, true]) test(`a copy the clipboard API refuses puts its HTML on the clipboard without rendering it${trapped ? ' (in a focus trap)' : ''}`, async({page, browserName}) => {
    await preparePopupSandbox(page, false, {a11y: trapped});
    if(browserName === 'chromium') {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    }

    const html = `<b>Copied</b> text${MARKUP_TITLE}`;
    const copied = await page.evaluate(async({html, trapped}) => {
      const {copyTextToClipboard} = await window.e2eImport('/src/helpers/clipboard.ts');
      const {default: createFocusTrap} = await window.e2eImport('/src/helpers/dom/focusTrap.ts');
      const dialog = document.createElement('div');
      dialog.append(document.createElement('button'));
      document.body.append(dialog);
      const trap = createFocusTrap(dialog);
      if(trapped) trap.activate();
      // as a browser without ClipboardItem writing, or one the site may not write the clipboard in
      Object.defineProperty(navigator.clipboard, 'write', {
        configurable: true,
        value: () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'))
      });

      const added: string[] = [];
      const observer = new MutationObserver((records) => {
        records.forEach(({addedNodes}) => addedNodes.forEach((node) => added.push(node.nodeName)));
      });
      const copies: {text: string, html: string}[] = [];
      const onCopy = (e: ClipboardEvent) => copies.push({
        text: e.clipboardData!.getData('text/plain'),
        html: e.clipboardData!.getData('text/html')
      });
      observer.observe(document.body, {childList: true, subtree: true});
      document.addEventListener('copy', onCopy);
      let focusedBack: boolean;
      try {
        await copyTextToClipboard('Copied text', html);
        focusedBack = document.activeElement === dialog.firstElementChild;
      } finally {
        observer.disconnect();
        document.removeEventListener('copy', onCopy);
        trap.deactivate(false);
        dialog.remove();
      }

      return {added, copies, focusedBack};
    }, {html, trapped});

    expect(copied.added).toEqual(['TEXTAREA']);
    expect(copied.copies).toEqual([{text: 'Copied text', html}]);
    if(trapped) expect(copied.focusedBack).toBe(true);
    expect(await page.evaluate(() => (window as any).copiedMarkupRan)).toBeUndefined();

    if(browserName === 'chromium') {
      const clipboard = await page.evaluate(async() => {
        const [item] = await navigator.clipboard.read();
        return {
          text: await (await item.getType('text/plain')).text(),
          html: await (await item.getType('text/html')).text()
        };
      });
      expect(clipboard.text).toBe('Copied text');
      expect(clipboard.html).toContain('<b>Copied</b> text');
    }
  });

  test('a media editor text layer outlines its text as text', async({page}) => {
    test.setTimeout(120_000);
    const editor = await openMediaEditor(page);
    await editor.getByRole('tab', {name: 'Text', exact: true}).click();
    // the surface lies under the canvas, which takes the pointer in Firefox: the keyboard reaches it
    await editor.getByRole('button', {name: 'Add text layer', exact: true}).press('Enter');
    const outlined = editor.getByRole('button', {name: 'Outlined text', exact: true});
    await outlined.press('Enter');
    await expect(outlined).toHaveAttribute('aria-pressed', 'true');
    await editor.getByRole('textbox', {name: 'Type something...', exact: true}).fill(MARKUP_TITLE);

    const layer = editor.locator('.media-editor__resizable-container');
    await expect(layer.locator('.media-editor__text-layer-svg-outline text')).toHaveText(MARKUP_TITLE);
    await expect(layer.locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).copiedMarkupRan)).toBeUndefined();
  });

  test('the media editor\'s stickers tab puts its sticker sets under the tabs', async({page}) => {
    test.setTimeout(120_000);
    const editor = await openMediaEditor(page);
    await editor.getByRole('tab', {name: 'Stickers', exact: true}).click();
    const strip = editor.locator('.media-editor__tabs > .media-editor__stickers-thumb-list-scrollable');
    await expect(strip).toHaveCount(1);
    await expect(editor.locator('[role="tablist"] .media-editor__stickers-thumb-list-scrollable')).toHaveCount(0);
    await expect(strip).toHaveClass(/stickers-thumb-list-scrollable--hidden/);
    await expect(strip).toHaveJSProperty('inert', true);
    await expect(strip).toHaveAttribute('aria-hidden', 'true');
  });

  test('showing my last seen time, refused, says so and frees its button', async({page}) => {
    await preparePopupSandbox(page, false);
    await page.evaluate(async() => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      getMockManagers().override({appPrivacyManager: {setPrivacy: () => Promise.reject({type: 'PRIVACY_TOO_LONG'})}});
    });
    expect(await openStory(page, 'toggleReadDate/lastSeen')).toBeNull();

    const show = page.locator('.popup-toggle-read-date.active .popup-toggle-read-date-button').first();
    await show.click();
    await expect(page.locator('.toast')).toContainText('An error occurred');
    await expect(show).toBeEnabled();
    await expect(page.locator('.popup-toggle-read-date.active')).toHaveCount(1);
  });
});

test('a day of a statistics chart opens though the mouse moves before its answer comes', async({page}) => {
  await preparePopupSandbox(page, false);
  await page.evaluate(async() => {
    const {default: TChart} = await window.e2eImport('/src/lib/tchart/chart.ts');
    const container = document.createElement('div');
    container.id = 'chart';
    container.style.cssText = 'position: fixed; top: 20px; left: 20px; width: 400px; z-index: 1000; background: #fff;';
    document.body.append(container);
    const makeData = (from: number, step: number) => ({
      columns: [['x', ...Array.from({length: 30}, (_, idx) => from + idx * step)], ['y0', ...Array.from({length: 30}, (_, idx) => 10 + idx % 7)]],
      types: {x: 'x', y0: 'line'},
      names: {y0: 'Joined'},
      colors: {y0: '#3497ED'},
      hidden: [],
      title: 'Growth',
      tooltipOnHover: true
    });
    const DAY = 86400e3;
    TChart.render({
      container,
      data: {
        ...makeData(Date.UTC(2026, 0, 1), DAY),
        x_on_zoom: (day: number) => new Promise((resolve) => {
          window.answerChartDay = () => resolve(makeData(day, DAY / 30) as any);
        })
      } as any
    });
  });

  const chart = page.locator('#chart');
  const loading = chart.locator('.tchart--tip__loading'), opened = chart.locator('.tchart--zoom__visible');
  const {x, y, width} = (await chart.locator('canvas').first().boundingBox())!;
  const clickOnDay = async() => {
    await page.mouse.move(x + width / 2, y + 100);
    await page.mouse.click(x + width / 2, y + 100);
    await expect(loading).toHaveCount(1);
  };

  // * left meanwhile, it stays as it was
  await clickOnDay();
  await page.mouse.move(x + width + 100, y + 100, {steps: 5});
  await expect(loading).toHaveCount(0);
  await page.evaluate(() => window.answerChartDay());
  await page.waitForTimeout(100);
  await expect(opened).toHaveCount(0);

  await clickOnDay();
  await page.mouse.move(x + width / 2 + 1, y + 101);
  await expect(loading).toHaveCount(1);
  // * over another day, which was not asked for
  await page.mouse.move(x + width / 2 + 60, y + 101, {steps: 3});
  await expect(loading).toHaveCount(0);
  await page.evaluate(() => window.answerChartDay());
  await expect(opened).toHaveCount(1);
});
