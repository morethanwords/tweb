import {expect, Page} from '@playwright/test';
import {closeStory, openStory, preparePopupSandbox} from './popupSandbox.helpers';
import {openClientPip, useClientPip} from './clientPip.helpers';
import {test} from './workerContext';

/*
 * A popup of the client moved into a Document Picture-in-Picture window stands in that window, and shows and goes on its
 * frames. The window stays up over other tabs while the tab that opened it is hidden, and a hidden tab draws no frames:
 * a popup there shows and goes all the same.
 */

/**
 * Holds the tab's frames back, as the browser does while the tab is hidden: what asks the tab for one waits for good.
 * A headless browser keeps the tab shown whatever is put in front of it, so the tab's `requestAnimationFrame` is taken
 * away instead; the Document PiP window has one of its own and draws on.
 */
async function holdTabFrames(page: Page) {
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
    window.cancelAnimationFrame = () => {};
  });
}

/** The popup sandbox with the client moved into a Document PiP window; gives the window */
async function openSandboxInPip(page: Page) {
  await preparePopupSandbox(page, false);
  return openClientPip(page);
}

/** A text field of the window's own, holding the focus: what a popup over it takes the focus from and gives it back to */
async function focusFieldIn(pip: Page) {
  await pip.evaluate(() => {
    const field = document.createElement('input');
    field.className = 'pip-field';
    document.body.append(field);
    field.focus();
  });
}

/** Shows a popup of `showPeerPopup` (its `show` prop says whether it is shown), keeping its handle on the page */
async function showPeerPopup(page: Page, className: string, options: Record<string, unknown> = {}) {
  await page.evaluate(async({className, options}) => {
    const {default: showPeerPopup} = await window.e2eImport('/src/components/popups/peer.tsx');
    (window as any).peerPopup = showPeerPopup(className, {titleLangKey: 'OpenUrlTitle', buttons: [{langKey: 'OK'}], ...options});
  }, {className, options});
}

/** Stories of popups that wait for frames themselves before they show */
const WAITING_FOR_FRAMES = ['birthday', 'emailSetup', 'gift/transferConfirm', 'gift/upgradePrice'];

test.describe('popups in the Document PiP window', () => {
  useClientPip(test);

  test('one shows and closes there while the tab draws no frames', async({page}) => {
    const pip = await openSandboxInPip(page);
    await holdTabFrames(page);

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
    const pip = await openSandboxInPip(page);
    await holdTabFrames(page);

    for(const id of WAITING_FOR_FRAMES) {
      expect(await openStory(page, id), id).toBeNull();
      await expect.soft(pip.locator('.popup.active'), `${id}: the popup shown in the window`).toBeVisible();
      expect(await closeStory(page, {}, {popupsIn: pip}), `${id}: the popup gone from the window`).toBe(true);
    }
  });

  test('one made in the tab as the client moves into the window gives the focus back there', async({page}) => {
    await preparePopupSandbox(page, false, {a11y: true});
    await holdTabFrames(page);
    // * the window's frames held too, from the moment it opens, so that a field there takes the focus first
    await page.evaluate(() => {
      const pip = window.documentPictureInPicture;
      const requestWindow = pip.requestWindow.bind(pip);
      pip.requestWindow = async(options) => {
        const win = await requestWindow(options);
        const held: FrameRequestCallback[] = [];
        const draw = win.requestAnimationFrame.bind(win);
        win.requestAnimationFrame = (callback) => held.push(callback);
        (window as any).drawPipFrames = () => {
          win.requestAnimationFrame = draw;
          held.splice(0).forEach((callback) => draw(callback));
        };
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
    await preparePopupSandbox(page, false, {a11y: true});
    const pip = await openClientPip(page);
    await focusFieldIn(pip);
    await holdTabFrames(page);
    // * a hidden tab runs its timers a second apart and more; held here for good, given back at the end
    await page.evaluate(() => {
      const held: Array<() => void> = [];
      const setTimeout = window.setTimeout;
      window.setTimeout = ((callback: () => void) => held.push(callback)) as typeof window.setTimeout;
      (window as any).releaseTabTimers = () => {
        window.setTimeout = setTimeout;
        held.splice(0).forEach((callback) => setTimeout(callback, 0));
      };
    });

    await showPeerPopup(page, 'pip-keys', {buttons: [{langKey: 'Cancel', isCancel: true}]});
    await expect(pip.locator('.pip-keys.active'), 'the popup shown in the window').toBeVisible();
    await expect(pip.locator('.pip-keys :focus'), 'the focus in the popup').toHaveCount(1);

    await pip.keyboard.press('Escape');
    await expect(pip.locator('.pip-keys.active'), 'the popup closed').toHaveCount(0);
    await expect(pip.locator('.pip-field'), 'the focus given back to the field').toBeFocused();
    await page.evaluate(() => (window as any).releaseTabTimers());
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

  test('one that opens in the window as it closes shows in the tab', async({page}) => {
    await preparePopupSandbox(page, false);
    for(const id of ['webApp/locationAccess', ...WAITING_FOR_FRAMES]) {
      const pip = await openClientPip(page);
      // * the window draws no frame before it closes: what opens there waits for one of the tab's then
      await pip.evaluate(() => {
        window.requestAnimationFrame = () => 0;
      });
      expect(await openStory(page, id), id).toBeNull();
      await page.evaluate(() => (window as any).clientPip.closeClientPip());
      await expect.poll(() => pip.isClosed(), `${id}: the window closed`).toBe(true);

      await expect.soft(page.locator('.popup.active'), `${id}: the popup shown in the tab`).toBeVisible();
      expect(await closeStory(page, {}), `${id}: the popup gone from the tab`).toBe(true);
    }
  });
});
