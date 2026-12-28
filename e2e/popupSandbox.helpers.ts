import {resolve} from 'path';
import {expect, type Locator, type Page} from '@playwright/test';

type Story = {id: string, title: string, group: string, surface?: string};
type ManagerCall = {manager: string, method: string, args: unknown[]};

declare global {
  interface Window {
    /** The app's own instance of a module (`'/src/…'`, `'/e2e/fixtures/…'`) on an e2e server: vite.e2e.config.ts */
    e2eImport(path: string): Promise<any>;
    popupSandbox: {
      ready(): Promise<void>,
      hide(): void,
      list(): Story[],
      open(id: string): Promise<void>,
      closePopups(): void,
      setDirection(dir: 'ltr' | 'rtl'): void,
      calls(): ManagerCall[],
      unhandled(): ManagerCall[]
    };
    /** Where `openStory` (or any work started the same way) parks the outcome for `waitForPageOutcome`. */
    popupSandboxOutcome: {error: string | null} | undefined;
    /** What `addFullScreenTarget` puts in full screen, and what has been in full screen since, `none` for leaving it */
    fullScreenTarget: HTMLElement;
    fullScreenEntries: string[];
  }
}

const OPEN_TIMEOUT = 30_000;

const SWEEP_TRANSACTION_REPS = new Set([
  'transaction/stars/media',
  'transaction/gram/media',
  'transaction/stars/reaction',
  'transaction/stars/upgrade',
  'transaction/history-stars-self',
  'transaction/history-gram-channel',
  'transaction/subscription-minute',
  'transaction/subscription-list'
]);

const SWEEP_WALLET_REPS = new Set([
  'wallet/main',
  'wallet/profileCard',
  'wallet/earnings',
  'wallet/empty',
  'wallet/receiveAddress',
  'wallet/recipient',
  'wallet/sendToUser',
  'wallet/transaction/chat',
  'wallet/amount',
  'wallet/confirm',
  'wallet/collectibles',
  'wallet/collectible',
  'wallet/vault/create',
  'wallet/backup/phrase',
  'wallet/tonConnect/connect'
]);

/**
 * Keeps every normal story and a diverse representative sample of the combinatorial `transaction/*`
 * and `wallet/*` sub-state suites; pass `FULL_SWEEP=1` to walk every single story.
 */
export function selectSweepStories<T extends string | {id: string}>(stories: T[], full = !!process.env.FULL_SWEEP): T[] {
  if(full) return stories;
  return stories.filter((story) => {
    const id = typeof story === 'string' ? story : story.id;
    if(id.startsWith('transaction/')) return SWEEP_TRANSACTION_REPS.has(id);
    if(id.startsWith('wallet/')) return SWEEP_WALLET_REPS.has(id);
    return true;
  });
}

export function trackBrowserErrors(page: Page) {
  const pageErrors: string[] = [];
  const renderErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.stack || error.message || String(error)));
  // Our Solid fork reports render failures separately from window.onerror.
  page.on('console', (message) => {
    if(message.type() === 'error' && message.text().startsWith('solid error')) {
      renderErrors.push(message.text().split('\n')[0]);
    }
  });
  return {pageErrors, renderErrors};
}

/** One part of a story sweep split to run in parallel: every Nth story, so the heavy groups (transactions, calls) spread over all of them. */
export function takeStoryPart<T>(stories: T[], part: number, parts: number) {
  return stories.filter((_, index) => index % parts === part);
}

/**
 * What is measured has to be set in its fonts first: Firefox can still be loading a link's when the popup has stopped,
 * and the box then moves under a press already measured. Each face is asked rather than `document.fonts.status`, which
 * WebKit leaves at "loading" for good once one of them has failed.
 */
export async function fontsLoaded(page: Page) {
  await page.evaluate(() => {
    // Force layout before polling so fonts used by the page have started loading.
    document.body.getBoundingClientRect();
  });
  await page.waitForFunction(() => [...document.fonts].every((face) => face.status !== 'loading'));
}

