import {expect, Page, test} from '@playwright/test';
import {openChatList} from './chatList.helpers';

/*
 * Needs a signed-in account with a bot with a main mini app in its chat list; unread states are rendered locally, nothing is sent; skips without an authorized preview rather than reporting a pass it never made:
 *
 *   bash scripts/start-preview.sh --detach    # prints the URL, say http://localhost:9001
 *   PLAYWRIGHT_BASE_URL=http://localhost:9001 pnpm exec playwright test e2e/dialogBotAppButton.spec.ts
 */

const BUTTON = '.dialog-subtitle-badge-bot-app';
const READ = {
  unread_count: 0,
  unread_mentions_count: 0,
  unread_reactions_count: 0,
  unread_poll_votes_count: 0
};

function findBotRow(page: Page) {
  return page.evaluate(() => {
    const w = window as any;
    const rows = Array.from(document.querySelectorAll<HTMLElement>('#column-left .chatlist-chat[data-peer-id]'));
    const row = rows.find((row) => {
      const peerId = +row.dataset.peerId;
      const user = peerId > 0 && w.apiManagerProxy.getUser(peerId);
      return user?.pFlags?.bot_has_main_app && w.appDialogsManager.xd.getDialogElement(peerId)?.isMainList;
    });
    return row && +row.dataset.peerId;
  });
}

/**
 * Renders the row with its dialog patched, and reports where the button and the
 * unread badge stood on every frame of the transition that follows
 */
function renderDialog(page: Page, peerId: number, patch: Record<string, any>) {
  return page.evaluate(async({peerId, patch}) => {
    const w = window as any;
    const row = document.querySelector(`#column-left .chatlist-chat[data-peer-id="${peerId}"]`);
    const center = (selector: string) => {
      const element = row.querySelector(selector);
      if(!element) return null;
      const rect = element.getBoundingClientRect();
      return (rect.left + rect.right) / 2;
    };
    const frames: {button: number, unread: number}[] = [];
    const snapshot = () => frames.push({button: center('.dialog-subtitle-badge-bot-app'), unread: center('.dialog-subtitle-badge-unread')});

    const dialog = await w.rootScope.managers.appMessagesManager.getDialogOnly(peerId);
    const dialogElement = w.appDialogsManager.xd.getDialogElement(peerId);
    snapshot();
    const start = performance.now();
    await w.appDialogsManager.setUnreadMessagesN({
      dialog: {...dialog, ...patch, pFlags: {...dialog.pFlags, unread_mark: undefined, ...patch.pFlags}},
      dialogElement
    });

    return new Promise<typeof frames>((resolve) => {
      const tick = () => {
        snapshot();
        if(performance.now() - start < 600) requestAnimationFrame(tick);
        else resolve(frames);
      };
      tick();
    });
  }, {peerId, patch});
}

function drift(frames: {button: number, unread: number}[], key: 'button' | 'unread') {
  const positions = frames.map((frame) => frame[key]).filter((position) => position !== null);
  return positions.length ? Math.max(...positions) - Math.min(...positions) : 0;
}

