import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

/*
 * A closed spoiler takes every press on what it covers: the press opens the spoiler, and a link under it - an
 * address that has not been on the screen - is not followed, whichever press it is (the primary button, the middle
 * one, Enter on the focused link). The right button keeps its menu. Once open, the link is pressed as any other.
 * Which press ends in which event is the browser's, so a message drawn by the app stands here under the app's own
 * overlay and is pressed for real.
 */

type Press = {type: string, button: number, followed: boolean};
// a press as the page records it
type RecordedPress = {e: MouseEvent, followed: boolean};

const COVER = '.can-show-spoiler-text .message-spoiler-overlay__canvas:not(.message-spoiler-overlay__canvas--hidden)';
const LINK = 'a.anchor-url';

test.beforeEach(async({page, browserName}) => {
  test.skip(browserName === 'firefox', 'the chat puts no overlay over a spoiler in Firefox (mountMessageSpoilerOverlay)');
  await preparePopupSandbox(page, false);

  await page.evaluate(async() => {
    const {createMessageSpoilerOverlay} = await window.e2eImport('/src/components/messageSpoilerOverlay/index.tsx');
    const {default: HotReloadGuardProvider} = await window.e2eImport('/src/lib/solidjs/hotReloadGuardProvider.tsx');
    const {default: wrapRichText} = await window.e2eImport('/src/lib/richTextProcessor/wrapRichText.ts');

    const text = 'The ending: https://example.com/covered';
    const host = document.createElement('div');
    host.style.cssText = 'position: fixed; left: 100px; top: 100px; width: 420px; z-index: 10000';
    host.innerHTML = '<div class="bubble is-in is-group-first"><div class="bubble-content"><div class="message spoilers-container"></div></div></div>';
    const message = host.querySelector<HTMLDivElement>('.message');
    message.append(wrapRichText(text, {entities: [
      {_: 'messageEntitySpoiler', offset: 0, length: text.length},
      {_: 'messageEntityUrl', offset: 12, length: text.length - 12}
    ]}));
    document.body.append(host);

    // what became of each press: whether it got past the message to the window, where the browser would follow
    // the link (it is not let to here)
    const presses: RecordedPress[] = (window as any).spoilerPresses = [];
    for(const type of ['click', 'auxclick'] as const) {
      window.addEventListener(type, (e) => presses.push({e, followed: false}), true);
      window.addEventListener(type, (e) => {
        presses.find((press) => press.e === e).followed = !e.defaultPrevented;
        e.preventDefault();
      });
    }

    const overlay = createMessageSpoilerOverlay({mid: 1, messageElement: message, animationGroup: 'chat'}, HotReloadGuardProvider);
    message.append(overlay.element);
  });

  // drawn, and the text under it ready to be shown
  await page.locator(COVER).waitFor();
});

function readPresses(page: Page): Promise<Press[]> {
  return page.evaluate(() => (window as any).spoilerPresses.splice(0).map(({e, followed}: RecordedPress) => {
    return {type: e.type, button: e.button, followed};
  }));
}

async function pressLink(page: Page, press: 'left' | 'middle' | 'right' | 'Enter') {
  const link = page.locator(LINK);
  if(press === 'Enter') {
    await link.focus(); // where Tab gets to
    await page.keyboard.press('Enter');
  } else {
    const box = await link.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {button: press});
  }

  return readPresses(page);
}

for(const press of ['left', 'middle', 'Enter'] as const) {
  test(`a closed spoiler takes a press on the link under it: ${press}`, async({page}) => {
    const type = press === 'middle' ? 'auxclick' : 'click', button = press === 'middle' ? 1 : 0;
    expect(await pressLink(page, press)).toEqual([{type, button, followed: false}]);
    // the press opened the spoiler
    await expect(page.locator(COVER)).toHaveCount(0);

    // and the link of an open one is pressed as any other
    expect(await pressLink(page, press)).toEqual([{type, button, followed: true}]);
  });
}

test('a closed spoiler leaves the right button to its menu', async({page}) => {
  expect(await pressLink(page, 'right')).toEqual([{type: 'auxclick', button: 2, followed: true}]);
  await expect(page.locator(COVER)).toHaveCount(1);
});
