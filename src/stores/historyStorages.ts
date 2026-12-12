import type {HistoryStorage, HistoryStorageKey} from '@appManagers/appMessagesManager';
import {onCleanup} from 'solid-js';
import {createStore} from 'solid-js/store';
import createHistoryStorage from '@appManagers/utils/messages/createHistoryStorage';
import {holdCount, releaseCount} from '@helpers/holdCount';
import {MOUNT_CLASS_TO} from '@config/debug';

type S = ReturnType<typeof createStore<HistoryStorage>>;

const cache: {
  [key in HistoryStorageKey]: S
} = {};

/** Holders of a key's storage. The worker deleting it empties a held one in place and leaves it here, so the key's updates go to the storage its holders read (dropped, they went to a new one) */
const held: Map<HistoryStorageKey, number> = new Map();

export default function useHistoryStorage(key: HistoryStorageKey) {
  if(!key) return;
  const storage = _useHistoryStorage(key)[0];
  holdCount(held, key);
  // Read storage.key at cleanup time. A rename moves the hold count to the new key while the storage remains mounted.
  onCleanup(() => releaseCount(held, storage.key));

  return storage;
}

export function _useHistoryStorage(key: HistoryStorageKey) {
  return cache[key] ??= createStore(createHistoryStorage(key));
}

export function _deleteHistoryStorage(key: HistoryStorageKey) {
  if(!held.has(key)) {
    delete cache[key];
  }
}

export function _changeHistoryStorageKey(key: HistoryStorageKey, newKey: HistoryStorageKey) {
  cache[newKey] = cache[key];
  delete cache[key];

  const count = held.get(key);
  if(count) {
    held.delete(key);
    held.set(newKey, (held.get(newKey) || 0) + count);
  }
}

export function _iterateHistoryStorages(callback: (key: HistoryStorageKey, value: S) => void) {
  for(const i in cache) {
    callback(i as HistoryStorageKey, cache[i as HistoryStorageKey]);
  }
}

MOUNT_CLASS_TO && (MOUNT_CLASS_TO.historyStorages = cache);
