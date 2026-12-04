// Whether the passcode is on says where the accounts are kept (`whilePasscodeStays`), and only a change of the passcode
// turns it, under its lock (`announcePasscodeChange`). The settings are kept whole, and each thread of the site writes
// them whole, from its own copy - a tab hands its worker its own too: one read before the passcode was turned on or off
// turned it back with its next change of any setting (the theme, say), or with what it writes as it starts - and the
// accounts stayed where the change had put them.
import {IDBFactory} from 'fake-indexeddb';

import {getCommonDatabaseState} from '@config/databases/state';
import IDBStorage from '@lib/files/idb';
import {setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

// * long enough for a write to be on the disk
const flush = () => new Promise((resolve) => setTimeout(resolve, 50));

// * every test writes the settings it starts with
beforeAll(() => {
  (globalThis as any).indexedDB = new IDBFactory();
  setUpFakeIndexedDB();
});

// * a thread of the site - a tab, a worker - with the store the settings are in, read from the disk as it starts
async function startThread() {
  vi.resetModules();
  const [{default: commonStateStorage}, {announcePasscodeChange}] = await Promise.all([
    import('@lib/commonStateStorage'),
    import('@config/broadcastChannel')
  ]);

  // * the thread turns the passcode on or off (`isOn`), under its lock, and does what else it does then (`meanwhile`)
  const turnPasscode = (settings: object, isOn: boolean, meanwhile?: () => Promise<unknown>) => {
    return announcePasscodeChange({emit: () => {}} as any, async() => {
      await commonStateStorage.turnPasscode(isOn, () => commonStateStorage.set({settings} as any));
      await meanwhile?.();
    });
  };

  return {commonStateStorage, turnPasscode};
}

const onDisk = () => new IDBStorage(getCommonDatabaseState(), 'session');

describe.each([
  ['on', false],
  ['off', true]
])('turned %s', (_, wasOn) => {
  const before = {theme: 'day', passcode: {enabled: wasOn, autoLockTimeoutMins: 5}};
  const turned = {...before, passcode: {...before.passcode, enabled: !wasOn}};
  // * the settings of before with the theme changed in them
  const changedBefore = {...before, theme: 'night'};

  beforeEach(() => onDisk().save('settings', before));

  test('it stays so whatever a thread with the settings of before writes', async() => {
    const other = await startThread();
    expect(await other.commonStateStorage.get('settings'), 'its copy').toEqual(before);

    const changing = await startThread();
    await changing.turnPasscode(turned, !wasOn);
    expect((await onDisk().get<typeof before>('settings')).passcode.enabled).toBe(!wasOn);

    await other.commonStateStorage.set({settings: changedBefore} as any);
    await flush();

    expect(await onDisk().get('settings')).toEqual({...changedBefore, passcode: turned.passcode});
  });

  test('it stays so when a tab hands the thread that turns it the settings of before, while it does', async() => {
    const {commonStateStorage, turnPasscode} = await startThread();
    await turnPasscode(turned, !wasOn, async() => {
      await commonStateStorage.set({settings: changedBefore} as any);
      await flush();
    });

    expect(await onDisk().get('settings')).toEqual({...changedBefore, passcode: turned.passcode});
  });
});

test('the other settings of the passcode are written as the thread has them', async() => {
  const before = {theme: 'day', passcode: {enabled: true, autoLockTimeoutMins: 5}};
  await onDisk().save('settings', before);

  const {commonStateStorage} = await startThread();
  await commonStateStorage.set({settings: {...before, passcode: {enabled: true, autoLockTimeoutMins: 60}}} as any);
  await flush();

  expect(await onDisk().get('settings')).toEqual({theme: 'day', passcode: {enabled: true, autoLockTimeoutMins: 60}});
});
