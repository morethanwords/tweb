import {expect, Locator, Page} from '@playwright/test';
import {readFileSync} from 'fs';
import {resolve} from 'path';
import {test} from './workerContext';
import {ANIMATION_GIF_PATH, closeStory, createTouchDispatcher, nextFrames, openNewMediaStory, popupSettled, putBehindPrice, sendGrouped, SentGroup} from './popupSandbox.helpers';

/*
 * What is about to be sent goes in the order the user puts it in. A photo dragged onto another takes its place, in
 * its album or in another one, and the albums are laid out anew in the new order; a file is dragged to another place
 * among the files, which make way for it; with the keyboard layer, Alt and an up or down arrow move an item a place.
 */

// * the sizes of the story's photos (makeSandboxPhotos), in the order they come in: what tells one sent from another
const PHOTOS = [
  [600, 400], [300, 500], [400, 400], [800, 350],
  [610, 410], [310, 510], [410, 410], [810, 360],
  [620, 420], [320, 520], [420, 420]
];

const sizesOf = (group: SentGroup) => group.files.map(({width, height}) => [width, height]);

// * the files story's last file, whose name its row cuts in the middle
const LONG_NAME = 'sandbox-third-with-a-name-far-too-long-to-be-shown-whole-in-its-row.txt';

/**
 * Drags `item` with the mouse to the middle of `target`, a few steps at a time as a hand does, and lets it go there;
 * `whileHeld` looks at the popup before it is let go
 */
async function drag(page: Page, item: Locator, target: Locator, whileHeld?: () => Promise<void>) {
  const from = await item.boundingBox();
  const to = await target.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {steps: 12});
  await whileHeld?.();
  await page.mouse.up();
}

async function middleOf(locator: Locator): Promise<[number, number]> {
  const box = await locator.boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/** Where the photo holding the focus stands among the popup's photos */
function focusedPhotoIndex(page: Page) {
  return page.evaluate(() => {
    const item = document.activeElement.closest('.popup-item-media');
    return Array.from(item.closest('.popup-photo').querySelectorAll('.popup-item-media')).indexOf(item);
  });
}

/** Sends from the caption, as Enter there does */
async function send(popup: Locator, count: number) {
  // * the drag leaves the focus where the mouse put it
  await popup.locator('.input-message-input').focus();
  await expect(popup.locator('.popup-photo.is-moving-items')).toHaveCount(0);
  return sendGrouped(popup.page(), count);
}

/** Adds to the popup open a picture `width` × `height` named `name` */
function addPicture(page: Page, width: number, height: number, name: string) {
  return page.evaluate(async([width, height, name]) => {
    const [{getCurrentNewMediaPopup}, {makeSandboxPicture}] = await Promise.all([
      window.e2eImport('/src/components/popups/newMedia.tsx'),
      window.e2eImport('/src/components/popupSandbox/stories/misc.ts')
    ]);
    getCurrentNewMediaPopup().addFiles([await makeSandboxPicture(width, height, name)]);
  }, [width, height, name] as const);
}

/**
 * Adds a GIF to the popup open, whose conversion to a video waits till `window.releaseGifConversion()` lets it go: its
 * stand-in stays till then
 */
function addGifHeldInConversion(page: Page) {
  const gif = readFileSync(ANIMATION_GIF_PATH).toString('base64');
  return page.evaluate(async(gif) => {
    // * the conversion held back till the test lets it go, so that its stand-in stays
    const decode = ImageDecoder.prototype.decode;
    const held = new Promise<void>((resolve) => (window as any).releaseGifConversion = resolve);
    ImageDecoder.prototype.decode = async function(...args) {
      await held;
      return decode.apply(this, args);
    };

    const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
    const bytes = Uint8Array.from(atob(gif), (char) => char.charCodeAt(0));
    getCurrentNewMediaPopup().addFiles([new File([bytes], 'sandbox-moving.gif', {type: 'image/gif'})]);
  }, gif);
}

test('a photo dragged onto another takes its place in the album', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);
  await expect(popup.locator('.popup-item-album')).toHaveCount(1);

  // * the very item, laid out in its new place rather than made anew
  const third = items.nth(2);
  const held = await third.elementHandle();
  await drag(page, third, items.nth(0), async() => {
    // * the place it takes is marked while it is held, and nothing else moves
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    await expect(popup.locator('.is-sortable-target')).toHaveCount(1);
  });

  await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  await expect.poll(() => held.evaluate((element) => element.isConnected && element.matches('.popup-item-album > :first-child'))).toBe(true);

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual([PHOTOS[2], PHOTOS[0], PHOTOS[1], PHOTOS[3]]);

  await closeStory(page, {surface: undefined});
});

// * four photos whose album, in the order a drag puts them in (the first one last), had a cell its layout gave no width
// * of its own, whose spoiler drawn for its old size stayed as it was; or a cell a pixel wide, whose spoiler was drawn
// * anew. The layout holds every cell to a minimum now (`fitLine` in `components/groupedLayout`), so these are albums
// * whose cells move and change size the most when put in another order — and the popup still stands either way
for(const [cell, sizes] of [
  ['once of no width', [[600, 400], [800, 400], [100, 1000], [100, 1000]]],
  ['once a pixel wide', [[550, 1000], [800, 400], [100, 1000], [100, 1000]]]
] as const) test(`an album put in another order (a cell ${cell}) is laid out as the same photos attached in that order are`, async({page}) => {
  const reordered = [...sizes.slice(1), sizes[0]];
  // * the sandbox's managers, which the story sets, answer the popups opened here as well
  await openNewMediaStory(page, 'newMedia');
  await closeStory(page, {surface: undefined});
  const popup = page.locator('.popup-new-media.active');
  const cells = popup.locator('.popup-item-album > .popup-item-media');
  const attach = async(order: readonly (readonly number[])[]) => {
    await page.evaluate(async(order) => {
      const [{chatStub}, {default: showNewMediaPopup}, {makeSandboxPicture}] = await Promise.all([
        window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
        window.e2eImport('/src/components/popups/newMedia.tsx'),
        window.e2eImport('/src/components/popupSandbox/stories/misc.ts')
      ]);
      const files = await Promise.all(order.map(([width, height], idx) => makeSandboxPicture(width, height, `sandbox-${idx}.png`)));
      showNewMediaPopup(chatStub, files, 'media');
    }, order);
    await expect(cells).toHaveCount(4);
    // * its items are taken up by a drag only once it has come into place: its slide in begins a frame after it shows
    await nextFrames(page);
    await popupSettled(page, '.popup-new-media.active');
  };
  // * where each cell is put and how large, as the layout writes it
  const layoutOf = () => cells.evaluateAll((cells: HTMLElement[]) => cells.map(({style}) => [style.top, style.insetInlineStart, style.width, style.height]));

  await attach(reordered);
  const attached = await layoutOf();
  await closeStory(page, {surface: undefined});

  await attach(sizes);
  await popup.locator('.btn-menu-toggle').click();
  await page.locator('.btn-menu.active .btn-menu-item').filter({hasText: 'Hide all with spoilers'}).click();
  await expect(popup.locator('.media-spoiler-container')).toHaveCount(4);
  await expect(page.locator('.btn-menu.active')).toHaveCount(0);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await drag(page, cells.nth(0), cells.nth(3));
  await expect(popup.locator('.popup-photo.is-moving-items')).toHaveCount(0);
  expect(await layoutOf()).toEqual(attached);
  // * the others' spoilers drawn anew for their new sizes, in place of their old ones
  await page.waitForTimeout(300);
  await expect(popup.locator('.media-spoiler-container')).toHaveCount(4);
  expect(errors).toEqual([]);

  await closeStory(page, {surface: undefined});
});

