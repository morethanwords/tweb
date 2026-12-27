// The test runners' side of the machine-wide queue for heavy test runs (how it works and why: scripts/test-queue.sh).
import type {FullConfig} from '@playwright/test';
import {execFileSync, spawn, type ChildProcess} from 'child_process';
import {existsSync} from 'fs';
import os from 'os';
import path from 'path';
import pause from '../src/helpers/schedulers/pause';

export type DeferredWebServer = {
  args: string[],
  url: string,
  env?: Record<string, string>,
  reuseExistingServer?: boolean,
  timeout?: number,
  // Estimated server RAM (MiB) reserved in test-queue backfill before the deferred server starts.
  memoryMb?: number
};

const DEFAULT_SERVER_TIMEOUT = 120_000;

// Playwright has no limit of its own: a locator that matches nothing would wait out the whole test
export const ACTION_TIMEOUT = 30_000;

// A suite runs for minutes in the background, so what somebody waits for (a look at a page, a type check) goes ahead of it.
// No lower than this: at 10, beside a suite of a checkout from before this priority, a page took 35-57 s to open (15 s at 0,
// 22 s at 5), and a test gives it 30 s.
const HEAVY_RUN_NICENESS = 5;

export function viteServer(
  configFile: string,
  extraArgs: string[],
  options: Omit<DeferredWebServer, 'args'>
): DeferredWebServer {
  return {
    args: ['scripts/run-with-parent.mjs', 'node_modules/vite/bin/vite.js', '--config', configFile, ...extraArgs],
    ...options
  };
}

const SCRIPT = path.resolve('scripts/test-queue.sh');

type ArgSpec = {
  values: Set<string>,
  variadic?: Set<string>,
  optional?: Map<string, Set<string>>,
  // an unknown --flag takes the next argument unless it looks like a path (vitest has too many to list)
  guess?: boolean
};

const PLAYWRIGHT_WORKER_FLAGS = ['-j', '--workers'];
const PLAYWRIGHT_ARGS: ArgSpec = {
  values: new Set([
    '-c', '--config', '-g', '--grep', '-G', '--grep-invert', ...PLAYWRIGHT_WORKER_FLAGS, '--reporter', '--retries',
    '--timeout', '--global-timeout', '--repeat-each', '--shard', '--output', '--max-failures', '--trace',
    '--browser', '--tsconfig', '--test-list', '--test-list-invert', '--ui-host', '--ui-port',
    '--update-source-method', '--last-failed-file', '--run-agents'
  ]),
  variadic: new Set(['--project']),
  optional: new Map(['-u', '--update-snapshots'].map((flag) => [flag, new Set(['all', 'changed', 'missing', 'none'])]))
};
const PLAYWRIGHT_NARROWING_FLAGS = ['-g', '--grep', '-G', '--grep-invert', '--last-failed', '--only-changed', '--test-list', '--test-list-invert'];
const PLAYWRIGHT_UI_FLAGS = ['--ui', '--ui-host', '--ui-port'];
const VITEST_ARGS: ArgSpec = {
  values: new Set([
    '-c', '--config', '-r', '--root', '--dir', '--reporter', '--outputFile', '--pool', '--maxWorkers',
    '--project', '--shard', '--environment', '-t', '--testNamePattern', '--exclude', '--retry', '--bail',
    '--mode', '--testTimeout', '--hookTimeout', '--teardownTimeout'
  ]),
  guess: true
};
const VITEST_COMMANDS = new Set(['run', 'watch', 'dev', 'bench']);

