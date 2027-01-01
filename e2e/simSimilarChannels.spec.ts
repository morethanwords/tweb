import {distanceToEnd, expect, test} from './sim.helpers';

const LINES = Array.from({length: 12}, (_, idx) => `line ${idx}`).join('\n');

test('similar channels are opened in sight at the end of a channel', async({simWorld}) => {
  const channel = (title: string) => ({title, username: title.toLowerCase() + 'channel', creator: 'boss', broadcast: true});
  const world = await simWorld({
    users: {me: {}, boss: {}},
    channels: {news: channel('News'), sport: channel('Sport'), music: channel('Music')},
    messages: Array.from({length: 20}, (_, idx) => ({from: 'boss', to: 'news', text: `post ${idx}\n${LINES}`}))
  });
  const page = await world.open('me', {params: '?debug=1#?tgaddr=tg%3A%2F%2Fresolve%3Fdomain%3Dnewschannel'});
  const chat = page.locator('.chat.active');
  await expect(chat.locator('.bubble', {hasText: 'post 19'})).toBeVisible({timeout: 90_000});
  const room = () => distanceToEnd(page);
  const similar = chat.locator('.bubble-similar-channels');
  const isOpen = () => similar.evaluate((el) => el.getAnimations().every(({playState}) => playState === 'finished') && el.clientHeight > 100);

  await chat.locator('.chat-input button:visible', {hasText: /subscribe|join|add to news/i}).first().click();
  await expect(similar.locator('.similar-channels-channel')).toHaveCount(2);
  await expect.poll(isOpen).toBe(true);
  await expect.poll(room).toBe(0);

  const line = chat.locator('.is-similar-channels .service-msg');
  await line.click();
  await expect(similar).toHaveCount(0);
  await line.click();
  await expect.poll(isOpen).toBe(true);
  await expect.poll(room).toBe(0);

  // higher up the place being read stays where it is
  await line.click();
  await expect(similar).toHaveCount(0);
  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, -60);
  await expect.poll(room).toBe(60);
  const post = chat.locator('.bubble', {hasText: 'post 19'});
  const before = (await post.boundingBox())!.y;
  // the mouse's one would scroll the line out from under the field first
  await line.dispatchEvent('click');
  await expect.poll(isOpen).toBe(true);
  expect(Math.abs((await post.boundingBox())!.y - before)).toBeLessThan(2);
});
