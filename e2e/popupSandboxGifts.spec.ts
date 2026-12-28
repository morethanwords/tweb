import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox, trackBrowserErrors} from './popupSandbox.helpers';

test.describe('gift errors and actions', () => {
  for(const [refusal, story, toast] of [
    ['refused', 'gift/transferError', 'An error occurred. Please try again later.'],
    ['refused as too early', 'gift/transferTooEarly', 'You will be able to transfer this gift in 2 hours']
  ]) {
    test(`a gift transfer ${refusal} says why and keeps its confirmation`, async({page}) => {
      await preparePopupSandbox(page, false);
      expect(await openStory(page, story)).toBeNull();
      const popup = page.getByRole('dialog', {name: 'transfer'});
      await popup.getByRole('button', {name: 'Transfer', exact: true}).click();

      await expect(page.locator('.toast')).toHaveText(toast);
      await expect(popup).toBeVisible();
    });
  }

  test('a pinned collectible opened from its notice offers to unpin it, and unpins it', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'gift/info-pinned')).toBeNull();
    const popup = page.locator('.popup-star-gift-info.active');
    await popup.getByRole('button', {name: 'More', exact: true}).click();
    const item = (text: string) => page.locator('.btn-menu.active .btn-menu-item')
    .filter({has: page.locator('.btn-menu-item-text').getByText(text, {exact: true})});
    await expect(item('Unpin')).toBeVisible();
    await expect(item('Pin')).toHaveCount(0);
    await item('Unpin').click();

    const gift = await page.evaluate(async() => (await window.e2eImport('/src/components/popupSandbox/fixtures.ts')).myUniqueStarGift);
    await expect.poll(() => page.evaluate(() => window.popupSandbox.calls()
    .filter(({manager, method}) => manager === 'appGiftsManager' && method === 'togglePinnedGift')
    .map(({args}) => [args[0], args[2]]))).toEqual([[{_: 'inputSavedStarGiftUser', msg_id: gift.saved.msg_id + 100}, false]]);
  });

  for(const dir of ['ltr', 'rtl'] as const) {
    test(`selling a gift waits for confirmation and survives cancellation (${dir})`, async({page}) => {
      await page.clock.install({time: new Date('2024-06-02T00:00:00Z')});
      await preparePopupSandbox(page, false, {a11y: true});
      await page.evaluate((dir) => window.popupSandbox.setDirection(dir), dir);
      expect(await openStory(page, 'gift/info-plain')).toBeNull();
      await page.evaluate(async() => {
        const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
        getMockManagers().override({appGiftsManager: {convertGift: () => true}});
      });

      const gift = page.locator('.popup-star-gift-info.active');
      const sell = gift.getByRole('button', {name: /sell for 400 Stars/i});
      const conversions = () => page.evaluate(() => window.popupSandbox.calls().filter(({manager, method}) => (
        manager === 'appGiftsManager' && method === 'convertGift'
      )).length);
      const confirmation = page.locator('.popup-confirmation.active');

      await sell.focus();
      await page.keyboard.press('Enter');
      await expect(confirmation).toContainText('sell this gift for 400 Stars');
      expect(await conversions()).toBe(0);
      await confirmation.getByRole('button', {name: 'Cancel', exact: true}).click();
      await expect(confirmation).toHaveCount(0);
      await expect(sell).toBeEnabled();
      expect(await conversions()).toBe(0);

      await sell.click();
      await expect(confirmation).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(confirmation).toHaveCount(0);
      await expect(sell).toBeEnabled();
      expect(await conversions()).toBe(0);

      await sell.click();
      await confirmation.getByRole('button', {name: /sell for 400 Stars/i}).click();
      await expect.poll(conversions).toBe(1);
      await expect(gift).toHaveCount(0);
    });
  }

  for(const prepaid of [false, true]) test(`an upgrade${prepaid ? ' paid for someone else' : ''} whose payment form is refused says so and frees its button`, async({page}) => {
    await preparePopupSandbox(page, false);
    await page.evaluate(async(prepaid) => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      getMockManagers().override({appPaymentsManager: {getPaymentForm: () => Promise.reject({type: 'FORM_SUBMIT_FAILED'})}});
      const {default: createStarGiftUpgradePopup} = await window.e2eImport('/src/components/popups/starGiftUpgrade.tsx');
      const {myStarGift, CONTACT_USER_ID} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
      createStarGiftUpgradePopup(prepaid ? {
        gift: {...myStarGift, isIncoming: false, saved: {...myStarGift.saved, prepaid_upgrade_hash: 'hash'}},
        descriptionForPeerId: CONTACT_USER_ID.toPeerId()
      } : {gift: myStarGift});
    }, prepaid);

    const upgrade = page.locator('.popup-star-gift-upgrade.active .popup-footer-button');
    await expect(upgrade).toContainText(/upgrade/i);
    await upgrade.click();
    await expect(page.locator('.toast')).toContainText('An error occurred');
    await expect(upgrade).toBeEnabled();
    await expect(page.locator('.popup-star-gift-upgrade.active')).toHaveCount(1);
  });

  test('a Premium gift whose payment form is refused says so and frees its button', async({page}) => {
    await preparePopupSandbox(page, false);
    await page.evaluate(async() => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      getMockManagers().override({appPaymentsManager: {getPaymentForm: () => Promise.reject({type: 'FORM_SUBMIT_FAILED'})}});
    });
    expect(await openStory(page, 'giftPremium')).toBeNull();

    const gift = page.locator('.popup-gift-premium.active .popup-footer-button, .popup.active .popup-footer-button').first();
    await gift.click();
    await expect(page.locator('.toast')).toContainText('An error occurred');
    await expect(gift).toBeEnabled();
  });
});

