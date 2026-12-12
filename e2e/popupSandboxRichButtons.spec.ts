import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import type {JSONContent} from '@tiptap/core';
import type {RichMediaComposerHarness} from './fixtures/richMediaComposer';

declare global {
  interface Window {
    richMediaComposerHarness: RichMediaComposerHarness
  }
}

async function open(page: Page, content: JSONContent[]) {
  await page.goto('/?popups=1&a11y=1');
  await page.waitForFunction(() => !!window.popupSandbox);
  await page.evaluate(() => window.popupSandbox.ready());
  await page.getByRole('button', {name: '◂ Hide', exact: true}).click();
  await page.evaluate(async(content) => {
    const path = '/e2e/fixtures/richMediaComposer.ts';
    const {mountRichMediaComposerHarness} = await window.e2eImport(path);
    window.richMediaComposerHarness = mountRichMediaComposerHarness();
    window.richMediaComposerHarness.setDocument({type: 'doc', content});
  }, content);
}

const documentOf = (page: Page) => page.evaluate(() => window.richMediaComposerHarness.state().document);

test('a button in the composer opens its box from the keyboard and gets the focus back', async({page}) => {
  await open(page, [{type: 'paragraph', content: [
    {type: 'text', text: 'Take '},
    {type: 'richButton', attrs: {action: 'copy', copyText: 'TELEGRAM', label: [{type: 'text', text: 'Copy'}]}}
  ]}]);
  const before = await documentOf(page);

  const chip = page.getByRole('button', {name: 'Copy', exact: true});
  await chip.focus();
  await page.keyboard.press('Enter');
  const box = page.locator('.popup-rich-button');
  await expect(box).toBeVisible();
  await expect(box.locator('.input-field-input').first()).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(chip).toBeFocused();
  expect(await documentOf(page)).toEqual(before);
});

test('arrows walk a button\'s actions past Mention without opening the user picker', async({page}) => {
  await open(page, [{type: 'paragraph', content: [
    {type: 'richButton', attrs: {action: 'copy', copyText: 'TELEGRAM', label: [{type: 'text', text: 'Copy'}]}}
  ]}]);
  await page.getByRole('button', {name: 'Copy', exact: true}).focus();
  await page.keyboard.press('Enter');
  const box = page.locator('.popup-rich-button');
  await expect(box).toBeVisible();
  const popups = page.locator('.popup.active');
  await expect(popups).toHaveCount(1);

  await box.getByRole('radio', {name: 'Copy', exact: true}).focus();
  await page.keyboard.press('ArrowDown');
  await expect(box.getByRole('radio', {name: 'Mention', exact: true})).toBeChecked();
  await page.keyboard.press('ArrowDown');
  await expect(box.getByRole('radio', {name: 'Disabled', exact: true})).toBeChecked();
  await expect(popups).toHaveCount(1);

  await box.locator('label', {has: page.getByText('Mention', {exact: true})}).click();
  await expect(popups).toHaveCount(2);
});

test('a long quote folds from the keyboard with its switch', async({page}) => {
  const lines = ['One', 'Two', 'Three', 'Four', 'Five'];
  await open(page, [{
    type: 'blockquote',
    attrs: {collapsed: false},
    content: lines.map((text) => ({type: 'paragraph', content: [{type: 'text', text}]}))
  }]);

  await page.getByText('Five', {exact: true}).click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');

  const toggle = page.getByRole('button', {name: 'Send quote collapsed'});
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.focus();
  await page.keyboard.press('Space');

  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle).toBeFocused();
  expect((await documentOf(page)).content?.[0].attrs).toMatchObject({collapsed: true});

  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect((await documentOf(page)).content?.[0].attrs).toMatchObject({collapsed: false});
});
