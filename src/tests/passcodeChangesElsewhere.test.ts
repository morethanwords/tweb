import {announcePasscodeChange, listenPasscodeChangesElsewhere, PASSCODE_CHANGE_WAIT} from '@config/broadcastChannel';

// Another MTProto worker of the site turning the passcode on, changing it or turning it off: this one stops at once,
// and its tabs start again only once that worker is done - started meanwhile, a worker would read the storages half
// way through.

// * the site's broadcast channel as the other worker hears it
function createChannel() {
  const listeners: ((stage: 'changing' | 'changed') => void)[] = [];
  return {
    channel: {
      on: (_: 'passcode', listener: (typeof listeners)[number]) => (listeners.push(listener), () => {}),
      emit: (_: 'passcode', stage: 'changing' | 'changed') => listeners.forEach((listener) => listener(stage))
    } as any,
    emit: (stage: 'changing' | 'changed') => listeners.forEach((listener) => listener(stage))
  };
}

// * the origin's Web Locks: one holder per name at a time, in turn
function installLocks() {
  const queues = new Map<string, Promise<unknown>>();
  vi.stubGlobal('navigator', {
    locks: {
      request(name: string, task: (lock: {name: string}) => unknown) {
        const run = (queues.get(name) || Promise.resolve()).then(() => task({name}));
        queues.set(name, run.catch(() => {}));
        return run;
      }
    }
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('stops at once, and its tabs start again only once the other worker is done, however long it takes', async() => {
  installLocks();
  const {channel} = createChannel();
  const onChanging = vi.fn(), onChanged = vi.fn();
  listenPasscodeChangesElsewhere(channel, {onChanging, onChanged});

  let finish: () => void;
  const changing = announcePasscodeChange(channel, () => new Promise<void>((resolve) => finish = resolve));
  await vi.advanceTimersByTimeAsync(0);
  expect(onChanging).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(PASSCODE_CHANGE_WAIT * 4);
  expect(onChanged).not.toHaveBeenCalled();

  finish();
  await changing;
  await vi.advanceTimersByTimeAsync(0);
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test('its tabs start again when the other worker is gone without saying it is done', async() => {
  installLocks();
  const {channel, emit} = createChannel();
  const onChanged = vi.fn();
  listenPasscodeChangesElsewhere(channel, {onChanging: () => {}, onChanged});

  // * the other worker holds the lock while it changes the passcode, and is gone with its last tab: the lock goes too
  let gone: () => void;
  navigator.locks.request('tweb-passcode-change', () => new Promise<void>((resolve) => gone = resolve));
  emit('changing');
  await vi.advanceTimersByTimeAsync(PASSCODE_CHANGE_WAIT * 4);
  expect(onChanged).not.toHaveBeenCalled();

  gone();
  await vi.advanceTimersByTimeAsync(0);
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test('without Web Locks, its tabs start again all the same when the other worker never says it is done', () => {
  const {channel, emit} = createChannel();
  const onChanged = vi.fn();
  listenPasscodeChangesElsewhere(channel, {onChanging: () => {}, onChanged});

  emit('changing');
  vi.advanceTimersByTime(PASSCODE_CHANGE_WAIT - 1);
  expect(onChanged).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test('a worker started while the other one was changing it starts its tabs again too', () => {
  const {channel, emit} = createChannel();
  const onChanging = vi.fn(), onChanged = vi.fn();
  listenPasscodeChangesElsewhere(channel, {onChanging, onChanged});

  emit('changed');
  expect(onChanging).not.toHaveBeenCalled();
  expect(onChanged).toHaveBeenCalledTimes(1);
});
