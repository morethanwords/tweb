import type {Chat} from '@layer';
import type {Dialog} from '@appManagers/appMessagesManager';
import type {User} from '@appManagers/appUsersManager';
import {AccountDatabase, getDatabaseState} from '@config/databases/state';
import AppStorage from '@lib/storage';
import {ActiveAccountNumber} from '@lib/accounts/types';

export type StoragesStorages = {
  users: AppStorage<Record<UserId, User>, AccountDatabase>,
  chats: AppStorage<Record<ChatId, Chat>, AccountDatabase>,
  dialogs: AppStorage<Record<PeerId, Dialog>, AccountDatabase>
};

// * what is kept of an account besides its state
export const ACCOUNT_STORAGE_NAMES: (keyof StoragesStorages)[] = ['users', 'chats', 'dialogs'];

export default function createStorages(accountNumber: ActiveAccountNumber) {
  const storages: StoragesStorages = {} as any;
  for(const name of ACCOUNT_STORAGE_NAMES) {
    // @ts-ignore
    storages[name] = new AppStorage(getDatabaseState(accountNumber), name);
  }

  return storages;
}
