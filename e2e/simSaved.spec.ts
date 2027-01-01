import {expect, openIn, test} from './sim.helpers';

test('the tab of what is saved from a chat comes with the first copy and goes with the last one', async({simWorld}) => {
  const world = await simWorld({
    users: {me: {contacts: ['bob']}, bob: {contacts: ['me']}},
    messages: [{from: 'bob', to: 'me', text: 'The address is 12 Mill Lane'}]
  });
  const page = await openIn(world, 'Bob');
  await page.locator('.chat.active .chat-info').click();
  const profile = page.locator('#column-right');
  await expect(profile.locator('.profile-name').first()).toBeVisible();
  const tab = profile.locator('.search-super-tabs .menu-horizontal-div-item', {hasText: 'Saved'});
  await expect(tab).toBeHidden();

  const save = () => world.as('me', 'messages.forwardMessages', {
    from_peer: world.input('me', 'bob'), to_peer: {_: 'inputPeerSelf'}, id: [world.lastId('me', 'bob')], random_id: [world.dc.server.randomLong()]
  });
  const remove = () => world.as('me', 'messages.deleteMessages', {id: [world.lastId('me', 'me')], revoke: true});
  save();
  await expect(tab).toBeVisible();
  // the only tab there is opens by itself
  const copies = profile.getByRole('tabpanel', {name: 'Saved'}).getByRole('button', {name: '12 Mill Lane'});
  await expect(copies).toHaveCount(1);

  save();
  await expect(copies).toHaveCount(2);
  remove();
  await expect(copies).toHaveCount(1);
  await expect(tab).toBeVisible();
  remove();
  await expect(tab).toBeHidden();

  save();
  await expect(tab).toBeVisible();
  // cleared from the app, it goes without the ids of its messages
  await page.evaluate(() => {
    const {managers, myId} = (window as any).rootScope;
    return managers.appMessagesManager.flushHistory({peerId: myId, justClear: true});
  });
  await expect(tab).toBeHidden();
});
