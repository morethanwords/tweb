import {expect, Page, test} from '@playwright/test';
import {editMessageLocally, openChat, openChatList} from './chatList.helpers';

type Faked = {peerId: number, mid: number, original: any, autoDownloadOff: boolean};

async function prepare(page: Page): Promise<Faked> {
  return page.evaluate(async() => {
    const w = window as any;
    const managers = w.rootScope.managers;
    const peerId = w.rootScope.myId;
    const {history} = await managers.appMessagesManager.getHistory({peerId, limit: 20, offsetId: 0});
    let original: any;
    for(const mid of history) {
      const message = await managers.appMessagesManager.getMessageByPeer(peerId, mid);
      if(message?._ === 'message' && !message.grouped_id) {
        original = message;
        break;
      }
    }

    if(!original) return;
    const [appSettings, setAppSettings] = w.useAppSettings();
    const autoDownloadOff = !!appSettings.autoDownloadNew.pFlags.disabled;
    await setAppSettings('autoDownloadNew', 'pFlags', 'disabled', true);
    return {peerId, mid: original.mid, original, autoDownloadOff};
  });
}

async function fakeLinkPreview(page: Page, {original, mid}: Faked) {
  const url = 'https://telegram.org/';
  const id = '' + Date.now();
  await editMessageLocally(page, original, {
    url,
    webpage: {
      pFlags: {has_large_media: true},
      display_url: 'telegram.org',
      type: 'article',
      site_name: 'Telegram',
      title: 'A page',
      description: 'A page with a photo',
      cached_page: {_: 'page', pFlags: {}, url, blocks: [], photos: [], documents: []},
      photo: {
        _: 'photo',
        pFlags: {},
        id,
        access_hash: '0',
        file_reference: [],
        date: original.date,
        sizes: [
          {_: 'photoStrippedSize', type: 'i', bytes: [1, 25, 40]},
          {_: 'photoSize', type: 'x', w: 800, h: 500, size: 50_000}
        ],
        dc_id: 2
      }
    }
  });

  await page.evaluate((mid) => {
    const bubble = (window as any).appImManager.chat.bubbles.chatInner.querySelector(`.bubble[data-mid="${mid}"]`);
    bubble?.scrollIntoView({block: 'center'});
  }, mid);
  await expect.poll(() => page.evaluate((mid) => {
    const bubble = (window as any).appImManager.chat.bubbles.chatInner.querySelector(`.bubble[data-mid="${mid}"]`);
    return !!bubble?.querySelector('.webpage .webpage-preview .preloader-container.manual');
  }, mid), {message: 'the preview\'s photo did not wait for a press to download', timeout: 15_000}).toBe(true);
  await page.waitForTimeout(500);
}

async function putBack(page: Page, {original, autoDownloadOff}: Faked) {
  await page.evaluate((autoDownloadOff) => {
    (window as any).useAppSettings()[1]('autoDownloadNew', 'pFlags', 'disabled', autoDownloadOff || undefined);
  }, autoDownloadOff).catch(() => {});
  await editMessageLocally(page, original).catch(() => {});
}

function armPress(page: Page, {mid}: Faked) {
  return page.evaluate((mid) => {
    const w = window as any;
    const bubble = w.appImManager.chat.bubbles.chatInner.querySelector(`.bubble[data-mid="${mid}"]`);
    const media: HTMLElement = bubble.querySelector('.webpage .webpage-preview');
    const button: HTMLElement = media.querySelector('.preloader-container.manual');
    const counts = w.__webPageMediaPress = {button: 0, preview: 0, followed: 0};
    const box: HTMLElement = bubble.querySelector('.webpage');
    const callbacks: WeakMap<HTMLElement, Function> = w.appImManager.chat.bubbles.webPageClickCallbacks;
    if(!callbacks.has(box)) return;
    callbacks.set(box, () => counts.preview++);
    for(const type of ['mousedown', 'click']) {
      button.addEventListener(type, (e) => {
        counts.button++;
        e.preventDefault();
        e.stopImmediatePropagation();
      }, {capture: true});
    }

    window.addEventListener('click', (e) => {
      if(!e.defaultPrevented && (e.target as HTMLElement).closest?.('a[href]')) counts.followed++;
      e.preventDefault();
    }, {once: true});

    const rect = media.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const x = rect.left + 16, y = rect.top + 16;
    const target = document.elementFromPoint(x, y);
    return {
      x,
      y,
      onPhoto: media.contains(target) && !button.contains(target),
      clear: x < buttonRect.left || y < buttonRect.top
    };
  }, mid);
}

async function pressPhoto(page: Page, faked: Faked, press: (x: number, y: number) => Promise<void>) {
  await fakeLinkPreview(page, faked);
  const at = await armPress(page, faked);
  expect(at, 'the preview has no Instant View to open').toBeTruthy();
  expect(at.onPhoto && at.clear, 'nowhere on the photo to press off its download button').toBe(true);
  await press(at.x, at.y);
  await page.waitForTimeout(500);

  const counts = await page.evaluate(() => (window as any).__webPageMediaPress);
  expect(counts.button, 'the photo\'s download button was not handed the press').toBe(1);
  expect(counts.preview, 'the preview opened its Instant View too').toBe(0);
  expect(counts.followed, 'the click of the press went on to the preview\'s link').toBe(0);
}

test.describe('a link preview\'s photo waiting to be downloaded', () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');

  let faked: Faked;
  test.beforeEach(async({page}) => {
    test.setTimeout(5 * 60_000);
    await openChatList(page);
    faked = await prepare(page);
    test.skip(!faked, 'no message in Saved Messages to stand in for a link preview');
    await openChat(page, faked.peerId);
    await page.waitForTimeout(1000);
  });

  test.afterEach(async({page}) => {
    if(faked) await putBack(page, faked);
  });

  test('takes a click as the photo\'s, and the preview does nothing with it', async({page}) => {
    await pressPhoto(page, faked, (x, y) => page.mouse.click(x, y));
  });

  test.describe('on a touch screen', () => {
    test.use({hasTouch: true});

    test('takes a tap as the photo\'s, and the preview\'s link is not followed', async({page}) => {
      await pressPhoto(page, faked, (x, y) => page.touchscreen.tap(x, y));
    });
  });
});
