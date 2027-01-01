import {bubble, chatRow, composer, expect, openChat, openIn, postPhotoStory, sendText, test} from './sim.helpers';

const USERS = {me: {contacts: ['bob']}, bob: {contacts: ['me']}, carol: {}};
const TRIP = {users: USERS, groups: {trip: {title: 'Trip', creator: 'carol', members: ['me', 'bob']}}, messages: [{from: 'carol', to: 'trip', text: 'Before'}]};

test('reactions come, go out and are taken back', async({simWorld}) => {
  const world = await simWorld({users: USERS, messages: [{from: 'me', to: 'bob', text: 'Seven?'}, {from: 'bob', to: 'me', text: 'Seven!'}]});
  const page = await openIn(world, 'Bob');
  const react = (id: number, ...emoticons: string[]) =>
    world.as('bob', 'messages.sendReaction', {peer: 'me', msg_id: id, reaction: emoticons.map((emoticon) => ({_: 'reactionEmoji', emoticon}))});
  const mine = world.lastId('bob', 'me') - 1;
  react(mine, '👍');
  await expect(bubble(page, 'Seven?').locator('.reaction')).toHaveCount(1);
  react(mine);
  await expect(bubble(page, 'Seven?').locator('.reaction')).toHaveCount(0);

  const given = () => {
    const [update] = world.as('bob', 'messages.getMessagesReactions', {peer: 'me', id: [world.lastId('bob', 'me')]}).updates;
    return update?.reactions.results.map(({count}: any) => count) ?? [];
  };
  await bubble(page, 'Seven!').locator('.message').hover();
  await page.locator('.bubble-hover-reaction[data-loaded]').click();
  await expect.poll(given).toEqual([1]);
  await expect(bubble(page, 'Seven!').locator('.reaction.is-chosen')).toHaveCount(1);
  await bubble(page, 'Seven!').locator('.reaction').click();
  await expect.poll(given).toEqual([]);
  await expect(bubble(page, 'Seven!').locator('.reaction')).toHaveCount(0);
});

test('the drag handle of a pinned chat is seen on the open one, and its words stop before it', async({simWorld}) => {
  const text = 'A message far too long for the one line that a row of the list has for it';
  const world = await simWorld({users: USERS, messages: [{from: 'me', to: 'bob', text}], pinnedDialogs: {me: ['bob']}});
  const page = await openIn(world, 'Bob');
  const row = chatRow(page, 'Bob');
  await row.click({button: 'right'});
  await page.locator('.btn-menu.active .btn-menu-item', {hasText: 'Select'}).click();

  const handle = row.locator('.row-sortable-icon');
  await expect(handle).toHaveCSS('opacity', '1');
  await expect(handle).toHaveCSS('color', 'rgb(255, 255, 255)');
  const words = (await row.locator('.row-subtitle').boundingBox())!;
  expect(words.x + words.width).toBeLessThanOrEqual((await handle.boundingBox())!.x);
});

test('a poll is voted in, counted and closed', async({simWorld}) => {
  const world = await simWorld({
    users: USERS, groups: {trip: {title: 'Trip', creator: 'carol', members: ['me', 'bob']}}, messages: [{from: 'carol', to: 'trip', text: 'So?'}]
  });
  const page = await openIn(world, 'Trip');
  const text = (value: string) => ({_: 'textWithEntities', text: value, entities: [] as any[]});
  const option = (idx: number) => new Uint8Array([48 + idx]);
  const poll = {
    _: 'poll', id: '0', hash: '0', pFlags: {creator: true}, question: text('Where to?'),
    answers: ['Rome', 'Oslo'].map((name, idx) => ({_: 'pollAnswer', text: text(name), option: option(idx)}))
  };
  world.as('carol', 'messages.sendMedia', {peer: 'trip', message: '', media: {_: 'inputMediaPoll', poll}});
  const shown = bubble(page, 'Where to?');
  await shown.getByRole('radio', {name: 'Rome'}).click();
  await expect(shown).toContainText('100%');
  world.as('bob', 'messages.sendVote', {peer: 'trip', msg_id: world.lastId('bob', 'trip'), options: [option(1)]});
  await expect(shown.getByText('50%')).toHaveCount(2);

  const id = world.lastId('carol', 'trip');
  const [sent] = world.as('carol', 'messages.getHistory', {peer: 'trip', limit: 1}).messages;
  world.as('carol', 'messages.editMessage', {peer: 'trip', id, media: {
    _: 'inputMediaPoll', poll: {...sent.media.poll, pFlags: {...sent.media.poll.pFlags, closed: true}}
  }});
  await expect(shown).toContainText(/final results/i);
});

