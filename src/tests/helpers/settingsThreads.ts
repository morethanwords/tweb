// * threads of the site - tabs, MTProto workers - over one database (fake-indexeddb), each with copies of its own of the
// * modules that keep the settings, fresh as a thread starts (`startSettingsThread`), and the settings as they are on
// * the disk (`onDisk`). Call `useSettingsDisk()` in the test file; every test writes the settings it starts with
import {IDBFactory} from 'fake-indexeddb';

import {getCommonDatabaseState} from '@config/databases/state';
import IDBStorage from '@lib/files/idb';
import pause from '@helpers/schedulers/pause';
import {setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

export function useSettingsDisk() {
  beforeAll(() => {
    (globalThis as any).indexedDB = new IDBFactory();
    setUpFakeIndexedDB();
  });
}

export const onDisk = () => new IDBStorage(getCommonDatabaseState(), 'session');

// * long enough for a write to be on the disk, and for what a thread is told of it to reach it
export const flush = () => pause(50);

export async function startSettingsThread() {
  vi.resetModules();
  const [commonStateStorageModule, {announcePasscodeChange}, {default: ThreadIDBStorage}] = await Promise.all([
    import('@lib/commonStateStorage'),
    import('@config/broadcastChannel'),
    import('@lib/files/idb')
  ]);

  const {default: commonStateStorage} = commonStateStorageModule;
  // * the thread turns the passcode on or off (`isOn`), under its lock, and does what else it does then (`meanwhile`)
  const turnPasscode = (settings: object, isOn: boolean, meanwhile?: () => Promise<unknown>) => {
    return announcePasscodeChange({emit: () => {}} as any, async() => {
      await commonStateStorage.turnPasscode(isOn, () => commonStateStorage.set({settings} as any));
      await meanwhile?.();
    });
  };

  return {...commonStateStorageModule, commonStateStorage, turnPasscode, IDBStorage: ThreadIDBStorage};
}
