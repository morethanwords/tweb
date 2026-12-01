import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

/*
 * A link in a folded quote opens at a press, unless the fold cuts it: then the rest of its address is out of sight,
 * and the press unfolds the quote as a press on its text does; the next press, on the whole link, opens it. A link the
 * fold leaves whole opens at once. Where the fold cuts is the layout's, so a message drawn by the app is pressed for real.
 */

const QUOTE = 'blockquote.quote-like-collapsable';

async function mount(page: Page, dir: 'ltr' | 'rtl') {
  await preparePopupSandbox(page, false, {a11y: true});

  await page.evaluate(async(dir) => {
    window.popupSandbox.setDirection(dir);

    const {default: wrapRichText} = await window.e2eImport('/src/lib/richTextProcessor/wrapRichText.ts');
    const {default: onQuoteClick} = await window.e2eImport('/src/helpers/dom/onQuoteClick.ts');
    const {getMiddleware} = await window.e2eImport('/src/helpers/middleware.ts');
    const {attachClickEvent} = await window.e2eImport('/src/helpers/dom/clickEvent.ts');

    const lines = ['Short https://whole.example/', 'Confirm within a day:', 'https://cut.example.com-' + 'signin0session0continue0'.repeat(12) + '.other.example/'];
    const text = lines.join('\n');
    const host = document.createElement('div');
    host.style.cssText = 'position: fixed; left: 100px; top: 100px; width: 420px; z-index: 10000';
    host.innerHTML = '<div class="bubble is-in is-group-first"><div class="bubble-content"><div class="message"></div></div></div>';
    const message = host.querySelector<HTMLDivElement>('.message');
    const urlEntity = (url: string) => ({_: 'messageEntityUrl' as const, offset: text.indexOf(url), length: url.length});
    message.append(wrapRichText(text, {
      middleware: getMiddleware().get(),
      entities: [
        {_: 'messageEntityBlockquote', offset: 0, length: text.length, pFlags: {collapsed: true}},
        urlEntity('https://whole.example/'),
        urlEntity(lines[2])
      ]
    }));
    document.body.append(host);

    // as the chat does with a press in its bubbles: through the same delegate, which tells a key's click from a pointer's
    attachClickEvent(message, (e: MouseEvent) => {
      const quote = (e.target as Element).closest<HTMLElement>('.quote-like-collapsable');
      if(quote) onQuoteClick(e, quote);
    });

    // whether a press got past the message to the window, where the browser would follow the link (it is not let to here)
    const presses: {e: MouseEvent, followed: boolean}[] = (window as any).quotePresses = [];
    window.addEventListener('click', (e) => presses.push({e, followed: false}), true);
    window.addEventListener('click', (e) => {
      presses.find((press) => press.e === e).followed = !e.defaultPrevented;
      e.preventDefault();
    });
  }, dir);

  await page.locator(QUOTE + '.is-truncated').waitFor();
}

// whether a line of the link is below the folded quote's box
function isCut(page: Page, url: string) {
  return page.locator(`a[href="${url}"]`).evaluate((a) => {
    const quote = a.closest('blockquote').getBoundingClientRect();
    return Array.from(a.getClientRects()).some((rect) => rect.bottom > quote.bottom + 1);
  });
}

async function press(page: Page, url: string, by: 'mouse' | 'Enter') {
  const link = page.locator(`a[href="${url}"]`);
  if(by === 'Enter') {
    await link.focus(); // where Tab gets to
    await page.keyboard.press('Enter');
  } else {
    // the link's first line, the one on the screen
    const box = await link.evaluate((a) => {
      const rect = a.getClientRects()[0];
      return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
    });
    await page.mouse.click(box.x, box.y);
  }

  return page.evaluate(() => (window as any).quotePresses.splice(0).map(({followed}: {followed: boolean}) => followed) as boolean[]);
}

for(const [dir, by] of [['ltr', 'mouse'], ['rtl', 'mouse'], ['ltr', 'Enter']] as const) test(`a press on a link the fold cuts unfolds the quote, the next one opens it (${dir}, ${by})`, async({page}) => {
  await mount(page, dir);
  const url = await page.locator('a.anchor-url').nth(1).getAttribute('href');
  // the fold does cut it - focused too, when the quote scrolls to the link (a link longer than the fold)
  expect(await isCut(page, url)).toBe(true);
  if(by === 'Enter') {
    await page.locator(`a[href="${url}"]`).focus();
    expect(await isCut(page, url)).toBe(true);
  }

  expect(await press(page, url, by)).toEqual([false]);
  await expect(page.locator(QUOTE)).toHaveClass(/is-expanded/);
  await page.waitForTimeout(500); // the quote unfolds

  expect(await press(page, url, by)).toEqual([true]);
});

test('a link the fold leaves whole opens at once', async({page}) => {
  await mount(page, 'ltr');
  expect(await press(page, 'https://whole.example/', 'mouse')).toEqual([true]);
  await expect(page.locator(QUOTE)).toHaveClass(/is-truncated/);
});
