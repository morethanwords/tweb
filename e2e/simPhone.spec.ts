import {readFileSync} from 'node:fs';
import type {Locator, Page} from '@playwright/test';
import {addDocument, addPhoto} from '../src/tests/sim/index.ts';
import {postStory} from '../src/tests/sim/methods/stories.ts';
import {bubble, chatRow, composer, expect, test, type SimWorld} from './sim.helpers';

// What a phone shows that a wide window does not: a narrow or a low screen, fingers, the system's Back

const SCENARIO = {
  users: {me: {contacts: ['bob']}, bob: {username: 'bob', about: 'Climbing and coffee', phone: '+9996620002', contacts: ['me']}, carol: {}},
  messages: [{from: 'carol', to: 'me', text: 'Are you coming?'}, {from: 'bob', to: 'me', text: 'Here it is'}]
};

const box = async(target: Locator) => (await target.boundingBox())!;
const back = (page: Page) => page.evaluate(() => history.back());

async function openPhone(world: SimWorld, viewport?: {width: number, height: number}) {
  const page = await world.open('me', {phone: true, viewport});
  await expect(chatRow(page, 'Bob')).toBeVisible({timeout: 90_000});
  return page;
}

async function openChat(page: Page, title: string) {
  await chatRow(page, title).tap();
  await expect(page.locator('body')).not.toHaveClass(/is-left-column-shown/);
  await expect(page.locator('.chat.active .user-title').first()).toContainText(title);
}

/** The menu has stopped growing out of its button */
async function openMenu(page: Page, button: Locator) {
  await button.tap();
  const menu = page.locator('.btn-menu.active');
  await expect(menu).toBeVisible();
  await expect.poll(() => menu.evaluate((element) => element.getAnimations().length)).toBe(0);
  return menu;
}

test('a finger that drifts on its way to the next folder does not unfold the stories', async({simWorld, browserName}) => {
  test.skip(browserName !== 'chromium', 'a finger is moved through CDP');
  const world = await simWorld(SCENARIO);
  const media = addPhoto(world.dc.server, {bytes: new Uint8Array(readFileSync('public/assets/img/android-chrome-512x512.png')), width: 512, height: 512});
  postStory(world.dc.server.world, {owner: world.key('bob'), media});
  world.as('me', 'messages.updateDialogFilter', {id: 2, filter: {
    _: 'dialogFilter', pFlags: {contacts: true, non_contacts: true}, id: 2, title: {_: 'textWithEntities', text: 'People', entities: []}, pinned_peers: [], include_peers: [], exclude_peers: []
  }});
  const page = await openPhone(world);
  const tab = page.locator('#folders-tabs .menu-horizontal-div-item.active, .folders-tabs-scrollable .menu-horizontal-div-item.active').first();
  await expect(tab).toContainText('All');
  const stories = page.locator('.stories-list').first();
  await expect(stories).toBeAttached();
  await page.waitForTimeout(1000);
  const before = await box(tab);

  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, x?: number, y?: number) => cdp.send('Input.dispatchTouchEvent', {type: type as any, touchPoints: x === undefined ? [] : [{x, y: y!}]});
  await touch('touchStart', 300, 500);
  for(let i = 1; i <= 10; ++i) await touch('touchMove', 300 - i * 24, 500 + i / 2);
  await touch('touchEnd');
  await expect(tab).toContainText('People');
  await page.waitForTimeout(500);
  expect((await box(tab)).y).toBe(before.y);

  // straight down it still does
  await touch('touchStart', 180, 400);
  for(let i = 1; i <= 10; ++i) await touch('touchMove', 180, 400 + i * 12);
  await touch('touchEnd');
  await expect.poll(async() => (await box(tab)).y).toBeGreaterThan(before.y + 40);
});

