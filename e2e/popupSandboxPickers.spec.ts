import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {openStory, popupSettled, preparePopupSandbox} from './popupSandbox.helpers';

declare global {
  interface Window {
    pickerOldRows: HTMLElement[];
    releasePickerSearch: () => void;
  }
}

const LIST = '.popup-forward .selector.active';
const row = (page: Page, key: string) => page.locator(`${LIST} .row[data-peer-id="${key}"]`);
const chips = (page: Page) => page.locator(`${LIST} .selector-user`).evaluateAll((chips) => {
  return chips.map((chip) => (chip as HTMLElement).dataset.key);
});

test.describe('forward recipients', () => {
  type Keys = {alice: string, bob: string, forum: string, topic: string};

  const PRICE = 10;

  async function prepareForum(page: Page, paid?: 'bob' | 'forum'): Promise<Keys> {
    await preparePopupSandbox(page, false);
    return page.evaluate(async({paid, PRICE}) => {
      const [{CONTACT_PEER_ID, PREMIUM_PEER_ID, MEGAGROUP_PEER_ID, megagroupChat, dialogs}, {seedMirror}, {getMockManagers}] = await Promise.all([
        window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
        window.e2eImport('/src/components/popupSandbox/bootstrapState.ts'),
        window.e2eImport('/src/components/popupSandbox/environment.ts')
      ]);
      seedMirror('peers', '' + MEGAGROUP_PEER_ID, {...megagroupChat, pFlags: {...megagroupChat.pFlags, forum: true}});
      const topic = {_: 'forumTopic', pFlags: {}, id: 2 ** 32 + 5, title: 'Plans', icon_color: 0x6FB9F0, index_0: 1};
      getMockManagers().override({
        dialogsStorage: {
          getDialogs: ({filterId, query}: {filterId?: number, query?: string} = {}) => ({
            dialogs: filterId === MEGAGROUP_PEER_ID ? [topic] : query ? [] : dialogs.slice(),
            isEnd: true
          }),
          getForumTopic: () => topic
        },
        appPeersManager: {
          getStarsAmount: (peerId: number) => paid && peerId === (paid === 'bob' ? PREMIUM_PEER_ID : MEGAGROUP_PEER_ID) ? PRICE : 0
        },
        appMessagesManager: {forwardMessages: (): void => undefined, sendText: (): void => undefined}
      });
      return {
        alice: '' + CONTACT_PEER_ID,
        bob: '' + PREMIUM_PEER_ID,
        forum: '' + MEGAGROUP_PEER_ID,
        topic: MEGAGROUP_PEER_ID + '_' + topic.id
      };
    }, {paid, PRICE});
  }

  async function openForwardPopup(page: Page, paid?: 'bob' | 'forum'): Promise<Keys> {
    const keys = await prepareForum(page, paid);
    expect(await openStory(page, 'forward')).toBeNull();
    await expect(row(page, keys.alice)).toBeVisible();
    await page.locator('.popup-forward .popup-forward-multiselect').click();
    return keys;
  }

  async function openTopics(page: Page, keys: Keys) {
    await row(page, keys.forum).click();
    await expect(row(page, keys.topic)).toBeVisible();
  }

  const sendButton = (page: Page) => page.locator('.popup-forward .simple-message-input-confirm');

  const sentTo = (page: Page, method = 'forwardMessages') => page.evaluate((method) => window.popupSandbox.calls()
  .filter((call) => call.manager === 'appMessagesManager' && call.method === method)
  .map((call) => {
    const {peerId, threadId} = call.args[0] as {peerId: number, threadId?: number};
    return threadId ? peerId + '_' + threadId : '' + peerId;
  }), method);

  async function send(page: Page) {
    await sendButton(page).click();
    await expect(page.locator('.popup-forward')).toHaveCount(0);
    return sentTo(page);
  }

  test('a chat unticked after a forum\'s topics were looked into is not forwarded to', async({page}) => {
    const keys = await openForwardPopup(page);
    await row(page, keys.alice).click();
    await row(page, keys.bob).click();
    await openTopics(page, keys);
    await page.locator('.popup-forward .popup-close').click();
    await expect(row(page, keys.forum)).toBeVisible();
    await row(page, keys.alice).click();

    await expect.poll(() => chips(page)).toEqual([keys.bob]);
    expect(await send(page)).toEqual([keys.bob]);
  });

  test('a chat unticked by its chip among a forum\'s topics is not forwarded to', async({page}) => {
    const keys = await openForwardPopup(page);
    await row(page, keys.alice).click();
    await openTopics(page, keys);
    await row(page, keys.topic).click();
    await page.locator(`${LIST} .selector-user[data-key="${keys.alice}"]`).click();

    await expect.poll(() => chips(page)).toEqual([keys.topic]);
    expect(await send(page)).toEqual([keys.topic]);
  });

  test('a chat ticked before a forum\'s topic is forwarded to once', async({page}) => {
    const keys = await openForwardPopup(page);
    await row(page, keys.alice).click();
    await openTopics(page, keys);
    await row(page, keys.topic).click();

    await expect.poll(() => chips(page)).toEqual([keys.alice, keys.topic]);
    expect(await send(page)).toEqual([keys.alice, keys.topic]);
  });

  for(const withTopic of [false, true]) {
    test(`after a price was turned down, those already sent to get nothing again (${withTopic ? 'a forum\'s topics open' : 'chats'})`, async({page}) => {
      const keys = await openForwardPopup(page, 'bob');
      await row(page, keys.alice).click();
      await row(page, keys.bob).click();
      if(withTopic) {
        await openTopics(page, keys);
        await row(page, keys.topic).click();
      }

      const reached = withTopic ? [keys.alice, keys.topic] : [keys.alice];
      const confirmation = page.locator('.popup-peer.active');
      await sendButton(page).click();
      await confirmation.getByRole('button', {name: 'Cancel', exact: true}).click();
      await expect(page.locator('.popup-peer')).toHaveCount(0);
      await expect.poll(() => sentTo(page)).toEqual(reached);
      await expect.poll(() => chips(page)).toEqual([keys.bob]);

      // a press while the toast is shown only closes it
      await expect(page.locator('.toast')).toHaveCount(0, {timeout: 15_000});
      await sendButton(page).click();
      await confirmation.getByRole('button', {name: /^Pay for/}).click();
      await expect(page.locator('.popup-forward')).toHaveCount(0);
      expect(await sentTo(page)).toEqual([...reached, keys.bob]);
    });
  }

  test('a topic of a paid forum has its price on the button, and the ways to send in its menu', async({page}) => {
    const keys = await openForwardPopup(page, 'forum');
    await openTopics(page, keys);
    await row(page, keys.topic).click();

    await expect(sendButton(page)).toContainText('' + PRICE);
    await sendButton(page).click({button: 'right'});
    await expect(page.locator('.btn-menu.active')).toContainText('Send Without Sound');
  });

  test('a forum whose first topics are all closed goes on to the open ones', async({page}) => {
    const keys = await openForwardPopup(page);
    const closed = await page.evaluate(async() => {
      const [{MEGAGROUP_PEER_ID}, {getMockManagers}] = await Promise.all([
        window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
        window.e2eImport('/src/components/popupSandbox/environment.ts')
      ]);
      const makeTopic = (id: number, index: number, pFlags = {}) => ({_: 'forumTopic', pFlags, id: 2 ** 32 + id, title: 'Plans', icon_color: 0x6FB9F0, index_0: index});
      const closed = Array.from({length: 20}, (_, i) => makeTopic(100 + i, 100 - i, {closed: true}));
      getMockManagers().override({
        dialogsStorage: {
          getDialogs: ({offsetIndex}: {offsetIndex?: number} = {}) => offsetIndex ?
            {dialogs: [makeTopic(5, 1)], isEnd: true} :
            {dialogs: closed, isEnd: false},
          canManageTopic: () => false
        }
      });
      return MEGAGROUP_PEER_ID + '_' + closed[0].id;
    });

    await openTopics(page, keys);
    await expect(row(page, closed)).toHaveCount(0);
  });

  test('a link shared into a forum goes to the topic picked', async({page}) => {
    const keys = await prepareForum(page);
    expect(await openStory(page, 'shareUrl')).toBeNull();
    await openTopics(page, keys);
    await row(page, keys.topic).click();

    await page.locator('.popup-forward').getByRole('button', {name: 'Send', exact: true}).click();
    await expect(page.locator('.popup-forward')).toHaveCount(0);
    expect(await sentTo(page, 'sendText')).toEqual([keys.topic]);
  });
});