test('who may not write has no composer until they may again', async({simWorld}) => {
  const world = await simWorld({
    users: USERS, channels: {club: {title: 'Club', creator: 'carol', members: ['me', 'bob']}}, messages: [{from: 'carol', to: 'club', text: 'Welcome'}]
  });
  const page = await openIn(world, 'Club');
  const {_: _peer, ...channel} = world.input('carol', 'club') as any;
  const restrict = (pFlags: {[right: string]: true}) => world.as('carol', 'channels.editBanned', {
    channel: {_: 'inputChannel', ...channel}, participant: world.input('carol', 'me'), banned_rights: {_: 'chatBannedRights', pFlags, until_date: 0}
  });
  await expect(composer(page)).toHaveCount(1);
  restrict({send_messages: true, send_plain: true});
  await expect(composer(page)).toHaveCount(0);
  restrict({});
  await sendText(page, 'Thank you');
  await expect.poll(() => world.texts('me', 'club')).toEqual(['Welcome', 'Thank you']);
});

test('a group made a supergroup goes on with the same history', async({simWorld}) => {
  const world = await simWorld(TRIP);
  const page = await openIn(world, 'Trip');
  world.as('carol', 'messages.migrateChat', {chat_id: world.ids.trip});
  const {groups, channels} = world.dc.server.world;
  const channelId = groups.get(world.ids.trip)!.migratedTo!;
  // the page has gone over to the new chat
  await expect(page).toHaveURL(new RegExp(`#-${channelId}$`));
  await expect(bubble(page, 'Before')).toBeVisible();
  await sendText(page, 'After');
  await expect.poll(() => [...channels.get(channelId)!.messages.values()].map(({content}) => content.text).filter(Boolean)).toEqual(['After']);
  await expect(bubble(page, 'After')).toBeVisible();
  await expect(bubble(page, 'Before')).toBeVisible();
  // one chat in the list and not two
  await expect(page.locator('.chatlist-chat', {has: page.locator('.peer-title', {hasText: 'Trip'})})).toHaveCount(1);
});

test('a story is seen, liked and gone when its author takes it back', async({simWorld}) => {
  const world = await simWorld({users: USERS});
  const id = postPhotoStory(world, 'bob', 'From the mountains');
  const page = await world.open('me');
  const ring = page.locator('[class*="ListItem_"]', {hasText: 'Bob'}).first();
  await expect(ring).toBeVisible({timeout: 90_000});
  const shown = page.locator('[class*="ViewerStory_"]', {hasText: 'From the mountains'}).first();
  // the first click unfolds the row, one after that opens the story
  await expect(async() => {
    if(!await shown.isVisible()) await ring.click({timeout: 2000});
    await expect(shown).toBeVisible({timeout: 2000});
  }).toPass();

  const views = () => world.as('bob', 'stories.getStoryViewsList', {peer: 'bob', id, offset: '', limit: 10});
  // the like first: a photo is shown for five seconds
  await page.locator('.btn-reaction').click({timeout: 5000});
  await expect.poll(() => views().count).toBe(1);
  await expect.poll(() => views().reactions_count).toBe(1);

  await page.keyboard.press('Escape');
  await expect(shown).toBeHidden();
  await expect(ring).toBeVisible();
  world.as('bob', 'stories.deleteStories', {peer: 'bob', id: [id]});
  await expect(ring).toHaveCount(0);
});

test('a chat never read opens at the first of its messages', async({simWorld}) => {
  const world = await simWorld({
    users: USERS,
    messages: [{from: 'me', to: 'bob', text: 'Before'}, ...Array.from({length: 40}, (_, i) => ({from: 'carol', to: 'me', text: `Carol writes ${i + 1}.`, ago: 3600 - i}))]
  });
  const page = await openIn(world, 'Carol');
  await expect(page.locator('.chat.active .is-first-unread')).toContainText('writes 1.');
  await expect(bubble(page, 'writes 1.')).toBeInViewport();
  await expect(bubble(page, 'writes 40.')).not.toBeInViewport();
});