test('a photo let go over a file between photos goes nowhere', async({page}) => {
  // * a photo, an image too wide for one (a file), and a photo added after them
  const popup = await openNewMediaStory(page, 'newMedia/panorama');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(1);
  await addPicture(page, 400, 300, 'sandbox-after.png');
  await expect(items).toHaveCount(2);
  const file = popup.locator('.popup-item-document');
  await expect(file).toHaveCount(1);

  // * over the file's upper edge, nearer the photo above it than the place the photo was taken from
  await items.nth(1).scrollIntoViewIfNeeded();
  const box = await file.boundingBox();
  await page.mouse.move(...await middleOf(items.nth(1)));
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 4, {steps: 12});
  await expect(popup.locator('.popup-photo.is-reordering')).toHaveCount(1);
  await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  await page.mouse.up();

  const sent = await send(popup, 3);
  expect(sent.map(({files}) => files.map(({name}) => name))).toEqual([['sandbox-photo.jpg'], ['sandbox-panorama.png'], ['sandbox-after.png']]);

  await closeStory(page, {surface: undefined});
});

test('a photo let go out of the media, over the caption, goes nowhere', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  await drag(page, items.nth(2), items.nth(0), async() => {
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    await page.mouse.move(...await middleOf(popup.locator('.input-message-input')), {steps: 6});
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  });

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

  await closeStory(page, {surface: undefined});
});

test('a photo held as the items are made anew (a photo added) goes nowhere', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  await drag(page, items.nth(2), items.nth(0), async() => {
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    // * and let go before the new items are made
    const [x, y] = await middleOf(items.nth(0));
    await page.evaluate(async([x, y]) => {
      const [{getCurrentNewMediaPopup}, {makeSandboxPicture}] = await Promise.all([
        window.e2eImport('/src/components/popups/newMedia.tsx'),
        window.e2eImport('/src/components/popupSandbox/stories/misc.ts')
      ]);
      const picture = await makeSandboxPicture(500, 300, 'sandbox-added.png');
      getCurrentNewMediaPopup().addFiles([picture]);
      document.dispatchEvent(new MouseEvent('mouseup', {clientX: x, clientY: y, bubbles: true}));
    }, [x, y]);
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  });
  await expect(items).toHaveCount(5);

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual([...PHOTOS.slice(0, 4), [500, 300]]);

  await closeStory(page, {surface: undefined});
});

test('a photo flicked onto another in one move takes its place', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  await page.mouse.move(...await middleOf(items.nth(2)));
  await page.mouse.down();
  await page.mouse.move(...await middleOf(items.nth(0)));
  await page.mouse.up();

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual([PHOTOS[2], PHOTOS[0], PHOTOS[1], PHOTOS[3]]);

  await closeStory(page, {surface: undefined});
});

test('a photo let go where it was taken stays where it was', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  const box = await items.nth(1).boundingBox();
  await drag(page, items.nth(1), items.nth(0), async() => {
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    // * back over its own place before it is let go
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {steps: 6});
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  });

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

  await closeStory(page, {surface: undefined});
});

test('a photo held while the layout mirrors goes nowhere, a language applied in the same direction leaves it held', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  const setDir = (dir: string) => page.evaluate((dir) => document.documentElement.dir = dir, dir);
  const dir = await page.evaluate(() => document.documentElement.dir);
  await drag(page, items.nth(2), items.nth(0), async() => {
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    // * set again to what it is, as every language applied sets it
    await setDir(dir);
    // * still held: it is taken on to another place
    await page.mouse.move(...await middleOf(items.nth(1)), {steps: 4});
    await expect(items.nth(1)).toHaveClass(/is-sortable-target/);

    await setDir(dir === 'rtl' ? 'ltr' : 'rtl');
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  });
  await setDir(dir);

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

  await closeStory(page, {surface: undefined});
});

test('a photo held as the window is left goes nowhere', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  await drag(page, items.nth(2), items.nth(0), async() => {
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    // * its release goes to the window switched to
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  });

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

  await closeStory(page, {surface: undefined});
});

/** Where the tab stands in its history: a drag has a place of its own there while it lasts */
function historyIndex(page: Page) {
  return page.evaluate(() => (window as any).navigation?.currentEntry.index ?? history.length);
}

test('Escape lets a photo held go where it was taken from, and the popup stays', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);
  const index = await historyIndex(page);

  await drag(page, items.nth(2), items.nth(0), async() => {
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    await page.keyboard.press('Escape');
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  });
  await expect(popup).toBeVisible();
  await expect.poll(() => historyIndex(page)).toBe(index);

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

  await closeStory(page, {surface: undefined});
});

test('a Back while a photo is held takes the drag only: the popup keeps its place in the history', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);
  // * the app's own way through the history (appNavigationController's USE_NAVIGATION_API)
  const navigationApi = await page.evaluate(() => 'navigation' in window && !navigator.userAgent.includes('Firefox'));
  const index = await historyIndex(page);

  await drag(page, items.nth(2), items.nth(0), async() => {
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    // * the drag has an entry of its own, but where the history is the legacy one
    if(navigationApi) await expect.poll(() => historyIndex(page)).toBe(index + 1);
    await page.evaluate(() => history.back());
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  });
  await expect(popup).toBeVisible();
  if(navigationApi) {
    await expect.poll(() => historyIndex(page)).toBe(index);
  } else {
    // * the popup's entry, which the Back spent, is put back in its place: there is nothing to go forward to, which
    // * would take the popup away as a Back does
    await page.evaluate(() => history.forward());
    await page.waitForTimeout(500);
    await expect(popup).toBeVisible();
  }

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

  await closeStory(page, {surface: undefined});
});

