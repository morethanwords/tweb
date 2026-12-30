import {bubble, composer, expect, openIn, plainPicture, test} from './sim.helpers';
import type {Page} from '@playwright/test';

const USERS = {me: {contacts: ['bob']}, bob: {contacts: ['me']}};
const GROUP = {users: USERS, groups: {trip: {title: 'Trip', creator: 'me', members: ['bob']}}, messages: [{from: 'bob', to: 'trip', text: 'Where to?'}]};

async function attach(page: Page, action: string) {
  await page.locator('.chat.active .attach-file').click();
  await page.locator('.btn-menu.active .btn-menu-item', {hasText: action}).click();
}

async function sendWhitePhoto(page: Page, caption: string) {
  const white = await plainPicture(page, {name: 'white.png', color: '#fff', width: 1200, height: 800});
  const chooser = page.waitForEvent('filechooser');
  await attach(page, 'Photo or Video');
  await (await chooser).setFiles(white);
  await composer(page, '.popup.active').fill(caption);
  await page.locator('.popup.active').getByRole('button', {name: /^send/i}).first().click();
}

test('a new poll is typed at once, and the first one sent is seen as sent and takes one more option', async({simWorld}) => {
  const world = await simWorld(GROUP);
  const me = await openIn(world, 'Trip');
  // the answer to the send is here before the code that draws a poll (the service worker asks for it, which only the context sees)
  let isPollCodeAsked = false;
  await me.context().route(/\/pollMessageContent-[^/]+\.js/, async(route) => {
    isPollCodeAsked = true;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await route.continue();
  });

  await attach(me, 'Poll');
  const popup = me.locator('.popup.active');
  const question = popup.locator('[contenteditable="true"]').first();
  await expect(question).toBeFocused();
  await me.keyboard.type('Sea or hills?');
  await expect(question).toHaveText('Sea or hills?');
  const option = popup.locator('[contenteditable="true"]:visible').nth(2);
  await option.click();
  await me.keyboard.type('Sea');
  await me.keyboard.press('Enter');
  await me.keyboard.type('Hills');
  await popup.getByRole('button', {name: /create/i}).click();

  const poll = bubble(me, 'Sea or hills?');
  await expect(poll).toBeVisible();
  expect(isPollCodeAsked).toBe(true);
  await expect(poll).not.toHaveClass(/is-sending|is-outgoing/);
  await expect(poll).toHaveClass(/is-sent/);
  await expect(poll).not.toHaveClass(/is-read/);

  await poll.locator('[role="checkbox"]').first().click();
  await poll.getByText('Vote', {exact: true}).click();
  await expect(poll).toContainText('100%');
});

test('the buttons of the viewer are seen over an enlarged light photo', async({simWorld}) => {
  const world = await simWorld(GROUP);
  const me = await openIn(world, 'Trip');
  await sendWhitePhoto(me, 'Light');
  await bubble(me, 'Light').locator('.attachment img.media-photo').last().click();

  const viewer = me.locator('.media-viewer-whole.active');
  await expect(viewer).toBeVisible();
  const topbar = viewer.locator('.media-viewer-topbar');
  await expect(topbar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await me.mouse.move(550, 380);
  await me.keyboard.down('Control');
  for(let i = 0; i < 4; ++i) await me.mouse.wheel(0, -120);
  await me.keyboard.up('Control');
  await expect(viewer).toHaveClass(/is-zooming/);
  await expect(topbar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.5)');
  await expect(topbar.locator('.btn-icon:visible').last()).toHaveCSS('opacity', '1');
});