test.describe('a choice that was refused', () => {
  const contactKeys = (page: Page) => page.evaluate(async() => {
    const {CONTACT_PEER_ID, PREMIUM_PEER_ID} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    return {alice: '' + CONTACT_PEER_ID, bob: '' + PREMIUM_PEER_ID};
  });

  for(const dismissal of ['Cancel', 'Escape']) {
    test(`a contact goes to the chat picked after another one was turned down (${dismissal})`, async({page}) => {
      await preparePopupSandbox(page, false);
      const {alice, bob} = await contactKeys(page);
      await page.evaluate(async() => {
        const [{BOT_PEER_ID}, {useMockManagers}, {default: shareContact}] = await Promise.all([
          window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
          window.e2eImport('/src/components/popupSandbox/environment.ts'),
          window.e2eImport('/src/components/shareContact.ts')
        ]);
        useMockManagers(); // * no story is opened to bring them
        shareContact(BOT_PEER_ID);
      });

      const confirmation = page.locator('.popup-peer.active');
      await row(page, alice).click();
      await expect(confirmation).toContainText('Alice');
      if(dismissal === 'Cancel') await confirmation.getByRole('button', {name: 'Cancel', exact: true}).click();
      else await page.keyboard.press('Escape');
      await expect(page.locator('.popup-peer')).toHaveCount(0);

      await row(page, bob).click();
      await expect(confirmation).toContainText('Bob');
      await confirmation.getByRole('button', {name: 'Send', exact: true}).click();
      await expect.poll(() => page.evaluate(() => window.popupSandbox.calls()
      .filter((call) => call.manager === 'appMessagesManager' && call.method === 'sendContact')
      .map((call) => '' + (call.args[0] as {peerId: number}).peerId))).toEqual([bob]);
    });
  }

  test('several chats picked together stay picked for another try', async({page}) => {
    await preparePopupSandbox(page, false);
    const {alice, bob} = await contactKeys(page);
    expect(await openStory(page, 'inviteToBot')).toBeNull();
    await page.evaluate(async() => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      getMockManagers().override({appBotsManager: {inviteUsersToBot: () => false}});
    });
    await row(page, alice).click();
    await row(page, bob).click();

    const invite = page.locator('.popup-forward').getByRole('button', {name: 'Invite', exact: true});
    const invited = () => page.evaluate(() => window.popupSandbox.calls()
    .filter((call) => call.manager === 'appBotsManager' && call.method === 'inviteUsersToBot')
    .map((call) => (call.args[1] as number[]).map((userId) => '' + userId)));
    await invite.click();
    await expect.poll(invited).toEqual([[alice, bob]]);
    expect(await chips(page)).toEqual([alice, bob]);
    // a press while the refusal's toast is shown only closes it
    await expect(page.locator('.toast')).toHaveCount(0, {timeout: 15_000});
    await invite.click();
    await expect.poll(invited).toEqual([[alice, bob], [alice, bob]]);
  });
});

