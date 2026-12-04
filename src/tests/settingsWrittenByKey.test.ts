// Every thread of the site - a tab, an MTProto worker, more than one of those when its tabs are of other URLs - keeps a
// copy of the settings, and a copy may be older than what another thread has written since. A thread writes the
// settings it changes, into what is on the disk, and leaves the others as they are there; the other threads are told
// what it wrote, once it is there, and take it into their copies.
import type {SettingsWritten} from '@config/broadcastChannel';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import {flush, onDisk, startSettingsThread, useSettingsDisk} from '@/tests/helpers/settingsThreads';

const dispatchEvent = vi.hoisted(() => vi.fn());
vi.mock('@lib/rootScope', () => ({default: {dispatchEvent}}));
vi.mock('@lib/mainWorker/mainMessagePort', () => ({default: {getInstance: () => ({invokeVoid: () => {}})}}));

const BEFORE = {
  theme: 'day',
  stickers: {suggest: 'all', loop: true},
  passcode: {enabled: false, autoLockTimeoutMins: 0}
};

// * two settings, as keys in them
const LOOP = joinDeepPath('stickers', 'loop');
const SUGGEST = joinDeepPath('stickers', 'suggest');
// * and in the state
const inState = (key: string) => joinDeepPath('settings', key);

const shown = () => dispatchedEvents(dispatchEvent, 'settings_updated').map(({key, value}) => ({key, value}));

useSettingsDisk();

beforeEach(async() => {
  dispatchEvent.mockClear();
  await onDisk().save('settings', BEFORE);
});

/**
 * A thread of the site with the settings as it read them as it started (`read`: what is on the disk by default, none
 * with null); of the test servers with `test`
 */
async function startThread(read?: object | null, {test}: {test?: boolean} = {}) {
  const thread = await startSettingsThread();
  if(test) {
    (await import('@config/modes')).default.test = true;
  }

  const {default: AppStateManager} = await import('@appManagers/appStateManager');
  const appStateManager = new AppStateManager(1);
  const settings = read === null ? undefined : structuredClone(read ?? await thread.commonStateStorage.get('settings'));
  if(settings) {
    await appStateManager.pushToState('settings', settings as any, true, true);
  }

  return {...thread, appStateManager};
}

test('a setting changed in one thread stays when another thread changes another one, from its copy of before', async() => {
  const first = await startThread();
  const second = await startThread();

  await first.appStateManager.setByKey(inState(LOOP), false);
  await flush();
  await second.appStateManager.setByKey(inState(SUGGEST), 'none');
  await flush();

  expect(await onDisk().get('settings')).toEqual({...BEFORE, stickers: {suggest: 'none', loop: false}});
});

test('a thread writes the setting it changes, not the other settings of its copy', async() => {
  const {appStateManager} = await startThread();
  await onDisk().save('settings', {...BEFORE, theme: 'night'});

  await appStateManager.setByKey(inState(LOOP), false);
  await flush();

  expect(await onDisk().get('settings')).toEqual({...BEFORE, theme: 'night', stickers: {...BEFORE.stickers, loop: false}});
});

test('a setting gone from the thread\'s copy is gone from the disk', async() => {
  const withMore = {...BEFORE, stickers: {...BEFORE.stickers, collapsed: {1: '2'}}};
  await onDisk().save('settings', withMore);
  const {appStateManager} = await startThread(withMore);

  await appStateManager.pushToState('settings', structuredClone(BEFORE) as any, true, false, {keys: [joinDeepPath('stickers', 'collapsed')]});
  await flush();

  expect(await onDisk().get('settings')).toStrictEqual(BEFORE);
});

test('a setting changed while saving is frozen is not written, by that write or a later one', async() => {
  const {appStateManager} = await startThread();
  const {default: AppStorage} = await import('@lib/storage');

  await AppStorage.freezeSavingAsync(() => appStateManager.setByKey(inState(LOOP), false));
  await appStateManager.setByKey(inState(SUGGEST), 'none');
  await flush();

  expect(await onDisk().get('settings')).toEqual({...BEFORE, stickers: {...BEFORE.stickers, suggest: 'none'}});
});