test('a photo held just inside the media\'s lower edge scrolls them on, a place to go marked all the while', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/albums');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(11);
  const scrollable = popup.locator('.scrollable').first();
  const view = await scrollable.boundingBox();
  const scrollTop = () => scrollable.evaluate((element) => element.scrollTop);
  const before = await scrollTop();

  await page.mouse.move(...await middleOf(items.nth(0)));
  await page.mouse.down();
  const x = view.x + view.width / 2;
  await page.mouse.move(x, view.y + view.height - 10, {steps: 12});
  // * moves of a few pixels, as a finger held there makes
  for(let i = 0; i < 20; ++i) {
    await page.mouse.move(x + (i % 2), view.y + view.height - 10);
  }
  await expect.poll(scrollTop).toBeGreaterThan(before);
  await expect(popup.locator('.is-sortable-target')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.mouse.up();

  await closeStory(page, {surface: undefined});
});

test('the media go under the background fading out at an edge they go on past: at the bottom first, at the top once scrolled to their end', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/albums');
  await expect(popup.locator('.popup-item-media')).toHaveCount(11);
  const scrollable = popup.locator('.popup-scrollable').first();
  // * whether the gradient at the top and the one at the bottom are shown
  const shown = () => popup.evaluate((popup) => ['top', 'bottom'].map((edge) => {
    return getComputedStyle(popup.querySelector(`.popup-new-media-fade-${edge}-container`)).opacity === '1';
  }));
  await expect.poll(shown).toEqual([false, true]);
  await scrollable.evaluate((element) => element.scrollTop = (element.scrollHeight - element.clientHeight) / 2);
  await expect.poll(shown).toEqual([true, true]);
  await scrollable.evaluate((element) => element.scrollTop = element.scrollHeight);
  await expect.poll(shown).toEqual([true, false]);

  await closeStory(page, {surface: undefined});
});

test('a photo let go as the media scroll goes to the place under the pointer then', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/albums');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(11);

  await page.mouse.move(...await middleOf(items.nth(0)));
  await page.mouse.down();
  const [x, y] = await middleOf(items.nth(1));
  await page.mouse.move(x, y, {steps: 8});
  await expect(items.nth(1)).toHaveClass(/is-sortable-target/);

  // * scrolled, and let go before the scroll's event has come
  const to = await page.evaluate(([x, y]) => {
    const scrollable = document.querySelector('.popup-new-media.active .scrollable');
    scrollable.scrollTop += 150;
    const all = Array.from(document.querySelectorAll('.popup-new-media.active .popup-item-media'));
    const under = document.elementsFromPoint(x, y)
    .map((element) => element.closest('.popup-item-media'))
    .find((item) => item && !item.classList.contains('is-dragging'));
    document.dispatchEvent(new MouseEvent('mouseup', {clientX: x, clientY: y, bubbles: true}));
    return all.indexOf(under);
  }, [x, y]);
  await page.mouse.up();
  expect(to).toBeGreaterThan(1);

  const order = PHOTOS.slice();
  order.splice(to, 0, ...order.splice(0, 1));
  const sent = await send(popup, 2);
  expect([...sizesOf(sent[0]), ...sizesOf(sent[1])]).toEqual(order);

  await closeStory(page, {surface: undefined});
});

test('a photo goes to the place it is let go over, which can be other than the last move told', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  await drag(page, items.nth(2), items.nth(1), async() => {
    await expect(items.nth(1)).toHaveClass(/is-sortable-target/);
    // * released over the first, with no move there
    const [x, y] = await middleOf(items.nth(0));
    await page.evaluate(([x, y]) => {
      document.dispatchEvent(new MouseEvent('mouseup', {clientX: x, clientY: y, bubbles: true}));
    }, [x, y]);
  });

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual([PHOTOS[2], PHOTOS[0], PHOTOS[1], PHOTOS[3]]);

  await closeStory(page, {surface: undefined});
});

test('a photo held as the media move (a caption grown under them) goes nowhere: its target was where they stood', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  await drag(page, items.nth(2), items.nth(0), async() => {
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    await popup.locator('.scrollable').first().evaluate((element: HTMLElement) => element.style.marginTop = '40px');
  });
  await popup.locator('.scrollable').first().evaluate((element: HTMLElement) => element.style.marginTop = '');

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

  await closeStory(page, {surface: undefined});
});

test('a photo pressed as the window is left, before any move, is not taken up after', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  await page.mouse.move(...await middleOf(items.nth(2)));
  await page.mouse.down();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.mouse.move(...await middleOf(items.nth(0)), {steps: 12});
  await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  await page.mouse.up();

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

  await closeStory(page, {surface: undefined});
});

test('a file held as the media move (a caption grown under them) goes nowhere', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/files');
  const rows = popup.locator('.popup-item-document');
  await expect(rows).toHaveCount(3);

  await drag(page, rows.nth(2).locator('.document-name'), rows.nth(0).locator('.document-name'), async() => {
    await popup.locator('.scrollable').first().evaluate((element: HTMLElement) => element.style.marginTop = '40px');
  });
  await popup.locator('.scrollable').first().evaluate((element: HTMLElement) => element.style.marginTop = '');

  const sent = await send(popup, 1);
  expect(sent[0].files.map(({name}) => name)).toEqual(['sandbox-first.txt', 'sandbox-second.txt', LONG_NAME]);

  await closeStory(page, {surface: undefined});
});

test('a photo whose release went to another window goes nowhere once the mouse moves with no button held', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  await drag(page, items.nth(2), items.nth(0), async() => {
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    const [x, y] = await middleOf(items.nth(1));
    await page.evaluate(([x, y]) => {
      document.dispatchEvent(new MouseEvent('mousemove', {clientX: x, clientY: y, buttons: 0, bubbles: true}));
    }, [x, y]);
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  });

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, a photo held as a menu is opened from the keyboard goes nowhere', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album', {a11y: true});
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  // * taken up by its actions button, the focus on it (a press puts it there, but not in every engine)
  const actions = items.nth(2).getByRole('button', {name: 'Media actions', exact: true});
  await expect(actions).toBeEnabled();
  await drag(page, actions, items.nth(0), async() => {
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    await actions.focus();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menuitem').first()).toBeVisible();
    // * the drag ends where it began as the menu opens: the release that follows is no drop
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
  });
  // * and the menu stands by the button where the photo has gone back to
  await expect(popup.locator('.popup-photo.is-reordering')).toHaveCount(0);
  const button = await actions.boundingBox();
  const menu = await page.locator('.btn-menu.active').boundingBox();
  expect(Math.abs(menu.x + menu.width - (button.x + button.width))).toBeLessThan(2);
  expect(Math.min(Math.abs(menu.y - (button.y + button.height)), Math.abs(menu.y + menu.height - button.y))).toBeLessThan(8);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem')).toHaveCount(0);

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

  await closeStory(page, {surface: undefined});
});