test.describe('picker search', () => {
  test('a picker\'s rows keep their layout while a search is on its way', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'forward')).toBeNull();

    const rowsSelector = '.popup-forward .selector-list-section-content .chatlist a.row';
    await expect.poll(() => page.locator(`${rowsSelector} .row-media`).count()).toBeGreaterThan(1);

    await page.evaluate(async(rowsSelector) => {
      window.pickerOldRows = [...document.querySelectorAll<HTMLElement>(rowsSelector)];
      const path = '/src/components/popupSandbox/environment.ts';
      const {getMockManagers} = await window.e2eImport(path);
      const held = new Promise<void>((resolve) => window.releasePickerSearch = resolve);
      getMockManagers().override({dialogsStorage: {
        getDialogs: () => held.then(() => ({dialogs: [] as any[], count: 0, isEnd: true}))
      }});
    }, rowsSelector);

    await page.locator('.popup-forward .input-search input').fill('zz');
    await expect.poll(() => page.evaluate(() => window.popupSandbox.calls().some((call) => (
      call.manager === 'dialogsStorage' && call.method === 'getDialogs' && (call.args[0] as {query?: string})?.query === 'zz'
    )))).toBe(true);
    await page.waitForTimeout(100);

    const shown = () => page.evaluate(() => {
      const rows = window.pickerOldRows.filter((row) => row.isConnected);
      return {
        connected: rows.length,
        intact: rows.filter((row) => row.querySelector(':scope > .row-media')).length
      };
    });
    const whileWaiting = await shown();
    expect(whileWaiting.connected).toBeGreaterThan(1);
    expect(whileWaiting.intact).toBe(whileWaiting.connected);

    await page.evaluate(() => window.releasePickerSearch());
    await expect.poll(async() => (await shown()).connected).toBe(0);
  });

  test('a picker\'s search leaves no gap where the top peers were', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'forward')).toBeNull();
    await expect(page.locator('.popup-forward-top-peers .chatlist-chat').first()).toBeVisible();

    await page.locator('.popup-forward .input-search input').fill('a');
    await expect.poll(() => page.evaluate(() => {
      const selector = document.querySelector('.popup-forward .selector.active')!;
      const search = selector.querySelector('.selector-search-section-container')!.getBoundingClientRect();
      const list = selector.querySelector('.selector-list-section-container')!.getBoundingClientRect();
      return Math.round(list.top - search.bottom);
    })).toBe(0);
  });
});

