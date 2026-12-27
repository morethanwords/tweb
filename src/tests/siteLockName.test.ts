// @vitest-environment ./src/tests/domEnv.ts
import {announceLock, MainBroadcastChannelEvents} from '@config/broadcastChannel';

vi.mock('@lib/mainWorker/index.worker.ts?worker&url', () => ({default: '/index.worker.js'}));

const announced: MainBroadcastChannelEvents['reload'][] = [];
const channel = {emit: (_: string, payload: MainBroadcastChannelEvents['reload']) => announced.push(payload)} as any;

const made: string[] = [];
class FakeWorker {
  constructor(_url: URL, {name}: WorkerOptions) {
    made.push(name!);
  }
}

async function startPage() {
  vi.resetModules();
  vi.stubGlobal('SharedWorker', FakeWorker);
  vi.stubGlobal('Worker', FakeWorker);
  return import('@lib/mainWorker/startMainWorker');
}

beforeEach(() => {
  localStorage.clear();
  made.length = announced.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the workers after a lock are of its name, in the tab locked and in a page opened later alike', async() => {
  const tab = await startPage();
  const lock = announceLock(channel, tab.getMainWorkerName());
  expect(announced).toEqual([{dropFlags: [], lock}]);
  expect(tab.takeMainWorkerName(lock)).toBe(true);
  tab.takeMainWorker();
  tab.takeMainWorker();
  await startPage();
  expect(made).toEqual(['', lock, lock]);
});

test('of two locks at once every tab goes to the worker of the later, whichever it hears first', async() => {
  const [earlier, later] = [announceLock(channel, ''), announceLock(channel, '')].sort();
  vi.useFakeTimers({now: Date.now() + 5});
  const last = announceLock(channel, later);
  for(const heard of [[earlier, last], [last, earlier]]) {
    localStorage.clear();
    const tab = await startPage();
    heard.forEach((lock) => tab.takeMainWorkerName(lock));
    expect(tab.getMainWorkerName()).toBe(last);
  }
});

test('a lock is taken though the clock was set back since the last one', async() => {
  const tab = await startPage();
  tab.takeMainWorkerName(announceLock(channel, ''));
  vi.useFakeTimers({now: Date.now() - 86400e3});
  expect(tab.takeMainWorkerName(announceLock(channel, tab.getMainWorkerName()))).toBe(true);
});