test.describe('the main mini app button of a bot row', () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');

  // the chat list is a column beside the conversation only on a desktop-sized window
  test.use({viewport: {width: 1280, height: 800}});

  test('opens the app and swaps with the unread badge in place', async({page}) => {
    test.setTimeout(5 * 60_000);
    await openChatList(page);

    const peerId = await findBotRow(page);
    test.skip(!peerId, 'no bot with a main mini app in the chat list of this account');

    const row = page.locator(`#column-left .chatlist-chat[data-peer-id="${peerId}"]`);
    const button = row.locator(BUTTON);
    await row.scrollIntoViewIfNeeded();

    try {
      await renderDialog(page, peerId, READ);
      await expect(row.locator(`${BUTTON}.is-visible`)).toHaveCount(1);

      const before = await page.evaluate(() => {
        const w = window as any;
        w.__openedWebApps = [];
        w.appImManager.openWebApp = (options: any) => {
          w.__openedWebApps.push(options);
          return Promise.resolve();
        };
        return {chat: w.appImManager.chat?.peerId, hash: location.hash};
      });
      await button.click();
      const after = await page.evaluate(() => {
        const w = window as any;
        return {chat: w.appImManager.chat?.peerId, hash: location.hash, opened: w.__openedWebApps};
      });
      expect(after.opened).toEqual([{botId: peerId, main: true, peerId}]);
      expect({chat: after.chat, hash: after.hash}, 'the chat was opened too').toEqual(before);

      const toUnread = await renderDialog(page, peerId, {...READ, unread_count: 3});
      await expect(row.locator(BUTTON)).toHaveCount(0);
      await expect(row.locator('.dialog-subtitle-badge-unread.is-visible')).toHaveText('3');
      expect(drift(toUnread, 'button'), 'the leaving button moved').toBeLessThanOrEqual(1);
      expect(drift(toUnread, 'unread'), 'the coming badge moved').toBeLessThanOrEqual(1);

      for(const patch of [{unread_reactions_count: 1}, {unread_poll_votes_count: 1}, {pFlags: {unread_mark: true}}]) {
        await renderDialog(page, peerId, {...READ, ...patch});
        await expect(row.locator(BUTTON), JSON.stringify(patch)).toHaveCount(0);
      }

      await renderDialog(page, peerId, {...READ, unread_count: 3});
      const toRead = await renderDialog(page, peerId, READ);
      await expect(row.locator(`${BUTTON}.is-visible`)).toHaveCount(1);
      await expect(row.locator('.dialog-subtitle-badge-unread')).toHaveCount(0);
      expect(drift(toRead, 'button'), 'the coming button moved').toBeLessThanOrEqual(1);
      expect(drift(toRead, 'unread'), 'the leaving badge moved').toBeLessThanOrEqual(1);

      await page.evaluate(() => (window as any).appDialogsManager.selection.toggleSelection(true, true));
      await expect(button).toBeHidden();
      await page.evaluate(() => (window as any).appDialogsManager.selection.cancelSelection());
      await expect(button).toBeVisible();
    } finally {
      await renderDialog(page, peerId, {}).catch(() => {});
    }
  });

  test('comes back into its row however fast it is called back', async({page}) => {
    test.setTimeout(5 * 60_000);
    await openChatList(page);

    const peerId = await findBotRow(page);
    test.skip(!peerId, 'no bot with a main mini app in the chat list of this account');
    await page.locator(`#column-left .chatlist-chat[data-peer-id="${peerId}"]`).scrollIntoViewIfNeeded();

    try {
      const inRow = await page.evaluate(async(peerId) => {
        const w = window as any;
        const dialogElement = w.appDialogsManager.xd.getDialogElement(peerId);
        const set = (botApp: boolean) => dialogElement.setBadgeState({
          muted: false,
          pinned: false,
          unread: !botApp,
          unreadText: '1',
          unreadCount: 1,
          unreadMention: false,
          unreadAvatar: false,
          mentions: false,
          reactions: false,
          pollVotes: false,
          botApp,
          transitionDuration: 250
        });
        const frame = () => new Promise(requestAnimationFrame);

        set(false);
        await new Promise((resolve) => setTimeout(resolve, 600));
        set(true);
        set(false);
        await frame();
        await frame();
        set(true);
        await new Promise((resolve) => setTimeout(resolve, 600));

        const button: HTMLElement = dialogElement.dom.botAppButton;
        return !!button && button.parentElement === dialogElement.subtitleRow && button.classList.contains('is-visible');
      }, peerId);
      expect(inRow, 'the button was left out of its row').toBe(true);
    } finally {
      await renderDialog(page, peerId, {}).catch(() => {});
    }
  });

  test('stays where it stands as the count comes back on its way out', async({page}) => {
    test.setTimeout(5 * 60_000);
    await openChatList(page);

    const peerId = await findBotRow(page);
    test.skip(!peerId, 'no bot with a main mini app in the chat list of this account');
    await page.locator(`#column-left .chatlist-chat[data-peer-id="${peerId}"]`).scrollIntoViewIfNeeded();

    try {
      const positions = await page.evaluate(async(peerId) => {
        const w = window as any;
        const dialogElement = w.appDialogsManager.xd.getDialogElement(peerId);
        const set = (botApp: boolean) => dialogElement.setBadgeState({
          muted: false,
          pinned: false,
          unread: !botApp,
          unreadText: '1',
          unreadCount: 1,
          unreadMention: false,
          unreadAvatar: false,
          mentions: false,
          reactions: false,
          pollVotes: false,
          botApp,
          transitionDuration: 250
        });
        const frames = async(count: number) => {
          for(let i = 0; i < count; ++i) {
            await new Promise(requestAnimationFrame);
          }
        };

        set(true);
        await new Promise((resolve) => setTimeout(resolve, 600));
        set(false);
        await frames(3);
        set(true);
        await frames(3);

        const button: HTMLElement = dialogElement.dom.botAppButton;
        const positions = [button.offsetLeft];
        set(false);
        const start = performance.now();
        while(button.isConnected && performance.now() - start < 1000) {
          await frames(1);
          if(button.isConnected) positions.push(button.offsetLeft);
        }

        return positions;
      }, peerId);
      expect(Math.max(...positions) - Math.min(...positions), `the button moved as it left: ${positions.join(', ')}`).toBeLessThanOrEqual(0.5);
    } finally {
      await renderDialog(page, peerId, {}).catch(() => {});
    }
  });

  test('is not pushed aside by a badge that comes in before it is lifted', async({page}) => {
    test.setTimeout(5 * 60_000);
    await openChatList(page);

    const peerId = await findBotRow(page);
    test.skip(!peerId, 'no bot with a main mini app in the chat list of this account');
    await page.locator(`#column-left .chatlist-chat[data-peer-id="${peerId}"]`).scrollIntoViewIfNeeded();

    try {
      const positions = await page.evaluate(async(peerId) => {
        const w = window as any;
        const dialogElement = w.appDialogsManager.xd.getDialogElement(peerId);
        const set = (state: {botApp?: boolean, unread?: boolean, pollVotes?: boolean}) => dialogElement.setBadgeState({
          muted: false,
          pinned: false,
          unread: false,
          unreadText: '1',
          unreadCount: 1,
          unreadMention: false,
          unreadAvatar: false,
          mentions: false,
          reactions: false,
          pollVotes: false,
          botApp: false,
          transitionDuration: 250,
          ...state
        });
        const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        const frames = async(count: number) => {
          for(let i = 0; i < count; ++i) {
            await new Promise(requestAnimationFrame);
          }
        };

        set({botApp: true});
        await wait(600);
        const button: HTMLElement = dialogElement.dom.botAppButton;
        const positions = [button.offsetLeft];
        set({unread: true});
        set({unread: true, pollVotes: true});
        const start = performance.now();
        while(button.isConnected && performance.now() - start < 1000) {
          await frames(1);
          if(button.isConnected) positions.push(button.offsetLeft);
        }

        return positions;
      }, peerId);
      expect(Math.max(...positions) - Math.min(...positions), `the button moved as it left: ${positions.join(', ')}`).toBeLessThanOrEqual(0.5);
    } finally {
      await renderDialog(page, peerId, {}).catch(() => {});
    }
  });

  test('is a named control of its own with the a11y layer', async({page}) => {
    test.setTimeout(5 * 60_000);
    await openChatList(page, {query: '?a11y=1'});

    const peerId = await findBotRow(page);
    test.skip(!peerId, 'no bot with a main mini app in the chat list of this account');

    const row = page.locator(`#column-left .chatlist-chat[data-peer-id="${peerId}"]`);
    await row.scrollIntoViewIfNeeded();
    await renderDialog(page, peerId, READ);

    const button = row.locator(`${BUTTON}.is-visible`);
    await expect(button).toHaveJSProperty('tagName', 'BUTTON');
    const description = await button.evaluate((element) => {
      return document.getElementById(element.getAttribute('aria-describedby'))?.textContent;
    });
    expect(description).toBe(await row.locator('.peer-title').first().textContent());

    await row.focus();
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
  });
});
