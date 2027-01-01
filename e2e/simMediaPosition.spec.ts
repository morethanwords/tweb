import {addDocument} from '../src/tests/sim/index.ts';
import {makeLoopedMedia} from './loopedMedia.helpers';
import {bubble, chatRow, expect, openChat, openIn, test, type SimWorld} from './sim.helpers';
import type {DocumentAttribute} from '../src/layer';
import type {Locator, Page} from '@playwright/test';

const USERS = {me: {contacts: ['bob']}, bob: {contacts: ['me']}};
const MINUTE = 60;

function send(world: SimWorld, text: string, mimeType: string, bytes: Uint8Array, attribute: DocumentAttribute) {
  const media = addDocument(world.dc.server, {bytes, mimeType, attributes: [attribute]});
  world.dc.server.world.send({fromId: world.ids.bob, peer: world.key('me'), text, media} as any);
}

const seconds = (text: string) => text.split(' / ')[0].split(':').reduce((sum, part) => sum * 60 + +part, 0);
const shownTime = (time: Locator) => time.textContent().then((text) => seconds(text!));

async function reload(page: Page) {
  // the viewer goes back in the history as it closes, which would call the reload off
  await page.waitForTimeout(500);
  await page.reload({waitUntil: 'commit'});
  await expect(chatRow(page, 'Bob')).toBeVisible({timeout: 90_000});
  await openChat(page, 'Bob');
}

test('a long video goes on from where it was left, a link to a moment opens that moment', async({simWorld}) => {
  const world = await simWorld({users: USERS, messages: [{from: 'bob', to: 'me', text: 'Look'}]});
  send(world, 'The film, see 1:00', 'video/mp4', await makeLoopedMedia('video', 60 * MINUTE), {
    _: 'documentAttributeVideo', pFlags: {supports_streaming: true}, duration: 60 * MINUTE, w: 320, h: 180
  });
  const page = await openIn(world, 'Bob');
  const viewer = page.locator('.media-viewer-whole.active');
  const elapsed = viewer.locator('.ckin__time-elapsed');
  const open = async() => {
    const preview = bubble(page, 'The film').locator('video');
    await expect.poll(() => preview.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(5);
    await bubble(page, 'The film').locator('.attachment').click();
    await expect(elapsed).toBeVisible();
  };
  const close = async() => {
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
  };

  await open();
  // the silent preview in the chat leaves nothing behind
  expect(await shownTime(elapsed)).toBeLessThan(5);
  await viewer.getByRole('slider', {name: 'Playback position'}).click({force: true});
  await expect.poll(() => shownTime(elapsed)).toBeGreaterThan(29 * MINUTE);
  await close();
  await open();
  await expect.poll(() => shownTime(elapsed)).toBeGreaterThan(29 * MINUTE);
  await close();

  await reload(page);
  await open();
  await expect.poll(() => shownTime(elapsed)).toBeGreaterThan(29 * MINUTE);
  await close();

  await bubble(page, 'The film').locator('[data-timestamp]').click();
  await expect(elapsed).toBeVisible();
  await expect.poll(() => shownTime(elapsed)).toBeGreaterThan(MINUTE - 1);
  await expect.poll(() => shownTime(elapsed)).toBeLessThan(2 * MINUTE);
});

test('a podcast and a long voice message go on after one another and after a reload, a song does not', async({simWorld}) => {
  const world = await simWorld({users: USERS, messages: [{from: 'bob', to: 'me', text: 'Listen'}]});
  const audio = async(title: string, minutes: number, voice?: true) => {
    const type = voice ? 'voice' : 'audio';
    send(world, voice ? title : 'From 0:00', voice ? 'audio/ogg' : 'audio/mpeg', await makeLoopedMedia(type, minutes * MINUTE), {
      _: 'documentAttributeAudio', pFlags: {voice}, duration: minutes * MINUTE, ...(!voice && {title, performer: 'Bob'})
    });
  };
  await audio('Podcast', 12);
  await audio('Song', 3);
  await audio('Voice', 6, true);
  const page = await openIn(world, 'Bob');
  const time = (name: string) => bubble(page, name).locator('.audio-time');
  const toggle = (name: string) => bubble(page, name).locator('.audio-toggle').click();
  const playTo = async(name: string, share: number) => {
    await toggle(name);
    await expect.poll(() => shownTime(time(name))).toBeLessThan(10);
    const line = await bubble(page, name).locator('.progress-line, .audio-waveform').first().boundingBox();
    await page.mouse.click(line!.x + line!.width * share, line!.y + line!.height / 2);
  };

  await playTo('Podcast', 0.5);
  await expect.poll(() => shownTime(time('Podcast'))).toBeGreaterThan(5 * MINUTE);
  await playTo('Song', 0.5);
  await expect.poll(() => shownTime(time('Song'))).toBeGreaterThan(MINUTE);
  await playTo('Voice', 0.5);
  await expect.poll(() => shownTime(time('Voice'))).toBeGreaterThan(2 * MINUTE);

  await toggle('Podcast');
  await expect.poll(() => shownTime(time('Podcast'))).toBeGreaterThan(5 * MINUTE);
  await reload(page);
  await toggle('Voice');
  await expect.poll(() => shownTime(time('Voice'))).toBeGreaterThan(2 * MINUTE);
  await toggle('Podcast');
  await expect.poll(() => shownTime(time('Podcast'))).toBeGreaterThan(5 * MINUTE);
  await toggle('Song');
  await expect.poll(() => shownTime(time('Song'))).toBeLessThan(10);
  await bubble(page, 'Podcast').locator('[data-timestamp]').click();
  await expect.poll(() => shownTime(time('Podcast'))).toBeLessThan(10);
});
