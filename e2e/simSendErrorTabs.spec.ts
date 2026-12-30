import {chatRow, expect, openIn, sendText, test} from './sim.helpers';

test('why a message was refused is said in one tab, not in every open one', async({simWorld}) => {
  const world = await simWorld({
    users: {me: {contacts: ['bob']}, bob: {}},
    messages: [{from: 'bob', to: 'me', text: 'Hi'}]
  });
  const page = await openIn(world, 'Bob');
  const otherPage = await page.context().newPage();
  await otherPage.goto(page.url(), {waitUntil: 'commit'});
  await expect(chatRow(otherPage, 'Bob')).toBeVisible({timeout: 90_000});
  await page.bringToFront();

  world.dc.faults.onCall({match: 'messages.sendMessage', error: {code: 400, type: 'PEER_FLOOD'}});
  await sendText(page, 'Refused');
  await expect(page.locator('.chat.active .bubble.is-error[data-mid]', {hasText: 'Refused'})).toBeVisible();

  const popups = () => Promise.all([page, otherPage].map((page) => page.locator('.popup.active').count()));
  await expect.poll(async() => (await popups()).some((count) => count > 0)).toBe(true);
  // both tabs hear of it at the same time: what the other one shows is there by now
  await page.waitForTimeout(1500);
  expect(await popups()).toEqual([1, 0]);
});
