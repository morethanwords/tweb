import {addDocument} from '../src/tests/sim/index.ts';
import {chatRow, composer, expect, openChat, test, type SimWorld} from './sim.helpers';
import type {Page} from '@playwright/test';

const USERS = {me: {contacts: ['bob']}, bob: {contacts: ['me']}};
const LONG = 'We went out early and walked along the river for a long time, then the rain began, and nobody had an umbrella with them';

const results = (page: Page) => page.locator('#column-left .search-super .chatlist-chat:visible');

async function start(world: SimWorld) {
  const page = await world.open('me', {viewport: {width: 1300, height: 800}});
  await expect(page.locator('.chatlist-chat').first()).toBeVisible({timeout: 90_000});
  return page;
}

async function search(page: Page, text: string) {
  const input = page.locator('#column-left .input-search input:visible').first();
  await input.click();
  await input.pressSequentially(text, {delay: 30});
}

test('a long message found by a word is shown from this word', async({simWorld}) => {
  const page = await start(await simWorld({users: USERS, messages: [{from: 'bob', to: 'me', text: LONG}, {from: 'bob', to: 'me', text: 'Bye'}]}));
  await search(page, 'umbrella');
  const subtitle = results(page).filter({hasText: 'umbrella'}).locator('.row-subtitle').first();
  await expect(subtitle).toContainText('… nobody had an umbrella');
  const seen = await subtitle.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while(walker.nextNode()) {
      const node = walker.currentNode as Text, from = node.data.indexOf('umbrella');
      if(from === -1) continue;
      const range = document.createRange();
      range.setStart(node, from);
      range.setEnd(node, from + 'umbrella'.length);
      return range.getBoundingClientRect().right <= element.getBoundingClientRect().right;
    }
  });
  expect(seen).toBe(true);
});

test('messages found in a forum are under their topics', async({simWorld}) => {
  const world = await simWorld({
    users: USERS,
    channels: {travel: {creator: 'bob', members: ['me'], forum: true, topics: {food: {}, budget: {}}}},
    messages: [
      {from: 'bob', to: 'travel', text: 'Lunch for ten', topic: 'food'},
      {from: 'bob', to: 'travel', text: 'Ten coins for the bus', topic: 'budget'},
      {from: 'bob', to: 'travel', text: 'Meet at ten'}
    ]
  });
  const page = await start(world);
  await chatRow(page, 'Travel').click();
  await expect(chatRow(page, 'Budget')).toBeVisible();
  await page.locator('.topics-container .btn-icon:not(.sidebar-close-button):not(.btn-menu-toggle):visible, .forum-tab .btn-icon:not(.sidebar-close-button):not(.btn-menu-toggle):visible').first().click();
  await expect(page.locator('#column-left .input-search input:visible').first()).toBeFocused();
  await page.keyboard.type('ten', {delay: 40});
  await expect(results(page)).toHaveCount(3);
  await expect.poll(async() => (await results(page).locator('.dialog-title .peer-title').allInnerTexts()).map((title) => title.replace(/^\w\n/, '').trim())).toEqual(['General', 'Budget', 'Food']);
  await page.screenshot({path: test.info().outputPath('forum.png')});
  await results(page).filter({hasText: 'Meet at ten'}).click();
  await expect(page.locator('.chat.active .user-title').first()).toContainText('General');
  await results(page).filter({hasText: 'Lunch'}).click();
  await expect(page.locator('.chat.active .user-title').first()).toContainText('Food');
});