test('a setting changed again while its write is on its way stays as changed last', async() => {
  const {appStateManager} = await startThread();
  // * an object of the settings and a setting in it, in one write
  void appStateManager.setByKey(inState('stickers'), {...BEFORE.stickers, suggest: 'none'});
  await appStateManager.setByKey(inState(LOOP), false);
  await appStateManager.setByKey(inState(LOOP), true);
  await flush();

  const changedLast = {...BEFORE, stickers: {suggest: 'none', loop: true}};
  expect((await appStateManager.getState()).settings, 'in the thread').toEqual(changedLast);
  expect(await onDisk().get('settings'), 'on the disk').toEqual(changedLast);
});

test('with no settings on the disk, the thread\'s own go whole', async() => {
  const {appStateManager} = await startThread();
  await onDisk().delete('settings');

  await appStateManager.setByKey(inState(LOOP), false);
  await flush();

  expect(await onDisk().get('settings')).toEqual({...BEFORE, stickers: {...BEFORE.stickers, loop: false}});
});

describe('what a start fills in or moves', () => {
  // * a start of a newer build: what it read lacks a setting it knows, which it fills in with its default
  const read = {...BEFORE, stickers: {suggest: 'all'}};
  const filledIn = {...BEFORE, stickers: {suggest: 'all', loop: true}};
  const change = {keys: [LOOP], from: {settings: read as any}};

  test('is written, the rest of the settings it read is not', async() => {
    await onDisk().save('settings', {...read, theme: 'night'});
    const {appStateManager} = await startThread(read);

    await appStateManager.pushToState('settings', structuredClone(filledIn) as any, true, false, change);
    await flush();

    expect(await onDisk().get('settings')).toEqual({...filledIn, theme: 'night'});
  });

  test('is not written where another thread has written it since it was read', async() => {
    await onDisk().save('settings', {...read, stickers: {suggest: 'all', loop: false}});
    const {appStateManager} = await startThread(read);

    await appStateManager.pushToState('settings', structuredClone(filledIn) as any, true, false, change);
    await flush();

    expect(await onDisk().get('settings')).toEqual({...read, stickers: {suggest: 'all', loop: false}});
  });

  test('gives way to what another thread has written since they were read, though it was not heard, and shows it', async() => {
    // * written by another thread once they were read, before this one listened
    await onDisk().save('settings', {...read, theme: 'night', stickers: {suggest: 'none'}});
    const {appStateManager, readSettingsWrittenSince} = await startThread(null);

    // * as a worker starts: the settings the tab read go in, then what was written since is read and taken
    await appStateManager.pushToState('settings', structuredClone(filledIn) as any, true, false, change);
    appStateManager.takeSettingsWrittenElsewhere(await readSettingsWrittenSince(read as any));
    await flush();

    const both = {...filledIn, theme: 'night', stickers: {suggest: 'none', loop: true}};
    expect((await appStateManager.getState()).settings, 'in the thread').toEqual(both);
    expect(shown(), 'shown').toEqual([{key: inState('theme'), value: 'night'}, {key: inState(SUGGEST), value: 'none'}]);
    expect(await onDisk().get('settings'), 'on the disk').toEqual(both);
  });

  test('all of them, read as none, are written only while there are still none', async() => {
    await onDisk().save('settings', {...BEFORE, theme: 'night'});
    const {appStateManager, ALL_SETTINGS} = await startThread();
    const all = {keys: [ALL_SETTINGS], from: {settings: undefined as any}};

    await appStateManager.pushToState('settings', structuredClone(BEFORE) as any, true, false, all);
    await flush();
    expect(await onDisk().get('settings'), 'written meanwhile').toEqual({...BEFORE, theme: 'night'});

    await onDisk().delete('settings');
    await appStateManager.pushToState('settings', structuredClone(BEFORE) as any, true, false, all);
    await flush();
    expect(await onDisk().get('settings'), 'still none').toEqual(BEFORE);
  });
});

