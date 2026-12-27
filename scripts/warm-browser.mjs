// The browser scripts/ui-check.mjs leaves open between its runs, one per checkout: the page in it has the app loaded
// already. The run that finds none starts one, a process of this file, which goes away after IDLE_QUIT without a run.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {chromium} from '@playwright/test';
import {tryAcquireDirLock} from './lock-utils.mjs';

const {default: withTimeout} = await import('../src/helpers/schedulers/withTimeout.ts');
const {default: writeAtomic} = await import('../src/tests/helpers/writeAtomic.ts');

const IDLE_QUIT = 15 * 60_000;
const IDLE_CHECK = 30_000;
const START_TIMEOUT = 20_000;
const CONNECT_TIMEOUT = 10_000;

const endpointFile = (dir) => path.join(dir, 'endpoint');
const takeTurn = (dir) => tryAcquireDirLock(path.join(dir, 'lock'));

const readEndpoint = (dir) => {
  try {
    return fs.readFileSync(endpointFile(dir), 'utf8');
  } catch{}
};

async function connect(dir) {
  const endpoint = readEndpoint(dir);
  if(!endpoint) return;
  try {
    const browser = await chromium.connectOverCDP(endpoint, {timeout: CONNECT_TIMEOUT, isLocal: true});
    const [page, ...opened] = browser.contexts()[0].pages();
    // a tab a story opened may be taken for the sandbox; a page left busy for good answers nothing, and would hold every run after it
    if(!opened.length && await withTimeout(page.evaluate(() => true), CONNECT_TIMEOUT)) {
      fs.utimesSync(endpointFile(dir), new Date(), new Date());
      return browser;
    }
  } catch{}
  await closeWarmBrowser(dir);
}

const forget = (dir) => fs.rmSync(endpointFile(dir), {force: true});

/** Closes the browser at once, whatever is open in it */
export async function closeWarmBrowser(dir) {
  const endpoint = readEndpoint(dir);
  if(!endpoint) return;
  forget(dir);
  // not through Playwright, which waits for every page to answer, one busy for good too
  const socket = new WebSocket(endpoint);
  socket.onopen = () => socket.send(JSON.stringify({id: 1, method: 'Browser.close'}));
  await withTimeout(new Promise((resolve) => socket.onclose = resolve), CONNECT_TIMEOUT);
}

async function start(dir, args) {
  forget(dir);
  // of the browsers that were killed
  for(const name of fs.readdirSync(dir)) {
    if(name.startsWith('profile-')) fs.rm(path.join(dir, name), {recursive: true, force: true}, () => {});
  }

  spawn(process.execPath, [import.meta.filename, dir, ...args], {detached: true, stdio: 'ignore'}).unref();
  for(const deadline = Date.now() + START_TIMEOUT; Date.now() < deadline && !readEndpoint(dir);) await wait(50);
  return connect(dir);
}

/** The browser, given back with `release` and not to be used again after `discard`; nothing while another run has it, or when it does not start */
export async function takeWarmBrowser(dir, args) {
  fs.mkdirSync(dir, {recursive: true});
  const release = takeTurn(dir);
  if(!release) return;
  const browser = await connect(dir) ?? await start(dir, args);
  if(browser) return {browser, release, discard: () => forget(dir)};
  release();
}

async function keep(dir, args) {
  const profile = fs.mkdtempSync(path.join(dir, 'profile-'));
  // nothing emulated from here: it would go against what the run that connects sets
  const context = await chromium.launchPersistentContext(profile, {
    viewport: null,
    colorScheme: null,
    reducedMotion: null,
    forcedColors: null,
    args: [...args, '--remote-debugging-port=0']
  });
  // once: closing tells of itself before the browser has written its last into the profile
  let quitting;
  const quit = () => quitting ??= (async() => {
    await context.close().catch(() => {});
    fs.rmSync(profile, {recursive: true, force: true});
    process.exit();
  })();

  const [port, address] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n');
  const endpoint = `ws://127.0.0.1:${port}${address}`;
  writeAtomic(endpointFile(dir), endpoint);
  context.on('close', quit);
  setInterval(() => {
    // discarded, or another browser has taken the place of this one
    if(readEndpoint(dir) !== endpoint) return quit();
    if(Date.now() - fs.statSync(endpointFile(dir)).mtimeMs < IDLE_QUIT) return;
    const release = takeTurn(dir);
    if(!release) return;
    process.on('exit', release);
    forget(dir);
    quit();
  }, IDLE_CHECK);
}

if(process.argv[1] === import.meta.filename) await keep(process.argv[2], process.argv.slice(3));