test.describe('delete megagroup messages', () => {
  const POPUP = '.popup-delete-megagroup-messages';

  for(const direction of ['ltr', 'rtl'] as const) {
    for(const height of [720, 420]) {
      test(`moderation options are not clipped (${direction}, ${height}px)`, async({page}) => {
        await page.setViewportSize({width: 800, height});
        await preparePopupSandbox(page, false, {a11y: true});
        await page.evaluate((dir) => window.popupSandbox.setDirection(dir), direction);
        expect(await openStory(page, 'deleteMegagroupMessages')).toBeNull();
        await popupSettled(page, POPUP);

        const popup = page.locator(POPUP);
        const permissions = popup.locator(`${POPUP}-permissions`);
        expect((await permissions.boundingBox())!.height).toBe(0);
        const ban = popup.locator('.row').filter({hasText: /^Ban Alice$/});
        await ban.click();
        const toggle = popup.locator(`${POPUP}-expand-row`);
        await toggle.scrollIntoViewIfNeeded();
        const toggleBox = (await toggle.boundingBox())!;
        const scrollBox = (await popup.locator('.popup-scrollable').boundingBox())!;
        const buttonsBox = (await popup.locator('.popup-buttons').boundingBox())!;
        expect(toggleBox.y).toBeGreaterThanOrEqual(scrollBox.y);
        expect(toggleBox.y + toggleBox.height).toBeLessThanOrEqual(scrollBox.y + scrollBox.height);
        expect(scrollBox.y + scrollBox.height).toBeLessThanOrEqual(buttonsBox.y);

        await toggle.click();
        await popupSettled(page, POPUP);
        expect((await permissions.boundingBox())!.height).toBeGreaterThan(0);
        await toggle.scrollIntoViewIfNeeded();
        await toggle.click();
        await popupSettled(page, POPUP);
        expect((await permissions.boundingBox())!.height).toBe(0);
        await page.keyboard.press('Escape');
        await expect(popup).toHaveCount(0);
      });
    }
  }
});
