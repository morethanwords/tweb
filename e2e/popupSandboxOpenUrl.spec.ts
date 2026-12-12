import {expect, Page} from '@playwright/test';
import {nextFrames, openStory, popupSettled, preparePopupSandbox} from './popupSandbox.helpers';
import {holdLength, MASKED_URL_POPUP as POPUP, maskedUrlOpenButton, test} from './openUrl.helpers';
import {openLocalStories, seedLocalStories} from './storiesViewer.helpers';

const SIZES = [{width: 1280, height: 720}, {width: 390, height: 844}];
const HOST = 'attacker.example';

function rectOfText(page: Page, text: string, selector = POPUP) {
  return page.evaluate(({selector, text}) => {
    const root = document.querySelector(selector);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for(let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent.indexOf(text);
      if(index === -1) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + text.length);
      const rect = range.getClientRects()[0];
      return {top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right};
    }

    return null;
  }, {selector, text});
}

async function openQuestion(page: Page, story: string) {
  expect(await openStory(page, story)).toBeNull();
  await expect(page.locator(`${POPUP}.active`)).toBeVisible();
  await popupSettled(page, POPUP);
}

test.describe('the question before a link opens', () => {
  for(const size of SIZES) {
    test(`shows the host and Open together at ${size.width}x${size.height}`, async({page}) => {
      await page.setViewportSize(size);
      await preparePopupSandbox(page, false);
      await openQuestion(page, 'openUrl/longAddress');

      const host = await rectOfText(page, HOST);
      expect(host, 'the host is drawn').not.toBeNull();
      expect(host.top, 'the host is in the window').toBeGreaterThanOrEqual(0);
      expect(host.bottom, 'the host is in the window').toBeLessThanOrEqual(size.height);

      const open = await page.locator(`${POPUP} .popup-button:not(.btn-cancel)`, {hasText: /open/i}).boundingBox();
      expect(open.y, 'Open is in the window').toBeGreaterThanOrEqual(0);
      expect(open.y + open.height, 'Open is in the window').toBeLessThanOrEqual(size.height);
    });
  }
});

test.describe('what the question before a link opens', () => {
  test.use({freshContext: true});

  test('nothing on a press on the address', async({page, recordFollowedLinks}) => {
    await preparePopupSandbox(page, false);
    const followed = await recordFollowedLinks();
    await openQuestion(page, 'openUrl/longAddress');
    await holdLength(page);
    const start = await rectOfText(page, 'https://telegram.org');
    const x = (start.left + start.right) / 2, y = (start.top + start.bottom) / 2;
    const under = await page.evaluate(({x, y}) => {
      const hit = document.elementFromPoint(x, y);
      const holdsAddress = [...hit?.childNodes ?? []]
      .some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.includes('https://telegram.org'));
      return !holdsAddress ? 'something else' : hit.closest('a') ? 'a link' : 'the address';
    }, {x, y});
    expect(under, 'what the press lands on').toBe('the address');

    await page.mouse.click(x, y);
    await page.mouse.click(x, y, {clickCount: 2});
    expect(await followed()).toEqual([]);
    await expect(page.locator(`${POPUP}.active`)).toBeVisible();
  });

  test('nothing on a press of a run that began before it came up', async({page, recordFollowedLinks}) => {
    await preparePopupSandbox(page, false);
    const followed = await recordFollowedLinks();
    await page.evaluate(() => {
      const slot = document.body.appendChild(document.createElement('div'));
      slot.hidden = true;
      slot.addEventListener('pointerdown', (e) => e.stopPropagation());
      const press = () => slot.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, composed: true}));
      press();
      (window as any).pressing = setInterval(press, 50);
    });
    await openQuestion(page, 'openUrl');
    await holdLength(page);
    const open = maskedUrlOpenButton(page);
    await open.click();
    await page.keyboard.press('Enter');
    await nextFrames(page);
    expect(await followed(), 'followed by the run of presses').toEqual([]);

    await page.evaluate(() => clearInterval((window as any).pressing));
    await holdLength(page);
    await nextFrames(page);
    expect(await followed(), 'followed once the run was over').toEqual([]);
    await open.click();
    await expect.poll(followed).toEqual(['https://telegram.org/blog']);
  });
});

