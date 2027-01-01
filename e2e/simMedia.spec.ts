import {bubble, composer, expect, openIn, plainPicture, test} from './sim.helpers';
import {addDocument} from '../src/tests/sim/index.ts';
import {postStory} from '../src/tests/sim/methods/stories.ts';
import type {Page} from '@playwright/test';

const USERS = {me: {contacts: ['bob']}, bob: {contacts: ['me']}};
const GROUP = {users: USERS, groups: {trip: {title: 'Trip', creator: 'me', members: ['bob']}}, messages: [{from: 'bob', to: 'trip', text: 'Where to?'}]};

async function attach(page: Page, action: string) {
  await page.locator('.chat.active .attach-file').click();
  await page.locator('.btn-menu.active .btn-menu-item', {hasText: action}).click();
}

async function sendWhitePhoto(page: Page, caption: string) {
  const white = await plainPicture(page, {name: 'white.png', color: '#fff', width: 1200, height: 800});
  const chooser = page.waitForEvent('filechooser');
  await attach(page, 'Photo or Video');
  await (await chooser).setFiles(white);
  await composer(page, '.popup.active').fill(caption);
  await page.locator('.popup.active').getByRole('button', {name: /^send/i}).first().click();
}

test('a new poll is typed at once, and the first one sent is seen as sent and takes one more option', async({simWorld}) => {
  const world = await simWorld(GROUP);
  const me = await openIn(world, 'Trip');
  // the answer to the send is here before the code that draws a poll (the service worker asks for it, which only the context sees)
  let isPollCodeAsked = false;
  await me.context().route(/\/pollMessageContent-[^/]+\.js/, async(route) => {
    isPollCodeAsked = true;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await route.continue();
  });

  await attach(me, 'Poll');
  const popup = me.locator('.popup.active');
  const question = popup.locator('[contenteditable="true"]').first();
  await expect(question).toBeFocused();
  await me.keyboard.type('Sea or hills?');
  await expect(question).toHaveText('Sea or hills?');
  const option = popup.locator('[contenteditable="true"]:visible').nth(2);
  await option.click();
  await me.keyboard.type('Sea');
  await me.keyboard.press('Enter');
  await me.keyboard.type('Hills');
  await popup.getByRole('button', {name: /create/i}).click();

  const poll = bubble(me, 'Sea or hills?');
  await expect(poll).toBeVisible();
  expect(isPollCodeAsked).toBe(true);
  await expect(poll).not.toHaveClass(/is-sending|is-outgoing/);
  await expect(poll).toHaveClass(/is-sent/);
  await expect(poll).not.toHaveClass(/is-read/);

  await poll.locator('[role="checkbox"]').first().click();
  await poll.getByText('Vote', {exact: true}).click();
  await expect(poll).toContainText('100%');
});