test('a message that comes to a chat opened at its unread ones leaves the reader there', async({simWorld}) => {
  // * several chats: what went wrong was a race of the messages below the first ones with the end of the opening
  const names = ['ann', 'ben', 'cat', 'dan'];
  const world = await simWorld({
    users: {me: {}, bob: {}, ...Object.fromEntries(names.map((name) => [name, {firstName: name}]))},
    messages: [
      ...names.flatMap((name) => Array.from({length: 50}, (_, i) => ({from: name, to: 'me', text: `${name} writes ${i + 1}.`, ago: 3600 - i}))),
      {from: 'bob', to: 'me', text: 'Hi'}
    ]
  });
  names.forEach((name, i) => world.as('me', 'messages.readHistory', {peer: name, max_id: i * 50 + 15}));
  const page = await openIn(world, 'Bob');
  await page.setViewportSize({width: 1100, height: 713});
  for(const name of names) {
    await openChat(page, name);
    await expect(page.locator('.chat.active .is-first-unread')).toContainText(`${name} writes 16.`);
    await expect(bubble(page, `${name} writes 50.`)).toBeAttached();
    await page.waitForTimeout(1000);

    world.as(name, 'messages.sendMessage', {peer: 'me', message: `One more of ${name}.`});
    const last = bubble(page, `One more of ${name}.`);
    await expect(last).toBeAttached();
    await page.waitForTimeout(1000);
    await expect(bubble(page, `${name} writes 16.`)).toBeInViewport();
    await expect(last).not.toBeInViewport();
    await expect(page.locator('.chat.active .bubbles-go-down')).toBeVisible();
  }
});

test('a chat cleared while it is open says so, in the list too', async({simWorld}) => {
  const world = await simWorld({users: USERS, messages: [{from: 'bob', to: 'me', text: 'One'}, {from: 'me', to: 'bob', text: 'Two'}]});
  const page = await openIn(world, 'Bob');
  await page.locator('.chat.active .topbar').getByRole('button', {name: 'More'}).first().click();
  await page.locator('.btn-menu.active .btn-menu-item', {hasText: 'Clear history'}).click();
  await page.locator('.popup.active').getByRole('button', {name: 'Clear history'}).click();
  const empty = page.locator('.chat.active .empty-bubble-placeholder');
  await expect(empty).toBeVisible();
  await expect(chatRow(page, 'Bob')).toContainText('History was cleared');
  world.as('bob', 'messages.sendMessage', {peer: 'me', message: 'Three'});
  await expect(bubble(page, 'Three')).toBeVisible();
  await expect(empty.locator('.bubble-content-wrapper')).toHaveCSS('opacity', '0');
});

for(const [how, gap] of [['at once', 0], ['one by one', 300]] as const) {
  test(`a chat left open in a window left for another stops at the first message that comes: ${how}`, async({simWorld}) => {
    const world = await simWorld(TRIP);
    const page = await openIn(world, 'Trip');
    await page.waitForTimeout(1000);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    for(let i = 1; i <= 30; ++i) {
      world.as(i % 2 ? 'bob' : 'carol', 'messages.sendMessage', {peer: 'trip', message: `Away ${i}.`});
      if(gap) await page.waitForTimeout(gap);
    }
    const first = bubble(page, 'Away 1.'), last = bubble(page, 'Away 30.');
    await expect(page.locator('.chat.active .is-first-unread')).toContainText('Away 1.');
    await expect(last).toBeAttached();
    await expect(first).toBeInViewport();

    // * the ones on the screen are read on the return, those below are counted on the button
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const goDown = page.locator('.chat.active .bubbles-go-down');
    await expect(goDown).toContainText(/1\d$/);
    await expect(first).toBeInViewport();
    await expect(last).not.toBeInViewport();
    await goDown.click();
    await expect(last).toBeInViewport();
  });
}

