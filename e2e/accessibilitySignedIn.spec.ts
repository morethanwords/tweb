import {expect, test} from '@playwright/test';
import {clickVisible, expectNoA11yViolations, trackBrowserErrors} from './accessibility.helpers';

/*
 * Axe over the signed-in client; skips without an authorized preview rather than reporting a clean run it never made.
 *
 * rather than reporting a clean run it never made:
 *
 *   bash scripts/start-preview.sh --detach    # prints the URL, say http://localhost:9001
 *   PLAYWRIGHT_BASE_URL=http://localhost:9001 pnpm exec playwright test e2e/accessibilitySignedIn.spec.ts
 */
test.describe('the signed-in client has no detectable accessibility violations', () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');

  // At 800px the chat topbar collapses and half the conversation's controls are not rendered.
  test.use({viewport: {width: 1280, height: 800}});

  test('every screen a session opens is clean', async({page}) => {
    test.setTimeout(20 * 60_000);
    const errors = trackBrowserErrors(page);

    // Waits for the root with a timeout (no action timeout is set) and counts its elements: axe calls an empty scan clean.
    const scan = async(what: string, include: string) => {
      await expect(page.locator(include).first(), `${what}: ${include} never appeared`)
      .toBeVisible({timeout: 30_000});
      // Counted through the page: a locator retries a root the client re-creates on a timer.
      const nodes = await page.evaluate((sel) =>
        document.querySelector(sel)?.querySelectorAll('*').length ?? 0, include);
      expect(nodes, `${what}: ${include} is empty, a scan of it proves nothing`).toBeGreaterThan(20);
      const started = Date.now();
      await expectNoA11yViolations(page, include);
      console.log(`SCAN ${what} ${include} nodes=${nodes} ${Math.round((Date.now() - started) / 1000)}s`);
    };

    // The shared worker is the one thing a preview pane cannot load.
    // The list is built in two passes (a placeholder row, then the real ones): wait for more than one row.
    await page.goto('/?noSharedWorker=1&a11y=1');
    await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 5,
      null, {timeout: 180_000});
    await page.waitForTimeout(3000);

    // The virtual list has no `<li>` to own, and axe's `list` rule cannot fail on a list that is still empty.
    const hosts = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('#column-left .chatlist-chat'));
      return Array.from(new Set(rows.map((row) => row.parentElement))).map((el) =>
        `${el.tagName.toLowerCase()}.${el.className} role=${el.getAttribute('role')} rows=${el.children.length}`);
    });
    expect(hosts.length, 'the chat list never filled').toBeGreaterThan(0);
    for(const host of hosts) {
      expect(host, 'a populated chat list that claims to be a list without listitems').toContain('role=presentation');
    }

    await scan('chat list', '#column-left');

    // Opened from the keyboard: a click aimed at the middle of a row can land on something that opens nothing.
    const opened = await page.evaluate(() => {
      const row = Array.from(document.querySelectorAll<HTMLAnchorElement>('a.chatlist-chat[href]'))
      .find((el) => el.getBoundingClientRect().height > 0);
      if(!row) return false;
      row.focus();
      return document.activeElement === row;
    });
    expect(opened, 'no conversation to open').toBe(true);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(4000);
    await expect(page.locator('#column-center .bubble').first()).toBeVisible({timeout: 30_000});
    await scan('conversation', '#column-center');

    expect(await clickVisible(page, '.chat-info'), 'there was no chat header to press').toBe(true);
    await page.waitForTimeout(2000);
    await scan('profile', '#column-right');

    await page.goto('/?noSharedWorker=1&a11y=1');
    await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0,
      null, {timeout: 180_000});
    await clickVisible(page, '#column-left .btn-menu-toggle');
    await page.waitForSelector('.btn-menu.active', {timeout: 15_000}).catch(() => {});
    const settings = page.locator('.btn-menu.active .btn-menu-item').filter({hasText: /settings|настройк/i}).first();
    expect(await settings.isVisible().catch(() => false), 'the main menu has no settings item').toBe(true);
    await settings.click({timeout: 8000});
    await page.waitForTimeout(2500);
    await scan('settings', '.sidebar-left .sidebar-slider-item.active');

    // Page errors are reported, not gated: a suite that goes red for whatever the client throws this week gets ignored.
    // A Solid render failure is gated: it leaves a half-built DOM.
    expect(errors.renderErrors, 'the client failed to render while it was scanned').toEqual([]);
    if(errors.pageErrors.length) {
      console.log(`PAGE ERRORS ${errors.pageErrors.length}: ` +
        errors.pageErrors.map((e) => e.split('\n')[0]).join(' | '));
    }
  });
});
