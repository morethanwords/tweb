import {chatRow, composer, expect, openChat, test} from './sim.helpers';

test('what is typed after Back from a found setting goes on with the search', async({simWorld}) => {
  const world = await simWorld({
    users: {me: {contacts: ['bob']}, bob: {}},
    messages: [{from: 'bob', to: 'me', text: 'Hi'}]
  });
  const page = await world.open('me', {viewport: {width: 1280, height: 800}});
  await expect(chatRow(page, 'Bob')).toBeVisible({timeout: 90_000});
  await openChat(page, 'Bob');
  await page.locator('#column-left .btn-menu-toggle').first().click();
  await page.locator('.btn-menu.active .btn-menu-item', {hasText: 'Settings'}).click();
  const settings = page.locator('#column-left .settings-container');
  await settings.getByRole('button', {name: 'Search', exact: true}).click();
  const input = settings.locator('.input-search-input');
  await expect(input).toBeFocused();
  await page.keyboard.type('previ');
  const result = settings.locator('.settings-search-layer .row', {hasText: 'Message Preview'}).first();
  const back = page.locator('#column-left .sidebar-slider-item.active:not(.settings-container) .sidebar-close-button:visible').first();

  await result.click();
  await expect(settings).toBeHidden();
  await back.click();
  await expect(input).toBeFocused();
  await page.keyboard.type('e');

  await result.click();
  await expect(settings).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(input).toBeFocused();
  await page.keyboard.type('w');
  await expect(input).toHaveValue('preview');
  await expect(composer(page)).toHaveText('');
});
