// A look at the interface with no browser script to write: opens a popup sandbox story (docs/agents/sandboxes.md) on
// this checkout's own preview, does the steps it is given and photographs every view, all on one sheet.
//
//   node scripts/ui-check.mjs <story> [<steps file> | -] [--views ltr,rtl,narrow,night] [--out <dir>] [--label <words>]
//   node scripts/ui-check.mjs --app [<steps file> | -] [--offline] [--id <preview id>]
//
//   node scripts/ui-check.mjs newMedia - --views ltr,rtl <<'EOF'
//   await click(popup().locator('.btn-menu-toggle'));
//   await shot('menu');
//   await click('Hide with spoiler');
//   await shot('spoiler');
//   EOF
//
// The steps are the body of an async function, run anew in every view on the story opened anew, with:
//   click(text | locator)  by the visible text or the accessible name, in the open menu, else the top popup, else the
//                          page. Presses the row or the button around the text (its ripple covers the text itself) and
//                          closes a toast first: a toast takes the next click to itself, wherever it lands.
//   toast()                the text of the toast on screen, '' when none comes
//   shot(name)             photographs the top popup, or the window when there is none or something lies over it; steps
//                          that take none get one at the end
//   popup()                the top popup, a Playwright locator
//   log(...), view, page   the output, the view's name, the Playwright page (its routes and addresses in full: the browser
//                          kept open has no base URL; what is set on its context stays for the next view)
//
// The browser stays open for the next run, with the sandbox loaded (scripts/warm-browser.mjs): a run is 1-2 s a view, and
// the one after an edit loads the page again. The app starts anew in every view, in 2-3 s, with what earlier runs left in
// localStorage. A run beside another in the same checkout, or on a --url, has a browser of its own.
//
// An action waits 5 s at most and the steps of a view 60 s: a wrong selector costs seconds. The first view that fails
// ends the run, told with the text on screen and a picture; the exit code is 1.
//
//   --app      the signed-in app instead of a story, on a preview of its own (`--id <checkout>-check`): a second client
//              on the key of a preview somebody has open logs both out. What the steps press is done for real.
//              Another account (TWEB_MASTER_SEED) takes an --id of its own.
//              The preview stays up for the next run: `start-preview.sh --stop --port <port>` when done with it.
//   --offline  the app started with no network. The first run signs in online and keeps the browser's profile.
//   --fresh    a browser of its own, in case the page kept something of an earlier run
//   --init     a script for the page to run before its own, e.g. a stand-in for `window.electronHelpers`
//   --url      a server already running, instead of this checkout's preview; for stories
//   --label    what the checkout works on, for a preview started here (start-preview.sh)
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {parseArgs, stripVTControlCharacters} from 'node:util';
import {chromium} from '@playwright/test';
import {acquireDirLock} from './lock-utils.mjs';
import {mainCheckout, readPreviews} from './preview-registry.mjs';
import {closeWarmBrowser, takeWarmBrowser} from './warm-browser.mjs';

// Node warns that package.json does not say what kind of module the helpers are
process.removeAllListeners('warning');
const {closeStory, fontsLoaded, nextFrames, openStory, preparePopupSandbox, waitForPopupSandbox} = await import('../e2e/popupSandbox.helpers.ts');
const {default: withTimeout} = await import('../src/helpers/schedulers/withTimeout.ts');

const ROOT = path.resolve(import.meta.dirname, '..');
const ACTION_TIMEOUT = 5_000;
const STEPS_TIMEOUT = 60_000;
const STORY_TIMEOUT = 10_000;
// the first page of a server just started waits for the app to be compiled
const BOOT_TIMEOUT = 120_000;
// how long the state an offline start reads takes to be fetched and written
const PROFILE_SETTLE = 15_000;
const NO_NETWORK = '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1';

const LTR = {dir: 'ltr', viewport: {width: 900, height: 860}, colorScheme: 'light'};
const VIEWS = {
  ltr: LTR,
  rtl: {...LTR, dir: 'rtl'},
  narrow: {...LTR, viewport: {width: 390, height: 760}},
  night: {...LTR, colorScheme: 'dark'}
};

