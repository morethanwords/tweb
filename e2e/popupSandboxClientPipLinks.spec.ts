import {expect, Page} from '@playwright/test';
import {preparePopupSandbox} from './popupSandbox.helpers';
import {openClientPip, useClientPip} from './clientPip.helpers';
import {holdLength, MASKED_URL_POPUP, maskedUrlOpenButton, test} from './openUrl.helpers';

const MASKED_URL = 'https://attacker.example/login';
const PLAIN_URL = 'https://example.org/page';

async function openLinksInPip(page: Page, electron: boolean) {
  await page.evaluate(async({electron, maskedUrl, plainUrl}) => {
    const opened: string[] = (window as any).openedExternally = [];
    if(electron) (window as any).electronHelpers = {openExternal: (url: string) => opened.push(url)};
    const [{default: addAnchorListener}, {default: wrapRichText}, {confirmOpenLink}] = await Promise.all([
      window.e2eImport('/src/helpers/addAnchorListener.ts'),
      window.e2eImport('/src/lib/richTextProcessor/wrapRichText.ts'),
      window.e2eImport('/src/components/popups/confirmOpenUrl.ts')
    ]);
    addAnchorListener({name: 'showMaskedAlert', callback: ({element}: {element: HTMLAnchorElement}) => confirmOpenLink(element)});

    const text = 'masked ' + plainUrl;
    const message = document.createElement('div');
    message.className = 'pip-links';
    message.style.cssText = 'position:fixed;top:0;inset-inline-start:0;z-index:1;padding:16px;font-size:20px;background:#fff';
    message.append(wrapRichText(text, {entities: [
      {_: 'messageEntityTextUrl', offset: 0, length: 6, url: maskedUrl},
      {_: 'messageEntityUrl', offset: 7, length: plainUrl.length}
    ]}));
    const linkButton = document.createElement('div');
    linkButton.className = 'pip-link-button';
    linkButton.style.cssText = 'padding:8px 48px;background:#eee';
    linkButton.append(wrapRichText('button', {entities: [{_: 'messageEntityTextUrl', offset: 0, length: 6, url: maskedUrl}]}));
    linkButton.addEventListener('click', (e) => {
      const link = linkButton.querySelector('a');
      if(e.target === link) return;
      e.preventDefault();
      link.click();
    });
    message.append(linkButton);
    document.body.append(message);
  }, {electron, maskedUrl: MASKED_URL, plainUrl: PLAIN_URL});

  return openClientPip(page);
}

const maskedLink = (page: Page) => page.locator('.pip-links a', {hasText: 'masked'});
const cancelQuestion = async(page: Page) => {
  await page.locator(`${MASKED_URL_POPUP}.active .popup-button`, {hasText: /cancel/i}).click();
  await expect(page.locator(MASKED_URL_POPUP)).toHaveCount(0);
};
const openedExternally = (page: Page) => page.evaluate(() => (window as any).openedExternally as string[]);

test.describe('links in the Document PiP window', () => {
  useClientPip(test);

  test('a masked link asks before it opens, there and back in the tab', async({page, recordFollowedLinks}) => {
    await preparePopupSandbox(page, false);
    const followedInTab = await recordFollowedLinks();
    const pip = await openLinksInPip(page, false);
    const followedInPip = await recordFollowedLinks(pip);

    await maskedLink(pip).click();
    await expect(pip.locator(`${MASKED_URL_POPUP}.active`)).toBeVisible();
    expect(await followedInPip(), 'followed by the press on the link').toEqual([]);

    await cancelQuestion(pip);
    await pip.locator('.pip-link-button').click({position: {x: 8, y: 8}});
    await expect(pip.locator(`${MASKED_URL_POPUP}.active`)).toBeVisible();
    expect(await followedInPip(), 'followed by the press beside the link').toEqual([]);

    await cancelQuestion(pip);
    await page.evaluate(() => (window as any).clientPip.closeClientPip());
    await expect.poll(() => pip.isClosed()).toBe(true);

    await maskedLink(page).click();
    await expect(page.locator(`${MASKED_URL_POPUP}.active`)).toBeVisible();
    expect(await followedInTab(), 'followed by the press on the link back in the tab').toEqual([]);
  });

  test('in the Electron app, a link and the Open of a masked one go to the system browser', async({page, recordFollowedLinks}) => {
    await preparePopupSandbox(page, false);
    const pip = await openLinksInPip(page, true);
    const followedInPip = await recordFollowedLinks(pip);

    await pip.locator('.pip-links a', {hasText: 'example.org'}).click();
    await expect.poll(() => openedExternally(page)).toEqual([PLAIN_URL]);

    await maskedLink(pip).click();
    const open = maskedUrlOpenButton(pip);
    await expect(open).toBeVisible();
    await holdLength(page);
    await open.click();
    await expect.poll(() => openedExternally(page)).toEqual([PLAIN_URL, MASKED_URL]);
    expect(await followedInPip(), 'left for the window to follow').toEqual([]);
  });
});
