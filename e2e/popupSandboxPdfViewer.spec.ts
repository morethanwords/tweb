import {expect, FrameLocator, Page} from '@playwright/test';
import {test} from './workerContext';
import {countPaintedPixels, openStory, preparePopupSandbox} from './popupSandbox.helpers';

/*
 * The PDF viewer of the in-app browser (`browser/pdf`): the sweep of every story sees only the browser come up, so here
 * the made-up document is seen drawn, in its sandboxed frame inside the jail, and searched from the keyboard.
 */

const FRAME = 'iframe[title="Sandbox.pdf"]';

const viewer = (page: Page): FrameLocator => page.frameLocator(FRAME).frameLocator('iframe');

async function openPdf(page: Page) {
  // * without the sandbox's own list, which stands over the browser's left part
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'browser/pdf')).toBeNull();
  // * shown once its first page is drawn: till then it is hidden behind the spinner
  await expect(page.locator(FRAME)).not.toHaveClass(/hidden/, {timeout: 30_000});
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