test('a narrow screen has room for a card, a name of a file and the lines of a profile', async({simWorld}) => {
  const world = await simWorld(SCENARIO);
  const media = addDocument(world.dc.server, {bytes: new Uint8Array(3000).fill(65), mimeType: 'text/plain', name: 'A document with quite a long name that goes on and on.txt'});
  world.dc.server.world.send({fromId: world.ids.bob, peer: world.key('me'), text: '', media} as any);
  const {_: _peer, ...bob} = world.input('me', 'bob') as any;
  world.as('me', 'messages.createChat', {title: 'Trip', users: [{_: 'inputUser', ...bob}]});
  const page = await openPhone(world);

  await openChat(page, 'Trip');
  const card = page.locator('.empty-bubble-placeholder-group .service-msg');
  await expect(card).toBeVisible();
  // half the chat, less the paddings, before
  expect.soft((await box(card)).width).toBeGreaterThan(220);
  expect.soft((await box(card)).x).toBeGreaterThanOrEqual(0);
  await back(page);

  await openChat(page, 'Bob');
  await page.locator('.chat.active .chat-info').tap();
  const profile = page.locator('#column-right .profile-content');
  await expect(profile.locator('.row', {hasText: 'Username'})).toBeVisible();
  // at once: the profile may still be sliding in
  const starts = await profile.locator('.row').evaluateAll((rows) =>
    rows.filter((row) => /Username|Bio|Phone/.test(row.textContent!)).map((row) => Math.round(row.querySelector('.row-title')!.getBoundingClientRect().left)));
  expect.soft(starts).toHaveLength(3);
  expect.soft(new Set(starts).size).toBe(1);

  await page.locator('#column-right .search-super-tabs .menu-horizontal-div-item', {hasText: 'Files'}).tap();
  const name = page.locator('#column-right .document-name middle-ellipsis-element');
  await expect.soft(name).toContainText(/….*\.txt$/);
  expect.soft(await name.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  expect.soft((await box(page.locator('#column-right .document-ico'))).x - (await box(page.locator('#column-right .document'))).x).toBe(8);
});

test('a menu taller than a phone on its side is scrolled to its end', async({simWorld}) => {
  const world = await simWorld(SCENARIO);
  const page = await openPhone(world, {width: 740, height: 360});
  await openChat(page, 'Bob');
  const menu = await openMenu(page, page.locator('.chat.active .topbar .btn-menu-toggle:visible').last());
  const {y, height} = await box(menu);
  expect(y + height).toBeLessThanOrEqual(360);
  const last = menu.locator('.btn-menu-item', {hasText: 'Delete Chat'});
  await last.scrollIntoViewIfNeeded();
  await last.tap();
  await expect(page.locator('.popup.active')).toBeVisible();
});

test('the menu of a message on a phone on its side keeps its first item and the reactions on the screen', async({simWorld}) => {
  const world = await simWorld({
    users: SCENARIO.users,
    channels: {club: {title: 'Club', creator: 'me', members: ['bob']}},
    messages: [{from: 'bob', to: 'club', text: 'Theirs'}, {from: 'me', to: 'club', text: 'Mine'}]
  });
  const page = await world.open('me', {phone: true, viewport: {width: 740, height: 360}});
  await expect(chatRow(page, 'Club')).toBeVisible({timeout: 90_000});
  await openChat(page, 'Club');
  for(const text of ['Theirs', 'Mine']) {
    const menu = await openMenu(page, bubble(page, text).locator('.message'));
    const strip = menu.locator('.btn-menu-reactions');
    await expect(strip).toBeVisible();
    for(const target of [strip, menu.locator('.btn-menu-item', {hasText: 'Reply'})]) {
      const {x, y, width, height} = await box(target);
      expect.soft(Math.min(x, y)).toBeGreaterThanOrEqual(0);
      expect.soft(x + width).toBeLessThanOrEqual(740);
      expect.soft(y + height).toBeLessThanOrEqual(360);
    }

    const last = menu.locator('.btn-menu-item', {hasText: 'Delete'});
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ratio: .9});
    await page.touchscreen.tap(735, 200);
    await expect(menu).toHaveCount(0);
  }
});

test('a search is opened to type at once: in the settings and in a chat', async({simWorld}) => {
  const world = await simWorld(SCENARIO);
  const page = await openPhone(world);
  await (await openMenu(page, page.locator('#column-left .btn-menu-toggle').first())).locator('.btn-menu-item', {hasText: 'Settings'}).tap();
  const settings = page.locator('#column-left .settings-container');
  await settings.getByRole('button', {name: 'Search'}).tap();
  await page.waitForTimeout(500);
  await page.keyboard.type('phone');
  await expect.soft(settings.locator('.input-search-input')).toHaveValue('phone');
  await back(page);
  await back(page);

  await openChat(page, 'Bob');
  await (await openMenu(page, page.locator('.chat.active .topbar .btn-menu-toggle:visible').last())).locator('.btn-menu-item', {hasText: 'Search'}).tap();
  await page.waitForTimeout(500);
  await page.keyboard.type('here');
  await expect(page.locator('.chat.active .topbar-search-container .input-search-input')).toHaveValue('here');
});

test('Back on an iPhone does not leave a menu over the list, and a count that rolls keeps its badge small', async({simWorld, browserName}) => {
  test.skip(browserName !== 'webkit', 'Safari alone');
  const world = await simWorld(SCENARIO);
  const page = await openPhone(world);
  const badge = chatRow(page, 'Carol').locator('.dialog-subtitle-badge-unread');
  await expect(badge).toHaveText('1');
  await badge.evaluate((element) => {
    const widths: number[] = (window as any).badgeWidths = [];
    const step = () => {
      if(element.classList.contains('is-rolling')) widths.push(element.getBoundingClientRect().width);
      requestAnimationFrame(step);
    };
    step();
  });
  world.as('carol', 'messages.sendMessage', {peer: 'me', message: 'Well?'});
  await expect(badge).toHaveText('2');
  const widths = await page.evaluate(() => (window as any).badgeWidths);
  expect.soft(widths.length).toBeGreaterThan(0);
  expect.soft(Math.max(...widths)).toBeLessThan(40);

  await openChat(page, 'Bob');
  await expect(composer(page)).toBeVisible();
  await bubble(page, 'Here it is').locator('.message').tap();
  await expect(page.locator('.btn-menu.active')).toBeVisible();
  await back(page);
  await expect(page.locator('body')).toHaveClass(/is-left-column-shown/);
  await expect(page.locator('.btn-menu.active')).toHaveCount(0);
});