test('a photo goes from one album to the place of a photo after it, which takes its place in the album', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/albums');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(11);
  // * ten in the album, the eleventh alone after it
  await expect(popup.locator('.popup-item-album .popup-item-media')).toHaveCount(10);

  const last = items.nth(10);
  await last.scrollIntoViewIfNeeded();
  const [held, alone] = await Promise.all([items.nth(9).elementHandle(), last.elementHandle()]);
  await drag(page, items.nth(9), last);

  // * the tenth is the one alone now, after the album, and the eleventh closes the album
  await expect.poll(() => held.evaluate((element) => !element.closest('.popup-item-album') && !element.nextElementSibling)).toBe(true);
  expect(await alone.evaluate((element) => element.matches('.popup-item-album > :last-child'))).toBe(true);

  const sent = await send(popup, 2);
  expect(sent.map(sizesOf)).toEqual([
    [...PHOTOS.slice(0, 9), PHOTOS[10]],
    [PHOTOS[9]]
  ]);

  await closeStory(page, {surface: undefined});
});

test('a file dragged among the files goes to the place it is dragged to, sent so at once', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/files');
  const rows = popup.locator('.popup-item-document');
  await expect(rows).toHaveCount(3);

  // * sent the moment it is let go - Enter pressed in the release's own handling, after the drag's (which listens on
  // * the document, this on the window) - while the others still make way for it: in the order seen
  const sent = await sendGrouped(page, 1, async() => {
    await page.evaluate(() => window.addEventListener('mouseup', () => {
      (window as any).sentWhileSettling = !!document.querySelector('.popup-new-media.active .popup-send-photo-documents .is-reordering');
      const caption = document.querySelector<HTMLElement>('.popup-new-media.active .input-message-input');
      caption.focus();
      caption.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', code: 'Enter', bubbles: true, cancelable: true}));
    }, {once: true}));
    await drag(page, rows.nth(2).locator('.document-name'), rows.nth(0).locator('.document-name'));
  });
  expect(await page.evaluate(() => (window as any).sentWhileSettling)).toBe(true);
  expect(sent[0].files.map(({name}) => name)).toEqual([LONG_NAME, 'sandbox-first.txt', 'sandbox-second.txt']);

  await closeStory(page, {surface: undefined});
});

test('a file goes to the place it is let go over, which can be other than the last move told', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/files');
  const rows = popup.locator('.popup-item-document');
  await expect(rows).toHaveCount(3);

  await drag(page, rows.nth(2).locator('.document-name'), rows.nth(1).locator('.document-name'), async() => {
    // * released over the first, with no move there
    const [x, y] = await middleOf(rows.nth(0).locator('.document-name'));
    await page.evaluate(([x, y]) => {
      document.dispatchEvent(new MouseEvent('mouseup', {clientX: x, clientY: y, bubbles: true}));
    }, [x, y]);
  });

  const sent = await send(popup, 1);
  expect(sent[0].files.map(({name}) => name)).toEqual([LONG_NAME, 'sandbox-first.txt', 'sandbox-second.txt']);

  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, a file\'s actions asked for as it is held open once it is back in its place', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/files', {a11y: true});
  const rows = popup.locator('.popup-item-document');
  await expect(rows).toHaveCount(3);

  const actions = rows.nth(2).getByRole('button', {name: 'File actions', exact: true});
  await drag(page, rows.nth(2).locator('.document-name'), rows.nth(0).locator('.document-name'), async() => {
    await actions.focus();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menuitem', {name: 'Move earlier', exact: true})).toBeVisible();
  });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem')).toHaveCount(0);

  const sent = await send(popup, 1);
  expect(sent[0].files.map(({name}) => name)).toEqual(['sandbox-first.txt', 'sandbox-second.txt', LONG_NAME]);

  await closeStory(page, {surface: undefined});
});

test('a file flicked to another row in one move goes there', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/files');
  const rows = popup.locator('.popup-item-document');
  await expect(rows).toHaveCount(3);

  await page.mouse.move(...await middleOf(rows.nth(2).locator('.document-name')));
  await page.mouse.down();
  await page.mouse.move(...await middleOf(rows.nth(0).locator('.document-name')));
  await page.mouse.up();

  const sent = await send(popup, 1);
  expect(sent[0].files.map(({name}) => name)).toEqual([LONG_NAME, 'sandbox-first.txt', 'sandbox-second.txt']);

  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, an item\'s actions menu moves it a place, for whom a drag is out of reach', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album', {a11y: true});
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  const actions = items.nth(0).getByRole('button', {name: 'Media actions', exact: true});
  await expect(actions).toBeEnabled();
  // * the buttons are named alike: which photo, and where it stands, its description tells
  await expect(actions).toHaveAccessibleDescription('sandbox-photo-1.png, 1 of 4');
  await actions.click();
  // * the first can go no earlier
  await expect(page.getByRole('menuitem', {name: 'Move earlier', exact: true})).toHaveCount(0);
  await page.getByRole('menuitem', {name: 'Move later', exact: true}).click();

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual([PHOTOS[1], PHOTOS[0], PHOTOS[2], PHOTOS[3]]);

  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, an actions menu opened as its photo moves stands by the button where it comes to', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album', {a11y: true});
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  const actions = items.nth(0).getByRole('button', {name: 'Media actions', exact: true});
  await expect(actions).toBeEnabled();
  await actions.focus();
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem').first()).toBeVisible();
  await expect(popup.locator('.popup-photo.is-moving-items')).toHaveCount(0);

  // * the button is the moved photo's, the second now: the menu's end is the button's, a few pixels above or below it
  const button = await items.nth(1).getByRole('button', {name: 'Media actions', exact: true}).boundingBox();
  const menu = await page.locator('.btn-menu.active').boundingBox();
  expect(Math.abs(menu.x + menu.width - (button.x + button.width))).toBeLessThan(2);
  expect(Math.min(Math.abs(menu.y - (button.y + button.height)), Math.abs(menu.y + menu.height - button.y))).toBeLessThan(8);

  await page.keyboard.press('Escape');
  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, a file\'s actions menu moves it a place', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/files', {a11y: true});
  const rows = popup.locator('.popup-item-document');
  await expect(rows).toHaveCount(3);

  const actions = rows.nth(2).getByRole('button', {name: 'File actions', exact: true});
  await expect(actions).toHaveAccessibleDescription(`${LONG_NAME}, 3 of 3`);
  await actions.click();
  await expect(page.getByRole('menuitem', {name: 'Move later', exact: true})).toHaveCount(0);
  await page.getByRole('menuitem', {name: 'Move earlier', exact: true}).click();
  // * where it went is said aloud, and told by the button the focus is back on, the file's in its new place
  await expect(popup.locator('[role="status"]')).toHaveText('Moved to 2 of 3');
  const moved = rows.nth(1).getByRole('button', {name: 'File actions', exact: true});
  await expect(moved).toBeFocused();
  await expect(moved).toHaveAccessibleDescription(`${LONG_NAME}, 2 of 3`);

  const sent = await send(popup, 1);
  expect(sent[0].files.map(({name}) => name)).toEqual(['sandbox-first.txt', LONG_NAME, 'sandbox-second.txt']);

  await closeStory(page, {surface: undefined});
});

