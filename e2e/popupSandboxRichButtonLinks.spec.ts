import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';
import {ADDRESS_ENDING_IN_ANOTHER, concat, linkButton, plain} from '../src/tests/helpers/richText';
import type {PageBlock, RichText} from '@layer';

// A link that reads as its own address opens without asking: the reader sees where it goes. So every character
// of it has to be in sight — a button inside the text is no exception, whichever way the message runs.

test.beforeEach(async({page}) => {
  await preparePopupSandbox(page);
  await page.getByRole('button', {name: '◂ Hide', exact: true}).click();
});

function mount(page: Page, blocks: PageBlock[], {rtl, noNavigation}: {rtl?: boolean, noNavigation?: boolean} = {}) {
  return page.evaluate(async({blocks, rtl, noNavigation}) => {
    const path = '/e2e/fixtures/richPage.ts';
    const {mountRichPage} = await window.e2eImport(path);
    mountRichPage(blocks, [], [], {pFlags: rtl ? {rtl: true} : {}, richTextOptions: {noNavigation}});
  }, {blocks, rtl, noNavigation});
}

/** The parts of `selector`'s text that lie outside the page it is drawn in, which cuts off what overflows it. */
function cutOff(page: Page, selector: string) {
  return page.evaluate((selector) => {
    const root = document.querySelector('[data-rich-page] [dir]');
    const box = root.getBoundingClientRect();
    const cut: string[] = [];
    document.querySelectorAll(`[data-rich-page] ${selector}`).forEach((element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for(let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent;
        for(let i = 0; i < text.length; ++i) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const rect = range.getBoundingClientRect();
          if(rect.left < box.left - 1 || rect.right > box.right + 1) cut.push(text[i]);
        }
      }
    });
    return cut.join('');
  }, selector);
}

const paragraph = (...texts: RichText[]): PageBlock => ({_: 'pageBlockParagraph', text: concat(...texts)});

for(const [rtl, address] of [
  // the start of the line is on the right: what does not fit leaves on the left, the host first
  [true, ADDRESS_ENDING_IN_ANOTHER],
  [false, 'https://telegram.org.' + 'a'.repeat(60) + '.evil.example/']
] as const) {
  test(`a link button labelled with its own address shows all of it (${rtl ? 'right to left' : 'left to right'})`, async({page}) => {
    await mount(page, [paragraph(plain('Sign in at '), linkButton(address))], {rtl});
    const link = page.locator('[data-rich-page] .rich-button-link');
    await expect(link).toHaveText(address);
    expect(await cutOff(page, '.rich-button-link')).toBe('');
  });
}

test('a button\'s label takes no more room than its text: empty parts do not carry the rest out of sight', async({page}) => {
  const anchors: RichText[] = Array.from({length: 600}, (_, i) => ({_: 'textAnchor', name: 'a' + i, text: {_: 'textEmpty'}}));
  await mount(page, [paragraph(
    plain('Code: '),
    {_: 'textButton', text: concat(...anchors, plain('.evil.example/')), type: {_: 'inlineButtonTypeCopy', copy_text: '-'}}
  )]);
  await expect(page.locator('[data-rich-page]')).toContainText('.evil.example/');
  expect(await cutOff(page, '[data-rich-button]')).toBe('');
});

// Where the chat holds a sender's links back, a channel block of theirs opens nothing: not from its row, and not from
// the channel's name in it either, which a bubble opens by itself (any `.peer-title` with a peer in it)
for(const noNavigation of [true, false]) {
  test(`a press on a channel block's name ${noNavigation ? 'opens nothing while links are held back' : 'opens the channel'}`, async({page}) => {
    await page.evaluate(async(noNavigation) => {
      const {channelChat} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
      const {mountRichPage} = await window.e2eImport('/e2e/fixtures/richPage.ts');
      mountRichPage([{_: 'pageBlockChannel', channel: channelChat}], [], [], {richTextOptions: {noNavigation}});
    }, noNavigation);
    const name = page.locator('[data-rich-page] .peer-title');
    await expect(name).toHaveText('Sandbox Channel');

    // what a bubble's own click handler would find under the press
    await page.evaluate(() => document.addEventListener('click', (e) => {
      (window as any).pressedPeerTitle = !!(e.target as Element).closest?.('.peer-title[data-peer-id]');
    }, {capture: true, once: true}));
    await name.click({force: true});
    expect(await page.evaluate(() => (window as any).pressedPeerTitle)).toBe(!noNavigation);
  });
}
