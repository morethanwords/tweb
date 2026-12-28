import {bubble, expect, openIn, sendText, shownTexts, test, type SimWorld} from './sim.helpers';

const WORLD = {users: {me: {contacts: ['bob']}, bob: {}}, messages: [{from: 'bob', to: 'me', text: 'Hi'}]};

const write = (world: SimWorld, message: string) => world.as('bob', 'messages.sendMessage', {peer: 'me', message});

test('a message is neither lost nor doubled when its answer is', async({simWorld}) => {
  const world = await simWorld(WORLD);
  const page = await openIn(world, 'Bob');
  world.dc.faults.onCall({match: 'messages.sendMessage', loseAnswer: true});
  await sendText(page, 'Only once');
  await expect.poll(() => world.texts('bob', 'me')).toEqual(['Hi', 'Only once']);
  await expect(bubble(page, 'Only once')).not.toHaveClass(/is-sending|is-error/, {timeout: 30_000});
  await expect(page.locator('.chat.active .bubble', {hasText: 'Only once'})).toHaveCount(1);
  expect(world.texts('bob', 'me')).toEqual(['Hi', 'Only once']);
});

test('a lost update is found by the hole in the pts', async({simWorld}) => {
  const world = await simWorld(WORLD);
  const page = await openIn(world, 'Bob');
  world.dc.faults.onUpdate({match: /updateNewMessage|updateShortMessage/, drop: true});
  write(world, 'One');
  write(world, 'Two');
  await expect(bubble(page, 'Two')).toBeVisible();
  await expect(bubble(page, 'One')).toBeVisible();
  await expect.poll(() => shownTexts(page)).toEqual(['Hi', 'One', 'Two']);
});

test('updates that come twice or out of order are shown once and in order', async({simWorld}) => {
  const world = await simWorld(WORLD);
  const page = await openIn(world, 'Bob');
  world.dc.faults.onUpdate({twice: true}).onUpdate({behind: 1});
  ['One', 'Two', 'Three', 'Four'].forEach((text) => write(world, text));
  await expect(bubble(page, 'Four')).toBeVisible();
  await expect(bubble(page, 'Two')).toBeVisible();
  await expect.poll(() => shownTexts(page)).toEqual(['Hi', 'One', 'Two', 'Three', 'Four']);
});

test('what was written without a connection goes out, in order, when it is back', async({simWorld}) => {
  const world = await simWorld(WORLD);
  const page = await openIn(world, 'Bob');
  world.dc.setOffline(true);
  await sendText(page, 'First');
  await sendText(page, 'Second');
  write(world, 'Meanwhile');
  expect(world.texts('bob', 'me')).toEqual(['Hi', 'Meanwhile']);
  world.dc.setOffline(false);
  await expect.poll(() => world.texts('bob', 'me'), {timeout: 60_000}).toEqual(['Hi', 'Meanwhile', 'First', 'Second']);
  await expect.poll(() => shownTexts(page)).toEqual(['Hi', 'Meanwhile', 'First', 'Second']);
});

test('a refused request is sent again: a flood wait, a server error, forgotten temporary keys', async({simWorld}) => {
  const world = await simWorld(WORLD);
  const page = await openIn(world, 'Bob');
  world.dc.faults.onCall({match: 'messages.sendMessage', error: {code: 420, type: 'FLOOD_WAIT_3'}});
  await sendText(page, 'After the wait');
  const refusedAt = Date.now();
  await expect.poll(() => world.texts('bob', 'me'), {timeout: 30_000}).toEqual(['Hi', 'After the wait']);
  // a client that does not wait has it there at once
  expect(Date.now() - refusedAt).toBeGreaterThan(2500);
  world.dc.faults.onCall({match: 'messages.sendMessage', error: {code: 500, type: 'INTERNAL'}});
  await sendText(page, 'After the error');
  await expect.poll(() => world.texts('bob', 'me'), {timeout: 30_000}).toEqual(['Hi', 'After the wait', 'After the error']);
  const binds = () => world.dc.calls.filter(({method}) => method === 'auth.bindTempAuthKey').length;
  const bindsBefore = binds();
  world.dc.forgetTempKeys();
  await sendText(page, 'After the keys');
  await expect.poll(() => world.texts('bob', 'me'), {timeout: 30_000}).toEqual(['Hi', 'After the wait', 'After the error', 'After the keys']);
  expect(binds()).toBeGreaterThan(bindsBefore);
  await expect.poll(() => shownTexts(page)).toEqual(['Hi', 'After the wait', 'After the error', 'After the keys']);
});
