import {readFileSync} from 'node:fs';
import {devices, test as base, expect, type Browser, type BrowserContext, type BrowserContextOptions, type Page} from '@playwright/test';
import escapeRegExp from '../src/helpers/string/escapeRegExp';
import {SimDc} from '../src/tests/sim/mtproto/dc.ts';
import {postStory} from '../src/tests/sim/methods/stories.ts';
import {inputPeerOf} from '../src/tests/sim/testing.ts';
import {addPhoto, keyOfName, scenarioIds, type PeerKey, type Scenario} from '../src/tests/sim/index.ts';

export {expect};

/** A Telegram of the test's own (src/tests/sim/README.md): the people of a scenario, some of them in a browser, the rest played by the test */
export class SimWorld {
  public ids: {[name: string]: number};
  private contexts: BrowserContext[] = [];

  private constructor(public dc: SimDc, private scenario: Scenario, private browser: Browser, private origin: URL, private video?: string) {
    this.ids = scenarioIds(scenario);
  }

  private get url() {
    return `http://${this.dc.port}.sim.localhost:${this.origin.port}/`;
  }

  public static async create(scenario: Scenario, browser: Browser, baseURL: string, video?: string) {
    const log = process.env.SIM_LOG ? (...args: any[]) => console.log(...args.map((arg) => typeof(arg) === 'object' ? JSON.stringify(arg)?.slice(0, 300) : arg)) : undefined;
    return new SimWorld(await new SimDc({scenario, log}).listen(), scenario, browser, new URL(baseURL), video);
  }

  public key(name: string): PeerKey {
    return keyOfName(this.scenario, this.ids, name);
  }

  /** The app in a browser of its own, signed in as one of the people; with nobody it opens on the sign-in page */
  public async open(name?: string, options: {params?: `?${string}`, viewport?: {width: number, height: number}, device?: BrowserContextOptions, phone?: boolean} = {}): Promise<Page> {
    const viewport = options.viewport ?? (options.phone ? {width: 360, height: 740} : options.device?.viewport ?? {width: 1100, height: 760});
    const iPhone = options.phone && this.browser.browserType().name() === 'webkit';
    const {userAgent, hasTouch, isMobile} = devices[iPhone ? 'iPhone 14' : 'Pixel 7'];
    const device = options.phone ? {userAgent, hasTouch, isMobile} : options.device;
    const context = await this.browser.newContext({...device, viewport, locale: 'en-US', ...(this.video && {recordVideo: {dir: this.video, size: viewport}})});
    this.contexts.push(context);
    if(name) {
      await context.addInitScript((saved) => {
        if(localStorage.getItem('account1')) return;
        for(const key in saved) localStorage.setItem(key, saved[key]);
      }, this.dc.signIn(this.ids[name]));
    }

    // the build of WebKit tested here names the machine it runs on
    if(iPhone) {
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'platform', {get: () => 'iPhone'});
        Object.defineProperty(navigator, 'maxTouchPoints', {get: () => 5});
      });
    }

    const page = await context.newPage();
    page.on('pageerror', (error) => this.dc.log('PAGE ERROR', error.stack));
    if(process.env.SIM_LOG) page.on('console', (message) => message.type() === 'error' && this.dc.log('CONSOLE', message.text().slice(0, 400)));
    await page.goto(this.url + (options.params ?? ''), {waitUntil: 'commit', timeout: 120_000});
    return page;
  }

  /** The peer as this one names it in a request */
  public input(name: string, peer: string) {
    return inputPeerOf(this.dc.server, this.ids[name], this.key(peer));
  }

  /** Somebody without a browser does something: `as('bob', 'messages.sendMessage', {peer: 'me', message: 'hi'})`, a name standing for the peer */
  public as(name: string, method: string, params: {[name: string]: any}) {
    const viewerId = this.ids[name];
    const session = this.dc.server.connect(viewerId);
    const {peer, ...rest} = params;
    try {
      return session.invoke(method, {random_id: this.dc.server.randomLong(), ...(peer && {peer: typeof(peer) === 'string' ? this.input(name, peer) : peer}), ...rest});
    } finally {
      session.close();
    }
  }

  /** The id of the last message of a chat as this member counts them */
  public lastId(name: string, peer: string) {
    return this.dc.server.world.topMessage(this.ids[name], this.key(peer))!.id;
  }

  /** The texts of a chat as its member's own server-side copy has them */
  public texts(name: string, peer: string) {
    return this.dc.server.world.history(this.ids[name], this.key(peer)).filter(({content}) => !content.action).map(({content}) => content.text);
  }

  public async close() {
    await Promise.all(this.contexts.map((context) => context.close()));
    await this.dc.close();
  }
}