test('a GIF being converted is laid out as a GIF from the start: in no album with a photo, which it would leave once converted', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'a GIF is converted where ImageDecoder and VideoEncoder are');
  const popup = await openNewMediaStory(page, 'newMedia');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(1);
  await addGifHeldInConversion(page);
  await expect(items).toHaveCount(2);
  // * its stand-in, a picture of it while it is converted to a video
  await expect(items.nth(1).locator('img')).toHaveCount(1);
  await expect(popup.locator('.popup-item-album')).toHaveCount(0);

  // * and stays where it was laid out once converted
  const boxes = () => items.evaluateAll((items) => items.map((item) => {
    const {left, top, width, height} = item.getBoundingClientRect();
    return [left, top, width, height].map(Math.round);
  }));
  const before = await boxes();
  await page.evaluate(() => (window as any).releaseGifConversion());
  await expect(items.nth(1).locator('video')).toHaveCount(1);
  await expect(popup.locator('.popup-photo.is-moving-items')).toHaveCount(0);
  await expect(popup.locator('.popup-item-album')).toHaveCount(0);
  expect((await boxes()).map(([left, top]) => [left, top])).toEqual(before.map(([left, top]) => [left, top]));

  await closeStory(page, {surface: undefined});
});

test('a silent .mov being converted is laid out as the GIF it goes out as from the start: in no album with a photo', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'the browser that tells a video\'s sound');
  const popup = await openNewMediaStory(page, 'newMedia');
  await expect(popup.locator('.popup-item-media')).toHaveCount(1);
  // * every layout the popup shows, from the moment the file is added on
  await page.evaluate(() => {
    const layouts: number[] = [];
    (window as any).albumCounts = layouts;
    const popup = document.querySelector('.popup-new-media.active');
    const tick = () => {
      if(!popup.isConnected) return;
      layouts.push(popup.querySelectorAll('.popup-item-album').length);
      requestAnimationFrame(tick);
    };
    tick();
  });
  // * a video track of no sound, 18 KB: one that goes out as a GIF (canVideoBeAnimated)
  const bytes = readFileSync(resolve(__dirname, '..', 'src', 'tests', 'fixtures', 'video', 'silent.mov')).toString('base64');
  await page.evaluate(async(bytes) => {
    const [{getCurrentNewMediaPopup}, {default: base64ToBytes}] = await Promise.all([
      window.e2eImport('/src/components/popups/newMedia.tsx'),
      window.e2eImport('/src/helpers/string/base64ToBytes.ts')
    ]);
    getCurrentNewMediaPopup().addFiles([new File([base64ToBytes(bytes)], 'sandbox-silent.mov', {type: 'video/quicktime'})]);
  }, bytes);

  // * converted: the popup sends again
  await expect(popup.locator('.popup-item-media')).toHaveCount(2);
  await expect(popup.locator('.btn-primary')).toBeEnabled();
  await expect(popup.locator('.popup-photo.is-moving-items')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).albumCounts.filter(Boolean).length)).toBe(0);

  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, a GIF still being converted is moved by its actions menu too', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'a GIF is converted where ImageDecoder and VideoEncoder are');
  const popup = await openNewMediaStory(page, 'newMedia/album', {a11y: true});
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);
  await addGifHeldInConversion(page);

  const actions = items.nth(4).getByRole('button', {name: 'Media actions', exact: true});
  await expect(actions).toHaveAccessibleDescription('sandbox-moving.gif, 5 of 5');
  await actions.click();
  await page.getByRole('menuitem', {name: 'Move earlier', exact: true}).click();
  await expect(popup.locator('[role="status"]')).toHaveText('Moved to 4 of 5');
  await expect(items.nth(3).getByRole('button', {name: 'Media actions', exact: true})).toBeFocused();
  await expect(items.nth(3).getByRole('button', {name: 'Media actions', exact: true})).toHaveAccessibleDescription('sandbox-moving.gif, 4 of 5');

  // * converted as its menu is open, it is drawn anew: the menu closes, and the focus goes on to its new actions button
  await items.nth(3).getByRole('button', {name: 'Media actions', exact: true}).click();
  await expect(page.getByRole('menuitem', {name: 'Move earlier', exact: true})).toBeVisible();
  await page.evaluate(() => (window as any).releaseGifConversion());
  await expect(popup.locator('.popup-item-media-moves')).toHaveCount(0);
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  await expect(items.nth(3).getByRole('button', {name: 'Media actions', exact: true})).toBeFocused();
  // * shown where the new layout put it: a GIF is no album's, and the items stand one under another now
  await expect(items.nth(3).getByRole('button', {name: 'Media actions', exact: true})).toBeInViewport();

  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, the focus on a photo stays as another item is drawn anew', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'a GIF is converted where ImageDecoder and VideoEncoder are');
  const popup = await openNewMediaStory(page, 'newMedia/album', {a11y: true});
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);
  await addGifHeldInConversion(page);
  await expect(popup.locator('.popup-item-media-moves')).toHaveCount(1);

  // * the last photo, which the GIF made no album's puts under the others, out of the view
  const actions = items.nth(3).getByRole('button', {name: 'Media actions', exact: true});
  await expect(actions).toBeEnabled();
  await actions.focus();
  await page.evaluate(() => (window as any).releaseGifConversion());
  await expect(popup.locator('.popup-item-media-moves')).toHaveCount(0);
  await expect(actions).toBeFocused();
  await expect(actions).toBeInViewport();
  // * and the keys go on moving it
  await page.keyboard.press('Alt+ArrowDown');
  await expect(popup.locator('[role="status"]')).toHaveText('Moved to 5 of 5');

  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, the focus on a GIF being converted goes to the caption once it is the only medium', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'a GIF is converted where ImageDecoder and VideoEncoder are');
  // * a photo and a file
  const popup = await openNewMediaStory(page, 'newMedia/panorama', {a11y: true});
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(1);
  await addGifHeldInConversion(page);

  const moves = items.nth(1).getByRole('button', {name: 'Media actions', exact: true});
  await moves.focus();
  // * the photo deleted from what its hover shows, without the focus going there. The hover shows nothing till the
  // * items the GIF was laid out with are drawn: it is tried again till then
  const [x, y] = await middleOf(items.nth(0));
  const deleteButton = page.locator('.popup-item-media-action-menu').getByRole('button', {name: 'Delete', exact: true});
  await expect(async() => {
    await page.mouse.move(x - 10, y - 10);
    await page.mouse.move(x, y, {steps: 2});
    await expect(deleteButton).toBeVisible({timeout: 500});
  }).toPass();
  await deleteButton.evaluate((button: HTMLElement) => button.click());
  await expect(items).toHaveCount(1);

  // * alone, the GIF has nowhere to go: its button is hidden, and the focus stays in the popup
  await expect(moves).toBeHidden();
  await expect(popup.locator('.input-message-input')).toBeFocused();

  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, the focus taken elsewhere as a GIF is converted is not taken back', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'a GIF is converted where ImageDecoder and VideoEncoder are');
  const popup = await openNewMediaStory(page, 'newMedia/album', {a11y: true});
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);
  await addGifHeldInConversion(page);

  const moves = popup.locator('.popup-item-media-moves');
  await moves.focus();
  // * converted, and the focus moved on to the caption the moment the stand-in goes, with no key or press (assistive
  // * technology's way)
  await page.evaluate(() => {
    const caption = document.querySelector<HTMLElement>('.popup-new-media.active .input-message-input');
    const observer = new MutationObserver(() => {
      if(!document.querySelector('.popup-new-media.active .popup-item-media-moves')) {
        observer.disconnect();
        caption.focus();
      }
    });
    observer.observe(document.querySelector('.popup-new-media.active'), {childList: true, subtree: true});
    (window as any).releaseGifConversion();
  });
  await expect(moves).toHaveCount(0);
  await page.waitForTimeout(600);
  await expect(popup.locator('.input-message-input')).toBeFocused();

  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, a modifier pressed as a GIF is converted leaves the focus to go on to its new actions button', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'a GIF is converted where ImageDecoder and VideoEncoder are');
  const popup = await openNewMediaStory(page, 'newMedia/album', {a11y: true});
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);
  await addGifHeldInConversion(page);

  const moves = popup.locator('.popup-item-media-moves');
  await moves.focus();
  // * converted, and Shift pressed the moment the stand-in goes, before its new button can take the focus: a key that
  // * moves nothing
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if(!document.querySelector('.popup-new-media.active .popup-item-media-moves')) {
        observer.disconnect();
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'Shift', shiftKey: true, bubbles: true}));
      }
    });
    observer.observe(document.querySelector('.popup-new-media.active'), {childList: true, subtree: true});
    (window as any).releaseGifConversion();
  });
  await expect(moves).toHaveCount(0);
  await expect(items.nth(4).getByRole('button', {name: 'Media actions', exact: true})).toBeFocused();

  await closeStory(page, {surface: undefined});
});

