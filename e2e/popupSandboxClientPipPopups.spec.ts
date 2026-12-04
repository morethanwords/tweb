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

/**
 * Puts `holdCalls(win, method, release)` on the page: what `win[method]` is given from then on waits — as the timers of a
 * hidden tab do, a second apart and more, or the frames of a window that draws nothing yet — till `window[release]()`
 * puts the method back and hands all of it over
 */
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

/** Holds the tab's timers back, here for good, till `releaseTabTimers` runs what was set meanwhile */
async function holdTabTimers(page: Page) {
  await defineHoldCalls(page);
  await page.evaluate(() => (window as any).holdCalls(window, 'setTimeout', 'releaseTabTimers'));
}

/** The tab as the browser keeps it while hidden: its frames held back for good, its timers till `releaseTabTimers` */
async function holdTab(page: Page) {
  await holdTabFrames(page);
  await holdTabTimers(page);
}

function releaseTabTimers(page: Page) {
  return page.evaluate(() => (window as any).releaseTabTimers());
}

/**
 * The popup sandbox (with the keyboard layer, `a11y`) with the client moved into a Document PiP window, and the tab's
 * frames held back after (`holdFrames`); gives the window
 */
async function openSandboxInPip(page: Page, {a11y = false, holdFrames = false} = {}) {
  await preparePopupSandbox(page, false, {a11y});
  const pip = await openClientPip(page);
  if(holdFrames) await holdTabFrames(page);
  return pip;
}

/** Opens the editor of a poll's link, in the window `pip` the client is in, and waits for its field to take the focus */
async function openPollLinkEditor(page: Page, pip: Page) {
  expect(await openStory(page, 'pollLink/editor')).toBeNull();
  await expect(pip.locator('.popup.active input[name="url"]'), 'the link\'s field, given the focus').toBeFocused();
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
    // * the window's frames held too, from the moment it opens, so that a field there takes the focus first
    await page.evaluate(() => {
      const pip = window.documentPictureInPicture;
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
    // * the photo's menu button is the keyboard layer's
    const pip = await openSandboxInPip(page, {a11y: true, holdFrames: true});

    expect(await openStory(page, 'newMedia')).toBeNull();
    await expect(pip.locator('.popup.active .popup-item-media-more'), 'the photo\'s menu, ready once it is drawn').toBeEnabled();
  });

  test('a scroll there is measured while the tab draws no frames and holds its timers back', async({page}) => {
    const pip = await openSandboxInPip(page);
    // * the link's field takes the focus a couple of frames after the popup shows, which scrolls it into view
    await openPollLinkEditor(page, pip);
    const scrollable = pip.locator('.popup.active .popup-scrollable');
    // * shorter than what it holds, so that it scrolls, and measured once off its start and once back at it, while the
    // * tab still draws: the popup has settled and its ends are known with its overflow, so that only a measurement of
    // * the scroll can change them from here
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
