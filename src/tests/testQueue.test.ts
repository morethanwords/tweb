// @vitest-environment node
import {ChildProcess, execFileSync, spawn} from 'child_process';
import {chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'fs';
import os from 'os';
import path from 'path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import pause from '@helpers/schedulers/pause';
import writeAtomic from '@/tests/helpers/writeAtomic';
import {giveBackUnused, isPartialPlaywrightRun} from '../../scripts/testQueue';

const SCRIPT = path.resolve(__dirname, '../../scripts/test-queue.sh');
const OLD_COMMIT = '038640c96';
// the last copy from before partial runs
const PRE_PARTIAL_COMMIT = '630190c9e';
const CPUS = 32;
// a second of the simulated machine, in real milliseconds: the script measures time by the CPU counters
const SECOND_MS = 20;
const GiB = 1024 ** 3;

// The environment of everything the tests run, without git's variables of a repository (GIT_DIR, …): a hook or a
// worktree's tooling may have them pointing at the real checkout, whose live queue an older script would find there.
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));

const canRun = (() => {
  try {
    execFileSync('flock', ['--version'], {stdio: 'ignore'});
    return process.platform === 'linux';
  } catch{
    return false;
  }
})();

function scriptAt(commit: string) {
  try {
    return execFileSync('git', ['show', `${commit}:scripts/test-queue.sh`], {cwd: path.dirname(SCRIPT), env: cleanEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']});
  } catch{
    return '';
  }
}
const oldScript = scriptAt(OLD_COMMIT);
const prePartialScript = scriptAt(PRE_PARTIAL_COMMIT);

let root: string, repo: string, queue: string, procDir: string, cgroupDir: string;
let processes: ChildProcess[];
let machine: {idle: number, iowait: number, memAvailableGiB: number, timer?: ReturnType<typeof setInterval>};
let nextId: number;

function writeProc() {
  writeAtomic(path.join(procDir, 'meminfo'), `MemTotal: ${100 * 1048576} kB\nMemFree: 1048576 kB\nMemAvailable: ${machine.memAvailableGiB * 1048576} kB\n`);
}
let ticks = {busy: 0, idle: 0, iowait: 0};
function advance() {
  ticks = {
    busy: ticks.busy + (CPUS - machine.idle - machine.iowait) * 100,
    idle: ticks.idle + machine.idle * 100,
    iowait: ticks.iowait + machine.iowait * 100
  };
  const cpus = Array.from({length: CPUS}, (_, i) => `cpu${i} 0 0 0 0 0 0 0 0 0 0\n`).join('');
  writeAtomic(path.join(procDir, 'stat'), `cpu  ${ticks.busy} 0 0 ${ticks.idle} ${ticks.iowait} 0 0 0 0 0\n${cpus}intr 0\n`);
}

function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...cleanEnv,
    TWEB_TEST_QUEUE_DIR: queue,
    TWEB_TEST_QUEUE_ROOT: path.join(root, 'machine'),
    TWEB_TEST_QUEUE_POLL: '0.05',
    TWEB_TEST_QUEUE_BUDGET: '24',
    TWEB_TEST_QUEUE_SLACK: '8',
    TWEB_TEST_QUEUE_NARROWED: '4',
    TWEB_TEST_QUEUE_BACKFILL: '2',
    TWEB_TEST_QUEUE_PRIORITY: '',
    ...extra
  };
}

function track<T extends ChildProcess>(child: T) {
  processes.push(child);
  child.on('error', () => {});
  return child;
}

function holdsLock(file: string) {
  try {
    execFileSync('flock', ['-n', file, 'true'], {stdio: 'ignore'});
    return false;
  } catch{
    return true;
  }
}

const now = () => Math.floor(Date.now() / 1000);

async function ticket(num: number, fields: Record<string, string | number>) {
  const file = path.join(queue, `t-${String(num).padStart(8, '0')}-other${num}`);
  writeFileSync(file, Object.entries(fields).map(([k, v]) => `${k}=${v}\n`).join(''));
  // detached: the lock is inherited by flock's command, so both go
  const holder = track(spawn('flock', [file, 'sleep', '600'], {stdio: 'ignore', detached: true}));
  while(!holdsLock(file)) await pause(10);
  return {file, end: () => process.kill(-holder.pid)};
}
const other = (need: number) => ({NEED: need, LABEL: 'other', CHECKOUT: 'other', SINCE: now() - 300});
const running = (need: number, extra: Record<string, string | number> = {}) =>
  ({...other(need), STATE: 'running', STARTED: now() - 300, ...extra});
const waiting = (need: number, extra: Record<string, string | number> = {}) =>
  ({...other(need), STATE: 'waiting', ...extra});

type JoinOptions = {script?: string, extraEnv?: Record<string, string>};

function ticketOf(id: string) {
  const name = readdirSync(queue).find((file) => file.endsWith(`-${id}`));
  return name ? readFileSync(path.join(queue, name), 'utf8') : '';
}

