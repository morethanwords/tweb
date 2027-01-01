import type {Page} from '@playwright/test';
import {bubble, chatRow, composer, expect, openChat, openIn, test, type SimWorld} from './sim.helpers';

// a microphone that beeps and a camera that shows a test picture
test.use({launchOptions: [async({launchOptions}, use) => {
  await use({...launchOptions, args: [...launchOptions.args ?? [], '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']});
}, {scope: 'worker'}]});

const PEOPLE = {
  me: {firstName: 'Alice', contacts: ['bob']},
  bob: {firstName: 'Bob', contacts: ['me']}
};

const button = (page: Page) => page.locator('.chat.active .btn-send');
const pause = (page: Page) => page.locator('.chat.active .voice-recording-pause-toggle');
const isRecording = (page: Page) => expect(page.locator('.chat.active .chat-input.is-recording, .chat.active .is-recording').first()).toBeVisible();
const status = (page: Page) => page.locator('.chat.active .chat-info .peer-typing-container');
const told = (world: SimWorld) => world.dc.calls
.filter(({method, userId}) => method === 'messages.setTyping' && userId === world.ids.me)
.map(({params}) => params.action._);

test('the other side sees that a voice message is being recorded, and then a video message', async({simWorld}) => {
  const world = await simWorld({
    users: PEOPLE,
    groups: {trip: {title: 'Trip', creator: 'me', members: ['bob']}},
    messages: [{from: 'me', to: 'trip', text: 'Tickets'}, {from: 'bob', to: 'me', text: 'Hi'}]
  });
  const [alice, bob] = await Promise.all([openIn(world, 'Bob'), openIn(world, 'Alice', 'bob')]);

  await button(alice).click();
  await expect(status(bob)).toHaveText(/recording voice/i);
  await expect(chatRow(bob, 'Alice').locator('.peer-typing-container')).toHaveText(/recording voice/i);
  // each word of it is shown for 6 seconds: it is said again in time
  for(let i = 0; i < 16; ++i) {
    await bob.waitForTimeout(500);
    expect(await status(bob).count(), `after ${i / 2} s`).toBe(1);
  }

  await pause(alice).click();
  await expect(status(bob)).toHaveCount(0, {timeout: 3000});
  await pause(alice).click();
  await expect(status(bob)).toHaveText(/recording voice/i);
  await button(alice).click();
  await expect(bob.locator('.chat.active .bubble.voice-message, .chat.active .bubble .audio').last()).toBeVisible();
  await expect(status(bob)).toHaveCount(0);

  await openChat(alice, 'Trip');
  await openChat(bob, 'Trip');
  await button(alice).click({button: 'right'});
  await alice.locator('.btn-menu.active .btn-menu-item', {hasText: /video/i}).click();
  await button(alice).click();
  await expect(status(bob)).toHaveText(/Alice is recording a? ?video/i);
  await alice.locator('.chat.active .voice-recording-cancel').click();
  await expect(status(bob)).toHaveCount(0, {timeout: 3000});
});

test('a channel and a bot are told nothing', async({simWorld}) => {
  const world = await simWorld({
    users: {...PEOPLE, helper: {firstName: 'Helper', bot: true}},
    channels: {news: {title: 'News', creator: 'me', members: ['bob'], broadcast: true}},
    messages: [{from: 'me', to: 'news', text: 'First post'}, {from: 'helper', to: 'me', text: 'At your service'}]
  });
  const page = await openIn(world, 'News');
  for(const title of ['News', 'Helper']) {
    await openChat(page, title);
    await composer(page).pressSequentially('a');
    await page.keyboard.press('Backspace');
    await button(page).click();
    await isRecording(page);
    await page.waitForTimeout(1500);
    await page.locator('.chat.active .voice-recording-cancel').click();
    await expect(composer(page)).toBeVisible();
  }
  expect(told(world)).toEqual([]);
});

test('a recording goes on and is sent when the server refuses to pass it on', async({simWorld}) => {
  const world = await simWorld({users: PEOPLE, messages: [{from: 'bob', to: 'me', text: 'Hi'}]});
  const page = await openIn(world, 'Bob');
  world.dc.faults.onCall({match: 'messages.setTyping', error: {code: 400, type: 'PEER_ID_INVALID'}, times: 20});
  await button(page).click();
  await isRecording(page);
  await expect.poll(() => told(world)).toEqual(['sendMessageRecordAudioAction']);
  // one shorter than half a second is a slip of the finger, and is dropped
  await page.waitForTimeout(1000);
  await button(page).click();
  await expect.poll(() => world.texts('bob', 'me').length, {timeout: 30_000}).toBe(2);
  await expect(bubble(page, 'Hi')).toBeVisible();
});
