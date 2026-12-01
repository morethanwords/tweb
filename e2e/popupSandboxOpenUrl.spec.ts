import {expect, Page} from '@playwright/test';
import {test as base} from './workerContext';
import {nextFrames, openStory, popupSettled, preparePopupSandbox} from './popupSandbox.helpers';
import {openLocalStories, seedLocalStories} from './storiesViewer.helpers';

/*
 * The question before a link whose address was not shown (a masked link, a widget's link). The address in it is
 * text, so a press on it opens nothing: that is where the second press of a double click on the link lands, and only
 * Open may open it. However long the address, the host it goes to and Open are in the window together as the
 * question comes up.
 */

const POPUP = '.popup-masked-url';
const SIZES = [{width: 1280, height: 720}, {width: 390, height: 844}];
const HOST = 'attacker.example';

/** Where the first drawn line of `text` stands in the popup `selector`. */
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

/**
 * `recordFollowedLinks()` writes down the addresses the page follows from then on instead of following them, so that
 * nothing leaves for the network, and gives what it has written so far: the click of a link that nothing in the page
 * stopped (a press on it, or the click the code gives it), taken at the window, its last stop before the browser
 * follows the link, and `window.open`. Whatever goes for another site past it (a new tab) is stopped there, and fails
 * the test.
 */
const test = base.extend<{recordFollowedLinks: () => Promise<() => Promise<string[]>>}>({
  recordFollowedLinks: async({page, freshContext}, use) => {
    // * the route is the context's, where a new tab opens: one of the test's own goes with it, and with its tabs
    if(!freshContext) throw new Error('recordFollowedLinks routes the browser context: the test needs one of its own');
    const elsewhere: string[] = [];
    await use(async() => {
      await page.context().route((url) => url.origin !== new URL(page.url()).origin, (route) => {
        elsewhere.push(route.request().url());
        return route.abort();
      });
      await page.evaluate(() => {
        const followed: string[] = (window as any).followedLinks = [];
        window.addEventListener('click', (e) => {
          const anchor = (e.target as Element).closest?.<HTMLAnchorElement>('a[href]');
          if(!anchor || e.defaultPrevented) return;
          followed.push(anchor.href);
          e.preventDefault();
        });
        window.open = (url) => {
          followed.push(String(url));
          return null;
        };
      });

      return () => page.evaluate(() => (window as any).followedLinks as string[]);
    });
    expect(elsewhere, 'what went for another site past the link\'s click').toEqual([]);
  }
});

/** Brings up the question of `story` and waits until it has come in */
async function openQuestion(page: Page, story: string) {
  expect(await openStory(page, story)).toBeNull();
  await expect(page.locator(`${POPUP}.active`)).toBeVisible();
  await popupSettled(page, POPUP);
}

/**
 * Waits for as long as Open's hold lasts, by a timer of the page's own: set after every press so far, it comes due
 * after the hold's timer however late the page runs (a page on a loaded machine is handed a press before a timer long
 * overdue, so a wait by the clock of the test runner may end with the hold still on)
 */
function holdLength(page: Page) {
  return page.evaluate(async() => {
    const [{PRESS_HOLD_DURATION}, {default: pause}] = await Promise.all([
      window.e2eImport('/src/helpers/dom/pressHold.ts'),
      window.e2eImport('/src/helpers/schedulers/pause.ts')
    ]);
    await pause(PRESS_HOLD_DURATION);
  });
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
    // * once Open's hold is over: a press on the address does nothing of itself, not for the hold's sake
    await holdLength(page);
    // * its first line: in sight as the question comes up
    const start = await rectOfText(page, 'https://telegram.org');
    const x = (start.left + start.right) / 2, y = (start.top + start.bottom) / 2;
    // * the press lands on the address itself, not cut off or covered there, and on no link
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

  // * the question comes up where the user is pressing (on the link, in a widget), and where Open stands depends on
  // * the address: a press of a run that began before the question was there is not the answer to it
  test('nothing on a press of a run that began before it came up', async({page, recordFollowedLinks}) => {
    await preparePopupSandbox(page, false);
    const followed = await recordFollowedLinks();
    // * a run of presses going on as the question comes up: a double click, a widget's taps (which its slot keeps to
    // * itself)
    await page.evaluate(() => {
      const slot = document.body.appendChild(document.createElement('div'));
      slot.hidden = true;
      slot.addEventListener('pointerdown', (e) => e.stopPropagation());
      const press = () => slot.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, composed: true}));
      press();
      (window as any).pressing = setInterval(press, 50);
    });
    await openQuestion(page, 'openUrl');
    // * and for longer than the hold since: each of its presses starts the hold over
    await holdLength(page);
    const open = page.locator(`${POPUP}.active .popup-button`, {hasText: /open/i});
    await open.click();
    await page.keyboard.press('Enter');
    await nextFrames(page);
    expect(await followed(), 'followed by the run of presses').toEqual([]);

    // * the run is over and nothing is pressed for the hold's length: what the run pressed opens nothing meanwhile
    await page.evaluate(() => clearInterval((window as any).pressing));
    await holdLength(page);
    await nextFrames(page);
    expect(await followed(), 'followed once the run was over').toEqual([]);
    // * and Open opens the link on a press of its own
    await open.click();
    await expect.poll(followed).toEqual(['https://telegram.org/blog']);
  });
});

