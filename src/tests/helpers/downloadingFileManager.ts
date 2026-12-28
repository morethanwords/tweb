import '@/tests/mocks/downloadStorage';
import deferredPromise from '@helpers/cancellablePromise';
import makeError from '@helpers/makeError';
import noop from '@helpers/noop';
import MemoryWriter from '@lib/files/memoryWriter';

import {ApiFileManager} from '@appManagers/apiFileManager';

export default function makeDownloadingFileManager({cached, kept, ...overrides}: {
  cached?: Blob,
  kept?: Blob[],
  [key: string]: any
} = {}) {
  const manager = new ApiFileManager();
  const log: any = Object.assign(noop, {error: noop, warn: noop, bindPrefix: () => log});
  Object.assign(manager as any, {
    log,
    tempId: 0,
    downloadPromises: {},
    downloadPulls: {},
    downloadActives: {},
    rootScope: {dispatchEvent: noop, premium: false},
    cacheStorage: {
      getFile: () => cached ? Promise.resolve(cached) : Promise.reject(makeError('NO_ENTRY_FOUND')),
      prepareWriting: (fileName: string, size: number, mimeType: string) => ({
        deferred: deferredPromise<Blob>(),
        getWriter: () => new MemoryWriter(mimeType, size, kept && (async(blob) => (kept.push(blob), blob)))
      })
    }
  }, overrides);

  return manager;
}

export function fileBytes(size: number) {
  const bytes = new Uint8Array(size);
  for(let i = 0; i < size; ++i) {
    bytes[i] = (i * 7 + (i >> 16)) & 0xff;
  }

  return bytes;
}
