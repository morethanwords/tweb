// @vitest-environment node
import {ChildProcess, execFileSync, spawn} from 'child_process';
import {chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'fs';
import os from 'os';
import path from 'path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import pause from '@helpers/schedulers/pause';
import writeAtomic from '@/tests/helpers/writeAtomic';

/**
 * The machine-wide queue of heavy test runs (scripts/test-queue.sh), run for real — holders, waits, flock — on a
 * queue of its own, in a git repository of its own (so that a copy of the script that knows no
 * TWEB_TEST_QUEUE_DIR finds it there too), against a /proc and a /sys of their own (TWEB_TEST_QUEUE_ROOT) whose
 * CPUs, memory and cgroup the test sets: what decides whether a small run starts beside the budget.
 */
const SCRIPT = path.resolve(__dirname, '../../scripts/test-queue.sh');
// the script as it was before the backfill, which the other checkouts of a machine may still run for months
const OLD_COMMIT = '038640c96';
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

const oldScript = (() => {
  try {
    return execFileSync('git', ['show', `${OLD_COMMIT}:scripts/test-queue.sh`], {cwd: path.dirname(SCRIPT), env: cleanEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']});
  } catch{
    return '';
  }
})();

let root: string, repo: string, queue: string, procDir: string, cgroupDir: string;
let processes: ChildProcess[];
let machine: {idle: number, iowait: number, memAvailableGiB: number, timer?: ReturnType<typeof setInterval>};
let nextId: number;

// the simulated /proc: a second of CPU time every SECOND_MS, `idle` of the CPUs idle in it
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

/** A ticket as another run put it there — by this script or by an older copy — held by a lock of its own. */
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

/** A run that joins the queue as testQueue.ts makes it: a holder for its ticket and a wait for its turn. */
function join(need: number, {script = SCRIPT, extraEnv = {}}: {script?: string, extraEnv?: Record<string, string>} = {}) {
  const run = track(spawn('sleep', ['600'], {stdio: 'ignore'}));
  // what the script reads of the run's own process: the machine's made-up self
  symlinkSync('self', path.join(procDir, String(run.pid)));
  const id = `run${++nextId}`;
  const runEnv = env(extraEnv);
  const holder = track(spawn('bash', [script, 'hold', id, String(run.pid), String(need), 'test'], {cwd: repo, env: runEnv, stdio: 'ignore', detached: true}));
  const wait = track(spawn('bash', [script, 'wait', id, String(run.pid)], {cwd: repo, env: runEnv, stdio: ['ignore', 'pipe', 'pipe']}));
  let stdout = '', stderr = '';
  wait.stdout.on('data', (chunk) => stdout += chunk);
  wait.stderr.on('data', (chunk) => stderr += chunk);
  // on `close`, once its output is all read: `exit` may come before the last of it
  const started = new Promise<string>((resolve, reject) => wait.on('close', (code) => code === 0 ? resolve(stdout.trim()) : reject(new Error(`wait exited ${code}: ${stderr}`))));
  started.catch(() => {});
  return {
    pid: run.pid,
    waiter: wait,
    started,
    stderr: () => stderr,
    ticket: () => {
      const name = readdirSync(queue).find((file) => file.endsWith(`-${id}`));
      return name ? readFileSync(path.join(queue, name), 'utf8') : '';
    },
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

// long enough for a run to measure the CPUs (6 s of them) several times over
const MEASURED_MS = 25 * SECOND_MS + 600;

type Run = ReturnType<typeof join>;

async function until(check: () => boolean, ms = 10_000) {
  const deadline = Date.now() + ms;
  while(!check()) {
    if(Date.now() > deadline) return;
    await pause(20);
  }
}

/** The run has said why it does not go beside the budget — so it weighed it — and has not started. */
async function waitsFor(run: Run, reason: RegExp) {
  await until(() => reason.test(run.stderr()));
  expect(run.stderr()).toMatch(reason);
  expect(await startsWithin(run, 0)).toBe('waiting');
}

/** The run waits in its turn: it has weighed its turn, and its ticket does not ask to go beside the budget. */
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
    // a cgroup of no limit of its own, under one of some limit, under the root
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
    // a quota of 64 CPUs, more than the machine has: no limit for what goes beside the budget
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
      // a holder, detached, with its tail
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

  it('starts a small run beside a full run that holds the budget while the machine is idle', async() => {
    await ticket(1, running(24));
    const run = join(4);
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
    expect(run.ticket()).toMatch(/^BACKFILL=yes$/m);
    expect(run.stderr()).toMatch(/starts beside the budget after waiting/);
  });

  it('keeps a small run waiting while the CPUs are busy, and starts it once they are idle', async() => {
    await ticket(1, running(24));
    machine.idle = 11; // a run of 4 needs 2 CPUs a worker and a margin of 4
    const run = join(4);
    await waitsFor(run, /not yet: \d+ of 32 CPUs are idle, it needs 12/);
    machine.idle = 13;
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
  });

  it('measures the CPUs anew when the iowait counter goes back', async() => {
    await ticket(1, running(24));
    // 10 idle of the 12 a run of 4 needs; iowait counted from far, so that it can go back
    machine.idle = 10;
    ticks.iowait = 1e6;
    const run = join(4);
    await waitsFor(run, /not yet: 10 of 32 CPUs are idle, it needs 12/);
    // back by 8000 ticks: a window of 8 s (25600 ticks) would count 17600, its 8000 idle ones as 14.5 CPUs
    ticks.iowait -= 8000;
    expect(await startsWithin(run, MEASURED_MS)).toBe('waiting');
  });

  it('takes CPUs waiting on a disk for busy ones', async() => {
    await ticket(1, running(24));
    // 2 idle and 12 waiting on I/O: 14 would be enough, 2 are not
    machine.idle = 2;
    machine.iowait = 12;
    const run = join(4);
    await waitsFor(run, /not yet: 2 of 32 CPUs are idle, it needs 12/);
  });

  it('keeps a small run waiting while memory is short', async() => {
    await ticket(1, running(24));
    machine.memAvailableGiB = 16; // a floor of 15 GiB of the 100 and a GiB for each of the 4 workers
    const run = join(4);
    await waitsFor(run, /not yet: 16 GiB of memory are available, it needs 19/);
    machine.memAvailableGiB = 20;
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
  });

  it('counts a run that has just started as busy, its load not yet seen', async() => {
    await ticket(1, running(24, {STARTED: now()}));
    const run = join(4);
    // its own 4 workers and the 24 just started, 2 CPUs each, and a margin of 4
    await waitsFor(run, /not yet: \d+ of 32 CPUs are idle, it needs 60/);
  });

  it('never goes ahead of a head that can start', async() => {
    // the head fits in the budget; nothing runs its wait in this test, so it stays at the head
    await ticket(1, waiting(20));
    const run = join(4);
    await waitsFor(run, /the run at the head of the queue can start/);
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
    // the head of 8 cannot start beside the 20, and would still fit beside the runs beside the budget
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
    // 12 of the budget's 24 run and 2 beside it, so 4 more would fit in the budget plus a slack of 4 — but then the
    // head, once the 12 leave, could not start before them
    await ticket(1, running(12));
    await ticket(2, running(2, {BACKFILL: 'yes'}));
    await ticket(3, waiting(24));
    const run = join(4, {extraEnv: {TWEB_TEST_QUEUE_SLACK: '4'}});
    await waitsFor(run, /the slack of 4 workers past the budget is taken/);
  });

  it('keeps a run that may use only some of the CPUs in its turn', async() => {
    await ticket(1, running(24));
    // pinned to 8 CPUs, as by taskset or a cpuset — and OMP_NUM_THREADS, which nproc would believe, says nothing
    writeFileSync(path.join(procDir, 'self', 'status'), 'Name:\tbash\nCpus_allowed_list:\t0-3,8-11\n');
    const run = join(4, {extraEnv: {OMP_NUM_THREADS: String(CPUS)}});
    // nor does it hold up another run, of another checkout, that may go beside the budget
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
    // a container's own cgroup, seen as the root of its mount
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
    // a container's cgroup mounted with no namespace of its own: the limits above /docker/abc are not to be seen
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
    // weighed with the quota it had: past it, to the CPUs
    await waitsFor(run, /not yet: 0 of 32 CPUs are idle/);
    writeFileSync(path.join(cgroupDir, 'test.slice', 'cpu.max'), '200000 100000\n');
    machine.idle = 20;
    await until(() => !/^BACKFILL=can$/m.test(run.ticket()));
    expect(run.ticket()).not.toMatch(/^BACKFILL=/m);
    expect(await startsWithin(run, 0)).toBe('waiting');
  });

  it('never goes ahead of a head of another checkout\'s bigger budget that can start', async() => {
    // a head of 32 workers, from a checkout whose budget is the whole machine: nothing runs, so it can start
    await ticket(1, waiting(32));
    const run = join(4);
    await waitsFor(run, /the run at the head of the queue can start/);
  });

  it('keeps a run in its turn behind a head that counts another budget', async() => {
    // 12 run; the head asks for 20 of a budget of 32, which its own checkout has — and a slack of 0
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
    // a checkout whose budget is the whole machine took all of it
    await ticket(1, running(32, {OWN_BUDGET: 32}));
    const run = join(4);
    await waitsFor(run, /all 32 CPUs are given out/);
  });

  it('follows the run into another cgroup while it waits', async() => {
    await ticket(1, running(24));
    machine.idle = 0;
    const run = join(4);
    await waitsFor(run, /not yet: 0 of 32 CPUs are idle/);
    // moved into a slice with 2 GiB left of its limit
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
    // a bind mount of a subtree first, the whole hierarchy after it; the limit is above the subtree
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
    // the run, pinned to 8 CPUs after it started its wait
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
    // 3 of a slack of 4 are taken: the run of 4 ahead cannot go beside the budget, a run of 1 can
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
    // a cgroup namespace of its own over its parent's mount: no mount shows its directory
    writeFileSync(path.join(procDir, 'self', 'cgroup'), '0::/\n');
    writeFileSync(path.join(procDir, 'self', 'mountinfo'), '30 22 0:27 /.. /sys/fs/cgroup rw - cgroup2 cgroup2 rw\n');
    const run = join(4);
    await waitsInTurn(run);
  });

  it('is not held up by a small run ahead of it that the head\'s budget keeps in its turn', async() => {
    await ticket(1, running(12));
    await ticket(2, waiting(24, {OWN_BUDGET: 24}));
    // of a checkout whose budget is 20: the head counts another one, so it never goes beside the budget
    await ticket(3, waiting(4, {BACKFILL: 'can', OWN_BUDGET: 20}));
    const run = join(4);
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
  });

  it('never goes ahead of an older copy\'s head from a checkout of a budget of its own', async() => {
    // 16 run, of this checkout's budget of 16; the head of 8 came from an older copy, whose budget is likely the
    // machine's 24 — and then it can start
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
    // stopped (Ctrl-Z, a lock held long) through 30 idle seconds, then 10 busy ones, and on again: busy since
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
    // cpu.max there, and not to be read (a directory stands in for a file no one may open)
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
    // no limit to be killed at, but throttled past 12 GiB of which 10 are used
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
    // the head's ticket names no budget: the machine's default, 24 — which the run of 20 ahead does not count
    await ticket(1, running(24));
    await ticket(2, waiting(24));
    await ticket(3, waiting(4, {BACKFILL: 'can', OWN_BUDGET: 20}));
    const run = join(4);
    expect(await startsWithin(run, MEASURED_MS)).toBe('4');
  });

  it('is not held up by a small run ahead of it that the machine\'s CPUs cannot take', async() => {
    // a checkout of a budget of 30 runs 30: the run of 4 ahead would make 34, one of 2 makes 32
    await ticket(1, running(30, {OWN_BUDGET: 30}));
    await ticket(2, waiting(4, {BACKFILL: 'can', OWN_BUDGET: 24}));
    const run = join(2);
    expect(await startsWithin(run, MEASURED_MS)).toBe('2');
  });

  it('reads its numbers in decimal, 08 as 8', async() => {
    const run = join(24, {extraEnv: {TWEB_TEST_QUEUE_BUDGET: '024', TWEB_TEST_QUEUE_SLACK: '08', TWEB_TEST_QUEUE_NARROWED: '04', TWEB_TEST_QUEUE_BACKFILL: '02'}});
    expect(await startsWithin(run, 3000)).toBe('24');
    // the budget the other checkouts compare theirs with, as they write it
    expect(run.ticket()).toMatch(/^OWN_BUDGET=24$/m);
  });

  it('keeps a run that asked for more workers than the budget in its turn', async() => {
    await ticket(1, running(24));
    // 4 asked for, a budget of 2: it would hold 2 and run 4
    const run = join(4, {extraEnv: {TWEB_TEST_QUEUE_BUDGET: '2'}});
    await waitsInTurn(run);
    expect(run.ticket()).toMatch(/^NEED=2$/m);
  });

  it('counts the memory a cgroup above the run leaves, not only the machine\'s', async() => {
    await ticket(1, running(24));
    // the machine has 60 GiB free, the slice the run is in 2 of its limit of 200
    writeFileSync(path.join(cgroupDir, 'test.slice', 'memory.current'), `${198 * GiB}\n`);
    const run = join(4);
    await waitsFor(run, /not yet: 2 GiB of memory are available/);
  });

  it('takes no more slack than the CPUs the budget leaves, whatever TWEB_TEST_QUEUE_SLACK and nproc say', async() => {
    await ticket(1, running(24));
    await ticket(2, running(4, {BACKFILL: 'yes'}));
    await ticket(3, running(4, {BACKFILL: 'yes'}));
    // nor OMP_NUM_THREADS, which nproc believes: the machine has 32 CPUs, the budget 24 of them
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
    // --workers=16 past a budget of 4: it holds 4, and runs 16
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
    // 12 beside the budget, by checkouts of a bigger slack: 24 more would be 36 workers on 32 CPUs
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
      // the old copy counts the run beside the budget as one in it
      await waitsInTurn(head);
      narrow.end();
      expect(await startsWithin(head, 5000)).toBe('24');
    });

    it('takes its tickets as runs in the budget', async() => {
      // an old run of 4 that waits does not go beside the budget, nor stops a new one from it
      await ticket(1, running(24));
      const oldRun = join(4, {script: old});
      // in the queue, and locked, before the new run joins it behind
      while(!/^NEED=4$/m.test(oldRun.ticket())) await pause(20);
      const run = join(4);
      expect(await startsWithin(run, MEASURED_MS)).toBe('4');
      expect(await startsWithin(oldRun, 100)).toBe('waiting');
    });
  });
});