test('a photo\'s hover toolbar goes as the items are laid out anew, a GIF converted among them', async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'a GIF is converted where ImageDecoder and VideoEncoder are');
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);
  await addGifHeldInConversion(page);
  await expect(items).toHaveCount(5);

  const [x, y] = await middleOf(items.nth(0));
  const toolbar = page.locator('.popup-item-media-action-menu');
  await expect(async() => {
    await page.mouse.move(x - 10, y - 10);
    await page.mouse.move(x, y, {steps: 2});
    await expect(toolbar).toBeVisible({timeout: 500});
  }).toPass();

  // * the GIF made no album's stacks the items: the photo goes from under its toolbar
  await page.evaluate(() => (window as any).releaseGifConversion());
  await expect(popup.locator('.popup-item-media.popup-item-stacked').first()).toBeVisible();
  await expect(toolbar).toHaveCount(0);

  await closeStory(page, {surface: undefined});
});

test('a photo\'s hover toolbar takes no press once it goes: what moves under it as it fades is not its', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  const [x, y] = await middleOf(items.nth(0));
  const toolbar = page.locator('.popup-item-media-action-menu');
  await expect(async() => {
    await page.mouse.move(x - 10, y - 10);
    await page.mouse.move(x, y, {steps: 2});
    await expect(toolbar).toBeVisible({timeout: 500});
  }).toPass();

  // * shown, its listeners on: a key hides it, and it is inert from that moment, not only once it has faded
  await expect.poll(() => toolbar.evaluate((element: HTMLElement) => element.style.opacity)).toBe('1');
  expect(await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Shift', bubbles: true}));
    return document.querySelector<HTMLElement>('.popup-item-media-action-menu').inert;
  })).toBe(true);

  await closeStory(page, {surface: undefined});
});

test('a photo of an album to be paid for is taken up through the price over it', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/paidPhoto');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(1);
  await addPicture(page, 400, 300, 'sandbox-paid.png');
  await expect(items).toHaveCount(2);
  await putBehindPrice(page, popup);
  // * gone, its fading out too, which still stands over the album
  await expect(page.locator('.popup-make-paid')).toHaveCount(0);
  const price = popup.locator('.popup-item-album > .extended-media-buy');
  await expect(price).toBeVisible();

  // * pressed where the price is, over a photo (not on the spacing between two), and taken to another
  const box = await price.boundingBox();
  const {x, y, under} = await page.evaluate((box) => {
    const all = Array.from(document.querySelectorAll('.popup-new-media.active .popup-item-media'));
    for(const dx of [.25, .75, .5]) {
      const x = box.x + box.width * dx, y = box.y + box.height / 2;
      const item = document.elementsFromPoint(x, y).map((element) => element.closest('.popup-item-media')).find(Boolean);
      if(item) return {x, y, under: all.indexOf(item)};
    }
  }, box);
  expect(under).toBeGreaterThanOrEqual(0);
  const other = items.nth(under === 0 ? 1 : 0);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(...await middleOf(other), {steps: 8});
  await expect(other).toHaveClass(/is-sortable-target/);
  await page.keyboard.press('Escape');
  await page.mouse.up();

  await closeStory(page, {surface: undefined});
});

test('a photo added is laid out with the ones shown, which stay as they are drawn rather than blink', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album');
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);
  const first = await items.nth(0).elementHandle();

  await addPicture(page, 500, 300, 'sandbox-added.png');

  await expect(items).toHaveCount(5);
  expect(await first.evaluate((element) => element.isConnected)).toBe(true);

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual([...PHOTOS.slice(0, 4), [500, 300]]);

  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, the focus on a file\'s actions goes to its Delete as the button goes with the others', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/files', {a11y: true});
  const rows = popup.locator('.popup-item-document');
  await expect(rows).toHaveCount(3);

  const actions = rows.nth(0).getByRole('button', {name: 'File actions', exact: true});
  await actions.focus();
  // * the others deleted without the focus going there, as a tap does
  for(const count of [2, 1]) {
    await rows.nth(1).locator('.popup-item-document-delete').evaluate((button: HTMLElement) => button.click());
    await expect(rows).toHaveCount(count);
  }

  // * one file has nowhere to go: its actions button is hidden, and the focus is on what is left of the row
  await expect(actions).toBeHidden();
  await expect(rows.nth(0).locator('.popup-item-document-delete')).toBeFocused();

  await closeStory(page, {surface: undefined});
});

test('a file name cut to fit its row is told whole still, once the files are put in another order', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/files');
  const rows = popup.locator('.popup-item-document');
  await expect(rows).toHaveCount(3);
  const name = rows.nth(2).locator('middle-ellipsis-element');
  await expect(name).toHaveAttribute('title', LONG_NAME);
  await expect(name).not.toHaveText(LONG_NAME);

  await drag(page, rows.nth(2).locator('.document-name'), rows.nth(0).locator('.document-name'));
  const moved = rows.nth(0).locator('middle-ellipsis-element');
  await expect(moved).toHaveAttribute('title', LONG_NAME);
  await expect(moved).not.toHaveText(LONG_NAME);

  await closeStory(page, {surface: undefined});
});

