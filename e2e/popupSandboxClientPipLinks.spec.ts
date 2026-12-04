import {expect, Page} from '@playwright/test';
import {preparePopupSandbox} from './popupSandbox.helpers';
import {holdLength, MASKED_URL_POPUP, maskedUrlOpenButton, test} from './openUrl.helpers';

/*
 * The client moved into a Document Picture-in-Picture window takes its links there. A link's inline `onclick` runs as
 * code of that window, and a click on a link happens in its document: a masked link asks before it opens there as it
 * does in the tab, and again in the tab once the client is back; in the Electron app a link, and the Open of that
 * question, go to the system browser.
 */

const MASKED_URL = 'https://attacker.example/login';
const PLAIN_URL = 'https://example.org/page';

/**
 * Puts a text with a masked link and a plain one into the sandbox, as a message shows them (`electron`: with the
 * Electron app's bridge, which writes down the addresses it is handed instead of opening them), and moves the client
 * into a Document PiP window by a press, as its menu entry does. Gives that window.
 */
async function openLinksInPip(page: Page, electron: boolean) {
  await page.evaluate(async({electron, maskedUrl, plainUrl}) => {
    const opened: string[] = (window as any).openedExternally = [];
    if(electron) (window as any).electronHelpers = {openExternal: (url: string) => opened.push(url)};
    const [{default: addAnchorListener}, {default: wrapRichText}, {confirmOpenLink}, clientPip] = await Promise.all([
      window.e2eImport('/src/helpers/addAnchorListener.ts'),
      window.e2eImport('/src/lib/richTextProcessor/wrapRichText.ts'),
      window.e2eImport('/src/components/popups/confirmOpenUrl.ts'),
      window.e2eImport('/src/components/clientPip.tsx')
    ]);
    (window as any).clientPip = clientPip;
    // * the masked link's handler, as the app's link processor sets it
    addAnchorListener({name: 'showMaskedAlert', callback: ({element}: {element: HTMLAnchorElement}) => confirmOpenLink(element)});

    // * a link whose text is not its address, and one whose text is
    const text = 'masked ' + plainUrl;
    const message = document.createElement('div');
    message.className = 'pip-links';
    message.style.cssText = 'position:fixed;top:0;inset-inline-start:0;z-index:1;padding:16px;font-size:20px;background:#fff';
    message.append(wrapRichText(text, {entities: [
      {_: 'messageEntityTextUrl', offset: 0, length: 6, url: maskedUrl},
      {_: 'messageEntityUrl', offset: 7, length: plainUrl.length}
    ]}));
    // * a link button whose press beside its link, on its padding, hands the press to the link, as Instant View's do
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

    const button = document.createElement('button');
    button.className = 'pip-open';
    button.textContent = 'Picture-in-Picture';
    button.style.cssText = 'position:fixed;bottom:0;inset-inline-start:0;z-index:1';
    button.addEventListener('click', () => clientPip.default(), {once: true});
    document.body.append(button);
  }, {electron, maskedUrl: MASKED_URL, plainUrl: PLAIN_URL});

  const pip = page.context().waitForEvent('page');
  await page.locator('.pip-open').click();
  await page.waitForFunction(() => (window as any).clientPip.isClientPipOpen());
  return pip;
}

const maskedLink = (page: Page) => page.locator('.pip-links a', {hasText: 'masked'});
const cancelQuestion = async(page: Page) => {
  await page.locator(`${MASKED_URL_POPUP}.active .popup-button`, {hasText: /cancel/i}).click();
  await expect(page.locator(MASKED_URL_POPUP)).toHaveCount(0);
};
const openedExternally = (page: Page) => page.evaluate(() => (window as any).openedExternally as string[]);

test.describe('links in the Document PiP window', () => {
  // * routes of their own: the context's go with it
  test.use({freshContext: true});
  test.skip(({browserName}) => browserName !== 'chromium', 'Document Picture-in-Picture is Chromium\'s alone');

  test('a masked link asks before it opens, there and back in the tab', async({page, recordFollowedLinks}) => {
    await preparePopupSandbox(page, false);
    const followedInTab = await recordFollowedLinks();
    const pip = await openLinksInPip(page, false);
    const followedInPip = await recordFollowedLinks(pip);

    await maskedLink(pip).click();
    await expect(pip.locator(`${MASKED_URL_POPUP}.active`)).toBeVisible();
    expect(await followedInPip(), 'followed by the press on the link').toEqual([]);

    await cancelQuestion(pip);
    // * and so does a press beside a link button's link, which hands it the click
    await pip.locator('.pip-link-button').click({position: {x: 8, y: 8}});
    await expect(pip.locator(`${MASKED_URL_POPUP}.active`)).toBeVisible();
    expect(await followedInPip(), 'followed by the press beside the link').toEqual([]);

    await cancelQuestion(pip);
    // * the window closes with the client back in the tab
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
