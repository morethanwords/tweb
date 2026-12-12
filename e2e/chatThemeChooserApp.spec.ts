import {expect, Page, test} from '@playwright/test';

/*
 * Needs a signed-in client; skips without an authorized preview rather than reporting a pass it never made.
 * Nothing is applied, so the account is left as it was:
 *
 *   bash scripts/start-preview.sh --detach    # prints the URL, say http://localhost:9001
 *   PLAYWRIGHT_BASE_URL=http://localhost:9001 pnpm test:theme:app
 */
test.describe('the chat theme picker', () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');

  test.use({viewport: {width: 1280, height: 800}});

  test('previews a theme in place of the composer and puts the chat back on Escape', async({page}) => {
    test.setTimeout(5 * 60_000);
    // The shared worker is the one thing a preview pane cannot load.
    // same code.
    await page.goto('/?noSharedWorker=1');
    await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0,
      null, {timeout: 180_000});

    await page.evaluate(() => (window as any).appImManager.setInnerPeer({peerId: (window as any).rootScope.myId}));
    await page.waitForFunction(() => {
      const {appImManager, rootScope} = window as any;
      return appImManager.chat?.peerId === rootScope.myId && !!appImManager.chat.fullPeer?.();
    }, null, {timeout: 60_000});

    const ownTheme = await currentTheme(page);
    const composer = page.locator('#column-center .chat.active .chat-input-main-container');
    await expect(composer).toBeVisible();

    await page.locator('#column-center .chat.active .chat-utils .btn-menu-toggle').last().click();
    await page.getByRole('menuitem', {name: 'Set Wallpaper'}).click();

    const panel = page.getByRole('region', {name: 'Select theme'});
    await expect(panel).toBeVisible();
    await expect(composer).toBeHidden();

    const tiles = panel.locator('.theme-container');
    await expect(tiles.first()).toHaveAttribute('aria-label', 'No Theme');
    await expect.poll(() => tiles.count(), {timeout: 30_000}).toBeGreaterThan(2);

    await expect(panel.getByRole('button', {name: 'Change Wallpaper'})).toBeVisible();
    const apply = panel.getByRole('button', {name: 'Apply Theme'});
    await expect(apply).toBeHidden();

    const tileName = await panel.locator('.theme-container:not(.active)').nth(1).getAttribute('aria-label');
    const tile = panel.locator(`.theme-container[aria-label="${tileName}"]`);
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => currentTheme(page), {timeout: 10_000}).not.toBe(ownTheme);
    await expect(apply).toBeVisible();
    console.log(`theme picker: "${ownTheme}" → previewing "${tileName}"`);

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(composer).toBeVisible();
    await expect.poll(() => currentTheme(page), {timeout: 10_000}).toBe(ownTheme);

    await page.locator('#column-center .chat.active .chat-utils .btn-menu-toggle').last().click();
    await page.getByRole('menuitem', {name: 'Set Wallpaper'}).click();
    await expect(panel).toBeVisible();
    await panel.getByRole('button', {name: 'Change Wallpaper'}).click();

    const picker = page.getByRole('dialog', {name: 'Chat Wallpaper'});
    await expect(picker).toBeVisible();
    const wallPapers = picker.locator('.grid-item');
    await expect(wallPapers.first()).toHaveAttribute('aria-label', 'Reset');
    await expect.poll(() => wallPapers.count(), {timeout: 30_000}).toBeGreaterThan(2);
    await expect(picker.locator('.grid-item.active')).toHaveCount(1);

    await picker.locator('.grid-item:not(.active)').nth(1).click();
    const preview = page.getByRole('dialog', {name: 'Wallpaper Preview'});
    await expect(preview).toBeVisible();
    await expect(preview.getByRole('button', {name: 'Apply For This Chat'})).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect.poll(() => currentTheme(page), {timeout: 10_000}).toBe(ownTheme);
  });
});

/** What the chat is drawn with: its theme's name, emoticon, or none. */
function currentTheme(page: Page) {
  return page.evaluate(() => {
    const theme = (window as any).appImManager?.chat?.currentTheme;
    return theme ? String(theme.emoticon || theme.title || theme.id) : 'none';
  });
}