export const test = base.extend<{simWorld: (scenario: Scenario) => Promise<SimWorld>}>({
  simWorld: async({browser, baseURL}, use, testInfo) => {
    const worlds: SimWorld[] = [];
    await use(async(scenario) => {
      const world = await SimWorld.create(scenario, browser, baseURL!, testInfo.outputPath('video'));
      worlds.push(world);
      return world;
    });
    const errors = worlds.flatMap(({dc}) => dc.errors);
    const unusedFaults = worlds.flatMap(({dc}) => dc.faults.unused);
    const missing = worlds.flatMap(({dc}) => [...dc.server.missing.keys()]);
    if(missing.length) testInfo.annotations.push({type: 'not simulated', description: missing.join(', ')});
    await Promise.all(worlds.map((world) => world.close()));
    expect(errors, 'the simulator itself failed').toEqual([]);
    expect(unusedFaults, 'faults that never happened').toEqual([]);
  }
});

/** by the whole title; a topic's begins with the letter of its icon */
export const chatRow = (page: Page, title: string) =>
  page.locator('.chatlist-chat', {has: page.locator('.dialog-title .peer-title', {hasText: new RegExp(`^.?${escapeRegExp(title)}$`)})}).first();
export const bubble = (page: Page, text: string) => page.locator('.bubble', {hasText: text}).last();

/** The texts of the open chat from top to bottom, without the times */
export function shownTexts(page: Page) {
  return page.locator('.chat.active .bubble[data-mid]:not(.service) .message').evaluateAll((messages) => messages.map((message) => {
    const copy = message.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.time, .reactions').forEach((element) => element.remove());
    return copy.textContent!.trim();
  }));
}

export async function openChat(page: Page, title: string) {
  await chatRow(page, title).click();
  // the messages of the chat before stay until this one's are here
  await expect(page.locator('.chat.active .user-title').first()).toContainText(title);
  await expect(page.locator('.chat.active .bubble:not(.is-date)').last()).toBeVisible();
}

/** The app of one of the people, in one of their chats */
export async function openIn(world: SimWorld, title: string, name = 'me') {
  const page = await world.open(name);
  await expect(chatRow(page, title)).toBeVisible({timeout: 90_000});
  await openChat(page, title);
  return page;
}

export const composer = (page: Page, within = '.chat.active') =>
  page.locator(`${within} .input-message-input[contenteditable="true"]:not(.input-field-input-fake)`).first();

export async function sendText(page: Page, text: string) {
  const input = composer(page);
  await input.click();
  await input.pressSequentially(text, {delay: 15});
  await page.keyboard.press('Enter');
}

/** A PNG of one colour, for a file chooser */
export async function plainPicture(page: Page, {name, color, width, height}: {name: string, color: string, width: number, height: number}) {
  const picture = await page.evaluate(({color, width, height}) => {
    const canvas = Object.assign(document.createElement('canvas'), {width, height});
    const context = canvas.getContext('2d')!;
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
    return canvas.toDataURL('image/png').split(',')[1];
  }, {color, width, height});
  return {name, mimeType: 'image/png', buffer: Buffer.from(picture, 'base64')};
}

/** Somebody posts a picture as a story; its id */
export function postPhotoStory(world: SimWorld, name: string, caption?: string) {
  const {server} = world.dc;
  const media = addPhoto(server, {bytes: new Uint8Array(readFileSync('public/assets/img/android-chrome-512x512.png')), width: 512, height: 512});
  return postStory(server.world, {owner: world.key(name), media, caption});
}

/** How much of the open chat is under the screen */
export const distanceToEnd = (page: Page) => page.locator('.chat.active .bubbles .scrollable-y').first()
.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
