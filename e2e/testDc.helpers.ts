import type {Page} from '@playwright/test';

export async function waitForTestDc(page: Page, runner: string, reason = '') {
  // A preview still building its bundle serves a temporary page that reloads itself.
  await page.waitForSelector('#svg-defs', {state: 'attached', timeout: 180_000});
  await page.waitForLoadState('load');
  if(!(await page.locator('.test-dc-badge').count())) {
    throw new Error(
      `${runner} refuses to run: ${page.url()} is not on the test servers (no "Test DC" badge). ${reason}` +
      'Point PLAYWRIGHT_BASE_URL at a preview of a test-DC account (AGENTS.md, under test:focus:app).'
    );
  }
  await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});
}
