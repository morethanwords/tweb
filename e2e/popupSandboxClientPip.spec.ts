import {expect, Page} from '@playwright/test';
import {closeStory, openStory, preparePopupSandbox} from './popupSandbox.helpers';
import {closeClientPip, openClientPip, useClientPip} from './clientPip.helpers';
import {holdLength, MASKED_URL_POPUP, maskedUrlOpenButton, test} from './openUrl.helpers';

test.describe('links in the Document PiP window', () => {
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
        link!.click();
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
    await closeClientPip(page, pip);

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

test.describe('popups in the Document PiP window', () => {
  /**
   * A headless browser keeps the tab shown whatever is put in front of it, so the tab's `requestAnimationFrame` is taken
   * away instead; the Document PiP window has one of its own and draws on.
   */
  async function holdTabFrames(page: Page) {
    await page.evaluate(() => {
      window.requestAnimationFrame = () => 0;
      window.cancelAnimationFrame = () => {};
    });
  }

  function defineHoldCalls(page: Page) {
    return page.evaluate(() => {
      (window as any).holdCalls = (win: Window, method: 'setTimeout' | 'requestAnimationFrame', release: string) => {
        const held: Array<() => void> = [];
        const original = win[method] as (callback: () => void) => number;
        (win as any)[method] = (callback: () => void) => held.push(callback);
        (window as any)[release] = () => {
          (win as any)[method] = original;
          held.splice(0).forEach((callback) => original.call(win, callback));
        };
      };
    });
  }

  async function holdTabTimers(page: Page) {
    await defineHoldCalls(page);
    await page.evaluate(() => (window as any).holdCalls(window, 'setTimeout', 'releaseTabTimers'));
  }

  async function holdTab(page: Page) {
    await holdTabFrames(page);
    await holdTabTimers(page);
  }

  function releaseTabTimers(page: Page) {
    return page.evaluate(() => (window as any).releaseTabTimers());
  }

  async function openSandboxInPip(page: Page, {a11y = false, holdFrames = false} = {}) {
    await preparePopupSandbox(page, false, {a11y});
    const pip = await openClientPip(page);
    if(holdFrames) await holdTabFrames(page);
    return pip;
  }

  async function openPollLinkEditor(page: Page, pip: Page) {
    expect(await openStory(page, 'pollLink/editor')).toBeNull();
    await expect(pip.locator('.popup.active input[name="url"]'), 'the link\'s field, given the focus').toBeFocused();
  }

  async function focusFieldIn(pip: Page) {
    await pip.evaluate(() => {
      const field = document.createElement('input');
      field.className = 'pip-field';
      document.body.append(field);
      field.focus();
    });
  }

  async function showPeerPopup(page: Page, className: string, options: Record<string, unknown> = {}) {
    await page.evaluate(async({className, options}) => {
      const {default: showPeerPopup} = await window.e2eImport('/src/components/popups/peer.tsx');
      (window as any).peerPopup = showPeerPopup(className, {titleLangKey: 'OpenUrlTitle', buttons: [{langKey: 'OK'}], ...options});
    }, {className, options});
  }

  const WAITING_FOR_FRAMES = ['birthday', 'emailSetup', 'gift/transferConfirm', 'gift/upgradePrice'];

  useClientPip(test);

  test('one shows and closes there while the tab draws no frames', async({page}) => {
    const pip = await openSandboxInPip(page, {holdFrames: true});

    expect(await openStory(page, 'webApp/locationAccess')).toBeNull();
    await expect(pip.locator('.popup.active'), 'the popup shown in the window').toBeVisible();

    await pip.locator('.popup .popup-button', {hasText: /decline/i}).click();
    await expect(pip.locator('.popup'), 'the popup gone from the window').toHaveCount(0);
  });

  test('one its show prop takes back goes, and one it brings comes, while the tab draws no frames', async({page}) => {
    const pip = await openSandboxInPip(page);

    await showPeerPopup(page, 'pip-shown');
    await expect(pip.locator('.pip-shown.active'), 'the popup shown while the tab draws').toBeVisible();
    await holdTabFrames(page);

    await page.evaluate(() => (window as any).peerPopup.hide());
    await expect(pip.locator('.pip-shown'), 'the popup its prop took back').toHaveCount(0);

    await showPeerPopup(page, 'pip-deferred', {deferShow: true});
    await page.evaluate(() => (window as any).peerPopup.show());
    await expect(pip.locator('.pip-deferred.active'), 'the popup its prop brought').toBeVisible();

    await pip.locator('.pip-deferred .popup-button', {hasText: /cancel/i}).click();
    await expect(pip.locator('.pip-deferred'), 'the popup closed by its Cancel').toHaveCount(0);
  });

  test('those that wait for frames before they show come too, while the tab draws no frames', async({page}) => {
    const pip = await openSandboxInPip(page, {holdFrames: true});

    for(const id of WAITING_FOR_FRAMES) {
      expect(await openStory(page, id), id).toBeNull();
      await expect.soft(pip.locator('.popup.active'), `${id}: the popup shown in the window`).toBeVisible();
      expect(await closeStory(page, {}, {popupsIn: pip}), `${id}: the popup gone from the window`).toBe(true);
    }
  });

  test('one made in the tab as the client moves into the window gives the focus back there', async({page}) => {
    await preparePopupSandbox(page, false, {a11y: true});
    await holdTabFrames(page);
    await defineHoldCalls(page);
    await page.evaluate(() => {
      const pip = window.documentPictureInPicture;
      if(!pip) throw new Error('documentPictureInPicture is not available');
      const requestWindow = pip.requestWindow.bind(pip);
      pip.requestWindow = async(options) => {
        const win = await requestWindow(options);
        (window as any).holdCalls(win, 'requestAnimationFrame', 'drawPipFrames');
        return win;
      };
    });
    await showPeerPopup(page, 'pip-moved', {buttons: [{langKey: 'Cancel', isCancel: true}]});

    const pip = await openClientPip(page);
    await focusFieldIn(pip);
    await page.evaluate(() => (window as any).drawPipFrames());
    await expect(pip.locator('.pip-moved.active'), 'the popup shown in the window').toBeVisible();
    await expect(pip.locator('.pip-moved :focus'), 'the focus in the popup').toHaveCount(1);

    await pip.keyboard.press('Escape');
    await expect(pip.locator('.pip-moved'), 'the popup closed').toHaveCount(0);
    await expect(pip.locator('.pip-field'), 'the focus given back to the field').toBeFocused();
  });

  test('one shown there takes the keys at once, while the tab holds its timers back', async({page}) => {
    const pip = await openSandboxInPip(page, {a11y: true});
    await focusFieldIn(pip);
    await holdTab(page);

    await showPeerPopup(page, 'pip-keys', {buttons: [{langKey: 'Cancel', isCancel: true}]});
    await expect(pip.locator('.pip-keys.active'), 'the popup shown in the window').toBeVisible();
    await expect(pip.locator('.pip-keys :focus'), 'the focus in the popup').toHaveCount(1);

    await pip.keyboard.press('Escape');
    await expect(pip.locator('.pip-keys.active'), 'the popup closed').toHaveCount(0);
    await expect(pip.locator('.pip-field'), 'the focus given back to the field').toBeFocused();
    await releaseTabTimers(page);
  });

  test('the attachment popup there sends on a press, while the tab holds its timers back', async({page}) => {
    const pip = await openSandboxInPip(page);
    expect(await openStory(page, 'newMedia/paidPhoto')).toBeNull();
    const popup = pip.locator('.popup-new-media.active');
    await expect(popup.locator('.popup-item-media img')).toBeVisible();
    await page.evaluate(() => window.popupSandbox.calls().splice(0));
    await holdTabTimers(page);

    await popup.locator('.simple-message-input-confirm').click();
    await expect(popup, 'the popup closed by its send').toHaveCount(0);
    const sent = await page.evaluate(() => window.popupSandbox.calls()
    .filter(({manager, method}) => manager === 'appMessagesManager' && method === 'sendGrouped').length);
    expect(sent, 'the photo sent').toBe(1);
    await releaseTabTimers(page);
  });

  test('one shown there takes the focus off the field it covers', async({page}) => {
    const pip = await openSandboxInPip(page);
    await focusFieldIn(pip);

    await showPeerPopup(page, 'pip-covering');
    await expect(pip.locator('.pip-covering.active'), 'the popup shown in the window').toBeVisible();
    await expect(pip.locator('.pip-field'), 'the field under the popup').not.toBeFocused();
    await pip.keyboard.type('x');
    await expect(pip.locator('.pip-field'), 'the field under the popup, after a key').toHaveValue('');
  });

  test('one that gives its field the focus once shown gives it there, while the tab draws no frames', async({page}) => {
    const pip = await openSandboxInPip(page, {holdFrames: true});

    await openPollLinkEditor(page, pip);
  });

  test('one that readies its media once drawn readies it there, while the tab draws no frames', async({page}) => {
    const pip = await openSandboxInPip(page, {a11y: true, holdFrames: true});

    expect(await openStory(page, 'newMedia')).toBeNull();
    await expect(pip.locator('.popup.active .popup-item-media-more'), 'the photo\'s menu, ready once it is drawn').toBeEnabled();
  });

  test('a scroll there is measured while the tab draws no frames and holds its timers back', async({page}) => {
    const pip = await openSandboxInPip(page);
    await openPollLinkEditor(page, pip);
    const scrollable = pip.locator('.popup.active .popup-scrollable');
    await scrollable.evaluate((element) => {
      element.style.maxHeight = '24px';
      element.scrollTop = 1;
    });
    await expect(scrollable, 'the scroll, off its start').not.toHaveClass(/\bscrolled-start\b/);
    await scrollable.evaluate((element) => element.scrollTop = 0);
    await expect(scrollable, 'the scroll, back at its start').toHaveClass(/\bscrolled-start\b/);
    await expect(scrollable, 'the scroll, away from its end').not.toHaveClass(/\bscrolled-end\b/);
    await holdTab(page);

    await scrollable.evaluate((element) => element.scrollTop = element.scrollHeight);
    await expect(scrollable, 'the scroll, measured away from its start').not.toHaveClass(/\bscrolled-start\b/);
    await expect(scrollable, 'the scroll, measured at its end').toHaveClass(/\bscrolled-end\b/);
    await releaseTabTimers(page);
  });

  test('one that opens in the window as it closes shows in the tab', async({page}) => {
    await preparePopupSandbox(page, false);
    for(const id of ['webApp/locationAccess', ...WAITING_FOR_FRAMES]) {
      const pip = await openClientPip(page);
      await pip.evaluate(() => {
        window.requestAnimationFrame = () => 0;
      });
      expect(await openStory(page, id), id).toBeNull();
      await closeClientPip(page, pip, `${id}: the window closed`);

      await expect.soft(page.locator('.popup.active'), `${id}: the popup shown in the tab`).toBeVisible();
      expect(await closeStory(page, {}), `${id}: the popup gone from the tab`).toBe(true);
    }
  });
});

test.describe('pictures in the Document PiP window', () => {
  const COLOR = [200, 100, 50];
  const SIZE = [32, 16];
  const NAMES = ['revoked', 'alive', 'revoked-there'];

  /** Loaded pictures, one for each of `names`, filled in one half and clear in the other */
  async function addPictures(page: Page, names = NAMES, size = SIZE) {
    await page.evaluate(async({color, names, size: [width, height]}) => {
      const [{default: canvasToBlob}, {default: loadDecodedImage}] = await Promise.all([
        window.e2eImport('/src/helpers/canvas/canvasToBlob.ts'),
        window.e2eImport('/src/helpers/dom/loadDecodedImage.ts')
      ]);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = `rgb(${color})`;
      context.fillRect(0, 0, width / 2, height);
      const blob = await canvasToBlob(canvas);

      const pictures = document.createElement('div');
      pictures.className = 'pip-pictures';
      for(const name of names) {
        const image = await loadDecodedImage(URL.createObjectURL(blob));
        image.className = name;
        pictures.append(image);
      }
      document.body.append(pictures);
    }, {color: COLOR, names, size});
  }

  const picture = (window: Page, name: string) => window.locator(`.pip-pictures .${name}`);
  const src = (window: Page, name: string) => picture(window, name).getAttribute('src');
  const revoke = async(page: Page, window: Page, name: string) => {
    await page.evaluate((url) => URL.revokeObjectURL(url!), await src(window, name));
  };
  const naturalSize = (window: Page, name: string) => picture(window, name)
  .evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight]);

  async function expectPicture(window: Page, name: string, where: string) {
    await expect.poll(() => naturalSize(window, name), `the size of the ${name} picture, ${where}`).toEqual(SIZE);
    const {filled, clear} = await picture(window, name).evaluate((image: HTMLImageElement) => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const pixel = (x: number) => Array.from(context.getImageData(canvas.width * x, canvas.height / 2, 1, 1).data);
      return {filled: pixel(.2), clear: pixel(.8)};
    });
    COLOR.forEach((value, i) => expect(Math.abs(filled[i] - value), `the ${name} picture's colour, ${where}: ${filled}`).toBeLessThan(8));
    expect([filled[3], clear[3]], `the ${name} picture, opaque and clear where it was, ${where}`).toEqual([255, 0]);
  }

  useClientPip(test);

  test('stay there and back in the tab, though their URLs are revoked', async({page}) => {
    await preparePopupSandbox(page, false);
    await addPictures(page);
    await revoke(page, page, 'revoked');
    const aliveSrc = await src(page, 'alive');

    const pip = await openClientPip(page);
    for(const name of NAMES) await expectPicture(pip, name, 'in the window');
    expect(await src(pip, 'alive'), 'a picture whose URL is alive, loaded from it').toBe(aliveSrc);
    await revoke(page, pip, 'revoked-there');

    await closeClientPip(page, pip);
    for(const name of NAMES) await expectPicture(page, name, 'back in the tab');
    expect(await src(page, 'alive'), 'a picture whose URL is alive, back from it').toBe(aliveSrc);
  });

  test('come back as the window is closed by its own button, one made by it too', async({page}) => {
    await preparePopupSandbox(page, false);
    await addPictures(page);
    await revoke(page, page, 'revoked');
    const pip = await openClientPip(page);
    await expectPicture(pip, 'revoked', 'in the window');
    await picture(pip, 'alive').evaluate(async(image: HTMLImageElement) => {
      const made = document.createElement('img');
      made.className = 'made-there';
      // a URL of the window's own goes with it
      made.src = URL.createObjectURL(await (await fetch(image.src)).blob());
      await made.decode();
      image.after(made);
    });

    await pip.close();
    await page.waitForFunction(() => !(window as any).clientPip.isClientPipOpen());
    for(const name of [...NAMES, 'made-there']) await expectPicture(page, name, 'back in the tab');
  });

  test('are kept no larger than they are shown, and as they are when hidden', async({page}) => {
    await preparePopupSandbox(page, false);
    await addPictures(page, ['small', 'hidden'], [800, 600]);
    for(const [name, css] of [['small', 'width:100px'], ['hidden', 'display:none']]) {
      await picture(page, name).evaluate((image, css) => image.style.cssText = css, css);
      await revoke(page, page, name);
    }

    const pip = await openClientPip(page);
    await expect.poll(() => naturalSize(pip, 'small'), 'the small picture in the window').toEqual([150, 113]);
    await expect.poll(() => naturalSize(pip, 'hidden'), 'the hidden picture in the window').toEqual([800, 600]);

    await closeClientPip(page, pip);
    await expect.poll(() => naturalSize(page, 'small'), 'the small picture back in the tab').toEqual([150, 113]);
  });
});