export function nextFrames(page: Page) {
  return page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

export function popupSettled(page: Page, selector = '.popup') {
  return page.waitForFunction((selector) => {
    const popup = document.querySelector(selector);
    return !!popup && popup.getAnimations({subtree: true}).every((animation) => animation.playState !== 'running');
  }, selector);
}

/**
 * `a11y` turns the keyboard and screen-reader layer on (`?a11y=1`) — every accessibility and
 * focus suite asks for it, since it is off by default.
 */
/**
 * The wallet's card and gems drawn flat, without WebGL: the software one here takes a third of a second a frame. Before
 * the page loads.
 */
export async function withoutWebGL(page: Page) {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(this: HTMLCanvasElement, type: string, ...args: any[]) {
      return /webgl/.test(type) ? null : getContext.call(this, type, ...args);
    } as typeof getContext;
  });
}

export async function waitForPopupSandbox(page: Page, keepPanel: boolean, timeout: number) {
  await page.waitForFunction(() => !!window.popupSandbox, null, {timeout});
  await page.evaluate(() => window.popupSandbox.ready());
  // The panel is a third of the window wide and popups are centred under it, so anything that measures or photographs a popup sees the panel instead.
  if(!keepPanel) await page.evaluate(() => window.popupSandbox.hide());
}

export async function preparePopupSandbox(page: Page, keepPanel = true, {a11y = false, timeout = 30_000, baseURL = ''}: {a11y?: boolean, timeout?: number, baseURL?: string} = {}) {
  await page.goto(baseURL + (a11y ? '/?popups=1&a11y=1' : '/?popups=1'));
  await waitForPopupSandbox(page, keepPanel, timeout);
  if(!keepPanel) await page.waitForTimeout(300);
}

/**
 * Opens one story and returns the message it threw with, or null.
 *
 * Deliberately not `page.evaluate(async ...)`: Chromium's inspector holds the returned promise with a WEAK handle, and
 * opening a popup allocates enough for a GC to land inside that window, so the protocol answers `-32000 Promise was
 * collected` (rewritten by Playwright into a misleading "Execution context was destroyed") although the story opened.
 * So the work starts from a synchronous evaluate that parks the outcome on the page, polled with short synchronous
 * evaluates that never leave a pending promise with the debugger.
 */
export async function openStory(page: Page, id: string): Promise<string | null> {
  await page.evaluate((storyId) => {
    window.popupSandboxOutcome = undefined;
    window.popupSandbox.open(storyId).then(
      () => {window.popupSandboxOutcome = {error: null};},
      (err) => {window.popupSandboxOutcome = {error: (err as Error)?.message || String(err)};}
    );
  }, id);

  return waitForPageOutcome(page);
}

export async function openStarsReceipt(page: Page, id: string, timeout?: number) {
  expect(await openStory(page, id)).toBeNull();
  const popup = page.locator('.popup-stars-pay.active');
  await expect(popup).toBeVisible({timeout});
  return popup;
}

export function setServerTimeOffset(page: Page, offset: number) {
  return page.evaluate(async(offset) => {
    const {default: rootScope} = await window.e2eImport('/src/lib/rootScope.ts');
    rootScope.dispatchEventSingle('server_time_offset', offset);
  }, offset);
}

/** The message the work a synchronous evaluate started threw with, or null, once it parked its outcome in `window.popupSandboxOutcome`. */
export async function waitForPageOutcome(page: Page, timeout = OPEN_TIMEOUT): Promise<string | null> {
  const deadline = Date.now() + timeout;
  for(;;) {
    const outcome = await page.evaluate(() => window.popupSandboxOutcome);
    if(outcome) return outcome.error;
    if(Date.now() > deadline) return `did not settle within ${timeout}ms`;
    await page.waitForTimeout(20);
  }
}

export function countPaintedPixels(canvas: Locator) {
  return canvas.evaluate((canvas: HTMLCanvasElement) => {
    const {data} = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let painted = 0;
    for(let i = 3; i < data.length; i += 4) if(data[i]) ++painted;
    return painted;
  });
}

