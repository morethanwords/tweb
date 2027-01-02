import {readFileSync} from 'node:fs';
import type {Locator, Page} from '@playwright/test';
import {centerY} from '../src/helpers/dom/boxGeometry';
import {addDocument, addPhoto} from '../src/tests/sim/index.ts';
import {postStory} from '../src/tests/sim/methods/stories.ts';
import {bubble, chatRow, composer, expect, plainPicture, test, type SimWorld} from './sim.helpers';

// What a phone shows that a wide window does not: a narrow or a low screen, fingers, the system's Back

const SCENARIO = {
  users: {me: {contacts: ['bob']}, bob: {username: 'bob', about: 'Climbing and coffee', phone: '+9996620002', contacts: ['me']}, carol: {}},
  messages: [{from: 'carol', to: 'me', text: 'Are you coming?'}, {from: 'bob', to: 'me', text: 'Here it is'}]
};

const box = async(target: Locator) => (await target.boundingBox())!;
const back = (page: Page) => page.evaluate(() => history.back());
/** How much of a line does not fit */
const cutOff = (target: Locator) => target.evaluate((element) => element.scrollWidth - element.clientWidth);
/** A finger made in the page: WebKit takes none held from a test. `false` when the page has kept its event from the browser */
const sendTouch = (target: Locator, type: 'touchstart' | 'touchend') => target.evaluate((element, type) => {
  const {left, top} = element.getBoundingClientRect();
  const finger = {clientX: left + 20, clientY: top + 20, pageX: left + 20, pageY: top + 20};
  return element.dispatchEvent(Object.assign(new Event(type, {bubbles: true, cancelable: true}), {touches: [finger]}));
}, type);

async function openPhone(world: SimWorld, viewport?: {width: number, height: number}, params?: `?${string}`) {
  const page = await world.open('me', {phone: true, viewport, params});
  await expect(chatRow(page, 'Bob')).toBeVisible({timeout: 90_000});
  return page;
}

async function openChat(page: Page, title: string) {
  await chatRow(page, title).tap();
  await expect(page.locator('body')).not.toHaveClass(/is-left-column-shown/);
  await expect(page.locator('.chat.active .user-title').first()).toContainText(title);
}

async function openMenu(page: Page, button: Locator) {
  await button.tap();
  return openedMenu(page);
}

/** The menu has stopped growing out of its button */
async function openedMenu(page: Page) {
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
  expect.soft(await cutOff(name)).toBeLessThanOrEqual(0);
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

/** Pictures of one colour each, picked in the attach menu */
async function attachPictures(page: Page, colors: string[]) {
  const pictures = await Promise.all(colors.map((color, idx) => plainPicture(page, {name: `${idx}.png`, color, width: 800, height: 600})));
  const menu = await openMenu(page, page.locator('.chat.active .attach-file'));
  const chooser = page.waitForEvent('filechooser');
  await menu.locator('.btn-menu-item', {hasText: 'Photo or Video'}).tap();
  await (await chooser).setFiles(pictures);
  const items = page.locator('.popup.active .popup-item-media');
  await expect(items).toHaveCount(colors.length);
  await page.waitForTimeout(700);
  return items;
}

async function openPictureButtons(page: Page, picture: Locator) {
  const {x, y, width} = await box(picture);
  await page.touchscreen.tap(x + width / 2, y + 20);
  const menu = page.locator('.popup-item-media-action-menu');
  await expect(menu).toHaveCSS('opacity', '1');
  return menu;
}

test('a tap on a picture about to be sent shows its buttons and presses none of them', async({simWorld}) => {
  const world = await simWorld(SCENARIO);
  const page = await openPhone(world);
  await openChat(page, 'Bob');
  const items = await attachPictures(page, ['#f00', '#0f0', '#00f', '#ff0']);
  const menu = await openPictureButtons(page, items.first());

  // where the bin of the next one is going to be
  const last = await box(items.last());
  await page.touchscreen.tap(last.x + last.width / 2 + 38, last.y + last.height - 22);
  await expect(menu).toHaveCount(1);
  await expect.poll(async() => (await box(menu)).y).toBeGreaterThan(last.y);
  await expect(menu).toHaveCSS('opacity', '1');
  await expect(items).toHaveCount(4);

  await menu.locator('.popup-item-media-action').last().tap();
  await expect(items).toHaveCount(3);
});

test('the picture editor on a phone shows the picture as it is, takes a text by a tap and keeps its panel when the phone is turned', async({simWorld}) => {
  const world = await simWorld(SCENARIO);
  const page = await openPhone(world);
  await openChat(page, 'Bob');
  const items = await attachPictures(page, ['#fff']);
  const menu = await openPictureButtons(page, items.first());
  await menu.locator('.popup-item-media-action').first().tap();
  const panel = page.locator('.media-editor__toolbar');
  await expect.poll(async() => (await box(panel)).y).toBeLessThan(400);
  await page.waitForTimeout(500);

  const clip = {x: 170, y: 280, width: 10, height: 10};
  const shot = (await page.screenshot({clip})).toString('base64');
  const brightness = await page.evaluate(async(shot) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + shot;
    await image.decode();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return context.getImageData(2, 2, 1, 1).data[0];
  }, shot);
  expect.soft(brightness).toBeGreaterThan(240);

  await page.locator('.media-editor__tabs-item').nth(2).tap();
  await page.touchscreen.tap(180, 285);
  await expect.soft(page.locator('.media-editor__text-layer')).toHaveCount(1);

  await page.locator('.media-editor__tabs-item').nth(1).tap();
  await page.waitForTimeout(500);
  // a finger's drag made in the page: WebKit takes none from a test
  await panel.evaluate(async(element) => {
    const {top} = element.getBoundingClientRect();
    const send = (type: string, y: number) => element.dispatchEvent(Object.assign(new Event(type, {bubbles: true}), {touches: [{clientX: 180, clientY: top + y}]}));
    send('touchstart', 4);
    await new Promise((resolve) => setTimeout(resolve, 200)); // the panel waits for a scroll first
    for(let y = 30; y <= 300; y += 30) send('touchmove', y);
    send('touchend', 300);
  });
  await expect.poll(async() => (await box(panel)).y).toBeGreaterThan(550);
  await page.setViewportSize({width: 740, height: 360});
  await expect(page.locator('.media-editor__topbar-done')).toBeInViewport({ratio: 1});
});

