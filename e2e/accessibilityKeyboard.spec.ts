import {expect, type Locator} from '@playwright/test';
import {test as base} from './workerContext';
import {nextFrames, openStory, preparePopupSandbox} from './popupSandbox.helpers';

const test = base.extend<{a11y: boolean}>({a11y: [true, {option: true}]});

test.beforeEach(async({page, a11y}) => preparePopupSandbox(page, true, {a11y}));

test('Enter on Cancel never triggers the confirmation action', async({page}) => {
  expect(await openStory(page, 'confirmation/generic')).toBeNull();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const clicked: string[] = [];
  await page.exposeFunction('recordA11yClick', (label: string) => clicked.push(label));
  await dialog.evaluate((element) => {
    element.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest('button');
      if(button) (window as any).recordA11yClick(button.textContent.trim());
    }, true);
  });
  await dialog.getByRole('button', {name: 'Cancel', exact: true}).press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(clicked).toEqual(['Cancel']);
});

test('modal Tab navigation wraps and restores the opening control on Escape', async({page}) => {
  const trigger = page.getByRole('button', {name: 'PopupPeer — title + description peer/basic', exact: true});
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const buttons = dialog.getByRole('button');
  await buttons.first().focus();
  await page.keyboard.press('Shift+Tab');
  await expect(buttons.last()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('native selection fields toggle once with a hardware keyboard', async({page}) => {
  expect(await openStory(page, 'peer/with-checkbox')).toBeNull();
  const checkbox = page.getByRole('dialog').getByRole('checkbox');
  await expect(checkbox).toHaveAccessibleName('Unsend My Messages');
  const initial = await checkbox.isChecked();
  await checkbox.press('Space');
  await expect(checkbox).toBeChecked({checked: !initial});
  await checkbox.press('Space');
  await expect(checkbox).toBeChecked({checked: initial});
});

test('date picker exposes time fields and keyboard-operable month navigation', async({page}) => {
  expect(await openStory(page, 'datePicker/withTime')).toBeNull();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox', {name: 'Hours', exact: true})).toBeVisible();
  await expect(dialog.getByRole('textbox', {name: 'Minutes', exact: true})).toBeVisible();
  const next = dialog.getByRole('button', {name: 'Next month', exact: true});
  await next.press('Enter');
  await expect(dialog.getByRole('button', {name: 'Previous month', exact: true})).toBeEnabled();
  await dialog.getByRole('button', {name: 'Close', exact: true}).press('Enter');
  await expect(dialog).toHaveCount(0);
});

test('stream key visibility and revoke are separate keyboard actions', async({page}) => {
  expect(await openStory(page, 'rtmp/active')).toBeNull();
  const dialog = page.getByRole('dialog');
  const reveal = dialog.getByRole('button', {name: 'Show stream key', exact: true});
  await expect(reveal).toHaveAttribute('aria-pressed', 'false');
  await reveal.press('Space');
  await expect(reveal).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByText('sandbox-stream-key', {exact: true})).toBeVisible();
  await expect(page.locator('.toast')).toHaveCount(0);
  await dialog.getByRole('button', {name: 'Revoke Stream Key', exact: true}).press('Enter');
  await expect(dialog.getByText('sandbox-revoked-key', {exact: true})).toBeVisible();
  await reveal.press('Enter');
  await expect(reveal).toHaveAttribute('aria-pressed', 'false');
  await expect(dialog.getByText('sandbox-revoked-key', {exact: true})).toHaveCount(0);
});

test('a nested group opens from the keyboard and hides its rows while closed', async({page}) => {
  expect(await openStory(page, 'deleteMegagroupMessages')).toBeNull();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  const toggle = dialog.getByRole('button', {name: 'Delete all from Alice'});
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  // Collapsed rows stay laid out, so without `inert` Tab stops on them; Playwright ignores `inert` in its role tree, so check by focusing.
  const accordion = dialog.locator('.accordion').first();
  const nested = accordion.locator('.checkbox-field-input').first();
  const focusNested = () => nested.evaluate((element: HTMLElement) => {
    element.focus();
    return document.activeElement === element;
  });

  await expect(accordion).toHaveAttribute('inert', '');
  expect(await focusNested(), 'a row of a closed group took focus').toBe(false);

  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(accordion).not.toHaveAttribute('inert', '');
  expect(await focusNested(), 'a row of an open group would not take focus').toBe(true);

  await toggle.press(' ');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(accordion).toHaveAttribute('inert', '');
  expect(await focusNested(), 'a row of a closed group took focus').toBe(false);
});

test('the country list closes on its own before the dialog does', async({page}) => {
  expect(await openStory(page, 'payment/card')).toBeNull();
  const dialog = page.getByRole('dialog');
  const combobox = dialog.getByRole('combobox').first();

  await combobox.focus();
  await expect(combobox).toHaveAttribute('aria-expanded', 'true');

  await page.keyboard.press('Tab');
  await expect(combobox).toHaveAttribute('aria-expanded', 'false');

  await combobox.focus();
  await expect(combobox).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(combobox).toHaveAttribute('aria-expanded', 'false');
  await expect(dialog).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

const activeOption = (combobox: Locator) => combobox.evaluate((input) => {
  const option = document.getElementById(input.getAttribute('aria-activedescendant') ?? '');
  return option && {
    name: option.querySelector('[data-default-name]')?.textContent,
    code: option.querySelector('.phone-code')?.textContent,
    selected: option.parentElement!.querySelectorAll('[aria-selected="true"]').length === 1 && option.ariaSelected === 'true',
    highlighted: option.parentElement!.querySelectorAll('.active').length === 1 && option.classList.contains('active')
  };
});

// The layer's switch is in the settings, which nobody signed out can reach, so the list works without it too.
for(const a11y of [true, false]) {
  test.describe(`${a11y ? 'with' : 'without'} the layer`, () => {
    test.use({a11y});

    test('arrows walk the country list of a form', async({page}) => {
      expect(await openStory(page, 'payment/card')).toBeNull();
      const dialog = page.locator('.popup-payment-card');
      const combobox = dialog.getByRole('combobox').first();
      const options = dialog.getByRole('option');

      await combobox.focus();
      await expect(combobox).toHaveAttribute('aria-expanded', 'true');
      const names = await options.locator('[data-default-name]').allTextContents();
      // left over the list, which scrolls under it as the arrows go on
      await options.nth(1).hover();
      expect(await activeOption(combobox)).toBeNull();

      for(const name of names.slice(0, 8)) {
        await page.keyboard.press('ArrowDown');
        expect(await activeOption(combobox)).toEqual({name, code: undefined, selected: true, highlighted: true});
        await nextFrames(page);
      }
      await expect(options.nth(7)).toBeInViewport();
      const painted = await options.evaluateAll((options) => options.filter((option) => getComputedStyle(option).backgroundColor !== 'rgba(0, 0, 0, 0)').map((option) => option.textContent));
      expect(painted).toHaveLength(1);
      expect(painted[0]).toContain(names[7]);
      await page.keyboard.press('ArrowUp');
      expect(await activeOption(combobox)).toMatchObject({name: names[6]});

      const chosen = await combobox.textContent();
      await page.keyboard.press('Escape');
      await expect(combobox).toHaveAttribute('aria-expanded', 'false');
      await expect(combobox).not.toHaveAttribute('aria-activedescendant');
      await expect(combobox).toBeFocused();
      await expect(combobox).toHaveText(chosen!);
      await expect(dialog).toBeVisible();

      await page.keyboard.press('ArrowDown');
      await expect(combobox).toHaveAttribute('aria-expanded', 'true');
      expect(await activeOption(combobox)).toMatchObject({name: names[0]});
      await expect(options.first()).toBeInViewport();

      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type('united');
      await expect(combobox).not.toHaveAttribute('aria-activedescendant');
      const found = await options.locator('[data-default-name]').allTextContents();
      expect(found.length).toBeGreaterThan(1);
      expect(found.every((name) => name.includes('United'))).toBe(true);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      expect(await activeOption(combobox)).toMatchObject({name: found[1]});
      await page.keyboard.press('Enter');
      await expect(combobox).toHaveAttribute('aria-expanded', 'false');
      await expect(combobox).toHaveText(found[1]);
      await expect(dialog).toBeVisible();

      // what is pasted filters as what is typed does, and Enter takes nothing of the list before it
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ControlOrMeta+A');
      await combobox.evaluate((input) => {
        const event = new Event('paste', {bubbles: true, cancelable: true});
        Object.defineProperty(event, 'clipboardData', {value: {getData: () => 'Iceland', types: ['text/plain']}});
        input.dispatchEvent(event);
      });
      await expect(combobox).not.toHaveAttribute('aria-activedescendant');
      await expect(options).toHaveCount(1);
      await page.keyboard.press('Enter');
      await expect(combobox).toHaveText('Iceland');

      // Tab moves on and picks nothing
      await page.keyboard.press('ArrowDown');
      expect(await activeOption(combobox)).toMatchObject({name: names[0]});
      await page.keyboard.press('Tab');
      await expect(combobox).toHaveAttribute('aria-expanded', 'false');
      await expect(combobox).not.toBeFocused();
      await expect(combobox).toHaveText('Iceland');

      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    });

    test('the country of the sign-in screen is chosen from the keyboard', async({page}) => {
      await page.goto(a11y ? '/?a11y=1' : '/');
      await page.getByRole('button', {name: /phone number/i}).click();
      const phone = page.locator('#auth-pages .input-field-phone [contenteditable="true"]');
      const combobox = page.locator('#auth-pages').getByRole('combobox');
      await phone.waitFor();
      // the card gives the phone the focus within a second of its coming (`focusWhenSettled`), taking it from the list too
      await page.waitForTimeout(1500);
      // the server's guess of the country may come at any moment, but only into empty fields
      await expect(async() => {
        await phone.fill('+49');
        await expect(phone).toHaveText('+49', {timeout: 500});
      }).toPass();
      await expect(combobox).toHaveText('Germany');
      await phone.focus();

      await page.keyboard.press('Shift+Tab');
      await expect(combobox).toBeFocused();
      await expect(combobox).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      const active = await activeOption(combobox);
      expect(active).toMatchObject({selected: true, highlighted: true, code: expect.stringMatching(/^\+\d+$/)});
      expect(active!.name).not.toBe('Germany');

      await page.keyboard.press('Escape');
      await expect(combobox).toHaveAttribute('aria-expanded', 'false');
      await expect(combobox).toHaveText('Germany');
      await expect(phone).toHaveText('+49');

      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      expect(await activeOption(combobox)).toEqual(active);
      await page.keyboard.press('Enter');
      await expect(phone).toBeFocused();
      await expect(combobox).toHaveText(active!.name!);
      await expect(phone).toHaveText(active!.code!);
      await expect(combobox).toHaveAttribute('aria-expanded', 'false');
    });
  });
}