test('a message found in all chats names the topic of its forum', async({simWorld}) => {
  const world = await simWorld({
    users: USERS,
    channels: {travel: {creator: 'bob', members: ['me'], forum: true, topics: {food: {}}}},
    messages: [{from: 'bob', to: 'travel', text: 'Lunch for ten', topic: 'food'}, {from: 'bob', to: 'travel', text: 'Meet at ten'}, {from: 'bob', to: 'me', text: 'Ten'}]
  });
  const page = await start(world);
  await search(page, 'ten');
  const row = results(page).filter({hasText: 'Lunch'});
  await expect(row.locator('.dialog-title')).toContainText('Travel');
  await expect(row.locator('.row-subtitle')).toContainText(/Bob.*Food:\s*Lunch for ten/);
  await page.screenshot({path: test.info().outputPath('all-chats.png')});
  await row.click();
  await expect(page.locator('.chat.active .user-title').first()).toContainText('Food');
  await results(page).filter({hasText: 'General: Meet at ten'}).click();
  await expect(page.locator('.chat.active .user-title').first()).toContainText('General');
});

test('the line under a song found begins with no dot', async({simWorld}) => {
  const world = await simWorld({users: USERS, messages: [{from: 'bob', to: 'me', text: 'Listen'}]});
  const {server} = world.dc;
  server.world.send({
    fromId: world.ids.bob, peer: world.key('me'), text: '',
    media: addDocument(server, {bytes: new Uint8Array(3000), mimeType: 'audio/mpeg', attributes: [{_: 'documentAttributeAudio', pFlags: {}, duration: 8, title: 'Noon', performer: 'Walkers'}], name: 'noon.mp3'})
  });
  const page = await start(world);
  await page.locator('#column-left .input-search input:visible').first().click();
  await page.locator('#column-left .search-super-tabs .menu-horizontal-div-item', {hasText: 'Music'}).click();
  const subtitle = page.locator('#column-left .search-super-content-music .audio-subtitle').first();
  await expect(subtitle).toBeVisible();
  await page.screenshot({path: test.info().outputPath('music.png')});
  expect(await subtitle.innerText()).toMatch(/^\s*[^\s•]/);
});

test('the name of a new topic is typed at once, not into the open chat', async({simWorld}) => {
  const page = await start(await simWorld({users: USERS, channels: {travel: {creator: 'me', forum: true, topics: {food: {}}}}, messages: [{from: 'bob', to: 'me', text: 'Hi'}]}));
  await openChat(page, 'Bob');
  await chatRow(page, 'Travel').click();
  await page.locator('.topics-container .btn-menu-toggle:visible, .forum-tab .btn-menu-toggle:visible').first().click();
  await page.locator('.btn-menu.active .btn-menu-item', {hasText: 'Create Topic'}).click();
  const name = page.locator('.edit-topic-container .input-field-input:visible').first();
  await expect(name).toBeFocused();
  await page.keyboard.type('Boats');
  await expect(name).toHaveText('Boats');
  await expect(composer(page)).toHaveText('');
});

test('the name in the chip of a sender chosen in a chat\'s search is in its middle', async({simWorld}) => {
  const world = await simWorld({users: USERS, groups: {crowd: {creator: 'bob', members: ['me']}}, messages: [{from: 'bob', to: 'crowd', text: 'Hello all'}]});
  const page = await start(world);
  await openChat(page, 'Crowd');
  await page.locator('.chat.active .topbar').getByRole('button', {name: 'Search', exact: true}).click();
  await expect(page.locator('.topbar-search-input')).toBeFocused();
  await page.locator('.topbar-search-right-filter-button').first().click();
  await page.keyboard.type('Bob', {delay: 40});
  await expect(page.locator('.topbar-search-left-results-list > *', {hasText: 'Bob'})).toBeVisible();
  const chip = page.locator('.topbar-search-input-container .selector-user').first();
  // Enter before the list has caught up with the typing only hurries it
  await expect(async() => {
    if(!await chip.count()) await page.keyboard.press('Enter');
    await expect(chip).toBeVisible({timeout: 1000});
  }).toPass({timeout: 20_000});
  await page.screenshot({path: test.info().outputPath('chip.png')});
  const off = await chip.evaluate((element) => {
    const middle = (box: DOMRect) => box.top + box.height / 2;
    return Math.abs(middle(element.getBoundingClientRect()) - middle(element.querySelector('.peer-title')!.getBoundingClientRect()));
  });
  expect(off).toBeLessThan(1);
});