describe('the other threads', () => {
  // * what each thread is told of the settings written elsewhere
  const listen = (thread: Awaited<ReturnType<typeof startThread>>) => {
    const told: SettingsWritten[] = [];
    thread.listenSettingsWrittenElsewhere((written) => told.push(written));
    return told;
  };

  test('are told what a thread has written, once it is on the disk, and the thread itself is not', async() => {
    const other = await startThread();
    const told: {written: SettingsWritten, onDisk: unknown}[] = [];
    other.listenSettingsWrittenElsewhere(async(written) => {
      told.push({written, onDisk: await onDisk().get('settings')});
    });

    const writing = await startThread();
    const toldItself = listen(writing);
    await writing.appStateManager.setByKey(inState(LOOP), false);
    await flush();

    expect(told).toEqual([{
      written: [[LOOP, false]],
      onDisk: {...BEFORE, stickers: {...BEFORE.stickers, loop: false}}
    }]);
    expect(toldItself).toEqual([]);
  });

  test('of the test servers\' settings, which are kept apart, are those of the test servers', async() => {
    const other = listen(await startThread());
    const otherOfTest = listen(await startThread(BEFORE, {test: true}));

    const writing = await startThread(BEFORE, {test: true});
    await writing.appStateManager.setByKey(inState(LOOP), false);
    await flush();

    expect(otherOfTest, 'of the test servers').toEqual([[[LOOP, false]]]);
    expect(other).toEqual([]);
  });

  test('take it into their copies and show it, without writing it again', async() => {
    const {appStateManager} = await startThread();
    await onDisk().save('settings', {...BEFORE, theme: 'night'});

    appStateManager.takeSettingsWrittenElsewhere([[LOOP, false]]);
    await flush();

    expect((await appStateManager.getState()).settings).toEqual({...BEFORE, stickers: {...BEFORE.stickers, loop: false}});
    expect(shown()).toEqual([{key: inState(LOOP), value: false}]);
    expect(dispatchedEvents(dispatchEvent, 'settings_updated')[0].writtenElsewhere, 'shown as written elsewhere').toBe(true);
    expect(await onDisk().get('settings'), 'not written').toEqual({...BEFORE, theme: 'night'});
  });

  test('take what was written before they had any settings once they have', async() => {
    const {appStateManager} = await startThread(null);
    appStateManager.takeSettingsWrittenElsewhere([[LOOP, false]]);
    expect((await appStateManager.getState()).settings).toBeUndefined();

    await appStateManager.pushToState('settings', structuredClone(BEFORE) as any, true, false, {keys: []});
    expect((await appStateManager.getState()).settings).toEqual({...BEFORE, stickers: {...BEFORE.stickers, loop: false}});
  });

  test('take what was written before they had any settings as it was written last, once', async() => {
    const {appStateManager} = await startThread(null);
    appStateManager.takeSettingsWrittenElsewhere([[LOOP, false]]);
    appStateManager.takeSettingsWrittenElsewhere([[SUGGEST, 'none']]);
    appStateManager.takeSettingsWrittenElsewhere([[LOOP, true]]);

    await appStateManager.pushToState('settings', structuredClone(BEFORE) as any, true, false, {keys: []});
    expect(shown()).toEqual([{key: inState(SUGGEST), value: 'none'}]);
  });

  test('take nothing that they have already', async() => {
    const {appStateManager} = await startThread();
    appStateManager.takeSettingsWrittenElsewhere([[LOOP, true]]);
    expect(shown()).toEqual([]);
  });
});

describe('whether the passcode is on', () => {
  test('is not written by a write of it outside its change', async() => {
    const {appStateManager, PASSCODE_ENABLED_KEY} = await startThread();
    await appStateManager.setByKey(PASSCODE_ENABLED_KEY, true);
    await flush();

    expect(await onDisk().get('settings')).toEqual(BEFORE);
  });

  test('is written by its change, and the other settings of the passcode as the thread has them', async() => {
    const {appStateManager, commonStateStorage, PASSCODE_ENABLED_KEY} = await startThread();
    await onDisk().save('settings', {...BEFORE, theme: 'night'});
    await appStateManager.setByKey(inState(joinDeepPath('passcode', 'autoLockTimeoutMins')), 5);
    await commonStateStorage.turnPasscode(true, () => appStateManager.setByKey(PASSCODE_ENABLED_KEY, true));
    await flush();

    expect(await onDisk().get('settings')).toEqual({...BEFORE, theme: 'night', passcode: {enabled: true, autoLockTimeoutMins: 5}});
  });
});