test('Back from the search of stickers and GIFs returns to the chat', async({simWorld}) => {
  const world = await simWorld(SCENARIO);
  const page = await openPhone(world);
  await openChat(page, 'Bob');
  await page.locator('.chat.active .toggle-emoticons').tap();
  const panel = page.locator('.emoji-dropdown');
  await panel.locator('.emoji-tabs-stickers').tap();
  await page.waitForTimeout(500);
  await panel.locator('.emoji-tabs-search').tap();
  await expect(page.locator('body')).toHaveClass(/is-right-column-shown/);
  await expect(page.locator('#column-right .sidebar-slider-item.active .input-search')).toBeVisible();
  await page.waitForTimeout(500);
  await back(page);
  await expect(page.locator('body')).not.toHaveClass(/is-right-column-shown/);
  await expect(page.locator('.chat.active .chat-input')).toBeVisible();
});

for(const params of [undefined, '?rtl=1'] as const) {
  test(`the signature of a post is cut to the line its views and time are on${params ? ', right to left' : ''}`, async({simWorld}) => {
    const world = await simWorld({...SCENARIO, channels: {news: {creator: 'bob', members: ['me'], broadcast: true}}});
    const post = (text: string, post_author: string) => world.dc.server.world.send({
      fromId: world.ids.bob, peer: world.key('news'), text, extra: {views: 2600000, forwards: 0, post_author}
    });
    post('Long', 'The author of this channel, who signs with a very long name');
    post('Short', 'Author');
    const page = await openPhone(world, undefined, params);
    await openChat(page, 'News');

    for(const [text, isCut] of [['Long', true], ['Short', false]] as const) {
      // in one go: the chat may still be sliding in
      const {around, line, signature, parts, ...shown} = await bubble(page, text).evaluate((element) => {
        const rect = (selector: string) => element.querySelector(selector)!.getBoundingClientRect().toJSON() as DOMRect;
        const name = element.querySelector('.time-inner .time-post-author-name')!;
        return {
          isCut: name.scrollWidth > name.clientWidth,
          around: rect('.bubble-content'),
          line: rect('.time-inner'),
          signature: rect('.time-inner .time-post-author'),
          parts: ['.post-views', '.time-post-author-name', '.time-post-author-comma'].map((part) => rect('.time-inner ' + part))
        };
      });
      expect(shown.isCut).toBe(isCut);
      expect(centerY(signature)).toBeCloseTo(centerY(line), 0);
      for(const {left, right, width} of parts) {
        expect(width).toBeGreaterThan(0);
        expect(left).toBeGreaterThanOrEqual(around.left);
        expect(right).toBeLessThanOrEqual(around.right);
      }
    }
  });
}

test('a post of News held on a phone opens over its menu, and the search says in full what it is', async({simWorld, browserName}) => {
  const world = await simWorld({
    users: SCENARIO.users,
    channels: {digest: {title: 'Digest', username: 'digest', creator: 'bob', broadcast: true}},
    messages: [
      ...SCENARIO.messages,
      {from: 'bob', to: 'digest', text: 'A long read. '.repeat(120)},
      {from: 'bob', to: 'digest', text: 'In short'}
    ]
  });
  const page = await openPhone(world);
  await page.locator('.sidebar-news-button').tap();
  const posts = page.locator('[data-news-key]:not(.is-news-peek)');
  await expect(posts).toHaveCount(2);
  const placeholder = page.locator('header .input-search-placeholder');
  await expect(placeholder).toBeVisible();
  expect.soft(await cutOff(placeholder)).toBeLessThanOrEqual(0);

  const preview = page.locator('.is-news-peek');
  for(const text of ['In short', 'A long read']) {
    const post = posts.filter({hasText: text});
    // an iPhone has no event of its own for a finger held
    if(browserName === 'webkit') await sendTouch(post, 'touchstart');
    else await post.click({button: 'right'});
    const menu = await openedMenu(page);
    // or it would press what has come up under the finger
    if(browserName === 'webkit') expect.soft(await sendTouch(post, 'touchend')).toBe(false);
    await expect(preview).toContainText(text);
    const card = await box(preview.locator('..')), items = await box(menu);
    expect.soft(card.y).toBeGreaterThanOrEqual(0);
    expect.soft(card.y + card.height).toBeLessThanOrEqual(items.y);
    expect.soft(items.y + items.height).toBeLessThanOrEqual(page.viewportSize()!.height);

    await page.touchscreen.tap(180, 4);
    await expect(menu).toHaveCount(0);
    await expect(preview).toHaveCount(0);
  }
});
