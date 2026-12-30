import {bubble, chatRow, composer, expect, openChat, openIn, sendText, shownTexts, test} from './sim.helpers';
import type {Page} from '@playwright/test';

const USERS = {me: {contacts: ['bob']}, bob: {contacts: ['me']}, carol: {contacts: ['me']}};

async function choose(page: Page, text: string, action: string, side = '') {
  await page.locator(`.bubble${side}`, {hasText: text}).last().locator('.message').click({button: 'right'});
  await page.locator('.btn-menu.active .btn-menu-item', {hasText: action}).first().click();
}

test('the reply bar exposes Cancel only when visible and returns focus to the message field', async({simWorld}) => {
  const world = await simWorld({users: USERS, messages: [{from: 'bob', to: 'me', text: 'Where?'}]});
  const me = await world.open('me', {params: '?a11y=1'});
  await expect(chatRow(me, 'Bob')).toBeVisible({timeout: 90_000});
  await openChat(me, 'Bob');
  const chat = me.locator('.chat.active');
  const attach = chat.locator('.attach-file');
  const cancel = chat.locator('.reply-wrapper').getByRole('button', {name: 'Cancel', exact: true});
  await expect(composer(me)).toBeVisible();
  await expect(cancel).toHaveCount(0);

  await choose(me, 'Where?', 'Reply');
  await expect(cancel).toBeVisible();
  await choose(me, 'Where?', 'Select');
  await expect(cancel).toHaveCount(0);
  await me.keyboard.press('Escape');
  await expect(cancel).toBeVisible();

  await attach.press('Shift+Tab');
  await expect(cancel).toBeFocused();
  await me.keyboard.press('Enter');
  await expect(cancel).toHaveCount(0);
  await expect(composer(me)).toBeFocused();
  await attach.press('Shift+Tab');
  await expect(chat.locator('.reply-cancel')).not.toBeFocused();
});

async function checkSelectedTextAction(page: Page, action: string, selected: string, keyboard = false) {
  const item = page.locator('#bubble-contextmenu.active .btn-menu-item', {hasText: `${action} Selected Text`});
  await expect(item).toBeVisible();
  if(!keyboard) expect(await page.evaluate(() => getSelection()?.toString())).toBe(selected);

  const copied = action === 'Copy' ? await page.evaluateHandle(() => {
    const values: string[] = [];
    document.addEventListener('copy', (event) => values.push(event.clipboardData!.getData('text/plain')), {once: true});
    return values;
  }) : undefined;

  if(keyboard) await item.press('Enter');
  else await item.click();

  if(copied) {
    expect(await copied.jsonValue()).toEqual([selected]);
  } else {
    await expect(page.locator('.topbar-search-input')).toHaveValue(selected);
  }
}

for(const action of ['Copy', 'Search']) {
  test(`${action} Selected Text uses just the words selected in the message`, async({simWorld}) => {
    const text = 'The gate is number fourteen today, come early';
    const selected = 'number fourteen';
    const world = await simWorld({users: USERS, messages: [{from: 'bob', to: 'me', text}]});
    const me = await openIn(world, 'Bob');
    const {left, right, y} = await bubble(me, text).locator('.message').evaluate((element, selected) => {
      const node = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!;
      const start = node.textContent!.indexOf(selected);
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + selected.length);
      const rect = range.getBoundingClientRect();
      return {left: rect.left, right: rect.right, y: rect.top + rect.height / 2};
    }, selected);
    await me.mouse.move(left + 1, y);
    await me.mouse.down();
    await me.mouse.move(right, y, {steps: 10});
    await me.mouse.up();
    await me.mouse.click((left + right) / 2, y, {button: 'right'});
    await checkSelectedTextAction(me, action, selected);
  });

  test(`${action} Selected Text works with Enter in RTL`, async({simWorld}) => {
    const selected = 'number fourteen';
    const prefix = 'The gate is ';
    const text = prefix + selected + ' today';
    const world = await simWorld({users: USERS, messages: [{
      from: 'bob', to: 'me', text,
      entities: [{_: 'messageEntityBold', offset: prefix.length, length: selected.length}]
    }]});
    const me = await world.open('me', {params: '?a11y=1&rtl=1'});
    await expect(chatRow(me, 'Bob')).toBeVisible({timeout: 90_000});
    await openChat(me, 'Bob');
    await expect(me.locator('html')).toHaveAttribute('dir', 'rtl');
    const part = bubble(me, text).locator('.message strong');
    await part.selectText();
    expect(await me.evaluate(() => getSelection()?.toString())).toBe(selected);
    await part.click({button: 'right'});
    await checkSelectedTextAction(me, action, selected, true);
  });
}

