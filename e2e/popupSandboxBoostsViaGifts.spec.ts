import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox} from './popupSandbox.helpers';
import {trackBrowserErrors} from './accessibility.helpers';

/*
 * The giveaway popup's channels: the popup's own channel comes first and stays, a channel added to
 * the giveaway can be taken out again, and adding more keeps the ones added before.
 */

const EXTRA_CHANNELS = [{id: 888101, title: 'Second Channel'}, {id: 888102, title: 'Third Channel'}];

/** Two more public channels the account has, for the channel picker to offer. */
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

/** Opens the channel picker from the giveaway popup, ticks `titles` and confirms. */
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
  pageErrors = trackBrowserErrors(page).pageErrors;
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

  // the picker opens with the channel added before still ticked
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
