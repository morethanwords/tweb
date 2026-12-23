import {expect, Page, test} from '@playwright/test';
import {openChat, openChatList} from './chatList.helpers';

type Sets = {stickers: any, emojis: any};

function pickSets(page: Page) {
  return page.evaluate(async(): Promise<Sets> => {
    const {appStickersManager} = (window as any).rootScope.managers;
    const featured: any[] = await appStickersManager.getFeaturedStickers();
    const stickers = featured.map((covered) => covered.set)
    .find((set) => !set.installed_date && !set.pFlags.emojis && !set.pFlags.masks);
    const emojiSets: any[] = (await appStickersManager.getEmojiStickers()).sets;
    const emojis = emojiSets[0] ??
      (await appStickersManager.getLocalStickerSet('inputStickerSetEmojiDefaultStatuses')).set;
    return {stickers, emojis};
  });
}

function dispatch(page: Page, name: 'stickers_installed' | 'stickers_deleted', set: any) {
  return page.evaluate(({name, set}) => (window as any).rootScope.dispatchEventSingle(name, set), {name, set});
}

test.describe('a pack of custom emoji added', () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');
  test.use({viewport: {width: 1280, height: 800}});

  let sets: Sets;
  test.beforeEach(async({page}) => {
    test.setTimeout(4 * 60_000);
    await openChatList(page);
    sets = await pickSets(page);
    expect(sets.stickers, 'a trending sticker set the user has not added').toBeTruthy();
    expect(sets.emojis?.pFlags.emojis, 'a pack of custom emoji').toBe(true);
  });

  test('stays out of the stickers panel', async({page}) => {
    await openChat(page, await page.evaluate(() => (window as any).rootScope.myId));
    await page.locator('.chat.active .toggle-emoticons').first().click();
    await expect(page.locator('.emoji-dropdown.active')).toBeVisible();
    // * a real click: the tabs listen through attachClickEvent, which ignores el.click()
    await page.locator('.emoji-dropdown .emoji-tabs-stickers').first().click();

    const hasCategory = (id: string) => page.evaluate(async(id) => {
      const path = '/src/components/emoticonsDropdown/tabs/stickers.ts';
      const StickersTab = (await import(/* @vite-ignore */ path)).default;
      const tab = (window as any).emoticonsDropdown.getTab(StickersTab);
      return tab?.mounted ? !!tab.categories[id] : undefined;
    }, id);
    await expect.poll(() => hasCategory(sets.stickers.id), {message: 'the panel is up', timeout: 30_000}).toBe(false);

    await dispatch(page, 'stickers_installed', sets.stickers);
    try {
      await expect.poll(() => hasCategory(sets.stickers.id), {message: 'a sticker set added comes in'}).toBe(true);
    } finally {
      await dispatch(page, 'stickers_deleted', sets.stickers);
    }

    const hadEmojis = await hasCategory(sets.emojis.id);
    expect(hadEmojis, 'the panel has no category of the pack before').toBe(false);
    await dispatch(page, 'stickers_installed', sets.emojis);
    await page.waitForTimeout(1000);
    expect(await hasCategory(sets.emojis.id), 'the pack of emoji came into the stickers panel').toBe(false);
  });

  test('stays out of the sticker sets of Settings', async({page}) => {
    await page.evaluate(async() => {
      const path = '/src/components/solidJsTabs/tabs.ts';
      const {AppStickersAndEmojiTab} = await import(/* @vite-ignore */ path);
      (window as any).appSidebarLeft.createTab(AppStickersAndEmojiTab).open();
    });

    const row = (id: string) => page.locator(`.stickers-emoji-container .row-sortable[data-id="${id}"]`);
    await expect(page.locator('.stickers-emoji-container')).toBeVisible({timeout: 30_000});
    await expect(row(sets.stickers.id)).toHaveCount(0);

    await dispatch(page, 'stickers_installed', sets.stickers);
    try {
      await expect(row(sets.stickers.id), 'a sticker set added comes in').toHaveCount(1);
    } finally {
      await dispatch(page, 'stickers_deleted', sets.stickers);
    }

    await expect(row(sets.emojis.id)).toHaveCount(0);
    await dispatch(page, 'stickers_installed', sets.emojis);
    await page.waitForTimeout(1000);
    await expect(row(sets.emojis.id), 'the pack of emoji came into the list of sticker sets').toHaveCount(0);
  });
});
