import {expect, Page, test} from '@playwright/test';
import {CHAT_LIST_SEARCH_FIELD, openChatList, tabOntoChatListSearch} from './chatList.helpers';

/*
 * Opening the chat list's search resizes the left column for a moment (~0.5 s). An Escape pressed in that moment -
 * a search opened by mistake, or Ctrl+F and straight back - was taken and dropped: the search stayed open with no
 * sign of it. It closes once the column is done resizing instead.
 *
 * Like the other signed-in specs it runs against an authorized preview and skips without one:
 *
 *   bash scripts/start-preview.sh --detach    # prints the URL, say http://localhost:9001
 *   PLAYWRIGHT_BASE_URL=http://localhost:9001 npx playwright test e2e/searchEscapeApp.spec.ts
 */

test.describe('the chat list search', () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');
  test.use({viewport: {width: 1280, height: 800}});

  const isOpen = (page: Page) => page.evaluate(() => (window as any).appSidebarLeft.isSearchActive as boolean);

  test('closes on an Escape pressed as it opens', async({page}) => {
    test.setTimeout(4 * 60_000);
    await openChatList(page);

    for(let i = 0; i < 3; ++i) {
      await page.locator('#column-left .input-search input').first().click();
      // * in the column's resize, which the opening sets off
      await expect.poll(() => page.evaluate(() => (window as any).appSidebarLeft.isAnimatingCollapse as boolean), {
        message: `round ${i}: the column resizes as the search opens`,
        timeout: 3000,
        intervals: [16]
      }).toBe(true);
      await page.keyboard.press('Escape');
      await expect.poll(() => isOpen(page), {timeout: 3000}).toBe(false);
      // * the column at rest before the next round
      await page.waitForTimeout(1000);
    }
  });

  /*
   * Under the keyboard layer (`?a11y=1`) the field is one stop of the column's Tab order, and the folders and the chat
   * list come after it. When a Tab onto the field opened the search, the search stood between the keyboard and the
   * list: Tab went on through its results, Escape brought the focus back to the menu button, and the next Tab opened
   * it again. Walked onto, the field opens the search on what is done in it - a character typed, ArrowDown, Enter.
   */
  async function tabOntoField(page: Page) {
    await tabOntoChatListSearch(page);
    // * the search, opening, would take its time
    await page.waitForTimeout(800);
  }

  test('under the keyboard layer, Tab walks past the field on to the chats', async({page}) => {
    test.setTimeout(4 * 60_000);
    await openChatList(page, {query: '?a11y=1'});

    await tabOntoField(page);
    expect(await isOpen(page), 'a Tab onto the search field opened the search').toBe(false);

    let reached = false;
    for(let i = 0; i < 30 && !reached; ++i) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(() => !!document.activeElement?.closest('#column-left .chatlist-chat'));
    }

    expect(reached, 'Tab got to a chat of the list').toBe(true);
    expect(await isOpen(page), 'the walk opened the search').toBe(false);
  });

  test('under the keyboard layer, the field walked onto opens the search on what is done in it', async({page}) => {
    test.setTimeout(4 * 60_000);
    await openChatList(page, {query: '?a11y=1'});

    for(const key of ['ArrowDown', 'Enter']) {
      await tabOntoField(page);
      expect(await isOpen(page), 'a Tab onto the search field opened the search').toBe(false);
      await page.keyboard.press(key);
      await expect.poll(() => isOpen(page), {message: `${key} opened the search`}).toBe(true);
      await page.keyboard.press('Escape');
      await expect.poll(() => isOpen(page), {message: 'Escape closed the search'}).toBe(false);
      await page.waitForTimeout(1000);
    }

    // * a character typed opens it with what was typed
    await tabOntoField(page);
    await page.keyboard.type('a');
    await expect.poll(() => isOpen(page), {message: 'typing opened the search'}).toBe(true);
    await expect(page.locator(CHAT_LIST_SEARCH_FIELD).first()).toHaveValue('a');
  });

  test('without the keyboard layer, a Tab onto the field opens the search as before', async({page}) => {
    test.setTimeout(4 * 60_000);
    await openChatList(page);

    await tabOntoField(page);
    await expect.poll(() => isOpen(page), {message: 'a Tab onto the search field opened the search'}).toBe(true);
  });
});