test('a message answered, corrected and deleted for both', async({simWorld}) => {
  const world = await simWorld({users: USERS, messages: [{from: 'bob', to: 'me', text: 'Where?'}, {from: 'me', to: 'bob', text: 'At the staton'}]});
  const [me, bob] = await Promise.all([openIn(world, 'Bob'), openIn(world, 'Me', 'bob')]);
  await choose(me, 'At the staton', 'Edit');
  await expect(composer(me)).toHaveText('At the staton');
  await composer(me).fill('At the station');
  await me.keyboard.press('Enter');
  await expect(bubble(bob, 'At the station')).toBeVisible();
  await expect(bubble(bob, 'At the staton')).toHaveCount(0);

  await choose(bob, 'At the station', 'Reply');
  await sendText(bob, 'Which one?');
  await expect(bubble(me, 'Which one?').locator('.reply')).toContainText('At the station');

  // the answer has these words too
  await choose(me, 'At the station', 'Delete', '.is-out');
  const popup = me.locator('.popup.active');
  // the ripple of the row is over its words
  await popup.getByText(/also delete for/i).click({force: true});
  await popup.getByRole('button', {name: /^delete$/i}).click();
  await expect.poll(() => world.texts('bob', 'me')).toEqual(['Where?', 'Which one?']);
  await expect.poll(() => shownTexts(bob)).toEqual(['Where?', 'Which one?']);
});

test('a draft goes over to the other session, and is gone once sent from there', async({simWorld}) => {
  const world = await simWorld({users: USERS, messages: [{from: 'bob', to: 'me', text: 'And?'}, {from: 'carol', to: 'me', text: 'Hello'}]});
  const [first, second] = await Promise.all([openIn(world, 'Bob'), openIn(world, 'Carol')]);
  await composer(first).click();
  await composer(first).pressSequentially('I think that', {delay: 15});
  await openChat(first, 'Carol');
  await expect(chatRow(second, 'Bob')).toContainText('I think that');
  await openChat(second, 'Bob');
  await expect(composer(second)).toHaveText('I think that');
  await composer(second).press('End');
  await composer(second).pressSequentially(' too', {delay: 15});
  await second.keyboard.press('Enter');
  await expect.poll(() => world.texts('bob', 'me')).toEqual(['And?', 'I think that too']);
  await expect(chatRow(first, 'Bob')).toContainText('I think that too');
  await openChat(first, 'Bob');
  await expect(bubble(first, 'I think that too')).toBeVisible();
  await expect(composer(first)).toHaveText('');
});

test('a photo with a caption reaches the other one, over the connections opened with its popup', async({simWorld}) => {
  const world = await simWorld({users: USERS, messages: [{from: 'bob', to: 'me', text: 'Show me'}]});
  const [me, bob] = await Promise.all([openIn(world, 'Bob'), openIn(world, 'Me', 'bob')]);
  const uploads = () => world.dc.connectionsOf('upload');
  expect(uploads()).toHaveLength(0);
  const chooser = me.waitForEvent('filechooser');
  await me.locator('.chat.active .attach-file').click();
  await me.locator('.btn-menu.active .btn-menu-item', {hasText: 'Photo or Video'}).click();
  await (await chooser).setFiles('public/assets/img/android-chrome-512x512.png');
  const popup = me.locator('.popup.active');
  await composer(me, '.popup.active').fill('Here');
  await expect.poll(() => uploads().length).toBe(3);
  const ready = uploads();
  await popup.getByRole('button', {name: /^send/i}).first().click();
  await expect(bubble(bob, 'Here').locator('.attachment img.media-photo').last()).toBeVisible();
  await expect.poll(() => bubble(bob, 'Here').locator('img.media-photo').last().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(100);
  const parts = world.dc.calls.filter(({method}) => method === 'upload.saveFilePart');
  expect(parts.length).toBeGreaterThan(0);
  expect(parts.every(({connection}) => ready.includes(connection))).toBe(true);
});

test('what is pinned in a group is shown to its members until it is unpinned', async({simWorld}) => {
  const world = await simWorld({
    users: USERS, groups: {trip: {title: 'Trip', creator: 'me', members: ['bob']}},
    messages: [{from: 'bob', to: 'trip', text: 'Gate 14'}, {from: 'bob', to: 'trip', text: 'Do not be late'}]
  });
  const [me, bob] = await Promise.all([openIn(world, 'Trip'), openIn(world, 'Trip', 'bob')]);
  await choose(me, 'Gate 14', 'Pin');
  await me.locator('.popup.active').getByRole('button', {name: /^pin/i}).click();
  const plate = (page: Page) => page.locator('.chat.active .pinned-message', {hasText: 'Gate 14'});
  await expect(plate(bob)).toBeVisible();
  await expect(plate(me)).toBeVisible();
  world.as('me', 'messages.updatePinnedMessage', {peer: 'trip', id: world.dc.server.world.history(world.ids.me, world.key('trip')).find(({content}) => content.text === 'Gate 14')!.id, unpin: true});
  await expect(plate(bob)).toBeHidden();
  await expect(plate(me)).toBeHidden();
});