// a run's ticket, with nobody waiting on it
function hold(need: number, {script = SCRIPT, extraEnv = {}}: JoinOptions = {}) {
  const run = track(spawn('sleep', ['600'], {stdio: 'ignore'}));
  symlinkSync('self', path.join(procDir, String(run.pid)));
  const id = `run${++nextId}`;
  const runEnv = env(extraEnv);
  const holder = track(spawn('bash', [script, 'hold', id, String(run.pid), String(need), 'test'], {cwd: repo, env: runEnv, stdio: 'ignore', detached: true}));
  return {run, id, runEnv, holder, ticket: () => ticketOf(id)};
}

function join(need: number, options: JoinOptions = {}) {
  const {run, id, runEnv, holder, ticket} = hold(need, options);
  const wait = track(spawn('bash', [options.script ?? SCRIPT, 'wait', id, String(run.pid)], {cwd: repo, env: runEnv, stdio: ['ignore', 'pipe', 'pipe']}));
  let stdout = '', stderr = '';
  wait.stdout.on('data', (chunk) => stdout += chunk);
  wait.stderr.on('data', (chunk) => stderr += chunk);
  // on `close`, once its output is all read: `exit` may come before the last of it
  const started = new Promise<string>((resolve, reject) => wait.on('close', (code) => code === 0 ? resolve(stdout.trim()) : reject(new Error(`wait exited ${code}: ${stderr}`))));
  started.catch(() => {});
  return {
    id,
    pid: run.pid,
    waiter: wait,
    started,
    stderr: () => stderr,
    ticket,
    end: () => {
      run.kill();
      try {
        process.kill(-holder.pid);
      } catch{}
    }
  };
}

async function startsWithin(run: {started: Promise<string>}, ms: number) {
  return Promise.race([run.started.then((workers) => workers, () => 'failed'), pause(ms).then(() => 'waiting')]);
}

const MEASURED_MS = 25 * SECOND_MS + 600;
const HEAD_CAN_START = /the run at the head of the queue can start/;

type Run = ReturnType<typeof join>;

async function until(check: () => boolean, ms = 10_000) {
  const deadline = Date.now() + ms;
  while(!check()) {
    if(Date.now() > deadline) return;
    await pause(20);
  }
}

async function waitsFor(run: Run, reason: RegExp) {
  await until(() => reason.test(run.stderr()));
  expect(run.stderr()).toMatch(reason);
  expect(await startsWithin(run, 0)).toBe('waiting');
}

async function startsOn(run: Run, workers: number, ms = 3000) {
  expect(await startsWithin(run, ms)).toBe(String(workers));
  expect(run.ticket()).toMatch(new RegExp(`^NEED=${workers}$`, 'm'));
}

async function waitsInTurn(run: Run) {
  await until(() => /waits for its turn/.test(run.stderr()) && /^NEED=/m.test(run.ticket()) && !/^BACKFILL=can$/m.test(run.ticket()));
  expect(run.stderr()).toMatch(/waits for its turn/);
  expect(run.ticket()).not.toMatch(/^BACKFILL=/m);
  expect(await startsWithin(run, 0)).toBe('waiting');
}

