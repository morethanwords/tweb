import {announcePasscodeChange, listenPasscodeChangesElsewhere, PASSCODE_CHANGE_LOCK, PASSCODE_CHANGE_WAIT, trackPasscodeChanges, whilePasscodeStays} from '@config/broadcastChannel';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';
import deferred from '@/tests/helpers/deferred';
import {stored} from '@/tests/helpers/appStorageFake';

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

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  removeWebLocks();
});

test('stops at once, and its tabs start again only once the other worker is done, however long it takes', async() => {
  installWebLocks();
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
  installWebLocks();
  const {channel, emit} = createChannel();
  const onChanged = vi.fn();
  listenPasscodeChangesElsewhere(channel, {onChanging: () => {}, onChanged});

  let gone: () => void;
  navigator.locks.request(PASSCODE_CHANGE_LOCK, () => new Promise<void>((resolve) => gone = resolve));
  emit('changing');
  await vi.advanceTimersByTimeAsync(PASSCODE_CHANGE_WAIT * 4);
  expect(onChanged).not.toHaveBeenCalled();

  gone();
  await vi.advanceTimersByTimeAsync(0);
  expect(onChanged).toHaveBeenCalledTimes(1);
});

test.each([
  ['before it hears of the other one', false],
  ['once it has heard of the other one', true]
])('the change its tab asks for meanwhile, %s, is not made', async(_, askedAfter) => {
  vi.useRealTimers();
  installWebLocks();
  const {channel, emit} = createChannel();
  listenPasscodeChangesElsewhere(channel, {onChanging: () => {}, onChanged: () => {}});

  const done = deferred();
  const other = navigator.locks.request(PASSCODE_CHANGE_LOCK, () => done.promise);
  const change = vi.fn(async() => {});
  const ask = () => announcePasscodeChange(channel, change).catch((err) => err);
  const asked = askedAfter ? undefined : ask();
  emit('changing');
  const answer = asked ?? ask();
  done.resolve();
  await other;
  emit('changed');

  expect(await answer).toMatchObject({type: 'CANCELED'});
  expect(change).not.toHaveBeenCalled();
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

test('a worker started while another one turns it off takes it for off: it may hear that it is done only after it was', async() => {
  vi.useRealTimers();
  installWebLocks();
  stored.settings = {passcode: {enabled: true}};
  const finish = deferred();
  const changing = announcePasscodeChange(createChannel().channel, async() => {
    await finish.promise;
    stored.settings = {passcode: {enabled: false}};
  });

  vi.resetModules();
  await import('@lib/commonStateStorage');
  const {default: DeferredIsUsingPasscode} = await import('@lib/passcode/deferredIsUsingPasscode');
  finish.resolve();
  await changing;

  expect(await DeferredIsUsingPasscode.isUsingPasscode()).toBe(false);
});

describe('a worker that lets its changes of the passcode go', () => {
  const settled = async(changes: ReturnType<typeof trackPasscodeChanges>) => {
    const done = changes.whenDone();
    let isDone = !done;
    done?.then(() => isDone = true);
    await vi.advanceTimersByTimeAsync(0);
    return isDone;
  };

  test('makes none still waiting for its turn: a reader elsewhere, frozen, may hold the lock for good', async() => {
    installWebLocks();
    const {channel} = createChannel();
    const changes = trackPasscodeChanges();
    whilePasscodeStays(() => new Promise<void>(() => {}));
    await vi.advanceTimersByTimeAsync(0);

    const change = vi.fn(async() => {});
    const changing = changes.add(announcePasscodeChange(channel, change, changes.signal)).then(() => 'made', () => 'dropped');
    await vi.advanceTimersByTimeAsync(0);
    expect(await settled(changes)).toBe(false);

    changes.letGo?.();
    expect(await settled(changes)).toBe(true);
    expect(await changing).toBe('dropped');
    expect(change).not.toHaveBeenCalled();
  });

  test('waits no more for its tabs to hear of the one it made: a frozen page answers only once it is back', async() => {
    const changes = trackPasscodeChanges();
    const tell = vi.fn(() => new Promise<void>(() => {}));
    changes.add((async() => {
      await (changes.tell ? changes.tell(tell) : tell());
    })());
    expect(await settled(changes)).toBe(false);

    changes.letGo?.();
    expect(await settled(changes)).toBe(true);
    changes.add((async() => {
      await (changes.tell ? changes.tell(tell) : tell());
    })());
    expect(await settled(changes)).toBe(true);
    expect(tell).toHaveBeenCalledTimes(1);
  });
});
