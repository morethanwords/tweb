import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox, widenGroupCall} from './popupSandbox.helpers';

const messages = (page: Page) => page.locator('.group-call-message');
const messageButton = (page: Page) => page.locator('.group-call-buttons').getByRole('button', {name: 'Message', exact: true});
const enterFullScreen = async(page: Page) => {
  await page.locator('.popup-group-call').getByRole('button', {name: 'Enter full screen'}).first().dispatchEvent('click');
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
};

const box = async(page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

// Playwright's Linux WebKit crashes in seconds with a few animated stickers playing, on an empty page too
const noReactions = (browserName: string) => browserName === 'webkit';

test.describe('messages of a video chat', () => {
  test.beforeEach(async({page, browserName}) => {
    if(!noReactions(browserName)) return;
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '.group-call-message-reactions {display: none !important}';
      document.head.append(style);
    }));
  });

  test('one written in the field is sent on Enter, shown, and leaves the list', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallMessages')).toBeNull();
    await expect(messages(page)).toHaveCount(4);
    await expect(page.locator('.group-call-message.is-failed')).toContainText('Not sent');

    await messageButton(page).click();
    await expect(messageButton(page)).toHaveAttribute('aria-pressed', 'true');
    const input = page.locator('.group-call-message-field [contenteditable]').first();
    await expect(input).toBeFocused();
    await page.keyboard.type('hello there');
    await page.keyboard.press('Enter');
    const own = messages(page).filter({hasText: 'hello there'});
    await expect(own).toHaveCount(1);
    await expect(input).toHaveText('');
    await expect(own).toHaveCount(0);
    await expect(messages(page)).toHaveCount(4);
  });

  test('after clicking Send, typing and pressing Enter sends the next message to the call', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallMessages')).toBeNull();
    await messageButton(page).click();
    const field = page.locator('.group-call-message-field');
    await expect(field.locator('[contenteditable]').first()).toBeFocused();
    await page.keyboard.type('I can hear you');
    await field.getByRole('button', {name: 'Send', exact: true}).click();
    await expect(messages(page).filter({hasText: 'I can hear you'})).toHaveCount(1);
    await page.keyboard.type('Next slide please');
    await page.keyboard.press('Enter');
    await expect(messages(page).filter({hasText: 'Next slide please'})).toHaveCount(1);
  });

  test('lines pasted or written apart are not run together', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallMessages')).toBeNull();
    await messageButton(page).click();
    const input = page.locator('.group-call-message-field [contenteditable]').first();
    await expect(input).toBeFocused();
    await input.evaluate((element) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'the first\nthe second');
      element.dispatchEvent(new ClipboardEvent('paste', {clipboardData, bubbles: true, cancelable: true}));
    });
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('the third');
    await page.keyboard.press('Enter');
    await expect(messages(page).last()).toContainText('the first the second the third');
    await expect(input).toHaveText('');
  });

  test('Escape closes the field and leaves the call open; a too long message stays in the field', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallMessages')).toBeNull();
    await messageButton(page).click();
    const input = page.locator('.group-call-message-field [contenteditable]').first();
    await expect(input).toBeFocused();
    await page.keyboard.insertText('a'.repeat(129));
    await page.keyboard.press('Enter');
    await expect(input).toHaveText('a'.repeat(129));
    await expect(messages(page)).toHaveCount(4);

    await page.keyboard.press('Escape');
    await expect(page.locator('.group-call-message-field')).toHaveCount(0);
    await expect(page.locator('.popup-group-call')).toBeVisible();
  });

  test('what was not sent comes back with the field, what was sent does not', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallMessages')).toBeNull();
    const field = page.locator('.group-call-message-field');
    const input = field.locator('[contenteditable]').first();
    const reopen = async() => {
      await messageButton(page).click();
      await expect(field).toHaveCount(0);
      await messageButton(page).click();
      await expect(input).toBeFocused();
    };

    await messageButton(page).click();
    await expect(input).toBeFocused();
    await page.keyboard.press('ControlOrMeta+b');
    await page.keyboard.type('half a');
    await reopen();
    await expect(input).toHaveText('half a');
    await page.keyboard.type(' thought');
    await expect(input).toHaveText('half a thought');
    await page.keyboard.press('Enter');
    await expect(messages(page).locator('strong').filter({hasText: 'half a thought'})).toHaveCount(1);
    await reopen();
    await expect(input).toHaveText('');
  });

  test('one that could not be encrypted goes back to the field, and nowhere else', async({page}) => {
    await preparePopupSandbox(page, false);
    // the story's conference has no encryption keys
    expect(await openStory(page, 'call/conferenceMessages')).toBeNull();
    await messageButton(page).click();
    const input = page.locator('.group-call-message-field [contenteditable]').first();
    await expect(input).toBeFocused();
    await page.keyboard.type('for the members only');
    await page.keyboard.press('Enter');
    await expect(page.locator('.toast')).toContainText('Couldn\'t send the message');
    await expect(input).toHaveText('for the members only');
    await expect(messages(page)).toHaveCount(4);
  });

  test('Enter on the emoji button opens the emoji and sends nothing (a11y)', async({page}) => {
    await preparePopupSandbox(page, false, {a11y: true});
    expect(await openStory(page, 'call/groupCallMessages')).toBeNull();
    await messageButton(page).click();
    const input = page.locator('.group-call-message-field [contenteditable]').first();
    await expect(input).toBeFocused();
    await page.keyboard.type('a draft');
    const emoji = page.locator('.group-call-message-field').getByRole('button', {name: 'Emoji', exact: true});
    await emoji.focus();
    await page.keyboard.press('Enter');
    await expect(emoji).toHaveAttribute('aria-expanded', 'true');
    await expect(input).toHaveText('a draft');
    await expect(messages(page)).toHaveCount(4);

    // inside a blue button, not of its colour
    const send = page.locator('.group-call-message-field').getByRole('button', {name: 'Send', exact: true});
    await send.focus();
    await expect(send).toHaveCSS('outline-color', 'rgb(255, 255, 255)');
  });

  test('the field leaves with an animation, and takes nothing meanwhile', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallMessages')).toBeNull();
    await messageButton(page).click();
    const field = page.locator('.group-call-message-field');
    await expect(field.locator('[contenteditable]').first()).toBeFocused();
    await page.keyboard.type('a draft');
    const leaving = await messageButton(page).evaluate((button: HTMLElement) => {
      button.click();
      const field = document.querySelector<HTMLElement>('.group-call-message-field');
      if(!field) return;
      const leaving = {inert: field.inert, focused: field.contains(document.activeElement), text: field.querySelector('.input-message-input')?.textContent};
      // opened again on its way out, it is the same field
      button.click();
      return leaving;
    });
    expect(leaving).toEqual({inert: true, focused: false, text: 'a draft'});
    expect(await field.evaluate(async(element) => {
      await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
      await new Promise((resolve) => setTimeout(resolve, 100));
      return element.isConnected && element.contains(document.activeElement);
    })).toBe(true);
    await page.keyboard.type(' goes on');
    await expect(field.locator('.input-message-input')).toHaveText('a draft goes on');
    await messageButton(page).click();
    await expect(field).toHaveCount(0);
  });

  test('the panel stays where it is as the field is closed and opened again at once', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallMessages')).toBeNull();
    await messageButton(page).click();
    await page.waitForTimeout(500);
    const shift = await messageButton(page).evaluate(async(button: HTMLElement) => {
      const header = button.closest('.group-call')!.querySelector('.popup-header')!, {top} = header.getBoundingClientRect();
      const start = performance.now();
      let shift = 0, reopened = false;
      button.click();
      while(performance.now() - start < 900) {
        await new Promise(requestAnimationFrame);
        // the field is under the edge by then, and still there
        if(!reopened && performance.now() - start > 220) {
          reopened = true;
          button.click();
        }
        shift = Math.max(shift, Math.abs(header.getBoundingClientRect().top - top));
      }
      return shift;
    });
    expect(shift).toBe(0);
    await expect(page.locator('.group-call-message-field [contenteditable]').first()).toBeFocused();
  });

  test('the formatting tooltip is as dark as the call in the day theme, and is there in full screen; the accent is the call\'s blue', async({page}) => {
    await page.setViewportSize({width: 1280, height: 900});
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallMessagesVideos')).toBeNull();
    expect(await page.evaluate(() => document.documentElement.classList.contains('night'))).toBe(false);
    const tooltip = page.locator('.markup-tooltip.is-visible');
    const format = async() => {
      const input = page.locator('.group-call-message-field [contenteditable]').first();
      if(!await input.count()) await messageButton(page).dispatchEvent('click');
      await expect(input).toBeFocused();
      await page.keyboard.type('some words');
      await page.keyboard.press('ControlOrMeta+a');
      await expect(tooltip).toHaveClass(/night/);
      const bold = tooltip.getByRole('button', {name: 'Bold', exact: true});
      await expect(bold).toBeVisible();
      await page.keyboard.press('ControlOrMeta+b');
      const send = page.locator('.group-call-message-field').getByRole('button', {name: 'Send', exact: true});
      for(const element of [bold, send]) await expect(element).toHaveCSS('background-color', 'rgb(51, 144, 236)');
      // the field has no AI editor to open
      await expect(tooltip.locator('.markup-tooltip-ai')).toBeHidden();
      expect(await tooltip.evaluate((element) => {
        const {left, top, width, height} = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      })).toBe(true);
      await page.keyboard.press('Delete');
      await expect(tooltip).toHaveCount(0);
    };

    await format();
    await enterFullScreen(page);
    await format();
  });

  test('the reactions are there while the field is empty, and the one picked is sent as a message', async({page, browserName}) => {
    test.skip(noReactions(browserName), 'the reactions crash it');
    await page.setViewportSize({width: 1280, height: 900});
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallMessagesVideos')).toBeNull();
    const reactions = page.locator('.group-call-message-reactions .is-visible');
    const fire = reactions.getByRole('button', {name: '🔥', exact: true});
    const effect = page.locator('.group-call > .emoji-animation');
    await messageButton(page).dispatchEvent('click');
    await expect(fire).toBeVisible();
    await page.keyboard.type('x');
    await expect(reactions).toHaveCount(0);
    await page.keyboard.press('Backspace');
    await expect(fire).toBeVisible();
    // back before they have left
    await page.keyboard.type('x');
    await page.keyboard.press('Backspace');
    await expect(async() => {
      const message = (await messages(page).last().boundingBox())!, strip = (await reactions.boundingBox())!, field = (await box(page, '.group-call-message-field'));
      expect(message.y + message.height).toBeLessThanOrEqual(strip.y);
      expect(strip.y + strip.height).toBeLessThanOrEqual(field.y);
      expect(field.y - strip.y - strip.height).toBeLessThanOrEqual(9);
    }).toPass({timeout: 5000});

    // they cover the buttons: a click beside them, or a message sent, takes them away, and the field stays
    const field = page.locator('.group-call-message-field');
    await page.locator('.popup-group-call .popup-header').first().click();
    await expect(reactions).toHaveCount(0);
    await field.locator('[contenteditable]').first().click();
    await expect(fire).toBeVisible();
    await page.keyboard.type('x');
    await expect(reactions).toHaveCount(0);
    // not for a moment either
    await page.evaluate(() => {
      new MutationObserver((mutations, observer) => {
        if(!document.querySelector('.group-call-message-reactions')) return;
        document.body.dataset.reactionsShown = '1';
        observer.disconnect();
      }).observe(document.body, {childList: true, subtree: true});
    });
    await page.keyboard.press('Enter');
    await expect(messages(page)).toHaveCount(5);
    await page.waitForTimeout(300);
    await expect(page.locator('body[data-reactions-shown]')).toHaveCount(0);
    await expect(field).toHaveCount(1);
    await expect(messages(page)).toHaveCount(4);
    await page.locator('.popup-group-call .popup-header').first().click();
    await field.locator('[contenteditable]').first().click();

    // its effect is in the panel, which is all that full screen shows
    await enterFullScreen(page);
    await fire.click();
    await expect(messages(page)).toHaveCount(5);
    // an image or, where the system draws its own emoji, a text
    const sent = messages(page).last().locator('.is-reaction');
    await expect(sent.getByAltText('🔥').or(sent.getByText('🔥')).first()).toBeAttached();
    await expect(field).toHaveCount(0);
    await expect(reactions).toHaveCount(0);
    await expect(effect).toHaveCount(1);
    await expect(effect).toHaveCount(0);

    // nor has it one while the list is scrolled away from it
    await expect(messages(page)).toHaveCount(4);
    await page.addStyleTag({content: '.group-call-messages {max-height: 4rem !important;}'});
    const list = page.locator('.group-call-messages');
    await list.evaluate((element) => element.scrollTo(0, -element.scrollHeight));
    expect(await list.evaluate((element) => element.scrollTop)).toBeLessThan(-20);
    await messageButton(page).dispatchEvent('click');
    await fire.click();
    await expect(messages(page)).toHaveCount(5);
    await page.waitForTimeout(600);
    expect(await effect.count()).toBe(0);
  });

  test('a spoiler can be opened', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'call/groupCallMessages')).toBeNull();
    const text = messages(page).locator('.spoiler-text');
    await expect(text).toHaveCSS('opacity', '0');
    // what the app does on a click: its handler comes with the chat, which the sandbox has none of
    await text.evaluate(async(element) => {
      const {showTextSpoiler} = await window.e2eImport('/src/components/messageSpoilerOverlay/reveal.ts');
      showTextSpoiler(element.closest('.spoilers-container'), true);
    });
    await expect(text).toHaveCSS('opacity', '1');
  });

  test('the field gives the focus back to its button (a11y)', async({page, browserName}) => {
    await preparePopupSandbox(page, false, {a11y: true});
    expect(await openStory(page, 'call/groupCallMessages')).toBeNull();
    const field = page.locator('.group-call-message-field');
    for(const from of ['field', 'send button', 'reaction']) {
      if(from === 'reaction' && noReactions(browserName)) continue;
      await messageButton(page).focus();
      await page.keyboard.press('Enter');
      await expect(field.locator('[contenteditable]').first()).toBeFocused();
      if(from === 'send button') await field.getByRole('button', {name: 'Send', exact: true}).focus();
      if(from === 'reaction') await page.locator('.group-call-message-reactions').getByRole('button', {name: '🔥', exact: true}).focus();
      await page.keyboard.press(from === 'reaction' ? 'Enter' : 'Escape');
      await expect(field).toHaveCount(0);
      await expect(messageButton(page)).toBeFocused();
    }
  });

  for(const dir of ['ltr', 'rtl'] as const) {
    for(const [story, wide] of [
      ['call/groupCallMessages', false],
      ['call/groupCallMessagesVideos', true],
      ['call/conferenceMessages', false],
      ['call/conferenceMessages', true]
    ] as const) {
      test(`the messages, the buttons and the field do not cover each other (${story}, ${wide ? 'wide' : 'narrow'}, ${dir})`, async({page}, testInfo) => {
        await page.setViewportSize({width: 1280, height: 900});
        await preparePopupSandbox(page, false);
        await page.evaluate((dir) => window.popupSandbox.setDirection(dir), dir);
        expect(await openStory(page, story)).toBeNull();
        await expect(messages(page)).toHaveCount(4);
        if(wide) await widenGroupCall(page);
        await page.waitForTimeout(700);
        await testInfo.attach('closed', {body: await page.locator('.popup-group-call').screenshot(), contentType: 'image/png'});
        const settings = page.locator('.popup-group-call').getByRole('button', {name: 'Settings', exact: true});
        const reachable = await settings.evaluateAll((buttons) => buttons.filter((button) => {
          const {left, top, width, height} = button.getBoundingClientRect();
          return width && button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
        }).length);
        expect(reachable).toBe(1);

        await messageButton(page).dispatchEvent('click');
        await expect(page.locator('.group-call-message-field')).toBeVisible();
        await page.waitForTimeout(700);
        await testInfo.attach('open', {body: await page.locator('.popup-group-call').screenshot(), contentType: 'image/png'});

        const panel = await box(page, '.popup-group-call > .popup-container');
        const list = await box(page, '.group-call-messages');
        const buttons = await box(page, '.group-call-buttons');
        const field = await box(page, '.group-call-message-field');
        expect(list.y + list.height).toBeLessThanOrEqual(buttons.y + 1);
        expect(buttons.y + buttons.height).toBeLessThanOrEqual(field.y + 1);
        expect(field.y - buttons.y - buttons.height).toBeLessThanOrEqual(9);
        expect(field.y + field.height).toBeLessThanOrEqual(panel.y + panel.height + 1);
        if(wide) {
          const column = await box(page, '.group-call > .popup-body');
          for(const part of [list, field]) {
            expect(part.x + part.width <= column.x + 1 || part.x >= column.x + column.width - 1).toBe(true);
          }
          const count = page.locator('.group-call > .popup-body .group-call-header-title');
          expect(await count.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
        }
        expect(buttons.x).toBeGreaterThanOrEqual(panel.x);
        expect(buttons.x + buttons.width).toBeLessThanOrEqual(panel.x + panel.width);
      });
    }
  }
});
