import {devices} from '@playwright/test';
import type {Scenario} from '../src/tests/sim/index.ts';
import {bubble, chatRow, expect, openChat, sendText, test} from './sim.helpers';

const PEOPLE = {
  me: {firstName: 'Alice', phone: '+9996620001', contacts: ['bob']},
  bob: {firstName: 'Bob', phone: '+9996620002', username: 'bob', contacts: ['me']},
  carol: {firstName: 'Carol'}
};
const WITH_BOB: Scenario = {users: PEOPLE, messages: [{from: 'bob', to: 'me', text: 'Welcome back'}]};

test('two people in two browsers write to each other', async({simWorld}) => {
  const world = await simWorld({
    users: PEOPLE,
    groups: {trip: {title: 'Trip', creator: 'carol', members: ['me', 'bob']}},
    messages: [
      {from: 'bob', to: 'me', text: 'Shall we?'},
      {from: 'carol', to: 'trip', text: 'The tickets are here'}
    ]
  });
  const [alice, bob] = await Promise.all([world.open('me'), world.open('bob')]);
  await expect(chatRow(alice, 'Trip')).toContainText('The tickets are here', {timeout: 90_000});
  await expect(chatRow(alice, 'Bob')).toContainText('Shall we?');
  await expect(chatRow(bob, 'Alice')).toBeVisible({timeout: 90_000});

  await openChat(alice, 'Bob');
  await openChat(bob, 'Alice');
  await sendText(alice, 'We shall');
  await expect(bubble(bob, 'We shall')).toBeVisible();
  // the tick turns double when Bob, whose chat is open, reads it
  await expect(bubble(alice, 'We shall')).toHaveClass(/is-read/);
  await sendText(bob, 'At seven');
  await expect(bubble(alice, 'At seven')).toBeVisible();
  expect(world.texts('me', 'bob')).toEqual(['Shall we?', 'We shall', 'At seven']);
});

test('signing in with a phone number and a code', async({simWorld}) => {
  const world = await simWorld(WITH_BOB);
  const page = await world.open();
  await page.getByRole('button', {name: /phone number/i}).click({timeout: 90_000});
  const phone = page.locator('.input-field-phone .input-field-input');
  await phone.fill(PEOPLE.me.phone);
  await page.getByRole('button', {name: /^next$/i}).click();
  await page.locator('input[autocomplete="one-time-code"]').first().pressSequentially('12345');
  await expect(chatRow(page, 'Bob')).toContainText('Welcome back', {timeout: 60_000});
});

test('the way to the app stays above the chats of a phone until it is closed', async({simWorld}) => {
  const world = await simWorld(WITH_BOB);
  const page = await world.open('me', {device: devices['Pixel 7']});
  const install = page.getByRole('link', {name: 'Install'});
  await expect(chatRow(page, 'Bob')).toBeVisible({timeout: 90_000});
  await expect(install).toHaveAttribute('href', 'https://telegram.org/dl/android');
  // the chats start under it
  await expect.poll(async() => {
    const [link, row] = await Promise.all([install.boundingBox(), chatRow(page, 'Bob').boundingBox()]);
    return row!.y - link!.y - link!.height;
  }).toBeGreaterThan(0);

  // closed in one tab, it goes from the others
  const other = await page.context().newPage();
  const otherInstall = other.getByRole('link', {name: 'Install'});
  await other.goto(page.url());
  await expect(otherInstall).toBeVisible({timeout: 90_000});

  await page.locator('#column-left .row', {has: install}).getByRole('button', {name: 'Close'}).tap();
  await expect(install).toHaveCount(0);
  await expect(otherInstall).toHaveCount(0);
  await page.reload();
  await expect(chatRow(page, 'Bob')).toBeVisible({timeout: 90_000});
  await page.waitForTimeout(1000);
  await expect(install).toHaveCount(0);
});