// * a story's link area is a rectangle over the picture: where it leads is only in the tooltip a press on it brings up,
// * and Open Link there opens it. The end of its host, which names the site, is in sight - over an area at the top too
for(const y of [40, 4]) test(`the tooltip of a story's link area ${y}% down shows the whole host`, async({page}) => {
  const host = 'accounts.example.com.signin.v3.identifier.service-mail.continue.example.org';
  await preparePopupSandbox(page, false);
  await seedLocalStories(page, {peer: 'channel', stories: [{id: 1, caption: '', media_areas: [{
    _: 'mediaAreaUrl',
    coordinates: {_: 'mediaAreaCoordinates', x: 50, y, w: 70, h: 6, rotation: 0},
    url: `https://${host}/login`
  }]} as any], photoId: '9001101'});
  const viewer = await openLocalStories(page);
  // * the area takes a press once the story plays: when its progress starts to fill
  await page.waitForFunction(() => document.querySelector('#stories-viewer [class*=ViewerStorySlidesSlideFill]')
  ?.getAnimations().some((animation) => animation.playState === 'running'));
  const area = viewer.getByRole('button', {name: 'Open Link', exact: true});
  // * the story's header stays over an area at the top and takes the presses where it is: the press is the area's own
  if(y < 10) await area.dispatchEvent('click');
  else await area.click();
  // * the address under the action's name
  const subtitle = page.locator('.tooltip .tooltip-text [dir="ltr"]').last();
  await expect(subtitle).toBeVisible();

  // * every character of the host is inside the tooltip's box, not past an edge it is cut at, and inside the window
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

// * a sticker set's title is one line cut at its end: an address in it would open as what is left of it there
test('the title of a sticker set links its @mentions and no address', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'stickers/addressInTitle')).toBeNull();
  const title = page.locator('.popup.active .popup-title');
  await expect(title).toContainText('@durov');
  expect(await title.locator('a').allTextContents(), 'the links of the title').toEqual(['@durov']);
  // * and its emoji are drawn as they are anywhere
  const emoji = await page.evaluate(async() => {
    const {default: wrapRichText} = await window.e2eImport('/src/lib/richTextProcessor/wrapRichText.ts');
    return (wrapRichText('\u{1F389}') as DocumentFragment).querySelectorAll('.emoji').length;
  });
  expect(await title.locator('.emoji').count(), 'the emoji of the title').toBe(emoji);
});

// * a poll's answer, its description and a quiz's explanation carry a link the poll's author chose; its popup is where
// * it is shown before Open opens it
test.describe('the popup of a poll\'s link', () => {
  for(const size of SIZES) {
    test(`shows the whole host at ${size.width}x${size.height}`, async({page}) => {
      await page.setViewportSize(size);
      await preparePopupSandbox(page, false);
      expect(await openStory(page, 'pollLink/preview')).toBeNull();
      const popup = '.popup.active';
      await expect(page.locator(`${popup} .invite-link`)).toBeVisible();
      await popupSettled(page);

      // * the end of the host names the site: `gift.telegram.org.example.com` is example.com's
      const host = await rectOfText(page, 'gift.telegram.org.example.com', `${popup} .invite-link`);
      expect(host, 'the host is drawn whole').not.toBeNull();
      expect(host.bottom, 'the host is in the window').toBeLessThanOrEqual(size.height);
      const open = await page.locator(`${popup} button`, {hasText: /open/i}).boundingBox();
      expect(open.y + open.height, 'Open is in the window').toBeLessThanOrEqual(size.height);
    });
  }
});