test('a chat left open stops at the next message when the first one is taken back', async({simWorld}) => {
  const world = await simWorld(TRIP);
  const page = await openIn(world, 'Trip');
  await page.waitForTimeout(1000);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const send = (i: number) => world.as('bob', 'messages.sendMessage', {peer: 'trip', message: `Away ${i}.`});
  send(1);
  await expect(bubble(page, 'Away 1.')).toBeAttached();
  world.as('bob', 'messages.deleteMessages', {id: [world.lastId('bob', 'trip')], revoke: true});
  await expect(bubble(page, 'Away 1.')).toHaveCount(0);
  for(let i = 2; i <= 30; ++i) send(i);
  await expect(bubble(page, 'Away 30.')).toBeAttached();
  await expect(page.locator('.chat.active .is-first-unread')).toContainText('Away 2.');
  await expect(bubble(page, 'Away 2.')).toBeInViewport();
});

test('what came while the computer slept is not skipped in the open chat', async({simWorld}) => {
  const world = await simWorld(TRIP);
  const page = await openIn(world, 'Trip');
  await page.waitForTimeout(1000);
  world.dc.setOffline(true);
  for(let i = 1; i <= 60; ++i) world.as(i % 2 ? 'bob' : 'carol', 'messages.sendMessage', {peer: 'trip', message: `Missed ${i}.`});
  // * long enough for them not to count as coming now
  await page.waitForTimeout(31_000);
  world.dc.setOffline(false);
  const last = bubble(page, 'Missed 60.');
  await expect(last).toBeAttached({timeout: 60_000});
  await expect(page.locator('.chat.active .is-first-unread')).toContainText('Missed 1.');
  await expect(bubble(page, 'Missed 1.')).toBeInViewport();
  await expect(page.locator('.chat.active .bubbles-go-down')).toContainText(/[34]\d$/);
  await expect(last).not.toBeInViewport();
});

test('a press on the small faces of stories over the chats unfolds them, one beside them goes to the search', async({simWorld}) => {
  const world = await simWorld({users: USERS, messages: [{from: 'bob', to: 'me', text: 'Hi'}]});
  postPhotoStory(world, 'bob');
  const page = await world.open('me');
  const face = page.locator('.item-main .stories-list .avatar').first();
  await expect(face).toBeVisible({timeout: 90_000});
  const width = async() => (await face.boundingBox())!.width;
  const field = page.locator('#column-left .input-search input').first();
  await expect.poll(width).toBeLessThan(35);

  await face.click();
  await expect.poll(width).toBeGreaterThan(45);
  await expect(field).not.toBeFocused();
  await expect(page.locator('[class*="ViewerStory_"]')).toHaveCount(0);

  await page.mouse.move(150, 400);
  await page.mouse.wheel(0, 200);
  await expect.poll(width).toBeLessThan(35);
  const {x, y, height} = (await face.boundingBox())!;
  await page.mouse.click(x - 12, y + height / 2);
  await expect(field).toBeFocused();
});

test('messages hidden behind the field are not read on opening a chat', async({simWorld}) => {
  const world = await simWorld({
    users: USERS,
    messages: Array.from({length: 90}, (_, i) => ({from: 'bob', to: 'me', text: `Line ${i + 1}`})),
    read: {me: '*'}
  });
  for(let i = 0; i < 42; ++i) world.as('bob', 'messages.sendMessage', {peer: 'me', message: `News ${i + 1}`});
  const page = await openIn(world, 'Bob');
  const readMaxId = () => world.dc.server.world.dialog(world.ids.me, world.key('bob')).readInboxMaxId;
  const before = readMaxId();
  await expect.poll(readMaxId).toBeGreaterThan(before);
  const hidden = await page.evaluate((maxId) => {
    const {bottom} = (window as any).appImManager.chat.bubblesViewport.getBoundingClientRect();
    return Array.from(document.querySelectorAll<HTMLElement>('.chat.active .bubble[data-mid]:not(.service)'))
    .filter((bubble) => +bubble.dataset.mid! <= maxId && bubble.getBoundingClientRect().top > bottom)
    .map((bubble) => bubble.textContent);
  }, readMaxId());
  expect(hidden).toEqual([]);
});