for(const y of [40, 4]) test(`the tooltip of a story's link area ${y}% down shows the whole host`, async({page}) => {
  const host = 'accounts.example.com.signin.v3.identifier.service-mail.continue.example.org';
  await preparePopupSandbox(page, false);
  await seedLocalStories(page, {peer: 'channel', stories: [{id: 1, caption: '', media_areas: [{
    _: 'mediaAreaUrl',
    coordinates: {_: 'mediaAreaCoordinates', x: 50, y, w: 70, h: 6, rotation: 0},
    url: `https://${host}/login`
  }]} as any], photoId: '9001101'});
  const viewer = await openLocalStories(page);
  await page.waitForFunction(() => document.querySelector('#stories-viewer [class*=ViewerStorySlidesSlideFill]')
  ?.getAnimations().some((animation) => animation.playState === 'running'));
  const area = viewer.getByRole('button', {name: 'Open Link', exact: true});
  if(y < 10) await area.dispatchEvent('click');
  else await area.click();
  const subtitle = page.locator('.tooltip .tooltip-text [dir="ltr"]').last();
  await expect(subtitle).toBeVisible();

  const outside = await subtitle.evaluate((element, host) => {
    const {left, right, top, bottom} = element.getBoundingClientRect();
    const box = {left, right, top: Math.max(top, 0), bottom: Math.min(bottom, window.innerHeight)};
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for(let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent.indexOf(host);
      if(index === -1) continue;
      const lost: string[] = [];
      for(let i = 0; i < host.length; ++i) {
        const range = document.createRange();
        range.setStart(node, index + i);
        range.setEnd(node, index + i + 1);
        const rect = range.getBoundingClientRect();
        const inside = rect.left >= box.left - 1 && rect.right <= box.right + 1 && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
        if(!inside) lost.push(host[i]);
      }

      return lost.join('');
    }

    return null;
  }, host);
  expect(outside, 'the part of the host out of sight').toBe('');
});

test('the title of a sticker set links its @mentions and no address', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'stickers/addressInTitle')).toBeNull();
  const title = page.locator('.popup.active .popup-title');
  await expect(title).toContainText('@durov');
  expect(await title.locator('a').allTextContents(), 'the links of the title').toEqual(['@durov']);
  const emoji = await page.evaluate(async() => {
    const {default: wrapRichText} = await window.e2eImport('/src/lib/richTextProcessor/wrapRichText.ts');
    return (wrapRichText('\u{1F389}') as DocumentFragment).querySelectorAll('.emoji').length;
  });
  expect(await title.locator('.emoji').count(), 'the emoji of the title').toBe(emoji);
});

test.describe('the popup of a poll\'s link', () => {
  for(const size of SIZES) {
    test(`shows the whole host at ${size.width}x${size.height}`, async({page}) => {
      await page.setViewportSize(size);
      await preparePopupSandbox(page, false);
      expect(await openStory(page, 'pollLink/preview')).toBeNull();
      const popup = '.popup.active';
      await expect(page.locator(`${popup} .invite-link`)).toBeVisible();
      await popupSettled(page);

      const host = await rectOfText(page, 'gift.telegram.org.example.com', `${popup} .invite-link`);
      expect(host, 'the host is drawn whole').not.toBeNull();
      expect(host.bottom, 'the host is in the window').toBeLessThanOrEqual(size.height);
      const open = await page.locator(`${popup} button`, {hasText: /open/i}).boundingBox();
      expect(open.y + open.height, 'Open is in the window').toBeLessThanOrEqual(size.height);
    });
  }
});