const TOAST = '.toast.is-visible';
const PRESSABLE = 'xpath=ancestor-or-self::*[self::button or self::a or self::label or @role="button" or ' +
  'starts-with(@role, "menuitem") or @role="tab" or contains(concat(" ", normalize-space(@class), " "), " row ")][1]';

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const {values: options, positionals} = parseArgs({
  allowPositionals: true,
  options: {
    app: {type: 'boolean'},
    offline: {type: 'boolean'},
    fresh: {type: 'boolean'},
    views: {type: 'string'},
    out: {type: 'string'},
    init: {type: 'string'},
    id: {type: 'string'},
    label: {type: 'string'},
    url: {type: 'string'}
  }
});
const story = options.app ? undefined : positionals.shift();
const [stepsFile] = positionals;
if(!story && !options.app) fail('usage: node scripts/ui-check.mjs <story> | --app [<steps file> | -], see the head of the file');
// start-preview.sh hands back the preview of an id whatever the seed: the steps would be done on the other account
if(options.app && process.env.TWEB_MASTER_SEED && !options.id) fail('another account (TWEB_MASTER_SEED) takes an --id of its own');
if(options.app && options.url) fail('--app opens a preview of its own, not a --url: its key may be in use there');
if(options.offline && !options.app) fail('--offline goes with --app: a story never has a network');

const views = (options.views ?? (options.app ? 'ltr' : 'ltr,rtl,narrow')).split(',');
const unknownView = views.find((view) => !VIEWS[view]);
if(unknownView) fail(`no view "${unknownView}", there are: ${Object.keys(VIEWS).join(', ')}`);

const TOOLS = ['page', 'view', 'click', 'toast', 'shot', 'popup', 'log'];
const source = stepsFile ? fs.readFileSync(stepsFile === '-' ? 0 : stepsFile, 'utf8') : '';
const AsyncFunction = (async() => {}).constructor;
let steps;
try {
  steps = new AsyncFunction(...TOOLS, source);
} catch(error) {
  fail(`the steps do not parse: ${error.message}`);
}


const startedAt = Date.now();
const elapsed = () => ((Date.now() - startedAt) / 1000).toFixed(1) + ' s';

// the ending is known to start-preview.sh
const id = options.id ?? (options.app ? path.basename(ROOT) + '-check' : undefined);

