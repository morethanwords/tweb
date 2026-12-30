import type {Page} from '@playwright/test';
import {chatRow, expect, openChat, openIn, test} from './sim.helpers';

const LONG = 'The boat leaves early, so we should be at the pier before the sun is up and take the warm things with us, because the wind on the water is cold even in July. ';

/** The message at the top of what is seen, by the number it starts with, and where its top is */
const topMessage = (page: Page) => page.evaluate(() => {
  const {chat} = (window as any).appImManager;
  const {top} = chat.bubblesViewport.getBoundingClientRect();
  for(const bubble of chat.bubbles.chatInner.querySelectorAll('.bubble[data-mid]:not(.is-date)')) {
    const rect = bubble.getBoundingClientRect();
    if(rect.bottom > top + 1) return {number: parseInt(bubble.querySelector('.message').textContent), top: Math.round(rect.top - top)};
  }
});

test('a phone turned on its side and back shows the messages it showed', async({simWorld}) => {
  const world = await simWorld({
    users: {me: {}, ann: {}},
    messages: Array.from({length: 50}, (_, i) => ({from: 'ann', to: 'me', text: `${i + 1} ${i % 6 ? 'yes' : LONG}`, ago: 7200 - i}))
  });
  const {world: sim} = world.dc.server, {me} = world.ids;
  sim.read(me, world.key('ann'), sim.history(me, world.key('ann'))[19].id);
  const page = await world.open('me', {viewport: {width: 360, height: 740}});
  await expect(chatRow(page, 'Ann')).toBeVisible({timeout: 90_000});
  await openChat(page, 'Ann');
  await expect.poll(() => topMessage(page)).toMatchObject({number: 21});
  // the place is written down a moment after the chat stands on it
  await page.waitForTimeout(1500);
  const before = await topMessage(page);

  await page.setViewportSize({width: 740, height: 360});
  await expect.poll(() => topMessage(page), 'on its side').toMatchObject({number: 21});
  // a wrong place would come with a late resize
  await page.waitForTimeout(1500);
  expect.soft(await topMessage(page), 'on its side').toMatchObject({number: 21});
  await page.setViewportSize({width: 360, height: 740});
  await page.waitForTimeout(1500);
  await expect.poll(() => topMessage(page), 'upright again').toEqual(before);
});

test('a reaction on the last message leaves the chat at its end', async({simWorld}) => {
  const world = await simWorld({
    users: {me: {}, ann: {}},
    messages: Array.from({length: 50}, (_, i) => ({from: 'ann', to: 'me', text: `${i + 1} ${i % 6 ? 'yes' : LONG}`, ago: 7200 - i}))
  });
  world.dc.server.world.read(world.ids.me, world.key('ann'), world.lastId('me', 'ann'));
  const page = await openIn(world, 'Ann');
  const toEnd = () => page.evaluate(() => {
    const {container} = (window as any).appImManager.chat.bubbles.scrollable;
    return Math.round(container.scrollHeight - container.scrollTop - container.clientHeight);
  });
  await page.waitForTimeout(1500);
  expect(await toEnd()).toBeLessThanOrEqual(1);
  world.as('ann', 'messages.sendReaction', {peer: 'me', msg_id: world.lastId('ann', 'me'), reaction: [{_: 'reactionEmoji', emoticon: '👍'}]});
  await expect(page.locator('.chat.active .bubble .reaction')).toHaveCount(1);
  // Firefox took the list back once the messages had glided up
  await page.waitForTimeout(1500);
  expect(await toEnd()).toBeLessThanOrEqual(1);
});

test('a single unread message taller than the screen is opened at its start', async({simWorld}) => {
  const world = await simWorld({
    users: {me: {}, ann: {}, bob: {}},
    messages: [
      ...Array.from({length: 30}, (_, i) => ({from: 'ann', to: 'me', text: `${i + 1} yes`, ago: 7200 - i})),
      {from: 'ann', to: 'me', text: `31 ${LONG.repeat(18)}`, ago: 60},
      {from: 'bob', to: 'me', text: 'Hi', ago: 30}
    ]
  });
  const {world: sim} = world.dc.server, {me} = world.ids;
  sim.read(me, world.key('ann'), sim.history(me, world.key('ann'))[29].id);
  const page = await openIn(world, 'Bob');
  await openChat(page, 'Ann');
  await page.waitForTimeout(1500);
  const top = await topMessage(page);
  expect(top!.number).toBe(31);
  expect(top!.top).toBeGreaterThanOrEqual(0);
});
