import type {LocalTranscriptionsStorage} from '@appManagers/utils/messages/localTranscriptions';
import {SETTLED_BOT_STORES} from '@/tests/helpers/settledBotStores';

/** Several stores on one `map` are workers on one database; each serves from memory unless `useCache: false`. */
export function makeLocalTranscriptionsStorage(map = new Map<string, any>()): LocalTranscriptionsStorage {
  const cache = new Map<string, any>();
  return {
    get: async(key, useCache = true) => {
      if(useCache && cache.has(key)) return cache.get(key);
      const value = map.get(key);
      cache.set(key, value);
      return value;
    },
    set: async(obj) => Object.entries(obj).forEach(([key, value]) => {
      map.set(key, value);
      cache.set(key, value);
    }),
    delete: async(key) => {
      cache.delete(key);
      return map.delete(key);
    },
    getAllKeys: async() => [...map.keys()],
    clearAllBut: async(kept, _keptEncrypted, written) => {
      [...map.keys()].forEach((key) => {
        if(kept.includes(key as any)) return;
        map.delete(key);
        cache.delete(key);
      });
      Object.entries(written || {}).forEach(([key, value]) => {
        map.set(key, value);
        cache.set(key, value);
      });
    },
    forgetCache: () => cache.clear(),
    whenSaved: async() => {},
    reloadIfChangedElsewhere: async() => false
  };
}

/** An empty in-memory store for a manager test not about transcriptions: the real store runs every deletion through it. */
export function makeLocalTranscriptionsStorages() {
  const storage = makeLocalTranscriptionsStorage();
  return {...SETTLED_BOT_STORES, getBotStore: () => storage};
}