for(const name of ['me', undefined]) {
  test(`somebody the app itself sent here is not led to it, ${name ? '' : 'not '}signed in`, async({simWorld}) => {
    const world = await simWorld(WITH_BOB);
    if(!name) world.dc.faults.onCall({match: 'auth.importWebTokenAuthorization', error: {code: 400, type: 'WEB_AUTH_TOKEN_INVALID'}});
    const page = await world.open(name, {device: devices['Pixel 7'], params: '?#tgWebAuthToken=token&tgWebAuthUserId=777&tgWebAuthDcId=2'});
    const opened = name ? chatRow(page, 'Bob') : page.locator('#auth-pages').getByRole('heading', {level: 1});
    const install = page.getByRole('link', {name: 'Install'});
    await expect(opened).toBeVisible({timeout: 90_000});
    await page.waitForTimeout(1000);
    await expect(install).toHaveCount(0);

    await page.reload();
    await expect(opened).toBeVisible({timeout: 90_000});
    await page.waitForTimeout(1000);
    await expect(install).toHaveCount(0);
  });
}

test('registering a new number: the photo to choose is a circle', async({simWorld}) => {
  const world = await simWorld({users: PEOPLE});
  const page = await world.open();
  await page.getByRole('button', {name: /phone number/i}).click({timeout: 90_000});
  await page.locator('.input-field-phone .input-field-input').fill('+9996620099');
  await page.getByRole('button', {name: /^next$/i}).click();
  await page.locator('input[autocomplete="one-time-code"]').first().pressSequentially('12345');
  const photo = page.locator('#auth-pages .avatar-edit');
  await expect(photo).toBeVisible();
  // not its box: the card may still be scaled by its entrance
  expect(await photo.evaluate((element: HTMLElement) => [element.offsetWidth, element.offsetHeight])).toEqual([120, 120]);
});

test('the topics of a forum and what is read in them', async({simWorld}) => {
  const world = await simWorld({
    users: PEOPLE,
    channels: {team: {title: 'Team', creator: 'me', members: ['bob'], forum: true, topics: {design: {title: 'Design'}, releases: {title: 'Releases'}}}},
    messages: [
      {from: 'bob', to: 'team', topic: 'design', text: 'New icons'},
      {from: 'bob', to: 'team', topic: 'design', text: 'And colours'},
      {from: 'bob', to: 'me', text: 'Look at the team'}
    ]
  });
  const page = await world.open('me');
  await expect(chatRow(page, 'Team')).toBeVisible({timeout: 90_000});
  await chatRow(page, 'Team').click();
  await expect(chatRow(page, 'Design')).toContainText('And colours');
  await expect(chatRow(page, 'Design').locator('.dialog-subtitle-badge-unread')).toHaveText('2');
  await openChat(page, 'Design');
  await expect(bubble(page, 'New icons')).toBeVisible();
  // the server hears that they were read
  await expect.poll(() => world.dc.server.world.unread(world.ids.me, world.key('team')).length).toBe(0);
});

test('the open topic of a forum from the archive is marked in its list', async({simWorld}) => {
  const world = await simWorld({
    users: PEOPLE,
    channels: {team: {title: 'Team', creator: 'me', members: ['bob'], forum: true, topics: {design: {title: 'Design'}, releases: {title: 'Releases'}}}},
    messages: [
      {from: 'bob', to: 'team', topic: 'design', text: 'New icons'},
      {from: 'bob', to: 'team', topic: 'releases', text: 'Out on Friday'},
      {from: 'bob', to: 'me', text: 'Look at the team'}
    ]
  });
  world.as('me', 'folders.editPeerFolders', {folder_peers: [{_: 'inputFolderPeer', peer: world.input('me', 'team'), folder_id: 1}]});
  const page = await world.open('me');
  await expect(chatRow(page, 'Bob')).toBeVisible({timeout: 90_000});
  await page.locator('#column-left .btn-menu-toggle').first().click();
  await page.locator('.btn-menu.active .btn-menu-item', {hasText: 'Archived Chats'}).click();
  await page.locator('#chats-archived-container .chatlist-chat', {hasText: 'Team'}).click();
  for(const [title, text] of [['Design', 'New icons'], ['Releases', 'Out on Friday'], ['Design', 'New icons']]) {
    await chatRow(page, title).click();
    await expect(page.locator('.chat.active .bubble', {hasText: text})).toBeVisible();
    await expect(page.locator('#column-left .chatlist-chat.active:visible')).toHaveCount(1);
    await expect(chatRow(page, title)).toHaveClass(/\bactive\b/);
  }
});
