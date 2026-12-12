import {ApiFileManager} from '@appManagers/apiFileManager';
import makeError from '@helpers/makeError';
import type {ReferenceBytes} from '@lib/storages/references';

export default function makeReferenceRequestFileManager(
  refreshReference: (reference: ReferenceBytes) => Promise<ReferenceBytes> = () => Promise.reject(makeError('NO_CONTEXT'))
) {
  const manager = Object.create(ApiFileManager.prototype) as ApiFileManager;
  Object.assign(manager as any, {
    requestFilePartReferences: new Map(),
    referenceRequestKeys: new Map(),
    refreshReferencePromises: new Map(),
    referencesStorage: {refreshReference}
  });

  return manager;
}
