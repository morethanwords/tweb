import {vi} from 'vitest';

vi.mock('@lib/serviceWorker/clientAccounts', () => ({default: async() => 1}));
vi.mock('@lib/files/cacheStorage', () => ({
  default: class {
    getFile() {
      return Promise.reject(new Error('NO_ENTRY_FOUND'));
    }

    save() {
      return Promise.resolve();
    }

    saveFile() {
      return Promise.resolve();
    }
  }
}));
