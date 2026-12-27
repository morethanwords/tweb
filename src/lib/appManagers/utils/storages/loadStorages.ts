import type {Chat} from '@layer';
import type {Dialog} from '@appManagers/appMessagesManager';
import type {User} from '@appManagers/appUsersManager';
import type {StoragesStorages} from '@appManagers/utils/storages/createStorages';
import type {ResetStoragesPromise} from '@appManagers/appStateManager';
import type AppStorage from '@lib/storage';
import {recordPromiseBound} from '@helpers/recordPromise';
import {logger} from '@lib/logger';
import noop from '@helpers/noop';

export type StoragesResults = Awaited<ReturnType<typeof loadStorages>>['results'];

export default async function loadStorages(accountNumber: number, storages: StoragesStorages, resetStoragesPromise: ResetStoragesPromise) {
  const recordPromise = recordPromiseBound(logger('STORAGES-LOADER-' + accountNumber));
  const storagesKeys = Object.keys(storages) as Array<keyof StoragesStorages>;
  let unreadable = false;
  const storagesPromises: Promise<any>[] = storagesKeys.map((key) => {
    const promise = storages[key].getAll(true).catch(() => {
      unreadable = true;
      return [] as any[];
    });
    return recordPromise(promise, 'storage ' + (key as any as string));
  });

  const storagesResults: {
    users: User[],
    chats: Chat[],
    dialogs: Dialog[]
  } = {} as any;
  const arr = await Promise.all(storagesPromises);
  for(let i = 0, length = storagesKeys.length; i < length; ++i) {
    storagesResults[storagesKeys[i]] = arr[i] as any;
  }

  arr.splice(0, storagesKeys.length);

  // The reads started before state arrived, so the migration can invalidate their results.
  const {storages: resetStorages, callback, unreadable: stateUnreadable} = await resetStoragesPromise;

  if(stateUnreadable) {
    // whose these are is in the state that could not be read: another account may have been signed in to the slot since
    for(const key of storagesKeys) storagesResults[key].length = 0;
  } else if(unreadable) {
    // chats kept without their people are not taken either: the server would be asked only for what comes after them.
    // Nor are they left on the disk, where one deleted elsewhere meanwhile would stay for the next start
    resetStorages.set('dialogs', []);
  }

  if(resetStorages.size) {
    const preserved: Record<keyof StoragesResults, Promise<any[]>> = {} as any;
    for(const [key, preserve] of resetStorages) {
      const promises = preserve.map((id) => (storages[key] as AppStorage<any, any>).get('' + id)); // important: need string here, not a number
      preserved[key] = Promise.all(promises);
    }

    await Promise.all(Object.values(preserved)).catch(noop);

    const clearPromises: Promise<any>[] = [];
    for(const [key] of resetStorages) {
      storagesResults[key].length = 0;
      clearPromises.push(storages[key].clear());
    }

    await Promise.all(clearPromises).catch(noop);

    const preservePromises: Promise<any>[] = [];
    for(const [key, preserve] of resetStorages) {
      const preservedValues = await preserved[key];
      for(let i = 0; i < preserve.length; ++i) {
        const value = preservedValues[i];
        storagesResults[key].push(value);
        preservePromises.push((storages[key] as AppStorage<any, any>).set({[preserve[i]]: value}));
      }
    }

    await Promise.all(preservePromises).catch(noop);

    resetStorages.clear();
  }

  await callback();

  return {results: storagesResults, unreadable};
}