test('with the keyboard layer, Alt and an arrow move the focused photo a place, the focus staying on it', async({page}) => {
  const popup = await openNewMediaStory(page, 'newMedia/album', {a11y: true});
  const items = popup.locator('.popup-item-media');
  await expect(items).toHaveCount(4);

  const actions = items.nth(0).getByRole('button', {name: 'Media actions', exact: true});
  await expect(actions).toBeEnabled();
  await actions.focus();
  await page.keyboard.press('Alt+ArrowDown');
  expect(await focusedPhotoIndex(page)).toBe(1);
  await expect(popup.locator('[role="status"]')).toHaveText('Moved to 2 of 4');

  // * one press after another, each while the last one's move is still under way; and not past the first place
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowUp');
  expect(await focusedPhotoIndex(page)).toBe(0);
  await page.keyboard.press('Alt+ArrowDown');
  expect(await focusedPhotoIndex(page)).toBe(1);

  const sent = await send(popup, 1);
  expect(sizesOf(sent[0])).toEqual([PHOTOS[1], PHOTOS[0], PHOTOS[2], PHOTOS[3]]);

  await closeStory(page, {surface: undefined});
});

test.describe('by touch', () => {
  test.use({freshContext: true, hasTouch: true});

  /**
   * Takes the third photo of the album story up by a long press of one finger (touches go over CDP) and holds it
   * over the first one, which is marked as its place; `touch` goes on with the fingers from there
   */
  async function holdOverFirst(page: Page) {
    const popup = await openNewMediaStory(page, 'newMedia/album');
    const items = popup.locator('.popup-item-media');
    await expect(items).toHaveCount(4);

    const touch = await createTouchDispatcher(page);
    const [x1, y1] = await middleOf(items.nth(2));
    const [x2, y2] = await middleOf(items.nth(0));

    await touch('touchStart', [{x: x1, y: y1, id: 0}]);
    // * held long enough to be taken up
    await page.waitForTimeout(700);
    for(let step = 1; step <= 8; ++step) {
      await touch('touchMove', [{x: x1 + (x2 - x1) * step / 8, y: y1 + (y2 - y1) * step / 8, id: 0}]);
    }

    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);
    return {popup, touch, holding: {x: x2, y: y2, id: 0}};
  }

  test('a photo taken up by a long press just inside the media\'s lower edge scrolls nothing till the finger moves', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'touches are dispatched over CDP');
    const popup = await openNewMediaStory(page, 'newMedia/albums');
    const items = popup.locator('.popup-item-media');
    await expect(items).toHaveCount(11);
    const scrollable = popup.locator('.scrollable').first();
    const view = await scrollable.boundingBox();
    const scrollTop = () => scrollable.evaluate((element) => element.scrollTop);
    const before = await scrollTop();

    const touch = await createTouchDispatcher(page);
    // * the photo under the finger, a little above the media's lower edge
    const x = view.x + view.width / 2, y = view.y + view.height - 10;
    await touch('touchStart', [{x, y, id: 0}]);
    // * held still long enough to be taken up, and a while more
    await page.waitForTimeout(700);
    await expect(popup.locator('.popup-photo.is-reordering')).toHaveCount(1);
    await page.waitForTimeout(500);
    expect(await scrollTop()).toBe(before);

    // * the finger moved as a drag does (beyond the browser's slop, within which it tells no moves), still within the
    // * band: the media scroll on
    await touch('touchMove', [{x, y: y - 10, id: 0}]);
    await touch('touchMove', [{x, y: y - 20, id: 0}]);
    await expect.poll(scrollTop).toBeGreaterThan(before);
    await page.keyboard.press('Escape');
    await touch('touchEnd', [{x, y: y - 20, id: 0}]);

    // * nothing was put elsewhere
    const sent = await send(popup, 2);
    expect(sent.flatMap(sizesOf)).toEqual(PHOTOS);

    await closeStory(page, {surface: undefined});
  });

  test('a file row cut by the media\'s lower edge, taken up by a long press, scrolls nothing while held still', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'touches are dispatched over CDP');
    const popup = await openNewMediaStory(page, 'newMedia/files');
    const rows = popup.locator('.popup-item-document');
    await expect(rows).toHaveCount(3);
    // * more files than are seen at once
    const names = Array.from({length: 12}, (_, idx) => `sandbox-more-${idx + 1}.txt`);
    await page.evaluate(async(names) => {
      const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
      getCurrentNewMediaPopup().addFiles(names.map((name) => new File([name], name, {type: 'text/plain'})));
    }, names);
    await expect(rows).toHaveCount(15);
    const scrollable = popup.locator('.scrollable').first();
    const view = await scrollable.boundingBox();
    const scrollTop = () => scrollable.evaluate((element) => element.scrollTop);
    const before = await scrollTop();
    // * the row the media's lower edge cuts
    const cut = await rows.evaluateAll((rows: HTMLElement[], bottom) => rows.findIndex((row) => {
      const rect = row.getBoundingClientRect();
      return rect.top < bottom - 8 && rect.bottom > bottom;
    }), view.y + view.height);
    expect(cut).toBeGreaterThan(0);
    const box = await rows.nth(cut).boundingBox();

    const touch = await createTouchDispatcher(page);
    const point = {x: box.x + box.width / 2, y: (box.y + view.y + view.height) / 2, id: 0};
    await touch('touchStart', [point]);
    // * held still long enough to be taken up, and a while more
    await page.waitForTimeout(700);
    await expect(popup.locator('.popup-send-photo-documents .is-reordering')).toHaveCount(1);
    await page.waitForTimeout(500);
    expect(await scrollTop()).toBe(before);
    await touch('touchEnd', [point]);

    // * nothing was put elsewhere: sent ten at a time, as an album's files are
    const sent = await send(popup, 2);
    expect(sent.flatMap(({files}) => files.map(({name}) => name))).toEqual(['sandbox-first.txt', 'sandbox-second.txt', LONG_NAME, ...names]);

    await closeStory(page, {surface: undefined});
  });

  test('a photo taken up by a long press and taken away by the browser goes nowhere, the next tap neither', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'touches are dispatched over CDP');
    const {popup, touch} = await holdOverFirst(page);
    await touch('touchCancel');
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);

    // * a tap on the title after it ends nothing that was left
    const title = await popup.locator('.popup-title').boundingBox();
    await touch('touchStart', [{x: title.x + 4, y: title.y + title.height / 2}]);
    await touch('touchEnd');

    const sent = await send(popup, 1);
    expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

    await closeStory(page, {surface: undefined});
  });

  test('a second finger down ends the drag where it began, whichever finger lifts first', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'touches are dispatched over CDP');
    const {popup, touch, holding} = await holdOverFirst(page);
    const title = await popup.locator('.popup-title').boundingBox();
    const second = {x: title.x + 4, y: title.y + title.height / 2, id: 1};
    await touch('touchStart', [holding, second]);
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
    // * the second finger lifts first (CDP's touchEnd names the points lifted), then the one that held the photo over
    // * the first place
    await touch('touchEnd', [second]);
    await touch('touchEnd', [holding]);

    const sent = await send(popup, 1);
    expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

    await closeStory(page, {surface: undefined});
  });

  test('a hold a second finger came down during, lifted before the pick up, takes nothing up', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'touches are dispatched over CDP');
    const popup = await openNewMediaStory(page, 'newMedia/album');
    const items = popup.locator('.popup-item-media');
    await expect(items).toHaveCount(4);

    const touch = await createTouchDispatcher(page);
    const [x1, y1] = await middleOf(items.nth(2));
    const [x2, y2] = await middleOf(items.nth(0));
    const title = await popup.locator('.popup-title').boundingBox();
    const held = {x: x1, y: y1, id: 0};
    const second = {x: title.x + 4, y: title.y + title.height / 2, id: 1};

    await touch('touchStart', [held]);
    await touch('touchStart', [held, second]);
    // * CDP's touchEnd names the points lifted
    await touch('touchEnd', [second]);
    await page.waitForTimeout(700);
    for(let step = 1; step <= 8; ++step) {
      await touch('touchMove', [{x: x1 + (x2 - x1) * step / 8, y: y1 + (y2 - y1) * step / 8, id: 0}]);
    }

    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
    await touch('touchEnd', []);

    const sent = await send(popup, 1);
    expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

    await closeStory(page, {surface: undefined});
  });

  test('two fingers are no drag, of a second one down away from the list before the pick up too', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'touches are dispatched over CDP');
    const popup = await openNewMediaStory(page, 'newMedia/album');
    const items = popup.locator('.popup-item-media');
    await expect(items).toHaveCount(4);

    const touch = await createTouchDispatcher(page);
    const [x1, y1] = await middleOf(items.nth(2));
    const [x2, y2] = await middleOf(items.nth(0));
    const title = await popup.locator('.popup-title').boundingBox();
    const second = {x: title.x + 4, y: title.y + title.height / 2, id: 1};

    await touch('touchStart', [{x: x1, y: y1, id: 0}]);
    await touch('touchStart', [{x: x1, y: y1, id: 0}, second]);
    await page.waitForTimeout(700);
    for(let step = 1; step <= 8; ++step) {
      await touch('touchMove', [{x: x1 + (x2 - x1) * step / 8, y: y1 + (y2 - y1) * step / 8, id: 0}, second]);
    }

    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
    // * both lift at once
    await touch('touchEnd', []);

    const sent = await send(popup, 1);
    expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

    await closeStory(page, {surface: undefined});
  });

  test('a drop is where the finger holding the photo lifts, whatever other lifts with it', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'touches are dispatched over CDP');
    const {popup, touch, holding} = await holdOverFirst(page);
    const [x, y] = await middleOf(popup.locator('.popup-item-media').nth(3));
    // * one the drag did not see come down lifts with it, told first, over the last photo
    await page.evaluate(([holding, x, y]) => {
      const held = new Touch({identifier: 0, target: document.body, clientX: holding.x, clientY: holding.y});
      const other = new Touch({identifier: 1, target: document.body, clientX: x, clientY: y});
      document.dispatchEvent(new window.TouchEvent('touchend', {touches: [], changedTouches: [other, held], bubbles: true}));
    }, [holding, x, y] as const);
    await touch('touchEnd');

    const sent = await send(popup, 1);
    expect(sizesOf(sent[0])).toEqual([PHOTOS[2], PHOTOS[0], PHOTOS[1], PHOTOS[3]]);

    await closeStory(page, {surface: undefined});
  });

  test('the end of another touch than the one holding the photo is no drop (that one\'s end lost)', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'touches are dispatched over CDP');
    const {popup, touch} = await holdOverFirst(page);
    // * the holding touch's end went to what it touched, taken out of the document: the next one told is a later tap's
    await page.evaluate(() => {
      const tap = new Touch({identifier: 7, target: document.body, clientX: 4, clientY: 4});
      document.dispatchEvent(new window.TouchEvent('touchend', {touches: [], changedTouches: [tap], bubbles: true}));
    });
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
    await touch('touchEnd');

    const sent = await send(popup, 1);
    expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

    await closeStory(page, {surface: undefined});
  });

  test('a photo held by its spoiler ends its drag as the spoiler goes from under the finger', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'touches are dispatched over CDP');
    const popup = await openNewMediaStory(page, 'newMedia/album');
    const items = popup.locator('.popup-item-media');
    await expect(items).toHaveCount(4);
    await popup.locator('.btn-menu-toggle').click();
    await page.locator('.btn-menu.active .btn-menu-item').filter({hasText: 'Hide all with spoilers'}).click();
    await expect(popup.locator('.media-spoiler-container')).toHaveCount(4);
    await expect(page.locator('.btn-menu.active')).toHaveCount(0);

    const touch = await createTouchDispatcher(page);
    const [x1, y1] = await middleOf(items.nth(2));
    const [x2, y2] = await middleOf(items.nth(0));
    await touch('touchStart', [{x: x1, y: y1, id: 0}]);
    await page.waitForTimeout(700);
    for(let step = 1; step <= 8; ++step) {
      await touch('touchMove', [{x: x1 + (x2 - x1) * step / 8, y: y1 + (y2 - y1) * step / 8, id: 0}]);
    }
    await expect(items.nth(0)).toHaveClass(/is-sortable-target/);

    // * revealed, taken off or drawn anew: the touch's end would go to it, out of the document
    await items.nth(2).locator('.media-spoiler-container').evaluate((element) => element.remove());
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
    await touch('touchEnd', [{x: x2, y: y2, id: 0}]);

    await closeStory(page, {surface: undefined});
  });

  test('a finger lifted while another stays down is no drop, of one the drag did not see land too', async({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'touches are dispatched over CDP');
    const {popup, touch, holding} = await holdOverFirst(page);
    // * one down before the pick up, which a hold that starts from the first touch alone (iOS) leaves to the drag: it
    // * is seen only as it lifts, the photo still held
    await page.evaluate(({x, y}) => {
      const held = new Touch({identifier: 0, target: document.body, clientX: x, clientY: y});
      const lifted = new Touch({identifier: 1, target: document.body, clientX: 4, clientY: 4});
      document.dispatchEvent(new window.TouchEvent('touchend', {touches: [held], changedTouches: [lifted], bubbles: true}));
    }, holding);
    await expect(popup.locator('.is-sortable-target')).toHaveCount(0);
    await touch('touchEnd');

    const sent = await send(popup, 1);
    expect(sizesOf(sent[0])).toEqual(PHOTOS.slice(0, 4));

    await closeStory(page, {surface: undefined});
  });
});