/**
 * Closes whatever a story opened and waits until it is gone; false when a popup is still in the DOM after `timeout`.
 * A closed popup leaves the DOM in the same 250ms hide timeout that fires `closeAfterTimeout`, so once it is gone its
 * teardown has run. A surface (the sign-in cards, the in-app browser) gives no such signal and keeps 400ms.
 * `leaveHiding`: done as soon as no popup is active, for a caller that goes on to measure the next popup.
 * `popupsIn`: the window the popups stand in, when the client is not in the page's own (a Document PiP window).
 */
export async function closeStory(page: Page, story: Pick<Story, 'surface'>, {timeout = 10_000, leaveHiding = false, popupsIn = page} = {}) {
  await page.evaluate(() => window.popupSandbox.closePopups());
  if(story.surface) {
    await page.waitForTimeout(400);
    return true;
  }

  const deadline = Date.now() + timeout;
  while(await popupsIn.evaluate((selector) => !!document.querySelector(selector), leaveHiding ? '.popup.active' : '.popup')) {
    if(Date.now() > deadline) return false;
    await page.waitForTimeout(20);
  }

  // A popup closed from a script rejects its caller's promise in the task that removes it, and the page reports the
  // unhandled rejection a task later: let that report arrive here, not in the window of whatever the caller checks next.
  if(!leaveHiding) await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 10)));
  return true;
}

export async function openNewMediaPopup(page: Page, id: string) {
  expect(await openStory(page, id)).toBeNull();
  const popup = page.locator('.popup-new-media.active');
  await expect(popup).toBeVisible();
  await popupSettled(page, '.popup-new-media.active');
  return popup;
}

export async function openNewMediaStory(page: Page, id: string, {a11y = false}: {a11y?: boolean} = {}) {
  await preparePopupSandbox(page, false, {a11y});
  return openNewMediaPopup(page, id);
}

/** A picture put into the open attachment popup */
export function addPicture(page: Page, width: number, height: number, name: string) {
  return page.evaluate(async([width, height, name]) => {
    const [{getCurrentNewMediaPopup}, {makeSandboxPicture}] = await Promise.all([
      window.e2eImport('/src/components/popups/newMedia.tsx'),
      window.e2eImport('/src/components/popupSandbox/stories/misc.ts')
    ]);
    getCurrentNewMediaPopup().addFiles([await makeSandboxPicture(width, height, name)]);
  }, [width, height, name] as const);
}

/**
 * Sends what the attach popup holds - by Enter, or as `press` does - and tells of the `sendGrouped` calls it made, `count`
 * of them, what each sends
 */
export async function sendGrouped(page: Page, count: number, press: () => Promise<unknown> = () => page.keyboard.press('Enter')): Promise<SentGroup[]> {
  await page.evaluate(() => window.popupSandbox.calls().splice(0));
  await press();
  return getSentGroups(page, count);
}

// from the working directory: scripts/ui-check.mjs loads this file as a module, which has no __dirname
export const ANIMATION_GIF_PATH = resolve('src/tests/fixtures/ephemeralBot/media/animation.gif');

export async function putBehindPrice(page: Page, popup: Locator) {
  await popup.locator('.btn-menu-toggle').click();
  await page.locator('.btn-menu.active .btn-menu-item').filter({hasText: 'Make this content paid'}).click();
  const makePaid = page.locator('.popup-make-paid.active');
  await makePaid.locator('.input-field-input').fill('25');
  await makePaid.getByRole('button', {name: 'Make This Media Paid'}).click();
  await expect(makePaid).toHaveCount(0);
  await expect(popup.locator('.extended-media-buy')).toHaveCount(1);
}

export type TouchPoint = {x: number, y: number, id?: number};

export async function createTouchDispatcher(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  return (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', points: TouchPoint[] = []) => {
    return cdp.send('Input.dispatchTouchEvent', {type, touchPoints: points});
  };
}

