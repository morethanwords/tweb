import {expect} from '@playwright/test';
import {test} from './workerContext';

test('a browser without a feature the app needs gets the page instead of the app, and may open it anyway', async({browser, baseURL}) => {
  const context = await browser.newContext({baseURL});
  // * `@property` came to Firefox in 128
  await context.addInitScript(() => (CSS as any).registerProperty = undefined);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/?popups=1');
  const notice = page.locator('#unsupported-browser');
  await expect(notice.getByRole('heading', {name: 'This browser is not supported'})).toBeVisible();
  await expect(notice.getByRole('link', {name: 'Get the Telegram app'})).toHaveAttribute('href', 'https://telegram.org/apps');

  await page.waitForLoadState('load');
  expect(await page.evaluate(() => ({
    app: typeof(window.popupSandbox),
    rest: !!document.getElementById('page-chats'),
    zoomLocked: document.querySelector('meta[name="viewport"]').getAttribute('content').includes('user-scalable=no')
  }))).toEqual({app: 'undefined', rest: false, zoomLocked: false});

  const openAnyway = notice.getByRole('button', {name: 'Open anyway'});
  await openAnyway.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !!window.popupSandbox);
  await page.evaluate(() => window.popupSandbox.ready());
  await expect(notice).toHaveCount(0);
  expect(errors).toEqual([]);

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

test('with scripts turned off the page says the app needs them', async({browser, baseURL}) => {
  const context = await browser.newContext({baseURL, javaScriptEnabled: false});
  const page = await context.newPage();
  await page.goto('/');
  const notice = page.locator('#unsupported-browser');
  await expect(notice.getByRole('heading', {name: 'JavaScript is turned off'})).toBeVisible();
  await expect(notice.getByRole('link', {name: 'Get the Telegram app'})).toBeVisible();
  await context.close();
});