test.describe('boosts via gifts', () => {
  const EXTRA_CHANNELS = [{id: 888101, title: 'Second Channel'}, {id: 888102, title: 'Third Channel'}];

  async function addChannels(page: Page) {
    await page.evaluate(async(channels) => {
      const {peers, dialogs, channelChat} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
      const {seedMirror} = await window.e2eImport('/src/components/popupSandbox/bootstrapState.ts');
      const channelDialog = dialogs.find(({peerId}: {peerId: PeerId}) => peerId === channelChat.id.toPeerId(true));
      for(const {id, title} of channels) {
        const peerId = id.toPeerId(true);
        const chat = {...channelChat, id, title, username: `sandbox_${id}`, pFlags: {broadcast: true}};
        peers[peerId] = chat;
        seedMirror('peers', '' + peerId, chat);
        dialogs.push({...channelDialog, peerId, peer: {_: 'peerChannel', channel_id: '' + id}});
      }
    }, EXTRA_CHANNELS);
  }

  async function pickChannels(page: Page, titles: string[]) {
    await page.locator('.popup-boosts .btn', {hasText: 'Add Channel'}).click();
    const picker = page.locator('.popup-forward.active');
    await expect(picker).toBeVisible();
    for(const title of titles) {
      await picker.locator('.selector-list-section-content .row', {hasText: title}).click();
    }

    await picker.locator('.popup-footer-button').click();
    await expect(picker).toHaveCount(0);
  }

  let pageErrors: string[];
  test.beforeEach(async({page}) => {
    ({pageErrors} = trackBrowserErrors(page));
    await preparePopupSandbox(page, false);
    await addChannels(page);
    expect(await openStory(page, 'boostsViaGifts')).toBeNull();
  });

  test.afterEach(() => {
    expect(pageErrors).toEqual([]);
  });

  const channelRows = (page: Page) => page.locator('.popup-boosts.active .popup-boosts-channel');

  test('adding more channels keeps the ones added before', async({page}) => {
    const channels = channelRows(page);
    await expect(channels).toHaveText([/Sandbox Channel/]);

    await pickChannels(page, ['Second Channel']);
    await expect(channels).toHaveText([/Sandbox Channel/, /Second Channel/]);

    await pickChannels(page, ['Third Channel']);
    await expect(channels).toHaveText([/Sandbox Channel/, /Second Channel/, /Third Channel/]);
  });

  test('an added channel can be taken out, the popup\'s own one cannot', async({page}) => {
    const channels = channelRows(page);
    await pickChannels(page, ['Second Channel', 'Third Channel']);
    await expect(channels).toHaveText([/Sandbox Channel/, /Second Channel/, /Third Channel/]);

    await channels.nth(1).click({button: 'right'});
    const menu = page.locator('.btn-menu.active');
    const remove = menu.locator('.btn-menu-item', {hasText: 'Remove'});
    await expect(remove).toBeVisible();
    await remove.click();
    await expect(channels).toHaveText([/Sandbox Channel/, /Third Channel/]);

    await channels.nth(0).click({button: 'right'});
    await page.waitForTimeout(300);
    await expect(menu).toHaveCount(0);
  });
});

for(const [action, story, button, text] of [
  ['an upgrade', 'gift/upgradePriceChanged', '.popup-star-gift-upgrade .popup-footer-button', /The price of this upgrade has changed and now is\W+1\s200\./],
  ['a transfer', 'gift/transferPriceChanged', 'button:has-text("Transfer for")', /The price of this transfer has changed and now is\W+50\./]
] as const) {
  test(`${action} that costs more than its button says is asked about, not paid`, async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, story)).toBeNull();
    await page.locator(button).first().click();
    const question = page.locator('.popup').filter({hasText: 'Price change!'});
    await expect(question).toContainText(text);
    await question.getByRole('button', {name: 'Cancel', exact: true}).click();
    await expect(question).toHaveCount(0);
    expect(await page.evaluate(() => window.popupSandbox.calls().filter(({method}) => method === 'sendStarsForm'))).toEqual([]);
  });
}