export async function openMediaEditor(page: Page, story = 'newMedia') {
  await preparePopupSandbox(page, true, {a11y: true});
  expect(await openStory(page, story)).toBeNull();
  const actions = page.getByRole('button', {name: 'Media actions', exact: true});
  await expect(actions).toBeEnabled();
  await actions.press('Enter');
  await page.getByRole('menuitem', {name: 'Edit', exact: true}).press('Enter');
  const editor = page.getByRole('dialog', {name: 'Edit', exact: true});
  await expect(editor).toBeVisible({timeout: 30_000});
  await expect(editor).toHaveAttribute('aria-busy', 'false', {timeout: 30_000});
  return editor;
}

export type SentGroup = {
  stars: number,
  files: {name: string, size: number, type: string, isMedia: boolean, spoiler: boolean, width: number, height: number}[]
};

/**
 * The `appMessagesManager.sendGrouped` calls made since the sandbox's calls were last cleared, once there are `count`
 * of them (without it, those made so far): what each sends, read in the page, since a File comes out of it as `{}`
 */
export async function getSentGroups(page: Page, count?: number): Promise<SentGroup[]> {
  const getCalls = () => page.evaluate(() => window.popupSandbox.calls()
  .filter(({manager, method}) => manager === 'appMessagesManager' && method === 'sendGrouped')
  .map(({args: [options]}: {args: any[]}): SentGroup => ({
    stars: options.stars,
    files: options.sendFileDetails.map((details: any) => ({
      name: details.file?.name,
      size: details.file?.size,
      type: details.file?.type,
      isMedia: 'isMedia' in details ? details.isMedia : options.isMedia,
      spoiler: !!details.spoiler,
      width: details.width,
      height: details.height
    }))
  })));
  if(count !== undefined) {
    await expect.poll(async() => (await getCalls()).length).toBe(count);
  }

  return getCalls();
}

export function parseColor(value: string) {
  const srgb = value.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/);
  if(srgb) return [+srgb[1], +srgb[2], +srgb[3], srgb[4] === undefined ? 1 : +srgb[4]];
  const rgb = value.match(/rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/);
  if(!rgb) throw new Error(`Unsupported color: ${value}`);
  return [+rgb[1] / 255, +rgb[2] / 255, +rgb[3] / 255, rgb[4] === undefined ? 1 : +rgb[4]];
}

export function turnAnimationsOff(page: Page) {
  return page.evaluate(async() => {
    (window as any).liteMode.isAvailable = () => false;
    const {default: applyAnimationLevelClasses} = await window.e2eImport('/src/helpers/dom/applyAnimationLevelClasses.ts');
    applyAnimationLevelClasses(0);
  });
}

// something of the page that goes full screen on a click (a frame, a block of the page) or on the key F, for when a popup is over everything
export async function addFullScreenTarget(page: Page, kind: 'frame' | 'block') {
  await page.evaluate((kind) => {
    const target = document.createElement(kind === 'frame' ? 'iframe' : 'div');
    if(target instanceof HTMLIFrameElement) {
      target.allowFullscreen = true;
      target.srcdoc = '<p>A page of its own</p>';
    } else {
      target.textContent = 'A block of the page';
    }

    const button = document.createElement('button');
    button.id = 'go-full-screen';
    button.textContent = 'Full screen';
    button.style.cssText = 'position: fixed; top: 0; left: 0; z-index: 100000';
    button.onclick = () => target.requestFullscreen();
    window.addEventListener('keydown', (e) => e.key === 'f' && target.requestFullscreen(), true);

    window.fullScreenTarget = target;
    window.fullScreenEntries = [];
    document.addEventListener('fullscreenchange', () => {
      window.fullScreenEntries.push(document.fullscreenElement?.tagName ?? 'none');
    });
    document.body.append(target, button);
  }, kind);
}

export async function goFullScreen(page: Page) {
  await page.click('#go-full-screen');
  await page.waitForFunction(() => document.fullscreenElement === window.fullScreenTarget);
}

export async function widenGroupCall(page: Page) {
  const {x, y, width, height} = (await page.locator('.popup-group-call > .movable-element-resize-handler-side-e').boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 320, y + height / 2, {steps: 8});
  await page.mouse.up();
  await expect(page.locator('.group-call')).toHaveClass(/is-big-layout/);
}
