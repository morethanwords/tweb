import {composer, expect, openIn, sendText, test} from './sim.helpers';

test('posts of a channel go without a sound while its bell is off, and with one again', async({simWorld}) => {
  const world = await simWorld({
    users: {me: {}, bob: {}},
    channels: {news: {title: 'Harbour News', creator: 'me', members: ['bob'], broadcast: true}},
    messages: [{from: 'me', to: 'news', text: 'First'}]
  });
  const silent = (text: string) => {
    const post = world.dc.server.world.history(world.ids.me, world.key('news')).find(({content}) => content.text === text);
    return post && !!post.content.silent;
  };
  const page = await openIn(world, 'Harbour News');
  const bell = page.locator('.chat.active').getByRole('button', {name: 'Silent Broadcast'});
  await expect(bell).toHaveAttribute('aria-pressed', 'false');

  await bell.click();
  await expect(bell).toHaveAttribute('aria-pressed', 'true');
  await sendText(page, 'Quietly');
  await expect.poll(() => silent('Quietly')).toBe(true);

  // what is typed takes the bell's place, as it does of the other buttons beside the field
  await composer(page).fill('Loud');
  await expect(bell).toBeHidden();
  await composer(page).fill('');

  await bell.click();
  await expect(bell).toHaveAttribute('aria-pressed', 'false');
  await sendText(page, 'With a sound');
  await expect.poll(() => silent('With a sound')).toBe(false);
});