let budgetCache: number;
function budget() {
  if(budgetCache === undefined) {
    let out = '';
    try {
      out = execFileSync('bash', [SCRIPT, 'limits'], {stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8'});
    } catch{}
    budgetCache = parseInt(out, 10) || 0;
  }
  return budgetCache;
}

function enabled() {
  return !process.env.CI && process.env.TWEB_TEST_QUEUE !== '0' && existsSync(SCRIPT) && budget() > 0;
}

function parseArgs(args: string[], spec: ArgSpec) {
  const filters: string[] = [], flags = new Set<string>();
  for(let i = 0; i < args.length; ++i) {
    const arg = args[i];
    if(arg === '--') {
      // Playwright and Vitest take nothing after a bare `--` as a filter or an option of their own
      break;
    }
    if(!arg.startsWith('-')) {
      filters.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    let flag = eq === -1 ? arg : arg.slice(0, eq);
    // a cluster of short flags (-xj4): commander reads them one by one until one takes a value, the rest being it
    let attached = false;
    if(!flag.startsWith('--') && flag.length > 2) {
      const cluster = flag;
      flag = '';
      for(let c = 1; c < cluster.length; ++c) {
        const short = '-' + cluster[c];
        if(spec.values.has(short) || spec.optional?.has(short)) {
          flag = short;
          attached = c < cluster.length - 1;
          break;
        }
        flags.add(short);
      }
      if(!flag) continue;
    }
    flags.add(flag);
    if(eq !== -1 || attached) continue;
    const next = args[i + 1];
    if(spec.variadic?.has(flag)) {
      while(i + 1 < args.length && !args[i + 1].startsWith('-')) ++i;
    } else if(spec.values.has(flag) || (next !== undefined && spec.optional?.get(flag)?.has(next))) {
      ++i;
    } else if(spec.guess && flag.startsWith('--') && next !== undefined && !next.startsWith('-') && !next.includes('/')) {
      ++i;
    }
  }
  return {filters, flags};
}

// `playwright test` itself, not its UI, watch or test-server modes: those run globalSetup again and again
export function playwrightTestRun() {
  return process.argv[2] === 'test' && !process.env.PWTEST_WATCH &&
    !process.argv.some((arg) => PLAYWRIGHT_UI_FLAGS.some((flag) => arg === flag || arg.startsWith(flag + '=')));
}

function toCount(workers: number | string) {
  if(typeof workers === 'string' && workers.endsWith('%')) {
    return Math.max(1, Math.floor(os.cpus().length * parseInt(workers, 10) / 100));
  }
  return Math.max(1, Number(workers) || 1);
}

// Waits for `need` workers and returns how many the run got — or nothing, when it runs without the queue. A run of
// few enough workers may start beside the budget while the machine is idle, unless `mayBackfill` is false; a
// `partial` one starts on the workers free, fewer than `need` if it has to.
function take(label: string, need: number, mayBackfill = true, partial = false, extraMemMb = 0) {
  // Taken once per process tree: a second ticket of a run that already holds its workers would wait for them
  // forever.
  if(process.env.TWEB_TEST_QUEUE_HELD) return;
  // pids repeat across the sandboxes' pid namespaces
  const id = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const env = {
    ...process.env,
    ...(!mayBackfill && {TWEB_TEST_QUEUE_BACKFILL: '0'}),
    ...(extraMemMb > 0 && {TWEB_TEST_QUEUE_EXTRA_MEM: String(extraMemMb)}),
    TWEB_TEST_QUEUE_PARTIAL: partial ? '1' : ''
  };
  const holder = spawn('bash', [SCRIPT, 'hold', id, String(process.pid), String(need), label], {detached: true, stdio: 'ignore', env});
  holder.on('error', () => {}); // the wait below gives up on a holder that never came up
  holder.unref();
  try {
    const out = execFileSync('bash', [SCRIPT, 'wait', id, String(process.pid)], {stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', env});
    process.env.TWEB_TEST_QUEUE_HELD = id;
    try {
      // what the run starts from here on (its workers, browsers and servers) takes it over
      os.setPriority(Math.max(os.getPriority(), HEAVY_RUN_NICENESS));
    } catch{}

    return Number(out.trim()) || undefined;
  } catch(err) {
    // The ticket goes with its holder (detached, so its own process group): left waiting at the head of the
    // queue, it would hold up every run behind it.
    try {
      if(holder.pid) process.kill(-holder.pid);
    } catch{}
    // Ctrl-C or a kill that reached the wait is meant for the whole run
    const signal = (err as {signal?: string}).signal;
    if(signal) throw new Error(`[test-queue] stopped by ${signal} while waiting for its turn`);
    console.warn(`[test-queue] running without the queue: ${String((err as Error).message).split('\n')[0]}`);
  }
}

export function playwrightWorkers(workers: number | string): number | string {
  if(process.env.TEST_WORKER_INDEX !== undefined || !playwrightTestRun() || !enabled()) return workers;
  return Math.min(toCount(workers), budget());
}

// narrowed to some files or tests, with no worker count of its own
export function parsePlaywrightArgs(args: string[]) {
  return parseArgs(args, PLAYWRIGHT_ARGS);
}

export function isPartialPlaywrightRun(args: string[]) {
  const {filters, flags} = parsePlaywrightArgs(args);
  return !PLAYWRIGHT_WORKER_FLAGS.some((flag) => flags.has(flag)) &&
    (filters.length > 0 || PLAYWRIGHT_NARROWING_FLAGS.some((flag) => flags.has(flag)));
}

async function probeUrl(url: string): Promise<'ready' | 'occupied' | 'down'> {
  try {
    const res = await fetch(url, {signal: AbortSignal.timeout(2000)});
    return res.status >= 200 && res.status < 400 ? 'ready' : 'occupied';
  } catch{
    return 'down';
  }
}

function terminateAlive(children: ChildProcess[]) {
  const alive = children.filter((child) => child.exitCode === null && child.signalCode === null);
  for(const child of alive) {
    try {
      child.kill('SIGTERM');
    } catch{}
  }
  return alive;
}

async function stopChildren(children: ChildProcess[]) {
  const alive = terminateAlive(children);
  if(!alive.length) return;
  const deadline = Date.now() + 3000;
  while(Date.now() < deadline && alive.some((child) => child.exitCode === null && child.signalCode === null)) {
    await pause(100);
  }
  for(const child of alive) {
    if(child.exitCode === null && child.signalCode === null) {
      try {
        child.kill('SIGKILL');
      } catch{}
    }
  }
}

// Started here rather than via Playwright's `webServer` so runs waiting in test-queue do not hold
// gigabytes of idle Vite bundle servers for minutes before their turn arrives.
export async function startDeferredWebServers(servers: DeferredWebServer[], cwd = process.cwd()) {
  if(!servers?.length) return;
  const children: ChildProcess[] = [];
  const onExit = () => {
    terminateAlive(children);
  };
  const stopAll = () => {
    process.off('exit', onExit);
    return stopChildren(children);
  };
  process.once('exit', onExit);

  try {
    // Preflight every server before spawning any so one occupied port never races another spawn.
    const toStart: DeferredWebServer[] = [];
    await Promise.all(servers.map(async(server) => {
      const status = await probeUrl(server.url);
      if(status === 'ready' && server.reuseExistingServer) return;
      if(status !== 'down') {
        throw new Error(`${server.url} is already in use; stop the existing server or set reuseExistingServer`);
      }
      toStart.push(server);
    }));

    await Promise.all(toStart.map(async(server) => {
      const timeout = server.timeout ?? DEFAULT_SERVER_TIMEOUT;
      const child = spawn(process.execPath, server.args, {
        cwd,
        env: {...process.env, TWEB_PARENT_PID: String(process.pid), ...server.env},
        stdio: ['ignore', 'pipe', 'pipe']
      });
      children.push(child);
      let spawnError: Error | undefined;
      child.once('error', (err) => {
        spawnError = err;
      });
      let stderrTail = '';
      let ready = false;
      const append = (chunk: Buffer) => {
        if(!ready) stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000);
      };
      child.stdout?.on('data', append);
      child.stderr?.on('data', (chunk: Buffer) => {
        append(chunk);
        if(ready) process.stderr.write(chunk);
      });

      const deadline = Date.now() + timeout;
      while(Date.now() < deadline) {
        if(spawnError) {
          throw new Error(`deferred webServer failed to start for ${server.url}: ${spawnError.message}`);
        }
        if(child.exitCode !== null || child.signalCode !== null) {
          throw new Error(`deferred webServer exited early (${child.exitCode ?? child.signalCode}) for ${server.url}:\n${stderrTail.trim()}`);
        }
        if(await probeUrl(server.url) === 'ready') {
          ready = true;
          return;
        }
        await pause(250);
      }
      throw new Error(`deferred webServer timed out after ${timeout}ms waiting for ${server.url}:\n${stderrTail.trim()}`);
    }));
  } catch(err) {
    await stopAll();
    throw err;
  }

  return stopAll;
}

export default async function waitForTestQueue(config: FullConfig) {
  const servers = (config.metadata as {deferredWebServers?: DeferredWebServer[]} | undefined)?.deferredWebServers;
  const extraMemMb = (servers ?? []).reduce((sum, server) => sum + (server.memoryMb ?? 0), 0);
  let queueTeardown: (() => void) | undefined;
  if(playwrightTestRun() && enabled()) {
    const label = path.basename(config.configFile || 'playwright.config.ts').replace(/^playwright\.|\.?config\.[cm]?[jt]s$/g, '') || 'e2e';
    const partial = isPartialPlaywrightRun(process.argv.slice(3));
    // all the workers it runs — as many slots as Playwright makes of a fraction: the queue cuts them to the budget,
    // and tells a small run by them
    const granted = take(label, Math.ceil(config.workers), true, partial, extraMemMb);
    if(granted) {
      // the dispatcher reads them only once the tests are loaded, after globalSetup
      if(partial) config.workers = granted;
      if(process.env.TWEB_TEST_QUEUE_HELD) {
        queueTeardown = giveBackUnused(config, process.env.TWEB_TEST_QUEUE_HELD);
      }
    }
  }

  const serverCwd = config.configFile ? path.dirname(config.configFile) : process.cwd();
  let serversTeardown: (() => Promise<void>) | undefined;
  try {
    serversTeardown = servers?.length ? await startDeferredWebServers(servers, serverCwd) : undefined;
  } catch(err) {
    queueTeardown?.();
    throw err;
  }
  if(!queueTeardown && !serversTeardown) return;
  return async() => {
    try {
      await serversTeardown?.();
    } finally {
      queueTeardown?.();
    }
  };
}

function shrinkTicket(id: string, workers: number) {
  try {
    execFileSync('bash', [SCRIPT, 'shrink', id, String(workers)], {stdio: 'ignore'});
  } catch{}
}

// Playwright learns how many workers it will schedule — no more than the test groups it can split the selected tests
// into — only after globalSetup, when it loads the tests, and writes it here before the first worker starts. A run
// that throws while loading (no test matched) never writes it: the teardown returned here gives everything back then.
export function giveBackUnused(config: FullConfig, id: string) {
  let actual: number;
  Object.defineProperty(config.metadata, 'actualWorkers', {
    configurable: true,
    enumerable: true,
    get: () => actual,
    set: (workers: number) => {
      actual = workers;
      if(!(workers >= 0)) return;
      // Playwright rounds a fractional count up when it starts the workers
      shrinkTicket(id, Math.ceil(workers));
    }
  });
  return () => {
    if(actual === undefined) shrinkTicket(id, 0);
  };
}

export function vitestWorkers(): number | undefined {
  if(!process.env.VITEST || process.env.VITEST_POOL_ID || !enabled()) return;
  const {filters, flags} = parseArgs(process.argv.slice(2), VITEST_ARGS);
  const command = VITEST_COMMANDS.has(filters[0]) ? filters.shift() : undefined;
  const watch = flags.has('--run') ? false :
    flags.has('--watch') || flags.has('-w') || command === 'watch' || command === 'dev' || (command !== 'run' && !!process.stdin.isTTY);
  if(watch || command === 'bench' || filters.length || flags.has('-t') || flags.has('--testNamePattern') || flags.has('--changed')) return;
  // A full run, so never one to go beside the budget, whatever --maxWorkers or VITEST_MAX_WORKERS make of its
  // workers past the config's.
  return take('vitest', budget(), false);
}
