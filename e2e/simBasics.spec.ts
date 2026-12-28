import {bubble, chatRow, expect, openChat, sendText, test} from './sim.helpers';

const PEOPLE = {
  me: {firstName: 'Alice', phone: '+9996620001', contacts: ['bob']},
  bob: {firstName: 'Bob', phone: '+9996620002', username: 'bob', contacts: ['me']},
  carol: {firstName: 'Carol'}
};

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
  const world = await simWorld({users: PEOPLE, messages: [{from: 'bob', to: 'me', text: 'Welcome back'}]});
  const page = await world.open();
  await page.getByRole('button', {name: /phone number/i}).click({timeout: 90_000});
  const phone = page.locator('.input-field-phone .input-field-input');
  await phone.fill(PEOPLE.me.phone);
  await page.getByRole('button', {name: /^next$/i}).click();
  await page.locator('input[autocomplete="one-time-code"]').first().pressSequentially('12345');
  await expect(chatRow(page, 'Bob')).toContainText('Welcome back', {timeout: 60_000});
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