test('the buttons of the viewer are seen over an enlarged light photo', async({simWorld}) => {
  const world = await simWorld(GROUP);
  const me = await openIn(world, 'Trip');
  await sendWhitePhoto(me, 'Light');
  // while it is on its way, the ring over it takes the press
  await expect(bubble(me, 'Light')).toHaveClass(/is-sent/);
  await bubble(me, 'Light').locator('.attachment img.media-photo').last().click();

  const viewer = me.locator('.media-viewer-whole.active');
  await expect(viewer).toBeVisible();
  const topbar = viewer.locator('.media-viewer-topbar');
  await expect(topbar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await me.mouse.move(550, 380);
  await me.keyboard.down('Control');
  for(let i = 0; i < 4; ++i) await me.mouse.wheel(0, -120);
  await me.keyboard.up('Control');
  await expect(viewer).toHaveClass(/is-zooming/);
  await expect(topbar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.5)');
  await expect(topbar.locator('.btn-icon:visible').last()).toHaveCSS('opacity', '1');
});

/** The browsers of the tests have no H.264: a few seconds of a sounding canvas, recorded by the page itself */
async function recordVideo(page: Page) {
  const recorded = await page.evaluate(async() => {
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = 640;
    const context = canvas.getContext('2d')!;
    const audio = new AudioContext();
    const tone = audio.createOscillator(), out = audio.createMediaStreamDestination();
    tone.connect(out);
    tone.start();
    const recorder = new MediaRecorder(new MediaStream([...canvas.captureStream(15).getTracks(), ...out.stream.getTracks()]), {mimeType: 'video/mp4;codecs=vp9,opus'});
    const parts: Blob[] = [];
    recorder.ondataavailable = ({data}) => parts.push(data);
    const stopped = new Promise((resolve) => recorder.onstop = resolve);
    recorder.start();
    for(let i = 0; i < 40; ++i) {
      context.fillStyle = `hsl(${i * 9}, 60%, 40%)`;
      context.fillRect(0, 0, 360, 640);
      await new Promise((resolve) => setTimeout(resolve, 70));
    }
    recorder.stop();
    await stopped;
    await audio.close();
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    return Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  });
  return new Uint8Array(Buffer.from(recorded, 'latin1'));
}

test('the tip "Click here to enable sound" of a story leaves the press to the speaker it points at', async({simWorld, browserName}) => {
  test.skip(browserName !== 'chromium', 'the video is recorded as Chromium can');
  const world = await simWorld(GROUP);
  const me = await openIn(world, 'Trip');
  const {server} = world.dc;
  const media = addDocument(server, {
    bytes: await recordVideo(me), mimeType: 'video/mp4', name: 'story.mp4',
    attributes: [{_: 'documentAttributeVideo', pFlags: {supports_streaming: true}, duration: 30, w: 360, h: 640}]
  });
  postStory(server.world, {owner: world.key('bob'), media});
  const viewer = me.getByRole('dialog', {name: 'Stories', exact: true});
  // the first click unfolds the row, one after that opens the story
  await expect(async() => {
    await me.getByRole('button', {name: /open story, bob/i}).first().click({timeout: 1000});
    await expect(viewer).toBeVisible({timeout: 1500});
  }).toPass({timeout: 30_000});
  const tip = me.locator('.tooltip.is-visible');
  await expect(tip).toContainText('enable sound', {timeout: 30_000});
  // where the finger lands, whatever lies over the button
  await viewer.getByRole('button', {name: 'Unmute', exact: true}).filter({visible: true}).click({force: true});
  await expect(viewer.getByRole('button', {name: 'Mute', exact: true}).filter({visible: true})).toBeVisible();
  await expect(tip).toHaveCount(0);
});

test('Ctrl+F over an open PDF searches in it, from the chat\'s keyboard it searches the chats', async({simWorld, browserName}) => {
  test.skip(browserName !== 'chromium', 'the PDF is printed as Chromium can');
  const world = await simWorld(GROUP);
  const me = await openIn(world, 'Trip');
  const printer = await me.context().newPage();
  await printer.setContent('<h1>Fruit</h1><p>apple, banana, cherry</p><p>one more banana</p>');
  const bytes = new Uint8Array(await printer.pdf());
  await printer.close();
  const {server} = world.dc;
  server.world.send({fromId: world.ids.bob, peer: world.key('trip'), text: 'Read this', media: addDocument(server, {bytes, mimeType: 'application/pdf', name: 'Fruit.pdf'})});

  const viewer = me.locator('iframe[title="Fruit.pdf"]');
  const pages = viewer.contentFrame().frameLocator('iframe').locator('.page .textLayer');
  // a press while the file is still downloading by itself stops the download
  await expect(async() => {
    if(!await viewer.count()) await bubble(me, 'Read this').locator('.document').click();
    await expect(viewer).toBeVisible({timeout: 3000});
  }).toPass({timeout: 30_000});
  await expect(pages.first()).toContainText('banana');

  const input = me.locator('[class*="SearchInput"] input');
  const status = me.locator('[class*="SearchCount"][role="status"]');
  await me.keyboard.press('ControlOrMeta+f');
  await expect(input).toBeFocused();
  await me.keyboard.type('banana');
  await expect(status).toHaveText('1 of 2');

  await me.keyboard.press('Escape');
  await expect(input).toHaveCount(0);
  await pages.first().click({position: {x: 5, y: 5}});
  await me.keyboard.press('ControlOrMeta+f');
  await expect(input).toBeFocused();
  await me.keyboard.press('Escape');
  await expect(input).toHaveCount(0);

  await composer(me).focus();
  await me.keyboard.press('ControlOrMeta+f');
  await expect(me.locator('#column-left .input-search input')).toBeFocused();
  await expect(input).toHaveCount(0);
});