async function getPreviewURL() {
  if(options.url) return options.url;
  const args = ['scripts/start-preview.sh', '--detach', ...(id ? ['--id', id] : []), ...(options.label ? ['--label', options.label] : [])];
  // the one start-preview.sh would hand out for these arguments
  const running = !options.label && !process.env.TWEB_MASTER_SEED && readPreviews().find(({REPO, ID, MODE, NO_WORKER, MASTER}) => (
    REPO === ROOT && ID === (id ?? path.basename(ROOT)) && MODE === 'hmr' && NO_WORKER === '0' && MASTER === path.join(mainCheckout, 'tmp/seed.json')
  ));
  const runningURL = running && `http://localhost:${running.PORT}`;
  // one still starting has nothing to answer with yet, and start-preview.sh waits for it
  if(running && await fetch(runningURL, {method: 'HEAD', signal: AbortSignal.timeout(ACTION_TIMEOUT)}).then(() => true, () => false)) {
    // it takes seconds to look through the processes; the run is not kept waiting for it to note who holds the preview
    spawn('bash', args, {cwd: ROOT, detached: true, stdio: 'ignore'}).unref();
    return runningURL;
  }

  const {stdout, stderr} = spawnSync('bash', args, {cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
  return /preview: (http:\S+)/.exec(stdout)?.[1] ?? fail(`no preview to open:\n${stdout}${stderr}`);
}

// two runs at once would be two clients on one key
const releaseAccount = options.app ?
  await acquireDirLock(path.join(ROOT, `tmp/ui-check-${id}.lock`), {label: 'another run on this account'}) :
  undefined;

function makeOutputDir() {
  if(options.out) {
    fs.mkdirSync(options.out, {recursive: true});
    return path.resolve(options.out);
  }

  // a new one each time: another session may be looking at the same story
  const dir = path.join(ROOT, 'tmp/ui-check');
  fs.mkdirSync(dir, {recursive: true});
  return fs.mkdtempSync(path.join(dir, (story ?? 'app').replace(/\W+/g, '-') + '-'));
}

const out = makeOutputDir();
const baseURL = new URL(await getPreviewURL()).origin;
console.log(`${baseURL} (${elapsed()})`);

const describeError = (error) => stripVTControlCharacters(String(error?.message ?? error))
.split('\n')
.filter((line, i, lines) => line.trim() && !/^Call log|- waiting for locator/.test(line) && lines.indexOf(line) === i)
.slice(0, 10)
.join('\n');

const waitForChats = (page) => page.waitForFunction(() => document.querySelector('.chatlist-chat'), null, {timeout: BOOT_TIMEOUT});

async function applyView(page, view) {
  const {viewport, colorScheme} = VIEWS[view];
  await page.setViewportSize(viewport);
  await page.emulateMedia({colorScheme});
}

async function openApp(page, view) {
  await applyView(page, view);
  await page.goto(`${baseURL}/?rtl=${VIEWS[view].dir === 'rtl' ? 1 : 0}`);
  try {
    await waitForChats(page);
  } catch(error) {
    // earlier steps may have left it so, locked with a passcode for one: the next run takes a new browser
    warm?.discard();
    throw error;
  }
}

const closeToast = (page) => page.evaluate((selector) => {
  const toast = document.querySelector(selector);
  if(toast) document.body.click();
  return toast?.textContent;
}, TOAST);

const getPopup = (page) => page.locator('.popup.active').last();

const limitTime = async(promise, ms, what) => {
  if(!await withTimeout(promise.then(() => true), ms)) throw new Error(`${what} took more than ${ms / 1000} s`);
};

// an edit, of another session in the same checkout too, makes the page load itself again under the run
let hasReloaded = false;
const isReloadError = (error) => /because of a navigation/.test(error?.message);

async function openSandbox(page, isRetry) {
  // what an earlier run left there
  const session = await page.context().newCDPSession(page);
  await session.send('Storage.clearDataForOrigin', {origin: baseURL, storageTypes: 'all'});
  await session.detach();
  try {
    await limitTime(preparePopupSandbox(page, false, {timeout: BOOT_TIMEOUT, baseURL}), BOOT_TIMEOUT, 'the sandbox');
    hasReloaded = false;
  } catch(error) {
    if(isRetry || !isReloadError(error)) throw error;
    await openSandbox(page, true);
  }
}

const isEditedSince = (time) => ['src', 'index.html'].some((name) => {
  const root = path.join(ROOT, name);
  const isNewer = (file) => fs.statSync(file, {throwIfNoEntry: false})?.mtimeMs > time;
  return isNewer(root) || (fs.statSync(root).isDirectory() && fs.readdirSync(root, {recursive: true}).some((file) => isNewer(path.join(root, file))));
});

async function isSandboxCurrent(page) {
  if(new URL(page.url()).origin !== baseURL) return false;
  try {
    const loadedAt = await page.evaluate(() => !window.isStoryLeft && performance.timeOrigin);
    if(!loadedAt || isEditedSince(loadedAt)) return false;
    // it loads itself again after an edit, with the panel shown
    await limitTime(waitForPopupSandbox(page, false, BOOT_TIMEOUT), BOOT_TIMEOUT, 'the sandbox');
    return true;
  } catch{
    return false;
  }
}

// the toasts' container is made once and stays
const countLayers = (page) => page.evaluate(() => document.querySelectorAll('body > :not(.toasts-container)').length);

/** Whether nothing is left of the story: a menu, an editor or a viewer the steps opened is not its own, and would lie over the next one */
async function closeEverything(sandbox) {
  const {page} = sandbox;
  await closeToast(page);
  await closeStory(page, sandbox);
  const layers = await countLayers(page);
  return layers === (sandbox.layers ??= layers);
}

async function prepareSandbox(page) {
  if(!await isSandboxCurrent(page)) await openSandbox(page);
  const found = await page.evaluate((id) => {
    const stories = window.popupSandbox.list();
    const words = id.toLowerCase().split(/\W+/);
    return {
      surface: stories.find((story) => story.id === id)?.surface,
      similar: stories.map((story) => story.id).filter((other) => words.some((word) => other.toLowerCase().includes(word)))
    };
  }, story);
  return {page, ...found};
}

async function openStoryInView(sandbox, view) {
  const {page, surface, similar} = sandbox;
  if(hasReloaded || !await closeEverything(sandbox)) await openSandbox(page);
  await applyView(page, view);
  // a popup takes the size of the window as it opens, and the app learns of a new one in a frame of its own
  await nextFrames(page);
  await page.evaluate((dir) => {
    // stays when the run is killed: what the steps have opened may be over the page then
    window.isStoryLeft = true;
    window.popupSandbox.setDirection(dir);
  }, VIEWS[view].dir);
  const error = await openStory(page, story);
  if(error) throw new Error(`${error}\nstories like it: ${similar.slice(0, 30).join(', ') || 'none'}`);
  await (surface ? page.locator(surface).last() : getPopup(page)).waitFor({timeout: STORY_TIMEOUT});
}

/** For the next run: the sandbox with nothing open in it, or no page at all when something may be left there */
async function leaveSandbox(sandbox) {
  if(!isOk || !sandbox || hasReloaded || !await closeEverything(sandbox)) return browser.contexts()[0].pages()[0]?.goto('about:blank');
  await sandbox.page.evaluate(() => window.isStoryLeft = false);
}

function createTools(page, view, shots) {
  const log = (...args) => console.log(`[${view}]`, ...args);
  const menu = () => page.locator('.btn-menu.active').last();
  const popup = () => getPopup(page);

  const settle = async() => {
    await fontsLoaded(page);
    await page.waitForFunction(() => document.getAnimations().every((animation) => (
      animation.playState !== 'running' || animation.effect.getComputedTiming().endTime === Infinity
    )), null, {timeout: 2_000}).catch(() => {});
  };

  // not under an editor or a viewer opened from it
  const isPopupOnTop = async() => await popup().count() > 0 && popup().evaluate((popup) => {
    const {left, top, width, height} = popup.querySelector('.popup-container').getBoundingClientRect();
    const element = document.elementsFromPoint(left + width / 2, top + height / 2).find((element) => !element.matches('.btn-menu-overlay'));
    return !!element?.closest('.popup, .btn-menu');
  });

  const getScope = async() => {
    if(await menu().count()) return menu();
    return await isPopupOnTop() ? popup() : page.locator('body');
  };

  const describeScreen = async() => (await (await getScope()).innerText()).replace(/\s*\n\s*/g, ' | ').slice(0, 600);

  const click = async(target) => {
    const closed = await closeToast(page);
    if(closed) log(`closed the toast "${closed}" before the click`);

    let locator = target;
    if(typeof(target) === 'string') {
      const scope = await getScope();
      locator = scope.getByText(target, {exact: true}).filter({visible: true}).locator(PRESSABLE)
      .or(scope.getByRole('button', {name: target, exact: true}));
    }

    try {
      await locator.click();
    } catch(error) {
      throw new Error(`click(${target}): ${error.message}`);
    }

    await settle();
  };

  const toast = async() => {
    await page.locator(TOAST).waitFor({timeout: 1_500}).catch(() => {});
    return page.evaluate((selector) => document.querySelector(selector)?.textContent ?? '', TOAST);
  };

  const shot = async(name) => {
    await settle();
    const file = path.join(out, `${view}-${shots.length + 1}-${name}.png`);
    let clip;
    if(await isPopupOnTop()) {
      const {width, height} = page.viewportSize();
      const boxes = [await popup().locator('> .popup-container').boundingBox(), await menu().count() && await menu().boundingBox()].filter(Boolean);
      const x = Math.max(0, Math.min(...boxes.map((box) => box.x)) - 16);
      const y = Math.max(0, Math.min(...boxes.map((box) => box.y)) - 16);
      clip = {
        x,
        y,
        width: Math.min(width, Math.max(...boxes.map((box) => box.x + box.width)) + 16) - x,
        height: Math.min(height, Math.max(...boxes.map((box) => box.y + box.height)) + 16) - y
      };
    }

    await page.screenshot({path: file, clip});
    shots.push({view, name, file});
  };

  return {page, view, click, toast, shot, popup, log, describeScreen};
}

function watchPage(page) {
  page.on('pageerror', (error) => console.log('page error:', error.message));
  page.on('domcontentloaded', () => hasReloaded = true);
  return page;
}

async function checkView(page, view, shots, sandbox, isRetry) {
  const tools = createTools(page, view, shots);
  const taken = shots.length;
  try {
    await (sandbox ? openStoryInView(sandbox, view) : openApp(page, view));
    tools.log(`open (${elapsed()})`);
    await limitTime(steps(...TOOLS.map((name) => tools[name])), STEPS_TIMEOUT, 'the steps');
    if(!shots.some((shot) => shot.view === view)) await tools.shot('end');
    // steps that only wait do not notice, and the pictures are of the sandbox's panel then
    if(sandbox && hasReloaded) throw new Error('the page has loaded itself again');
    return true;
  } catch(error) {
    if(sandbox && !isRetry && (hasReloaded || isReloadError(error))) {
      tools.log(`the page has loaded itself again after an edit, once more (${elapsed()})`);
      hasReloaded = true;
      shots.length = taken;
      return checkView(page, view, shots, sandbox, true);
    }

    tools.log(`FAILED (${elapsed()}): ${describeError(error)}`);
    // the steps may have left the page busy for good
    tools.log('on screen:', await withTimeout(tools.describeScreen().catch(() => {}), ACTION_TIMEOUT) ?? 'nothing to read');
    await withTimeout(tools.shot('failed').catch(() => {}), ACTION_TIMEOUT);
    return false;
  }
}

async function makeSheet(browser, shots) {
  const rows = views.map((view) => shots.filter((shot) => shot.view === view)).filter((row) => row.length);
  const html = rows.map((row) => `<div class="row">${row.map(({view, name, file}) => (
    `<figure><figcaption>${view} · ${name}</figcaption><img src="data:image/png;base64,${fs.readFileSync(file, 'base64')}"></figure>`
  )).join('')}</div>`).join('');
  const page = await browser.newPage({viewport: {width: 200, height: 200}});
  await page.setContent(`<style>
    body {margin: 0; padding: 8px; width: max-content; font: 14px sans-serif; background: #fff}
    .row {display: flex; gap: 12px; align-items: start; margin-bottom: 12px}
    figure {margin: 0} img {display: block; border: 1px solid #999}
  </style>${html}`);
  const sheet = path.join(out, 'sheet.png');
  await page.locator('body').screenshot({path: sheet});
  await page.close();
  return sheet;
}

const CONTEXT_OPTIONS = {baseURL, viewport: LTR.viewport, colorScheme: LTR.colorScheme};

// By the address too: another port is another origin, where the profile is signed in to nothing
const profile = path.join(ROOT, 'tmp/ui-check-profiles', `${id}-${new URL(baseURL).host.replace(':', '-')}`);

async function signInForOffline() {
  if(fs.existsSync(profile)) return;
  console.log('signing in online first, for the offline start');
  // under its name only once it is whole: a run stopped halfway leaves one with no chats in it
  const unfinished = profile + '.new';
  fs.rmSync(unfinished, {recursive: true, force: true});
  const context = await chromium.launchPersistentContext(unfinished, CONTEXT_OPTIONS);
  try {
    const page = context.pages()[0];
    await page.goto('/', {timeout: BOOT_TIMEOUT});
    await waitForChats(page);
    await page.waitForTimeout(PROFILE_SETTLE);
  } finally {
    await context.close();
  }

  fs.renameSync(unfinished, profile);
}

const shots = [];
let isOk = true;
// what a --url serves may change with no file of this checkout edited
const isWarm = !options.offline && !options.init && !options.fresh && !options.url;
const warmDir = path.join(ROOT, 'tmp/ui-check-browser' + (options.app ? '-' + id : ''));
const browserArgs = options.app ? [] : [NO_NETWORK];
// a run that was killed has left the app open there, and this one would be a second client on its key
if(options.app && !isWarm) await closeWarmBrowser(warmDir);
const warm = isWarm ? await takeWarmBrowser(warmDir, browserArgs) : undefined;
const browser = warm?.browser ?? await chromium.launch({args: browserArgs});
let sandbox, offlineContext;
try {
  if(options.offline) {
    await signInForOffline();
    offlineContext = await chromium.launchPersistentContext(profile, {...CONTEXT_OPTIONS, args: [NO_NETWORK]});
  }

  const context = offlineContext ?? (warm ? browser.contexts()[0] : await browser.newContext(CONTEXT_OPTIONS));
  context.setDefaultTimeout(ACTION_TIMEOUT);
  context.setDefaultNavigationTimeout(BOOT_TIMEOUT);
  if(options.init) await context.addInitScript({path: options.init});
  const [blankPage] = context.pages();
  if(!options.app) sandbox = await prepareSandbox(watchPage(blankPage ?? await context.newPage()));
  // the first view that fails ends the run: steps out of time may still be pressing things on the page
  for(const view of views) {
    isOk = await checkView(sandbox?.page ?? watchPage(await context.newPage()), view, shots, sandbox);
    // The app starts anew in every view, on a page of its own. Tabs the steps have opened go with it; the blank one keeps the browser open.
    if(options.app) await Promise.all(context.pages().map((page) => page !== blankPage && page.close()));
    if(!isOk) break;
  }

  if(shots.length) console.log('sheet:', await makeSheet(browser, shots));
} catch(error) {
  isOk = false;
  console.error(describeError(error));
}

await offlineContext?.close();

if(warm) await limitTime(leaveSandbox(sandbox), STORY_TIMEOUT, 'leaving the page').catch(warm.discard);
await browser.close();
warm?.release();
releaseAccount?.();
console.log(`${isOk ? 'done' : 'FAILED'} in ${elapsed()}`);
process.exit(isOk ? 0 : 1);