describe.skipIf(!canRun)('test queue', () => {
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'test-queue-'));
    repo = path.join(root, 'repo');
    mkdirSync(repo);
    execFileSync('git', ['init', '-q', repo], {env: cleanEnv, stdio: 'ignore'});
    queue = path.join(repo, 'tmp', 'test-queue');
    mkdirSync(queue, {recursive: true});
    procDir = path.join(root, 'machine', 'proc');
    mkdirSync(path.join(procDir, 'self'), {recursive: true});
    writeFileSync(path.join(procDir, 'loadavg'), '1.00 1.00 1.00 1/100 1\n');
    writeFileSync(path.join(procDir, 'self', 'status'), `Name:\tbash\nCpus_allowed_list:\t0-${CPUS - 1}\n`);
    writeFileSync(path.join(procDir, 'self', 'cgroup'), '0::/test.slice/run.scope\n');
    writeFileSync(path.join(procDir, 'self', 'mountinfo'), [
      '22 1 8:1 / / rw,relatime shared:1 - ext4 /dev/sda1 rw',
      '30 22 0:27 / /sys/fs/cgroup rw,nosuid shared:9 - cgroup2 cgroup2 rw,nsdelegate',
      ''
    ].join('\n'));
    cgroupDir = path.join(root, 'machine', 'sys', 'fs', 'cgroup');
    mkdirSync(path.join(cgroupDir, 'test.slice', 'run.scope'), {recursive: true});
    writeFileSync(path.join(cgroupDir, 'test.slice', 'run.scope', 'memory.max'), 'max\n');
    writeFileSync(path.join(cgroupDir, 'test.slice', 'run.scope', 'memory.current'), `${GiB}\n`);
    writeFileSync(path.join(cgroupDir, 'test.slice', 'memory.max'), `${200 * GiB}\n`);
    writeFileSync(path.join(cgroupDir, 'test.slice', 'memory.current'), `${10 * GiB}\n`);
    writeFileSync(path.join(cgroupDir, 'test.slice', 'run.scope', 'cpu.max'), '6400000 100000\n');
    writeFileSync(path.join(cgroupDir, 'test.slice', 'cpu.max'), 'max 100000\n');
    processes = [];
    nextId = 0;
    ticks = {busy: 0, idle: 0, iowait: 0};
    machine = {idle: 20, iowait: 0, memAvailableGiB: 60};
    writeProc();
    advance();
    machine.timer = setInterval(() => {
      advance();
      writeProc();
    }, SECOND_MS);
  });

  afterEach(() => {
    clearInterval(machine.timer);
    for(const child of processes) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch{}
      try {
        child.kill('SIGKILL');
      } catch{}
    }
    rmSync(root, {recursive: true, force: true});
  });

  it('starts a run in its turn as before', async() => {
    const run = join(24);
    expect(await startsWithin(run, 3000)).toBe('24');
    expect(run.ticket()).toMatch(/^STATE=running$/m);
    expect(run.ticket()).not.toMatch(/^BACKFILL=/m);
  });

  const partial = {extraEnv: {TWEB_TEST_QUEUE_PARTIAL: '1'}};
  // never a run to go beside the budget itself, which would keep the runs behind it waiting for another reason
  const partialInTurn = {extraEnv: {TWEB_TEST_QUEUE_PARTIAL: '1', TWEB_TEST_QUEUE_BACKFILL: '0'}};

  it('tells a partial Playwright run by its arguments', () => {
    expect(isPartialPlaywrightRun(['e2e/a.spec.ts'])).toBe(true);
    expect(isPartialPlaywrightRun(['-g', 'name'])).toBe(true);
    expect(isPartialPlaywrightRun(['-c', 'playwright.popups.config.ts'])).toBe(false);
    for(const workers of [['-j', '4'], ['-j4'], ['--workers', '4'], ['--workers=4'], ['-xj4'], ['-x', '-j4'], ['-xj', '4']]) {
      expect(isPartialPlaywrightRun([...workers, 'e2e/a.spec.ts'])).toBe(false);
    }
    expect(isPartialPlaywrightRun(['e2e/a.spec.ts', '--', '-j4'])).toBe(true);
    expect(isPartialPlaywrightRun(['--', '--workers=4'])).toBe(false);
    expect(isPartialPlaywrightRun(['--', 'e2e/a.spec.ts'])).toBe(false);
    expect(isPartialPlaywrightRun(['-x'])).toBe(false);
    expect(isPartialPlaywrightRun(['--test-list-invert', 'skip.txt'])).toBe(true);
    expect(isPartialPlaywrightRun(['--last-failed'])).toBe(true);
    expect(isPartialPlaywrightRun(['--last-failed-file', 'state.json'])).toBe(false);
  });

  it('leaves a ticket as it is when shrink is given a malformed count', async() => {
    const run = join(24, partial);
    expect(await startsWithin(run, 3000)).toBe('24');
    for(const bad of ['1.5', 'x', '-1', '']) {
      expect(() => execFileSync('bash', [SCRIPT, 'shrink', run.id, bad], {cwd: repo, env: env(), stdio: 'pipe'})).toThrow();
      expect(run.ticket()).toMatch(/^NEED=24$/m);
    }
  });

  it('gives a running ticket back whole from the teardown when no worker count was reported', async() => {
    const run = join(24, partial);
    expect(await startsWithin(run, 3000)).toBe('24');
    const saved = {...process.env};
    Object.assign(process.env, env());
    try {
      giveBackUnused({metadata: {}} as any, run.id)();
    } finally {
      process.env = saved;
    }
    expect(run.ticket()).toMatch(/^NEED=0$/m);
  });

  it('rounds a fractional worker count up and keeps the grant of a teardown after a report', async() => {
    const run = join(24, partial);
    expect(await startsWithin(run, 3000)).toBe('24');
    const config = {metadata: {} as any};
    const saved = {...process.env};
    Object.assign(process.env, env());
    try {
      const teardown = giveBackUnused(config as any, run.id);
      config.metadata.actualWorkers = 1.5;
      expect(run.ticket()).toMatch(/^NEED=2$/m);
      teardown();
    } finally {
      process.env = saved;
    }
    expect(run.ticket()).toMatch(/^NEED=2$/m);
  });

  it('starts a partial run on the whole budget when nothing holds it', async() => {
    await startsOn(join(24, partial), 24);
  });

  it('starts a partial run on the workers the budget has free', async() => {
    await ticket(1, running(10));
    await startsOn(join(24, partial), 14);
  });

  it('gives the workers a running run cannot use back to the budget', async() => {
    const run = join(24, partial);
    expect(await startsWithin(run, 3000)).toBe('24');
    execFileSync('bash', [SCRIPT, 'shrink', run.id, '2'], {cwd: repo, env: env(), stdio: ['ignore', 'pipe', 'pipe']});
    expect(run.ticket()).toMatch(/^NEED=2$/m);
    const next = join(24, partial);
    expect(await startsWithin(next, 3000)).toBe('22');
  });

  it('lets a running run that matched no tests give back all its workers', async() => {
    const run = join(24, partial);
    expect(await startsWithin(run, 3000)).toBe('24');
    execFileSync('bash', [SCRIPT, 'shrink', run.id, '0'], {cwd: repo, env: env(), stdio: ['ignore', 'pipe', 'pipe']});
    expect(run.ticket()).toMatch(/^NEED=0$/m);
    expect(await startsWithin(join(24, partial), 3000)).toBe('24');
  });

  it('starts a partial run beside a run that holds the whole budget on no more than TWEB_TEST_QUEUE_NARROWED workers', async() => {
    await ticket(1, running(24));
    const run = join(24, partial);
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
    expect(run.ticket()).toMatch(/^BACKFILL=yes$/m);
  });

  it('never goes ahead of a partial head the budget has a worker for', async() => {
    await ticket(1, running(23));
    const head = hold(24, partialInTurn);
    await until(() => /^ASK=24$/m.test(head.ticket()));
    await waitsFor(join(4), HEAD_CAN_START);
  });

  it('counts a partial run ahead of it beside the budget by that run\'s own TWEB_TEST_QUEUE_NARROWED', async() => {
    await ticket(1, running(24));
    await ticket(2, running(6, {BACKFILL: 'yes'}));
    await ticket(3, waiting(1, {ASK: 24, PARTIAL: 4, BACKFILL: 'can', OWN_BUDGET: 24}));
    const run = join(1, {extraEnv: {TWEB_TEST_QUEUE_NARROWED: '2'}});
    expect(await startsWithin(run, MEASURED_MS)).toBe('1');
  });

  it('starts a small run beside a full run that holds the budget while the machine is idle', async() => {
    await ticket(1, running(24));
    const run = join(4);
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
    expect(run.ticket()).toMatch(/^BACKFILL=yes$/m);
    expect(run.stderr()).toMatch(/starts beside the budget after waiting/);
  });

  it('keeps a small run waiting while the CPUs are busy, and starts it once they are idle', async() => {
    await ticket(1, running(24));
    machine.idle = 11;
    const run = join(4);
    await waitsFor(run, /not yet: \d+ of 32 CPUs are idle, it needs 12/);
    machine.idle = 13;
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
  });

  it('measures the CPUs anew when the iowait counter goes back', async() => {
    await ticket(1, running(24));
    machine.idle = 10;
    ticks.iowait = 1e6;
    const run = join(4);
    await waitsFor(run, /not yet: 10 of 32 CPUs are idle, it needs 12/);
    ticks.iowait -= 8000;
    expect(await startsWithin(run, MEASURED_MS)).toBe('waiting');
  });

  it('takes CPUs waiting on a disk for busy ones', async() => {
    await ticket(1, running(24));
    machine.idle = 2;
    machine.iowait = 12;
    const run = join(4);
    await waitsFor(run, /not yet: 2 of 32 CPUs are idle, it needs 12/);
  });

  it('keeps a small run waiting while memory is short', async() => {
    await ticket(1, running(24));
    machine.memAvailableGiB = 16;
    const run = join(4);
    await waitsFor(run, /not yet: 16 GiB of memory are available, it needs 19/);
    machine.memAvailableGiB = 20;
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
  });

  it('counts a run that has just started as busy, its load not yet seen', async() => {
    await ticket(1, running(24, {STARTED: now()}));
    const run = join(4);
    await waitsFor(run, /not yet: \d+ of 32 CPUs are idle, it needs 60/);
  });

  it('never goes ahead of a head that can start', async() => {
    await ticket(1, waiting(20));
    const run = join(4);
    await waitsFor(run, HEAD_CAN_START);
  });

  it('goes ahead of a head that cannot start', async() => {
    await ticket(1, running(12));
    await ticket(2, waiting(24));
    const run = join(4);
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
  });

  it('never goes ahead of a waiting priority run', async() => {
    await ticket(2, running(24));
    await ticket(1, waiting(24, {PRIORITY: 1}));
    const run = join(4);
    await waitsFor(run, /a priority run, #1, waits/);
  });

  it('lets small runs go beside the budget in their order', async() => {
    await ticket(1, running(24));
    await ticket(2, waiting(4, {BACKFILL: 'can'}));
    const run = join(4);
    await waitsFor(run, /#2, ahead of it, goes beside the budget first/);
  });

  it('puts no more than TWEB_TEST_QUEUE_BACKFILL runs beside the budget', async() => {
    await ticket(1, running(20));
    await ticket(2, running(4, {BACKFILL: 'yes'}));
    await ticket(3, running(4, {BACKFILL: 'yes'}));
    await ticket(4, waiting(8));
    const run = join(4);
    await waitsFor(run, /2 runs are beside the budget already/);
  });

  it('keeps the workers out within the budget and its slack', async() => {
    await ticket(1, running(24));
    await ticket(2, running(4, {BACKFILL: 'yes'}));
    const run = join(4, {extraEnv: {TWEB_TEST_QUEUE_SLACK: '6'}});
    await waitsFor(run, /the slack of 6 workers past the budget is taken/);
  });

  it('never takes more than the slack beside the budget, not even of the workers the budget leaves free', async() => {
    await ticket(1, running(12));
    await ticket(2, running(2, {BACKFILL: 'yes'}));
    await ticket(3, waiting(24));
    const run = join(4, {extraEnv: {TWEB_TEST_QUEUE_SLACK: '4'}});
    await waitsFor(run, /the slack of 4 workers past the budget is taken/);
  });

  it('keeps a run that may use only some of the CPUs in its turn', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(procDir, 'self', 'status'), 'Name:\tbash\nCpus_allowed_list:\t0-3,8-11\n');
    const run = join(4, {extraEnv: {OMP_NUM_THREADS: String(CPUS)}});
    await waitsInTurn(run);
  });

  it('keeps a run whose cgroup has a CPU quota below the machine\'s CPUs in its turn', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(cgroupDir, 'test.slice', 'cpu.max'), '400000 100000\n');
    const run = join(4);
    await waitsInTurn(run);
  });

  it('counts the memory the limit at the cgroup mount\'s root leaves too', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(cgroupDir, 'memory.max'), `${100 * GiB}\n`);
    writeFileSync(path.join(cgroupDir, 'memory.current'), `${98 * GiB}\n`);
    const run = join(4);
    await waitsFor(run, /not yet: 2 GiB of memory are available/);
  });

  it('finds the cgroup v2 hierarchy where the mount table puts it, on a hybrid host', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(procDir, 'self', 'cgroup'), '12:memory:/test.slice\n1:name=systemd:/test.slice\n0::/test.slice/run.scope\n');
    writeFileSync(path.join(procDir, 'self', 'mountinfo'), '31 25 0:28 / /sys/fs/cgroup/unified rw - cgroup2 cgroup2 rw\n');
    const unified = path.join(cgroupDir, 'unified', 'test.slice');
    mkdirSync(path.join(unified, 'run.scope'), {recursive: true});
    writeFileSync(path.join(unified, 'memory.max'), `${20 * GiB}\n`);
    writeFileSync(path.join(unified, 'memory.current'), `${18 * GiB}\n`);
    const run = join(4);
    await waitsFor(run, /not yet: 2 GiB of memory are available/);
  });

  it('keeps a run in its turn when its cgroup mount shows a subtree only', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(procDir, 'self', 'cgroup'), '0::/docker/abc/run\n');
    writeFileSync(path.join(procDir, 'self', 'mountinfo'), '31 25 0:28 /docker/abc /sys/fs/cgroup ro - cgroup2 cgroup2 rw\n');
    mkdirSync(path.join(cgroupDir, 'run'));
    const run = join(4);
    await waitsInTurn(run);
  });

  it('keeps a run whose CPU quota was lowered while it waited in its turn', async() => {
    await ticket(1, running(24));
    machine.idle = 0;
    const run = join(4);
    await waitsFor(run, /not yet: 0 of 32 CPUs are idle/);
    writeFileSync(path.join(cgroupDir, 'test.slice', 'cpu.max'), '200000 100000\n');
    machine.idle = 20;
    await until(() => !/^BACKFILL=can$/m.test(run.ticket()));
    expect(run.ticket()).not.toMatch(/^BACKFILL=/m);
    expect(await startsWithin(run, 0)).toBe('waiting');
  });

  it('never goes ahead of a head of another checkout\'s bigger budget that can start', async() => {
    await ticket(1, waiting(32));
    const run = join(4);
    await waitsFor(run, HEAD_CAN_START);
  });

  it('keeps a run in its turn behind a head that counts another budget', async() => {
    await ticket(1, running(12));
    await ticket(2, waiting(20, {OWN_BUDGET: 32}));
    const run = join(4);
    await waitsFor(run, /the run at the head of the queue counts a budget of 32, this checkout 24/);
  });

  it('goes beside the budget ahead of a head that counts the same one and cannot start', async() => {
    await ticket(1, running(12));
    await ticket(2, waiting(24, {OWN_BUDGET: 24}));
    const run = join(4);
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
  });

  it('never gives out more workers than the machine has CPUs, whatever budget took them', async() => {
    await ticket(1, running(32, {OWN_BUDGET: 32}));
    const run = join(4);
    await waitsFor(run, /all 32 CPUs are given out/);
  });

  it('follows the run into another cgroup while it waits', async() => {
    await ticket(1, running(24));
    machine.idle = 0;
    const run = join(4);
    await waitsFor(run, /not yet: 0 of 32 CPUs are idle/);
    mkdirSync(path.join(cgroupDir, 'tight.slice', 'run.scope'), {recursive: true});
    writeFileSync(path.join(cgroupDir, 'tight.slice', 'memory.max'), `${20 * GiB}\n`);
    writeFileSync(path.join(cgroupDir, 'tight.slice', 'memory.current'), `${18 * GiB}\n`);
    writeFileSync(path.join(procDir, 'self', 'cgroup'), '0::/tight.slice/run.scope\n');
    machine.idle = 20;
    await waitsFor(run, /not yet: 2 GiB of memory are available/);
  });

  it('reads the limits through the cgroup mount that shows the most of them', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(procDir, 'self', 'cgroup'), '0::/a/b/run.scope\n');
    writeFileSync(path.join(procDir, 'self', 'mountinfo'), [
      '40 25 0:28 /a/b /mnt/sub rw - cgroup2 cgroup2 rw',
      '30 22 0:27 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw',
      ''
    ].join('\n'));
    mkdirSync(path.join(root, 'machine', 'mnt', 'sub', 'run.scope'), {recursive: true});
    mkdirSync(path.join(cgroupDir, 'a', 'b', 'run.scope'), {recursive: true});
    writeFileSync(path.join(cgroupDir, 'a', 'memory.max'), `${20 * GiB}\n`);
    writeFileSync(path.join(cgroupDir, 'a', 'memory.current'), `${18 * GiB}\n`);
    const run = join(4);
    await waitsFor(run, /not yet: 2 GiB of memory are available/);
  });

  it('reads a cgroup mount point the mount table escapes', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(procDir, 'self', 'mountinfo'), '31 25 0:28 / /sys/fs/cgroup\\040v2 rw - cgroup2 cgroup2 rw\n');
    const slice = path.join(root, 'machine', 'sys', 'fs', 'cgroup v2', 'test.slice');
    mkdirSync(path.join(slice, 'run.scope'), {recursive: true});
    writeFileSync(path.join(slice, 'memory.max'), `${20 * GiB}\n`);
    writeFileSync(path.join(slice, 'memory.current'), `${18 * GiB}\n`);
    const run = join(4);
    await waitsFor(run, /not yet: 2 GiB of memory are available/);
  });

  it('reads the CPUs the run itself may use, not those of its waiting script', async() => {
    await ticket(1, running(24));
    machine.idle = 0;
    const run = join(4);
    await waitsFor(run, /not yet: 0 of 32 CPUs are idle/);
    const own = path.join(procDir, String(run.pid));
    rmSync(own);
    cpSync(path.join(procDir, 'self'), own, {recursive: true});
    writeFileSync(path.join(own, 'status'), 'Name:\tsleep\nCpus_allowed_list:\t0-7\n');
    machine.idle = 20;
    await until(() => !/^BACKFILL=can$/m.test(run.ticket()));
    expect(run.ticket()).not.toMatch(/^BACKFILL=/m);
    expect(await startsWithin(run, 0)).toBe('waiting');
  });

  it('is not held up by a small run ahead of it that what is left of the slack cannot take', async() => {
    await ticket(1, running(24));
    await ticket(2, running(3, {BACKFILL: 'yes'}));
    await ticket(3, waiting(4, {BACKFILL: 'can'}));
    const run = join(1, {extraEnv: {TWEB_TEST_QUEUE_SLACK: '4'}});
    expect(await startsWithin(run, MEASURED_MS)).toBe('1');
  });

  it('starts a run of a budget set past the machine\'s CPUs in its turn', async() => {
    const run = join(40, {extraEnv: {TWEB_TEST_QUEUE_BUDGET: '40'}});
    expect(await startsWithin(run, 3000)).toBe('40');
  });

  it('keeps a run whose cgroup limits cannot be read in its turn', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(procDir, 'self', 'cgroup'), '0::/\n');
    writeFileSync(path.join(procDir, 'self', 'mountinfo'), '30 22 0:27 /.. /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n');
    const run = join(4);
    await waitsInTurn(run);
  });

  it('is not held up by a small run ahead of it that the head\'s budget keeps in its turn', async() => {
    await ticket(1, running(12));
    await ticket(2, waiting(24, {OWN_BUDGET: 24}));
    await ticket(3, waiting(4, {BACKFILL: 'can', OWN_BUDGET: 20}));
    const run = join(4);
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
  });

  it('never goes ahead of an older copy\'s head from a checkout of a budget of its own', async() => {
    await ticket(1, running(16));
    await ticket(2, waiting(8));
    const run = join(4, {extraEnv: {TWEB_TEST_QUEUE_BUDGET: '16'}});
    await waitsFor(run, /an older copy of this script made the head's ticket/);
  });

  it('measures the CPUs anew after its wait was stopped, not over the pause', async() => {
    await ticket(1, running(24));
    machine.idle = 0;
    const run = join(4);
    await waitsFor(run, /not yet: 0 of 32 CPUs are idle/);
    run.waiter.kill('SIGSTOP');
    machine.idle = 32;
    await pause(30 * SECOND_MS);
    machine.idle = 0;
    await pause(10 * SECOND_MS);
    const said = run.stderr().length;
    run.waiter.kill('SIGCONT');
    expect(await startsWithin(run, MEASURED_MS)).toBe('waiting');
    expect(run.stderr().slice(said)).toMatch(/not yet: the CPUs are being measured/);
  });

  it('finds its cgroup again when the directory it found is gone', async() => {
    await ticket(1, running(24));
    machine.idle = 0;
    const run = join(4);
    await waitsFor(run, /not yet: 0 of 32 CPUs are idle/);
    rmSync(path.join(cgroupDir, 'test.slice', 'run.scope'), {recursive: true});
    machine.idle = 20;
    await until(() => !/^BACKFILL=can$/m.test(run.ticket()));
    expect(run.ticket()).not.toMatch(/^BACKFILL=/m);
    expect(await startsWithin(run, 0)).toBe('waiting');
  });

  it('keeps a run in its turn when a limit of its cgroup cannot be read', async() => {
    await ticket(1, running(24));
    // A directory makes reading cpu.max fail even when the test user can bypass file permissions.
    rmSync(path.join(cgroupDir, 'test.slice', 'run.scope', 'cpu.max'));
    mkdirSync(path.join(cgroupDir, 'test.slice', 'run.scope', 'cpu.max'));
    const run = join(4);
    await waitsInTurn(run);
  });

  it.skipIf(process.getuid?.() === 0)('keeps a run in its turn when its cgroup directory cannot be looked into', async() => {
    await ticket(1, running(24));
    const scope = path.join(cgroupDir, 'test.slice', 'run.scope');
    chmodSync(scope, 0o600);
    try {
      const run = join(4);
      await waitsInTurn(run);
    } finally {
      chmodSync(scope, 0o755);
    }
  });

  it('keeps a run whose cgroup is outside the hierarchy it sees in its turn', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(procDir, 'self', 'cgroup'), '0::/..\n');
    const run = join(4);
    await waitsInTurn(run);
  });

  it.skipIf(process.getuid?.() === 0)('keeps a run whose cgroup membership cannot be read in its turn', async() => {
    await ticket(1, running(24));
    chmodSync(path.join(procDir, 'self', 'cgroup'), 0o000);
    const run = join(4);
    await waitsInTurn(run);
  });

  it('keeps a run whose cgroup directory is not there in its turn', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(procDir, 'self', 'cgroup'), '0::/gone.slice/run.scope\n');
    const run = join(4);
    await waitsInTurn(run);
  });

  it('counts the memory a cgroup may use before it is throttled', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(cgroupDir, 'test.slice', 'memory.high'), `${12 * GiB}\n`);
    writeFileSync(path.join(cgroupDir, 'test.slice', 'memory.current'), `${10 * GiB}\n`);
    const run = join(4);
    await waitsFor(run, /not yet: 2 GiB of memory are available/);
  });

  it('reads a cgroup whose name ends in a space as it is', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(procDir, 'self', 'cgroup'), '0::/test.slice/run.scope \n');
    mkdirSync(path.join(cgroupDir, 'test.slice', 'run.scope '));
    writeFileSync(path.join(cgroupDir, 'test.slice', 'run.scope ', 'cpu.max'), '200000 100000\n');
    const run = join(4);
    await waitsInTurn(run);
  });

  it('is not held up by a small run ahead of it that an older copy\'s head keeps in its turn', async() => {
    await ticket(1, running(24));
    await ticket(2, waiting(24));
    await ticket(3, waiting(4, {BACKFILL: 'can', OWN_BUDGET: 20}));
    const run = join(4);
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
  });

  it('is not held up by a small run ahead of it that the machine\'s CPUs cannot take', async() => {
    await ticket(1, running(30, {OWN_BUDGET: 30}));
    await ticket(2, waiting(4, {BACKFILL: 'can', OWN_BUDGET: 24}));
    const run = join(2);
    expect(await startsWithin(run, MEASURED_MS)).toBe('2');
  });

  it('reads its numbers in decimal, 08 as 8', async() => {
    const run = join(24, {extraEnv: {TWEB_TEST_QUEUE_BUDGET: '024', TWEB_TEST_QUEUE_SLACK: '08', TWEB_TEST_QUEUE_NARROWED: '04', TWEB_TEST_QUEUE_BACKFILL: '02'}});
    expect(await startsWithin(run, 3000)).toBe('24');
    expect(run.ticket()).toMatch(/^OWN_BUDGET=24$/m);
  });

  it('keeps a run that asked for more workers than the budget in its turn', async() => {
    await ticket(1, running(24));
    const run = join(4, {extraEnv: {TWEB_TEST_QUEUE_BUDGET: '2'}});
    await waitsInTurn(run);
    expect(run.ticket()).toMatch(/^NEED=2$/m);
  });

  it('counts the memory a cgroup above the run leaves, not only the machine\'s', async() => {
    await ticket(1, running(24));
    writeFileSync(path.join(cgroupDir, 'test.slice', 'memory.current'), `${198 * GiB}\n`);
    const run = join(4);
    await waitsFor(run, /not yet: 2 GiB of memory are available/);
  });

  it('takes no more slack than the CPUs the budget leaves, whatever TWEB_TEST_QUEUE_SLACK and nproc say', async() => {
    await ticket(1, running(24));
    await ticket(2, running(4, {BACKFILL: 'yes'}));
    await ticket(3, running(4, {BACKFILL: 'yes'}));
    const run = join(4, {extraEnv: {TWEB_TEST_QUEUE_SLACK: '20', TWEB_TEST_QUEUE_BACKFILL: '3', OMP_NUM_THREADS: '64'}});
    await waitsFor(run, /the slack of 8 workers past the budget is taken/);
  });

  it('keeps a small run the slack cannot take in its turn', async() => {
    await ticket(1, running(24));
    const run = join(4, {extraEnv: {TWEB_TEST_QUEUE_SLACK: '2'}});
    await waitsInTurn(run);
  });

  it('is not held up by a small run ahead of it that the slack cannot take', async() => {
    await ticket(1, running(24));
    await ticket(2, waiting(4, {BACKFILL: 'can'}));
    const run = join(1, {extraEnv: {TWEB_TEST_QUEUE_SLACK: '2'}});
    expect(await startsWithin(run, MEASURED_MS)).toBe('1');
  });

  it('tells a small run by the workers it asked for, not by those the budget cut them to', async() => {
    await ticket(1, running(24));
    const run = join(16, {extraEnv: {TWEB_TEST_QUEUE_BUDGET: '4'}});
    await waitsInTurn(run);
    expect(run.ticket()).toMatch(/^NEED=4$/m);
  });

  it('starts the head at once beside the runs that went beside the budget', async() => {
    await ticket(1, running(4, {BACKFILL: 'yes'}));
    await ticket(2, running(4, {BACKFILL: 'yes'}));
    const run = join(24);
    expect(await startsWithin(run, 3000)).toBe('24');
  });

  it('keeps the head waiting while it would take the machine past its CPUs', async() => {
    await ticket(1, running(4, {BACKFILL: 'yes'}));
    await ticket(2, running(4, {BACKFILL: 'yes'}));
    await ticket(3, running(4, {BACKFILL: 'yes'}));
    const run = join(24);
    await waitsInTurn(run);
  });

  it('turns off with TWEB_TEST_QUEUE_BACKFILL=0', async() => {
    await ticket(1, running(24));
    const run = join(4, {extraEnv: {TWEB_TEST_QUEUE_BACKFILL: '0'}});
    await waitsInTurn(run);
  });

  describe.skipIf(!prePartialScript)('beside a copy of the script from before partial runs', () => {
    it('never goes ahead of a partial head the budget has a worker for', async() => {
      const old = path.join(root, 'pre-partial-test-queue.sh');
      writeFileSync(old, prePartialScript);
      await ticket(1, running(23));
      const head = hold(24, partialInTurn);
      await until(() => /^ASK=24$/m.test(head.ticket()));
      await waitsFor(join(4, {script: old}), HEAD_CAN_START);
    });
  });

  describe.skipIf(!oldScript)('beside a copy of the script from before the backfill', () => {
    let old: string;
    beforeEach(() => {
      old = path.join(root, 'old-test-queue.sh');
      writeFileSync(old, oldScript);
    });

    it('is shown by it as a running run', async() => {
      const full = await ticket(1, running(24));
      const run = join(4);
      expect(await startsWithin(run, MEASURED_MS)).toBe('4');
      const status = execFileSync('bash', [old], {cwd: repo, env: env(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
      expect(status).toMatch(/running #2 test · repo.*, 4 workers — for/);
      full.end();
    });

    it('holds up its head until it ends, and no longer', async() => {
      const full = await ticket(1, running(24));
      const narrow = join(4);
      expect(await startsWithin(narrow, MEASURED_MS)).toBe('4');
      const head = join(24, {script: old});
      full.end();
      await waitsInTurn(head);
      narrow.end();
      expect(await startsWithin(head, 5000)).toBe('24');
    });

    it('takes its tickets as runs in the budget', async() => {
      await ticket(1, running(24));
      const oldRun = join(4, {script: old});
      while(!/^NEED=4$/m.test(oldRun.ticket())) await pause(20);
      const run = join(4);
      expect(await startsWithin(run, MEASURED_MS)).toBe('4');
      expect(await startsWithin(oldRun, 100)).toBe('waiting');
    });
  });
});
